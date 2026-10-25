import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { upsertEvent, attachTicketFiles, refKey, type MessageMeta } from "./persist";
import { ensureSelfPerson } from "./users";
import { norm } from "./text";

export type ManualBooking = {
  title: string;
  date: string;
  doors?: string | null;
  venue?: string | null;
  city?: string | null;
  quantity: number;
  totalPence?: number | null;
  provider?: string | null;
  orderRef?: string | null;
};

/**
 * Adds a gig the user typed in, optionally from an email the app couldn't place (its ticket files come along).
 * Returns the existing booking if one already has the same order reference.
 */
export async function createManualBooking(userId: string, input: ManualBooking, source?: MessageMeta) {
  const db = await getDb();
  const provider = input.provider?.trim() || "Other";
  const ref = input.orderRef?.trim() || null;
  const dedupeKey = ref ? `${norm(provider)}|${refKey(ref)}` : `manual|${crypto.randomUUID()}`;

  if (ref) {
    const [dup] = await db
      .select()
      .from(schema.bookings)
      .where(and(eq(schema.bookings.ownerId, userId), eq(schema.bookings.dedupeKey, dedupeKey)));
    if (dup) return { booking: dup, existed: true };
  }

  const event = await upsertEvent(
    db,
    {
      title: input.title.trim(),
      artists: [input.title.trim()],
      venue_name: input.venue?.trim() || null,
      venue_city: input.city?.trim() || null,
      doors_time: input.doors || null,
    },
    input.date,
  );
  const quantity = Math.max(1, Math.min(20, Math.round(input.quantity)));
  const [booking] = await db
    .insert(schema.bookings)
    .values({
      ownerId: userId,
      eventId: event.id,
      kind: "purchase",
      provider,
      orderRef: ref,
      dedupeKey,
      sourceMessageId: source?.id ?? null,
      quantity,
      totalPence: input.totalPence ?? null,
      pricePerTicketPence: input.totalPence != null ? Math.round(input.totalPence / quantity) : null,
      confidence: 1,
      needsReview: false,
    })
    .returning();
  const ts = await db
    .insert(schema.tickets)
    .values(Array.from({ length: quantity }, (_, i) => ({ bookingId: booking.id, idx: i })))
    .returning();
  const self = await ensureSelfPerson(userId);
  await db.insert(schema.allocations).values({ ticketId: ts[0].id, personId: self.id, status: "going" });
  if (source) await attachTicketFiles(db, booking.id, source);
  return { booking, existed: false };
}
