import "server-only";
import { and, eq, gt, gte, inArray, isNull, ne } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { randomToken } from "./crypto";
import { finishOnboarding } from "./onboarding";

const { circles, circleMembers, circleInvites, people, users, allocations, tickets, bookings, events, venues, ledgerEntries } = schema;

const INVITE_DAYS = 14;

export async function myCircle(userId: string) {
  const db = await getDb();
  const [m] = await db
    .select({ circle: circles })
    .from(circleMembers)
    .innerJoin(circles, eq(circles.id, circleMembers.circleId))
    .where(eq(circleMembers.userId, userId));
  if (!m) return null;
  const members = await db
    .select({ user: users, joinedAt: circleMembers.joinedAt })
    .from(circleMembers)
    .innerJoin(users, eq(users.id, circleMembers.userId))
    .where(eq(circleMembers.circleId, m.circle.id));
  return { circle: m.circle, members };
}

/**
 * A single-use link into a circle. With `personId` it is for one guest in the inviter's address book:
 * accepting it links that exact row, so the tickets and debts already on it follow the friend in.
 * Returns null when that person is not a guest of this user's.
 */
export async function createInvite(userId: string, circleId: string): Promise<string>;
export async function createInvite(userId: string, circleId: string, personId: string): Promise<string | null>;
export async function createInvite(userId: string, circleId: string, personId?: string): Promise<string | null> {
  const db = await getDb();
  if (personId) {
    const [guest] = await db.select().from(people).where(and(eq(people.id, personId), eq(people.ownerId, userId)));
    if (!guest || guest.isSelf || guest.linkedUserId) return null;
    // One live link per guest: asking again hands back the same one, not a pile of them.
    const [live] = await db
      .select({ token: circleInvites.token })
      .from(circleInvites)
      .where(
        and(
          eq(circleInvites.personId, personId),
          eq(circleInvites.circleId, circleId),
          isNull(circleInvites.acceptedBy),
          gt(circleInvites.expiresAt, new Date()),
        ),
      );
    if (live) return live.token;
  }
  const token = randomToken(18);
  await db.insert(circleInvites).values({
    token,
    circleId,
    createdBy: userId,
    personId: personId ?? null,
    expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
  });
  return token;
}

export async function inviteInfo(token: string) {
  const db = await getDb();
  const [row] = await db
    .select({ invite: circleInvites, circle: circles, inviter: users, person: people })
    .from(circleInvites)
    .innerJoin(circles, eq(circles.id, circleInvites.circleId))
    .innerJoin(users, eq(users.id, circleInvites.createdBy))
    .leftJoin(people, eq(people.id, circleInvites.personId))
    .where(and(eq(circleInvites.token, token), gt(circleInvites.expiresAt, new Date()), isNull(circleInvites.acceptedBy)));
  return row ?? null;
}

export type InvitedGig = { eventId: string; title: string; date: string; venue: string | null; tickets: number; owedPence: number };

/**
 * What the invite page shows before anyone signs in: the upcoming gigs this guest holds a ticket for
 * and their share. Anyone with the link can read it, so it carries the gig and one amount, nothing else.
 */
export async function invitedGigs(personId: string): Promise<InvitedGig[]> {
  const db = await getDb();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
  const rows = await db
    .select({ ticketId: tickets.id, eventId: events.id, title: events.title, date: events.eventDate, venue: venues.name })
    .from(allocations)
    .innerJoin(tickets, eq(tickets.id, allocations.ticketId))
    .innerJoin(bookings, eq(bookings.id, tickets.bookingId))
    .innerJoin(events, eq(events.id, bookings.eventId))
    .leftJoin(venues, eq(venues.id, events.venueId))
    .where(and(eq(allocations.personId, personId), gte(events.eventDate, today), ne(bookings.status, "cancelled")))
    .orderBy(events.eventDate);
  if (!rows.length) return [];
  const owed = await db
    .select({ ticketId: ledgerEntries.ticketId, amountPence: ledgerEntries.amountPence })
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.debtorPersonId, personId),
        isNull(ledgerEntries.paidAt),
        inArray(
          ledgerEntries.ticketId,
          rows.map((r) => r.ticketId),
        ),
      ),
    );
  const gigs = new Map<string, InvitedGig>();
  for (const r of rows) {
    const g = gigs.get(r.eventId) ?? { eventId: r.eventId, title: r.title, date: r.date, venue: r.venue, tickets: 0, owedPence: 0 };
    g.tickets++;
    g.owedPence += owed.filter((o) => o.ticketId === r.ticketId).reduce((sum, o) => sum + o.amountPence, 0);
    gigs.set(r.eventId, g);
  }
  return [...gigs.values()].slice(0, 3);
}

/** The circle this user would be moved out of by joining `circleId`, if it has other people in it. */
export async function circleLeftBehind(userId: string, circleId: string) {
  const current = await myCircle(userId);
  if (!current || current.circle.id === circleId) return null;
  const others = current.members.filter((m) => m.user.id !== userId);
  if (!others.length) return null;
  return { name: current.circle.name, others: others.map((m) => (m.user.name ?? m.user.email).split(/[ @]/)[0]) };
}

type Accepted = { ok: true; circleName: string } | { ok: false; reason: "gone" | "own" | "confirm"; error: string };

/** Join a circle and make every member a linked contact of every other, so tickets and money can flow between them. */
export async function acceptInvite(userId: string, token: string, opts: { leaveCurrent?: boolean } = {}): Promise<Accepted> {
  const db = await getDb();
  const gone = { ok: false as const, reason: "gone" as const, error: "This invite has expired or has already been used." };
  const info = await inviteInfo(token);
  if (!info) return gone;
  if (info.invite.createdBy === userId) return { ok: false, reason: "own", error: "This is your own invite link. Send it to your friend." };
  // One circle per person for now, so joining means leaving. Never do that to a shared circle without being told to.
  if (!opts.leaveCurrent && (await circleLeftBehind(userId, info.circle.id)))
    return { ok: false, reason: "confirm", error: "Joining moves you out of your current circle." };

  // Claim the link in one statement, so two people opening it at once cannot both get in.
  const [claimed] = await db
    .update(circleInvites)
    .set({ acceptedBy: userId })
    .where(and(eq(circleInvites.token, token), isNull(circleInvites.acceptedBy), gt(circleInvites.expiresAt, new Date())))
    .returning();
  if (!claimed) return gone;

  await db.delete(circleMembers).where(eq(circleMembers.userId, userId));
  await db.insert(circleMembers).values({ circleId: info.circle.id, userId }).onConflictDoNothing();
  if (claimed.personId) {
    // The guest the inviter meant becomes this user: no matching on names or email addresses.
    const [guest] = await db
      .update(people)
      .set({ linkedUserId: userId })
      .where(
        and(eq(people.id, claimed.personId), eq(people.ownerId, claimed.createdBy), eq(people.isSelf, false), isNull(people.linkedUserId)),
      )
      .returning();
    if (guest && !guest.email) {
      const [me] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
      if (me) await db.update(people).set({ email: me.email }).where(eq(people.id, guest.id));
    }
  }
  await linkCircle(info.circle.id);
  // Someone who joins through a friend skips first-run setup and lands on the gigs shared with them.
  await finishOnboarding(userId);
  return { ok: true, circleName: info.circle.name };
}

export async function linkCircle(circleId: string) {
  const db = await getDb();
  const members = await db
    .select({ user: users })
    .from(circleMembers)
    .innerJoin(users, eq(users.id, circleMembers.userId))
    .where(eq(circleMembers.circleId, circleId));
  for (const { user: owner } of members) {
    const book = await db.select().from(people).where(eq(people.ownerId, owner.id));
    for (const { user: mate } of members) {
      if (mate.id === owner.id) continue;
      const already = book.find((p) => p.linkedUserId === mate.id);
      if (already) continue;
      const byEmail = book.find((p) => p.email?.toLowerCase() === mate.email.toLowerCase() && !p.isSelf);
      if (byEmail) {
        await db.update(people).set({ linkedUserId: mate.id }).where(eq(people.id, byEmail.id));
      } else {
        await db.insert(people).values({ ownerId: owner.id, name: mate.name ?? mate.email, email: mate.email, linkedUserId: mate.id });
      }
    }
  }
}
