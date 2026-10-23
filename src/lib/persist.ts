import "server-only";
import { and, eq, inArray, ne } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { Extraction } from "./extract";
import { needsReview } from "./extract";
import type { Attachment } from "./gmail";
import { ticketLikeAttachments } from "./gmail";
import { canonicalProvider, eventKey, norm, titleSimilarity, venueKey } from "./text";
import { ensureSelfPerson } from "./users";
import { syncLedgerForTicket } from "./ledger";

const { artists, venues, events, eventArtists, bookings, tickets, ticketFiles, allocations, resales, people } = schema;

export type MessageMeta = { id: string; from: string; subject: string; attachments: Attachment[] };
export type Outcome = { outcome: string; bookingId?: string; detail?: string };

export async function applyExtraction(userId: string, msg: MessageMeta, x: Extraction): Promise<Outcome> {
  const db = await getDb();
  switch (x.kind) {
    case "not_a_ticket":
      return { outcome: "ignored", detail: x.reason };
    case "purchase":
    case "transfer_received":
      return upsertBooking(db, userId, msg, x);
    case "event_changed":
      return applyChange(db, userId, x);
    case "resale_listed":
    case "resale_sold":
      return applyResale(db, userId, msg, x);
  }
}

/* ---------- Reference data ---------- */

async function upsertVenue(db: DB, ev: NonNullable<Extraction["event"]>) {
  const name = ev.venue_name?.trim() || "Venue to be confirmed";
  const key = venueKey(name, ev.venue_city);
  const [found] = await db.select().from(venues).where(eq(venues.nameKey, key));
  if (found) {
    if ((!found.address && ev.venue_address) || (!found.postcode && ev.venue_postcode)) {
      await db
        .update(venues)
        .set({ address: found.address ?? ev.venue_address ?? null, postcode: found.postcode ?? ev.venue_postcode ?? null })
        .where(eq(venues.id, found.id));
    }
    return found;
  }
  const [v] = await db
    .insert(venues)
    .values({
      name,
      city: ev.venue_city ?? null,
      address: ev.venue_address ?? null,
      postcode: ev.venue_postcode ?? null,
      nameKey: key,
    })
    .onConflictDoNothing()
    .returning();
  return v ?? (await db.select().from(venues).where(eq(venues.nameKey, key)))[0];
}

async function upsertArtist(db: DB, name: string) {
  const key = norm(name) || name.toLowerCase();
  const [found] = await db.select().from(artists).where(eq(artists.nameKey, key));
  if (found) return found;
  const [a] = await db.insert(artists).values({ name, nameKey: key }).onConflictDoNothing().returning();
  return a ?? (await db.select().from(artists).where(eq(artists.nameKey, key)))[0];
}

export async function upsertEvent(db: DB, ev: NonNullable<Extraction["event"]>, date: string) {
  const venue = await upsertVenue(db, ev);
  const key = eventKey(date, venue.nameKey, ev.title);
  let [event] = await db.select().from(events).where(eq(events.eventKey, key));
  if (!event) {
    [event] = await db
      .insert(events)
      .values({
        title: ev.title,
        venueId: venue.id,
        eventDate: date,
        doorsTime: ev.doors_time ?? null,
        startTime: ev.start_time ?? null,
        eventKey: key,
      })
      .onConflictDoNothing()
      .returning();
    event ??= (await db.select().from(events).where(eq(events.eventKey, key)))[0];
    let billing = 0;
    for (const name of ev.artists ?? []) {
      const a = await upsertArtist(db, name);
      await db.insert(eventArtists).values({ eventId: event.id, artistId: a.id, billing: billing++ }).onConflictDoNothing();
    }
  } else if ((!event.doorsTime && ev.doors_time) || (!event.startTime && ev.start_time)) {
    await db
      .update(events)
      .set({ doorsTime: event.doorsTime ?? ev.doors_time ?? null, startTime: event.startTime ?? ev.start_time ?? null })
      .where(eq(events.id, event.id));
  }
  return event;
}

/* ---------- Purchases and transfers ---------- */

async function upsertBooking(db: DB, userId: string, msg: MessageMeta, x: Extraction): Promise<Outcome> {
  if (!x.event?.title || !x.event.date) {
    return { outcome: "unreadable", detail: "No event date found in this email" };
  }
  const provider = canonicalProvider(x.provider, msg.from);

  // Resale purchases (viagogo, StubHub, Twickets) are often delivered as a DICE or Ticketmaster transfer.
  // That transfer email is the same tickets arriving, not a second booking.
  if (x.kind === "transfer_received") {
    const bought = await findBooking(db, userId, x, { kinds: ["purchase"] });
    if (bought && RESELLERS.has(bought.booking.provider)) {
      await attachFiles(db, bought.booking.id, msg);
      return { outcome: "duplicate", bookingId: bought.booking.id, detail: "Tickets delivered for an existing purchase" };
    }
  }

  const event = await upsertEvent(db, x.event, x.event.date);
  const quantity = x.quantity ?? 1;
  const dedupeKey = x.order_ref
    ? `${norm(provider)}|${x.order_ref.replace(/\s+/g, "").toLowerCase()}`
    : `${event.eventKey}|${quantity}|${x.total_pence ?? ""}`;

  // A forwarded copy or a second email about the same order: same reference, or same event, size and total.
  const existing = await db.select().from(bookings).where(and(eq(bookings.ownerId, userId), eq(bookings.eventId, event.id)));
  const dup =
    existing.find((b) => b.dedupeKey === dedupeKey) ??
    existing.find(
      (b) => b.quantity === quantity && b.totalPence === (x.total_pence ?? null) && b.kind === kindOf(x),
    );
  if (dup) {
    await attachFiles(db, dup.id, msg);
    return { outcome: "duplicate", bookingId: dup.id, detail: "Another email about a booking already recorded" };
  }

  const [booking] = await db
    .insert(bookings)
    .values({
      ownerId: userId,
      eventId: event.id,
      kind: kindOf(x),
      provider,
      orderRef: x.order_ref ?? null,
      dedupeKey,
      sourceMessageId: msg.id,
      quantity,
      ticketType: x.ticket_type ?? null,
      pricePerTicketPence: x.price_per_ticket_pence ?? null,
      faceValuePerTicketPence: x.face_value_per_ticket_pence ?? null,
      orderFeesPence: x.order_fees_pence ?? null,
      totalPence: x.total_pence ?? null,
      currency: x.currency ?? "GBP",
      transferFromName: x.transfer_from_name ?? null,
      manageUrl: x.manage_url ?? null,
      confidence: x.confidence,
      uncertainFields: x.uncertain_fields.join(",") || null,
      needsReview: needsReview(x),
    })
    .onConflictDoNothing()
    .returning();
  if (!booking) return { outcome: "duplicate" };

  const ticketRows = await db
    .insert(tickets)
    .values(Array.from({ length: quantity }, (_, i) => ({ bookingId: booking.id, idx: i, label: x.seats?.[i] ?? null })))
    .returning();

  // The buyer is assumed to be going on the first ticket; everything else waits for allocation.
  const self = await ensureSelfPerson(userId);
  await db.insert(allocations).values({ ticketId: ticketRows[0].id, personId: self.id, status: "going" });

  if (x.kind === "transfer_received" && x.transfer_from_name) {
    await findOrCreatePerson(db, userId, x.transfer_from_name);
  }
  await attachFiles(db, booking.id, msg);
  return {
    outcome: x.kind === "purchase" ? "booking" : "transfer",
    bookingId: booking.id,
    detail: `${x.event.title}, ${x.event.date}, ${quantity} from ${provider}`,
  };
}

/** Marketplaces whose tickets usually arrive later as a transfer from the original seller. */
const RESELLERS = new Set(["viagogo", "StubHub", "Twickets", "Tixel", "TicketSwap"]);

const kindOf = (x: Extraction) => (x.kind === "transfer_received" ? "transfer_in" : "purchase");

async function attachFiles(db: DB, bookingId: string, msg: MessageMeta) {
  const files = ticketLikeAttachments(msg.attachments);
  if (!files.length) return;
  const have = await db.select().from(ticketFiles).where(eq(ticketFiles.bookingId, bookingId));
  const fresh = files.filter((f) => !have.some((h) => h.fileName === f.fileName));
  if (fresh.length) {
    await db.insert(ticketFiles).values(
      fresh.map((f) => ({
        bookingId,
        messageId: msg.id,
        attachmentId: f.attachmentId,
        fileName: f.fileName,
        mimeType: f.mimeType,
      })),
    );
  }
}

export async function findOrCreatePerson(db: DB, ownerId: string, name: string, email?: string | null) {
  const mine = await db.select().from(people).where(eq(people.ownerId, ownerId));
  const hit =
    (email && mine.find((p) => p.email?.toLowerCase() === email.toLowerCase())) ||
    mine.find((p) => norm(p.name) === norm(name));
  if (hit) return hit;
  const [p] = await db.insert(people).values({ ownerId, name: name.trim(), email: email?.toLowerCase() ?? null }).returning();
  return p;
}

/* ---------- Matching emails to an existing booking ---------- */

/**
 * Finds the booking an email refers to. In order of trust:
 * 1. the same order reference;
 * 2. the same date and a similar title (artist names, tour names);
 * 3. the same date and a similar venue (resellers often bill by tour name, e.g. Tixel);
 * 4. the only booking on that date.
 */
export async function findBooking(db: DB, userId: string, x: Extraction, opts: { kinds?: string[] } = {}) {
  const rows = (
    await db
      .select({ booking: bookings, event: events, venue: venues })
      .from(bookings)
      .innerJoin(events, eq(events.id, bookings.eventId))
      .leftJoin(venues, eq(venues.id, events.venueId))
      .where(and(eq(bookings.ownerId, userId), ne(bookings.status, "refunded")))
  ).filter((r) => !opts.kinds || opts.kinds.includes(r.booking.kind));
  if (x.order_ref) {
    const ref = x.order_ref.replace(/\s+/g, "").toLowerCase();
    const byRef = rows.find((r) => r.booking.orderRef?.replace(/\s+/g, "").toLowerCase() === ref);
    if (byRef) return byRef;
  }
  if (!x.event?.title) return null;
  const date = x.event.date;
  const sameDay = date ? rows.filter((r) => r.event.eventDate === date) : rows;
  const scored = sameDay
    .map((r) => {
      const t = titleSimilarity(r.event.title, x.event!.title);
      const v = r.venue && x.event!.venue_name ? titleSimilarity(r.venue.name, x.event!.venue_name) : 0;
      return { r, score: Math.max(t, date && v >= 0.5 ? 0.6 : 0) };
    })
    .filter(({ score }) => score >= 0.5)
    .sort((a, b) => b.score - a.score);
  if (scored[0]) return scored[0].r;
  // A single gig on that exact date is almost certainly the one.
  if (date && sameDay.length === 1) return sameDay[0];
  return null;
}

async function applyChange(db: DB, userId: string, x: Extraction): Promise<Outcome> {
  const hit = await findBooking(db, userId, x);
  if (!hit) return { outcome: "unmatched", detail: "Change notice for an event with no matching booking" };
  const type = x.change?.type ?? "other";
  const status = type === "cancelled" ? "cancelled" : type === "postponed" || type === "rescheduled" ? "postponed" : hit.booking.status;
  let eventId = hit.booking.eventId;
  const newDate = x.change?.new_date;
  if (newDate && /^\d{4}-\d{2}-\d{2}$/.test(newDate) && newDate !== hit.event.eventDate) {
    const moved = await upsertEvent(
      db,
      { ...(x.event ?? { title: hit.event.title, artists: [] }), title: hit.event.title },
      newDate,
    );
    eventId = moved.id;
  }
  await db
    .update(bookings)
    .set({
      status: newDate ? "confirmed" : status,
      statusNote: [type.replace("_", " "), newDate ? `to ${newDate}` : null, x.change?.note].filter(Boolean).join(" "),
      eventId,
    })
    .where(eq(bookings.id, hit.booking.id));
  if (status === "cancelled") {
    const ts = await db.select({ id: tickets.id }).from(tickets).where(eq(tickets.bookingId, hit.booking.id));
    for (const t of ts) await syncLedgerForTicket(t.id, db);
  }
  return { outcome: "change", bookingId: hit.booking.id, detail: type };
}

async function applyResale(db: DB, userId: string, msg: MessageMeta, x: Extraction): Promise<Outcome> {
  const hit = await findBooking(db, userId, x);
  if (!hit) return { outcome: "unmatched", detail: "Resale email for an event with no matching booking" };
  const n = x.resale?.quantity ?? x.quantity ?? 1;
  const platform = canonicalProvider(x.resale?.platform ?? x.provider, msg.from);
  const channel = /twickets/i.test(platform) ? "twickets" : "provider";
  const target = x.kind === "resale_sold" ? "sold" : "listed";

  const all = await db.select().from(tickets).where(eq(tickets.bookingId, hit.booking.id)).orderBy(tickets.idx);
  const allocs = all.length
    ? await db.select().from(allocations).where(inArray(allocations.ticketId, all.map((t) => t.id)))
    : [];
  const going = (id: string) => allocs.some((a) => a.ticketId === id && a.status === "going");
  // Prefer tickets already marked spare or listed, then unallocated ones, then anyone not going, then the rest.
  const order = { listed: 0, spare: 1, held: 2, sold: 9 } as Record<string, number>;
  // Among equals, take the highest-numbered ticket so the buyer's own (first) ticket is the last to go.
  const candidates = all
    .filter((t) => t.status !== "sold" && (target === "sold" || t.status !== "listed"))
    .sort((a, b) => order[a.status] - order[b.status] || Number(going(a.id)) - Number(going(b.id)) || b.idx - a.idx)
    .slice(0, n);
  if (!candidates.length) return { outcome: "resale", bookingId: hit.booking.id, detail: "No tickets left to update" };
  if (target === "sold" && candidates.some((t) => going(t.id))) {
    // We had to guess whose ticket was sold; ask the buyer to check.
    await db
      .update(bookings)
      .set({ needsReview: true, statusNote: "A ticket sold on resale. Check who is still going." })
      .where(eq(bookings.id, hit.booking.id));
  }

  const perTicket =
    x.resale?.proceeds_pence != null ? Math.round(x.resale.proceeds_pence / n) : x.resale?.price_per_ticket_pence ?? null;
  for (const t of candidates) {
    await db.update(tickets).set({ status: target }).where(eq(tickets.id, t.id));
    if (target === "sold") await db.delete(allocations).where(eq(allocations.ticketId, t.id));
    await db.insert(resales).values({
      bookingId: hit.booking.id,
      ticketId: t.id,
      channel,
      status: target,
      pricePence: x.resale?.price_per_ticket_pence ?? null,
      proceedsPence: target === "sold" ? perTicket : null,
      externalRef: x.order_ref ?? null,
      sourceMessageId: msg.id,
    });
    await syncLedgerForTicket(t.id, db);
  }
  return { outcome: "resale", bookingId: hit.booking.id, detail: `${candidates.length} ${target}` };
}
