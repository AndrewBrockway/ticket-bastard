import "server-only";
import { and, asc, eq, inArray, isNotNull, lte, ne } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import { BRAND } from "./brand";
import { env } from "./env";
import { disconnectGoogle } from "./google";
import { balancesFor, shareOfOrder } from "./ledger";
import { sendMail } from "./mailer";
import { disconnectMicrosoft } from "./microsoft";
import { revokeSessions } from "./session-token";

const { users, people, circles, circleMembers, bookings, tickets, allocations, ledgerEntries, attendances, inboundMessages, loginTokens } =
  schema;

/**
 * Deleting an account. The rule: everything that is yours goes, nothing that is your friends' does.
 *
 * 1. requestDeletion: mailboxes disconnected, forwarded email and "I was there" marks removed, signed out everywhere.
 *    The account then waits for GRACE_DAYS, during which signing in offers to keep it (restoreAccount).
 * 2. purgeDueAccounts, from the daily cron: friends are handed the tickets they hold in the leaver's bookings,
 *    owned circles pass to another member, and the user row is deleted, which cascades to everything else.
 */
export const GRACE_DAYS = 14;

export const purgeDate = (requestedAt: Date) => new Date(requestedAt.getTime() + GRACE_DAYS * 86_400_000);

const longDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });

/** Tickets in this user's bookings that are held by a friend with their own account, and what was charged for them. */
async function heldByFriends(db: DB, userId: string) {
  return db
    .select({ booking: bookings, ticket: tickets, allocation: allocations, friendId: people.linkedUserId, personId: people.id })
    .from(allocations)
    .innerJoin(tickets, eq(tickets.id, allocations.ticketId))
    .innerJoin(bookings, eq(bookings.id, tickets.bookingId))
    .innerJoin(people, eq(people.id, allocations.personId))
    .where(
      and(
        eq(bookings.ownerId, userId),
        isNotNull(people.linkedUserId),
        ne(people.linkedUserId, userId),
        ne(allocations.status, "not_going"),
        ne(tickets.status, "sold"),
      ),
    )
    .orderBy(asc(tickets.idx));
}

/** Who an owned circle would pass to: its longest-standing other member. Null means the circle is only the owner. */
async function circleHeirs(db: DB, userId: string) {
  const owned = await db.select().from(circles).where(eq(circles.ownerId, userId));
  const out: { circle: typeof circles.$inferSelect; heir: { id: string; name: string } | null }[] = [];
  for (const circle of owned) {
    const [next] = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(circleMembers)
      .innerJoin(users, eq(users.id, circleMembers.userId))
      // Someone who has also asked to leave still counts: they may change their mind, and if they don't, it passes on again.
      .where(and(eq(circleMembers.circleId, circle.id), ne(circleMembers.userId, userId)))
      .orderBy(asc(circleMembers.joinedAt))
      .limit(1);
    out.push({ circle, heir: next ? { id: next.id, name: next.name ?? next.email.split("@")[0] } : null });
  }
  return out;
}

export type DeletionImpact = {
  /** Friends with accounts who hold tickets in this user's bookings, and how many tickets. */
  friendsHolding: number;
  ticketsHeld: number;
  /** Unsettled money, by person. Positive: they owe the user. */
  balances: { name: string; netPence: number }[];
  circles: { name: string; heir: string | null }[];
  mailboxes: number;
};

/** What the confirmation screen has to be honest about before the user commits. */
export async function deletionImpact(userId: string): Promise<DeletionImpact> {
  const db = await getDb();
  const held = await heldByFriends(db, userId);
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  return {
    friendsHolding: new Set(held.map((h) => h.friendId)).size,
    ticketsHeld: held.length,
    balances: (await balancesFor(userId)).filter((b) => b.netPence !== 0).map((b) => ({ name: b.party.name, netPence: b.netPence })),
    circles: (await circleHeirs(db, userId)).map((c) => ({ name: c.circle.name, heir: c.heir?.name ?? null })),
    mailboxes: (u?.googleRefreshTokenEnc ? 1 : 0) + (u?.microsoftRefreshTokenEnc ? 1 : 0),
  };
}

/**
 * Step one. Everything that reads the user's email or shows them in public stops now; the rest waits out the grace period
 * so friends lose nothing if the user changes their mind. Returns the date the account will be purged.
 */
export async function requestDeletion(userId: string): Promise<Date | null> {
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) return null;
  const requestedAt = user.deletionRequestedAt ?? new Date();

  await disconnectGoogle(userId);
  await disconnectMicrosoft(userId);
  await db.update(users).set({ inboundAlias: null, deletionRequestedAt: requestedAt }).where(eq(users.id, userId));
  // Forwarded emails are the only raw email text we hold; their attachments cascade.
  await db.delete(inboundMessages).where(eq(inboundMessages.userId, userId));
  await db.delete(attendances).where(eq(attendances.userId, userId));
  await revokeSessions(userId);

  const on = longDate(purgeDate(requestedAt));
  try {
    await sendMail({
      to: user.email,
      subject: `Your ${BRAND} account will be deleted on ${on}`,
      text: `You asked us to delete your ${BRAND} account. We've signed you out everywhere and disconnected your mailboxes.\n\nYour account and everything in it will be deleted on ${on}. To keep it, sign in before then: ${env.appUrl()}\n\nIf this wasn't you, sign in and choose "Keep my account", then use "Sign out everywhere else" on the Account page.`,
      html: `<p>You asked us to delete your ${BRAND} account. We've signed you out everywhere and disconnected your mailboxes.</p><p>Your account and everything in it will be deleted on <strong>${on}</strong>. To keep it, <a href="${env.appUrl()}">sign in</a> before then.</p><p style="color:#666">If this wasn't you, sign in and choose "Keep my account", then use "Sign out everywhere else" on the Account page.</p>`,
    });
  } catch {
    // The deletion stands whether or not the notice could be sent, but the notice is how an owner finds out, so say it failed.
    console.error(`Deletion notice could not be sent for ${userId}`);
  }
  return purgeDate(requestedAt);
}

/** "Keep my account", any time before the purge. Mailboxes and "I was there" marks don't come back by themselves. */
export async function restoreAccount(userId: string) {
  const db = await getDb();
  await db.update(users).set({ deletionRequestedAt: null }).where(eq(users.id, userId));
}

/** Step two, from the daily cron: purge every account whose grace period has run out. */
export async function purgeDueAccounts(now = new Date()): Promise<{ purged: number; failed: number }> {
  const db = await getDb();
  const cutoff = new Date(now.getTime() - GRACE_DAYS * 86_400_000);
  const due = await db.select({ id: users.id }).from(users).where(lte(users.deletionRequestedAt, cutoff));
  const result = { purged: 0, failed: 0 };
  for (const u of due) {
    try {
      await purgeAccount(u.id, cutoff);
      result.purged++;
    } catch (e) {
      // Left in place for tomorrow's run. Nothing is half-done: the purge is one transaction.
      // Only the id and the database's error code are logged: a driver's error message can quote names and email addresses.
      result.failed++;
      const code = (e as { cause?: { code?: unknown } })?.cause?.code;
      console.error(`Account purge failed for ${u.id}${typeof code === "string" ? ` (${code})` : ""}`);
    }
  }
  return result;
}

/** Purges one account in a single transaction, or throws and changes nothing if it was kept in the meantime. */
export async function purgeAccount(userId: string, cutoff: Date) {
  const db = await getDb();
  await db.transaction((tx) => purge(tx as unknown as DB, userId, cutoff));
}

/**
 * Runs inside one transaction, and only through the `db` it is given: the embedded local database has a single
 * connection, so a helper that fetched its own would wait on this transaction for ever.
 */
async function purge(db: DB, userId: string, cutoff: Date) {
  const [leaver] = await db.select().from(users).where(eq(users.id, userId));
  if (!leaver) throw new Error("No such account");
  const leaverName = leaver.name ?? "A friend";

  // 1. Friends keep the tickets they hold in the leaver's bookings, as tickets that were sent to them.
  const held = await heldByFriends(db, userId);
  const groups = new Map<string, typeof held>();
  for (const h of held) {
    const key = `${h.booking.id}:${h.friendId}`;
    groups.set(key, [...(groups.get(key) ?? []), h]);
  }
  for (const rows of groups.values()) {
    const { booking } = rows[0];
    const friendId = rows[0].friendId!;
    // The leaver may know this friend under more than one contact.
    const personIds = [...new Set(rows.map((r) => r.personId))];
    const [friend] = await db.select().from(users).where(eq(users.id, friendId));
    // A friend who has also asked to leave still gets their copy: they may change their mind, and if they don't it goes with them.
    if (!friend) continue;

    const [copy] = await db
      .insert(bookings)
      .values({
        ownerId: friendId,
        eventId: booking.eventId,
        kind: "transfer_in",
        provider: booking.provider,
        dedupeKey: `handover:${booking.id}`,
        quantity: rows.length,
        ticketType: booking.ticketType,
        pricePerTicketPence: shareOfOrder(booking),
        faceValuePerTicketPence: booking.faceValuePerTicketPence,
        currency: booking.currency,
        status: booking.status,
        statusNote: booking.statusNote,
        transferFromName: leaverName,
      })
      .onConflictDoNothing()
      .returning();
    if (!copy) continue;

    let [self] = await db.select().from(people).where(and(eq(people.ownerId, friendId), eq(people.isSelf, true)));
    if (!self) {
      [self] = await db
        .insert(people)
        .values({ ownerId: friendId, name: friend.name ?? "Me", email: friend.email, isSelf: true, linkedUserId: friendId })
        .returning();
    }
    for (const [i, row] of rows.entries()) {
      const [t] = await db.insert(tickets).values({ bookingId: copy.id, idx: i, label: row.ticket.label }).returning();
      await db.insert(allocations).values({ ticketId: t.id, personId: self.id, status: row.allocation.status });
    }

    // What the friend owed (or had paid) for those tickets, and anything else recorded against them on this booking.
    const owed = (await db.select().from(ledgerEntries).where(and(eq(ledgerEntries.bookingId, booking.id), inArray(ledgerEntries.debtorPersonId, personIds)))).filter(
      (e) => e.ticketId === null || rows.some((r) => r.ticket.id === e.ticketId),
    );
    if (owed.length) {
      // The leaver, as the friend knows them: the contact already linked to them, or a name-only guest.
      let [them] = await db.select().from(people).where(and(eq(people.ownerId, friendId), eq(people.linkedUserId, userId)));
      if (!them) [them] = await db.insert(people).values({ ownerId: friendId, name: leaverName }).returning();
      for (const e of owed) {
        // No ticketId: the ledger sync owns ticket-linked entries and would remove one from a ticket that was sent to you.
        await db.insert(ledgerEntries).values({
          bookingId: copy.id,
          creditorPersonId: them.id,
          debtorPersonId: self.id,
          amountPence: e.amountPence,
          note: e.note ?? `Tickets from ${leaverName}`,
          paidAt: e.paidAt,
        });
      }
    }
  }

  // 2. A circle the leaver owns passes to its longest-standing other member. A circle of one goes with them.
  for (const { circle, heir } of await circleHeirs(db, userId)) {
    if (heir) await db.update(circles).set({ ownerId: heir.id }).where(eq(circles.id, circle.id));
  }

  // 3. In friends' address books the leaver stays as a name, so their own bookings and balances still add up, but without the email address.
  const linked = await db.select({ id: people.id }).from(people).where(and(eq(people.linkedUserId, userId), ne(people.ownerId, userId)));
  if (linked.length) {
    await db
      .update(people)
      .set({ email: null })
      .where(
        inArray(
          people.id,
          linked.map((p) => p.id),
        ),
      );
  }

  // 4. Sign-in links are keyed by email address, not user, so nothing would cascade to them.
  await db.delete(loginTokens).where(eq(loginTokens.email, leaver.email));

  // 5. The row itself. Bookings, tickets, the address book, claims, memberships and scan history cascade from it.
  // Only if it is still due: someone who pressed "Keep my account" while this ran keeps it, and everything above is rolled back.
  const gone = await db
    .delete(users)
    .where(and(eq(users.id, userId), lte(users.deletionRequestedAt, cutoff)))
    .returning({ id: users.id });
  if (!gone.length) throw new Error("Account is no longer due for deletion");
}
