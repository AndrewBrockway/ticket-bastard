import "server-only";
import { and, eq, isNull, inArray, or } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import { ensureSelfPerson } from "./users";

const { bookings, tickets, allocations, ledgerEntries, people } = schema;

/** What one ticket costs its holder: an equal share of the order total, fees included. */
export function shareOfOrder(b: { totalPence: number | null; pricePerTicketPence: number | null; quantity: number }) {
  if (b.totalPence != null && b.quantity > 0) return Math.round(b.totalPence / b.quantity);
  return b.pricePerTicketPence ?? 0;
}

/**
 * Keeps the ledger in step with a ticket's allocation.
 * Someone other than the buyer who is going owes the buyer their share. Paid entries are never rewritten.
 */
export async function syncLedgerForTicket(ticketId: string, db?: DB): Promise<{ warning?: string }> {
  db ??= await getDb();
  const [row] = await db
    .select({ ticket: tickets, booking: bookings })
    .from(tickets)
    .innerJoin(bookings, eq(bookings.id, tickets.bookingId))
    .where(eq(tickets.id, ticketId));
  if (!row) return {};
  const { ticket, booking } = row;
  const [alloc] = await db.select().from(allocations).where(eq(allocations.ticketId, ticketId));
  const [entry] = await db.select().from(ledgerEntries).where(eq(ledgerEntries.ticketId, ticketId));
  const self = await ensureSelfPerson(booking.ownerId);

  const owes =
    alloc &&
    alloc.personId !== self.id &&
    alloc.status !== "not_going" &&
    ticket.status !== "sold" &&
    booking.kind === "purchase" &&
    booking.status !== "cancelled" &&
    booking.status !== "refunded";

  if (!owes) {
    if (entry && !entry.paidAt) await db.delete(ledgerEntries).where(eq(ledgerEntries.id, entry.id));
    return {};
  }
  const amount = shareOfOrder(booking);
  if (!entry) {
    await db.insert(ledgerEntries).values({
      bookingId: booking.id,
      ticketId,
      creditorPersonId: self.id,
      debtorPersonId: alloc.personId,
      amountPence: amount,
    });
    return {};
  }
  if (entry.paidAt) {
    return entry.debtorPersonId === alloc.personId
      ? {}
      : { warning: "This ticket was already paid for by someone else. Settle that between you before reallocating." };
  }
  await db
    .update(ledgerEntries)
    .set({ debtorPersonId: alloc.personId, amountPence: amount })
    .where(eq(ledgerEntries.id, entry.id));
  return {};
}

export async function syncLedgerForBooking(bookingId: string) {
  const db = await getDb();
  const ts = await db.select({ id: tickets.id }).from(tickets).where(eq(tickets.bookingId, bookingId));
  for (const t of ts) await syncLedgerForTicket(t.id, db);
}

/**
 * A party is a user when the person is linked to one, otherwise the person record itself.
 * That lets John's "Andy" and Andy's own account resolve to the same party.
 */
export type Party = { key: string; name: string; userId: string | null; personIds: string[]; householdName?: string | null };

export type Balance = {
  party: Party;
  /** Positive: they owe you. Negative: you owe them. */
  netPence: number;
  entries: LedgerLine[];
};

export type LedgerLine = {
  id: string;
  bookingId: string;
  eventTitle: string;
  eventDate: string;
  amountPence: number;
  direction: "owed_to_me" | "i_owe";
  paidAt: Date | null;
  note: string | null;
};

/** All ledger lines that involve this user, from anyone's bookings. */
export async function balancesFor(userId: string): Promise<Balance[]> {
  const db = await getDb();
  const mine = await db.select({ id: people.id }).from(people).where(eq(people.linkedUserId, userId));
  const myIds = mine.map((p) => p.id);
  if (!myIds.length) return [];

  const rows = await db
    .select({ entry: ledgerEntries, event: schema.events })
    .from(ledgerEntries)
    .innerJoin(bookings, eq(bookings.id, ledgerEntries.bookingId))
    .innerJoin(schema.events, eq(schema.events.id, bookings.eventId))
    .where(or(inArray(ledgerEntries.creditorPersonId, myIds), inArray(ledgerEntries.debtorPersonId, myIds)));

  const otherIds = new Set<string>();
  for (const r of rows) {
    otherIds.add(myIds.includes(r.entry.creditorPersonId) ? r.entry.debtorPersonId : r.entry.creditorPersonId);
  }
  const others = otherIds.size
    ? await db
        .select({ person: people, household: schema.households })
        .from(people)
        .leftJoin(schema.households, eq(schema.households.id, people.householdId))
        .where(inArray(people.id, [...otherIds]))
    : [];
  const linkedUsers = others.map((o) => o.person.linkedUserId).filter(Boolean) as string[];
  const userNames = linkedUsers.length
    ? new Map(
        (await db.select().from(schema.users).where(inArray(schema.users.id, linkedUsers))).map((u) => [u.id, u.name ?? u.email]),
      )
    : new Map<string, string>();

  const byParty = new Map<string, Balance>();
  for (const r of rows) {
    const iAmCreditor = myIds.includes(r.entry.creditorPersonId);
    const otherId = iAmCreditor ? r.entry.debtorPersonId : r.entry.creditorPersonId;
    if (myIds.includes(otherId)) continue;
    const o = others.find((x) => x.person.id === otherId)!;
    const key = o.person.linkedUserId ? `u:${o.person.linkedUserId}` : `p:${o.person.id}`;
    let bal = byParty.get(key);
    if (!bal) {
      bal = {
        party: {
          key,
          name: o.person.linkedUserId ? userNames.get(o.person.linkedUserId) ?? o.person.name : o.person.name,
          userId: o.person.linkedUserId,
          personIds: [],
          householdName: o.household?.name ?? null,
        },
        netPence: 0,
        entries: [],
      };
      byParty.set(key, bal);
    }
    if (!bal.party.personIds.includes(otherId)) bal.party.personIds.push(otherId);
    const sign = iAmCreditor ? 1 : -1;
    if (!r.entry.paidAt) bal.netPence += sign * r.entry.amountPence;
    bal.entries.push({
      id: r.entry.id,
      bookingId: r.entry.bookingId,
      eventTitle: r.event.title,
      eventDate: r.event.eventDate,
      amountPence: r.entry.amountPence,
      direction: iAmCreditor ? "owed_to_me" : "i_owe",
      paidAt: r.entry.paidAt,
      note: r.entry.note,
    });
  }
  return [...byParty.values()].sort((a, b) => Math.abs(b.netPence) - Math.abs(a.netPence));
}

/** Either side of an entry can mark it settled; friends trust each other, and both see the change. */
export async function markPaid(userId: string, entryIds: string[], paid: boolean) {
  const db = await getDb();
  const mine = (await db.select({ id: people.id }).from(people).where(eq(people.linkedUserId, userId))).map((p) => p.id);
  if (!mine.length || !entryIds.length) return;
  await db
    .update(ledgerEntries)
    .set({ paidAt: paid ? new Date() : null })
    .where(
      and(
        inArray(ledgerEntries.id, entryIds),
        or(inArray(ledgerEntries.creditorPersonId, mine), inArray(ledgerEntries.debtorPersonId, mine)),
        paid ? isNull(ledgerEntries.paidAt) : undefined,
      ),
    );
}
