import "server-only";
import { cache } from "react";
import { and, eq, gte, inArray, ne, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { daysUntil, stageFor, type Stage } from "./text";

const { bookings, events, venues, tickets, allocations, people, users, ledgerEntries, ticketFiles, resales } = schema;

export async function circleMateIds(userId: string): Promise<string[]> {
  const db = await getDb();
  const mine = await db.select().from(schema.circleMembers).where(eq(schema.circleMembers.userId, userId));
  if (!mine.length) return [];
  const all = await db
    .select()
    .from(schema.circleMembers)
    .where(inArray(schema.circleMembers.circleId, mine.map((m) => m.circleId)));
  return [...new Set(all.map((m) => m.userId))].filter((id) => id !== userId);
}

export type CircleSpare = {
  ticketId: string;
  booking: typeof bookings.$inferSelect;
  title: string;
  date: string;
  venue: string | null;
  ownerName: string;
};

/**
 * Spare tickets the user's circle-mates are offering, for gigs still to come. Marking a ticket spare offers it to the
 * circle, so this does not depend on the booking being shared. It carries the gig and the buyer, nothing about who
 * else is going or what anyone owes: the rest of the booking opens once the ticket is theirs.
 */
export async function circleSpares(userId: string): Promise<CircleSpare[]> {
  const mates = await circleMateIds(userId);
  if (!mates.length) return [];
  const db = await getDb();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
  const rows = await db
    .select({ ticketId: tickets.id, booking: bookings, title: events.title, date: events.eventDate, venue: venues.name, owner: users })
    .from(tickets)
    .innerJoin(bookings, eq(bookings.id, tickets.bookingId))
    .innerJoin(events, eq(events.id, bookings.eventId))
    .leftJoin(venues, eq(venues.id, events.venueId))
    .innerJoin(users, eq(users.id, bookings.ownerId))
    .where(and(inArray(bookings.ownerId, mates), eq(tickets.status, "spare"), ne(bookings.status, "cancelled"), gte(events.eventDate, today)))
    .orderBy(events.eventDate);
  return rows.map(({ owner, ...r }) => ({ ...r, ownerName: owner.name ?? owner.email }));
}

export type TicketView = {
  id: string;
  idx: number;
  label: string | null;
  status: string;
  allocation: { personId: string; personName: string; status: string; isMe: boolean; linkedUserId: string | null } | null;
  ledger: { id: string; amountPence: number; paidAt: Date | null } | null;
};

export type BookingView = {
  booking: typeof bookings.$inferSelect;
  event: typeof events.$inferSelect;
  venue: typeof venues.$inferSelect | null;
  ownerName: string;
  isOwner: boolean;
  tickets: TicketView[];
  files: (typeof ticketFiles.$inferSelect)[];
  resales: (typeof resales.$inferSelect)[];
  days: number;
  stage: Stage;
  myTicketIds: string[];
};

/** Bookings this user may see: their own, any where they hold a ticket, and circle-mates' bookings only where the buyer shared them with the circle. */
export async function visibleBookings(userId: string, opts: { bookingId?: string } = {}): Promise<BookingView[]> {
  const db = await getDb();
  const mates = await circleMateIds(userId);
  const meAsPeople = (await db.select({ id: people.id }).from(people).where(eq(people.linkedUserId, userId))).map((p) => p.id);

  const allocatedToMe = meAsPeople.length
    ? (
        await db
          .select({ bookingId: tickets.bookingId })
          .from(allocations)
          .innerJoin(tickets, eq(tickets.id, allocations.ticketId))
          .where(inArray(allocations.personId, meAsPeople))
      ).map((r) => r.bookingId)
    : [];

  const conds = [eq(bookings.ownerId, userId)];
  if (mates.length) conds.push(and(inArray(bookings.ownerId, mates), eq(bookings.sharedWithCircle, true))!);
  if (allocatedToMe.length) conds.push(inArray(bookings.id, allocatedToMe));

  const where = opts.bookingId ? and(eq(bookings.id, opts.bookingId), or(...conds)) : or(...conds);
  const rows = await db
    .select({ booking: bookings, event: events, venue: venues, owner: users })
    .from(bookings)
    .innerJoin(events, eq(events.id, bookings.eventId))
    .leftJoin(venues, eq(venues.id, events.venueId))
    .innerJoin(users, eq(users.id, bookings.ownerId))
    .where(where);
  if (!rows.length) return [];

  const bookingIds = rows.map((r) => r.booking.id);
  const ts = await db.select().from(tickets).where(inArray(tickets.bookingId, bookingIds)).orderBy(tickets.idx);
  const ticketIds = ts.map((t) => t.id);
  const allocs = ticketIds.length
    ? await db
        .select({ a: allocations, p: people })
        .from(allocations)
        .innerJoin(people, eq(people.id, allocations.personId))
        .where(inArray(allocations.ticketId, ticketIds))
    : [];
  const ledger = ticketIds.length ? await db.select().from(ledgerEntries).where(inArray(ledgerEntries.ticketId, ticketIds)) : [];
  const files = await db.select().from(ticketFiles).where(inArray(ticketFiles.bookingId, bookingIds));
  const rs = await db.select().from(resales).where(inArray(resales.bookingId, bookingIds));

  return rows
    .map(({ booking, event, venue, owner }) => {
      const tv: TicketView[] = ts
        .filter((t) => t.bookingId === booking.id)
        .map((t) => {
          const a = allocs.find((x) => x.a.ticketId === t.id);
          const l = ledger.find((x) => x.ticketId === t.id);
          return {
            id: t.id,
            idx: t.idx,
            label: t.label,
            status: t.status,
            allocation: a
              ? {
                  personId: a.p.id,
                  personName: a.p.name,
                  status: a.a.status,
                  isMe: a.p.linkedUserId === userId,
                  linkedUserId: a.p.linkedUserId,
                }
              : null,
            ledger: l ? { id: l.id, amountPence: l.amountPence, paidAt: l.paidAt } : null,
          };
        });
      const days = daysUntil(event.eventDate);
      return {
        booking,
        event,
        venue,
        ownerName: owner.name ?? owner.email,
        isOwner: booking.ownerId === userId,
        tickets: tv,
        files: files.filter((f) => f.bookingId === booking.id),
        resales: rs.filter((r) => r.bookingId === booking.id),
        days,
        stage: stageFor(days),
        myTicketIds: tv.filter((t) => t.allocation?.isMe).map((t) => t.id),
      };
    })
    .sort((a, b) => a.event.eventDate.localeCompare(b.event.eventDate));
}

export async function bookingFor(userId: string, bookingId: string) {
  const [b] = await visibleBookings(userId, { bookingId });
  return b ?? null;
}

/** The user's own bookings, newest event first, for "Attach to a booking" pickers. */
export async function myBookingOptions(userId: string) {
  const db = await getDb();
  const rows = await db
    .select({ id: bookings.id, title: events.title, date: events.eventDate, quantity: bookings.quantity })
    .from(bookings)
    .innerJoin(events, eq(events.id, bookings.eventId))
    .where(eq(bookings.ownerId, userId));
  return rows.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 150);
}

export async function myPeople(userId: string) {
  const db = await getDb();
  return db
    .select({ person: people, household: schema.households })
    .from(people)
    .leftJoin(schema.households, eq(schema.households.id, people.householdId))
    .where(eq(people.ownerId, userId))
    .orderBy(people.name);
}

/** The same list, read once per request however many components ask (the layout's badge, the page itself). */
export const visibleBookingsOnce = cache((userId: string) => visibleBookings(userId));

export type TodoKind = "review" | "assign" | "confirm" | "sell" | "unpaid" | "journey" | "postponed";

/** Things that need doing, in lifecycle order. `act` needs the user; `info` is a reminder. */
export type Todo = { bookingId: string; title: string; kind: TodoKind; text: string; tone: "act" | "info" };

export function todosFor(views: BookingView[]): Todo[] {
  const out: Todo[] = [];
  for (const v of views) {
    if (v.stage === "done" || v.booking.status === "cancelled") continue;
    const t = v.event.title;
    if (v.isOwner && v.booking.needsReview) out.push({ bookingId: v.booking.id, title: t, kind: "review", text: "Check the details we read from the email", tone: "act" });
    const unallocated = v.tickets.filter((x) => !x.allocation && x.status === "held").length;
    if (v.isOwner && unallocated) out.push({ bookingId: v.booking.id, title: t, kind: "assign", text: `${unallocated} ticket${unallocated > 1 ? "s" : ""} not assigned to anyone`, tone: "act" });
    if (v.stage === "decide") {
      const undecided = v.tickets.filter((x) => x.allocation?.status === "undecided").length;
      if (undecided) out.push({ bookingId: v.booking.id, title: t, kind: "confirm", text: `${undecided} still to confirm they're going`, tone: "act" });
      const spare = v.tickets.filter((x) => x.status === "spare").length;
      if (spare) out.push({ bookingId: v.booking.id, title: t, kind: "sell", text: `${spare} spare, two weeks to sell`, tone: "act" });
    }
    if (v.stage === "prepare" || v.stage === "today") {
      const owing = v.tickets.filter((x) => x.ledger && !x.ledger.paidAt);
      if (v.isOwner && owing.length) out.push({ bookingId: v.booking.id, title: t, kind: "unpaid", text: `${owing.length} unpaid before the night`, tone: "act" });
      out.push({ bookingId: v.booking.id, title: t, kind: "journey", text: v.stage === "today" ? "Tonight: tickets and directions" : "Plan the journey and check the weather", tone: "info" });
    }
    if (v.isOwner && v.booking.status === "postponed") out.push({ bookingId: v.booking.id, title: t, kind: "postponed", text: `Postponed: ${v.booking.statusNote ?? "check for a new date"}`, tone: "act" });
  }
  return out;
}
