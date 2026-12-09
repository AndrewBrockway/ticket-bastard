"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { clearSession, createSession, currentUser, requireUser, revokeSessions } from "@/lib/session";
import { requestDeletion, restoreAccount } from "@/lib/account-deletion";
import { bookingFor, circleMateIds } from "@/lib/queries";
import { markPaid, shareOfOrder, syncLedgerForBooking, syncLedgerForTicket } from "@/lib/ledger";
import { ensureSelfPerson } from "@/lib/users";
import { findOrCreatePerson, upsertEvent } from "@/lib/persist";
import { upsertCalendarEvent } from "@/lib/calendar";
import { acceptInvite, createInvite, myCircle } from "@/lib/circle";
import { finishOnboarding } from "@/lib/onboarding";
import { ReauthRequired } from "@/lib/google";
import { setAttendance } from "@/lib/catalogue";
import { setPraise } from "@/lib/been";
import { decideClaim, isKind, requestClaim, updateProfile } from "@/lib/claims";

const { tickets, allocations, people, bookings, households, ledgerEntries, resales } = schema;

export type ActionResult = { ok: boolean; message?: string; link?: string };

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const poundsToPence = (v: string) => {
  const n = Number(v.replace(/[£,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

async function ownedBooking(bookingId: string) {
  const user = await requireUser();
  const view = await bookingFor(user.id, bookingId);
  if (!view || !view.isOwner) throw new Error("Only the person who bought these tickets can change them.");
  return { user, view };
}

async function ticketContext(ticketId: string) {
  const db = await getDb();
  const [t] = await db.select().from(tickets).where(eq(tickets.id, ticketId));
  if (!t) throw new Error("Ticket not found");
  return t;
}

function refresh(bookingId?: string) {
  revalidatePath("/dashboard");
  revalidatePath("/todo");
  revalidatePath("/money");
  revalidatePath("/people");
  if (bookingId) revalidatePath(`/bookings/${bookingId}`);
}

/* ---------- Allocation ---------- */

export async function allocateTicket(form: FormData): Promise<ActionResult> {
  const ticketId = s(form, "ticketId");
  const personId = s(form, "personId");
  const t = await ticketContext(ticketId);
  const { user } = await ownedBooking(t.bookingId);
  const db = await getDb();
  if (!personId) {
    await db.delete(allocations).where(eq(allocations.ticketId, ticketId));
  } else {
    const [p] = await db.select().from(people).where(and(eq(people.id, personId), eq(people.ownerId, user.id)));
    if (!p) return { ok: false, message: "Pick someone from your people list." };
    await db
      .insert(allocations)
      .values({ ticketId, personId, status: "going" })
      .onConflictDoUpdate({ target: allocations.ticketId, set: { personId, status: "going" } });
    if (t.status === "spare") await db.update(tickets).set({ status: "held" }).where(eq(tickets.id, ticketId));
  }
  const r = await syncLedgerForTicket(ticketId);
  refresh(t.bookingId);
  return r.warning ? { ok: false, message: r.warning } : { ok: true };
}

/** Owner, or the person holding the ticket, can say whether they are going. "not_going" frees the ticket to sell. */
export async function setGoing(form: FormData): Promise<ActionResult> {
  const ticketId = s(form, "ticketId");
  const status = s(form, "status");
  if (!["going", "not_going", "undecided"].includes(status)) return { ok: false };
  const user = await requireUser();
  const t = await ticketContext(ticketId);
  const view = await bookingFor(user.id, t.bookingId);
  const tv = view?.tickets.find((x) => x.id === ticketId);
  if (!view || !tv?.allocation || !(view.isOwner || tv.allocation.isMe)) return { ok: false, message: "Not your ticket." };
  const db = await getDb();
  await db.update(allocations).set({ status }).where(eq(allocations.ticketId, ticketId));
  if (status === "not_going") await db.update(tickets).set({ status: "spare" }).where(eq(tickets.id, ticketId));
  if (status === "going" && t.status === "spare") await db.update(tickets).set({ status: "held" }).where(eq(tickets.id, ticketId));
  await syncLedgerForTicket(ticketId);
  refresh(t.bookingId);
  return { ok: true };
}

export async function setTicketStatus(form: FormData): Promise<ActionResult> {
  const ticketId = s(form, "ticketId");
  const status = s(form, "status");
  if (!["held", "spare", "listed", "sold"].includes(status)) return { ok: false };
  const t = await ticketContext(ticketId);
  await ownedBooking(t.bookingId);
  const db = await getDb();
  await db.update(tickets).set({ status }).where(eq(tickets.id, ticketId));
  if (status === "sold") {
    await db.delete(allocations).where(eq(allocations.ticketId, ticketId));
    const proceeds = poundsToPence(s(form, "proceeds"));
    await db.insert(resales).values({ bookingId: t.bookingId, ticketId, channel: s(form, "channel") || "other", status: "sold", proceedsPence: proceeds });
  }
  if (status === "spare") {
    await db.update(allocations).set({ status: "not_going" }).where(eq(allocations.ticketId, ticketId));
  }
  await syncLedgerForTicket(ticketId);
  refresh(t.bookingId);
  return { ok: true };
}

/** A circle-mate takes a spare ticket at the buyer's price. */
export async function claimSpare(form: FormData): Promise<ActionResult> {
  const ticketId = s(form, "ticketId");
  const user = await requireUser();
  const t = await ticketContext(ticketId);
  const db = await getDb();
  // A spare is offered to the buyer's circle whether or not they shared the booking, so check the circle, not visibility.
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, t.bookingId));
  if (!booking || t.status !== "spare") return { ok: false, message: "That ticket has gone." };
  if (booking.ownerId === user.id) return { ok: false, message: "It's already yours." };
  const mates = await circleMateIds(user.id);
  if (!mates.includes(booking.ownerId)) return { ok: false, message: "Only people in the buyer's circle can claim it." };
  const [me] = await db
    .select()
    .from(people)
    .where(and(eq(people.ownerId, booking.ownerId), eq(people.linkedUserId, user.id)));
  const person = me ?? (await findOrCreatePerson(db, booking.ownerId, user.name ?? user.email, user.email));
  if (!person.linkedUserId) await db.update(people).set({ linkedUserId: user.id }).where(eq(people.id, person.id));
  await db
    .insert(allocations)
    .values({ ticketId, personId: person.id, status: "going" })
    .onConflictDoUpdate({ target: allocations.ticketId, set: { personId: person.id, status: "going" } });
  await db.update(tickets).set({ status: "held" }).where(eq(tickets.id, ticketId));
  await db.insert(resales).values({ bookingId: t.bookingId, ticketId, channel: "circle", status: "sold", proceedsPence: shareOfOrder(booking) });
  await syncLedgerForTicket(ticketId);
  refresh(t.bookingId);
  redirect(`/bookings/${t.bookingId}?claimed=1`);
}

/* ---------- Booking details ---------- */

export async function updateBooking(form: FormData): Promise<ActionResult> {
  const bookingId = s(form, "bookingId");
  const { view } = await ownedBooking(bookingId);
  const db = await getDb();
  const date = s(form, "date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, message: "Enter the date as a full date." };
  const title = s(form, "title") || view.event.title;
  const venueName = s(form, "venue") || view.venue?.name || "Venue to be confirmed";
  const city = s(form, "city") || view.venue?.city || null;
  const doors = s(form, "doors") || null;
  const event = await upsertEvent(
    db,
    { title, artists: [], venue_name: venueName, venue_city: city, doors_time: doors, venue_address: view.venue?.address, venue_postcode: view.venue?.postcode },
    date,
  );
  if (doors && event.doorsTime !== doors) await db.update(schema.events).set({ doorsTime: doors }).where(eq(schema.events.id, event.id));

  const quantity = Math.max(1, Math.min(20, Number(s(form, "quantity")) || view.booking.quantity));
  const current = view.tickets.length;
  if (quantity > current) {
    await db.insert(tickets).values(Array.from({ length: quantity - current }, (_, i) => ({ bookingId, idx: current + i })));
  } else if (quantity < current) {
    const removable = view.tickets.filter((t) => !t.allocation && !t.ledger).slice(-(current - quantity));
    if (removable.length < current - quantity) return { ok: false, message: "Unassign tickets before reducing the number." };
    await db.delete(tickets).where(inArray(tickets.id, removable.map((t) => t.id)));
  }

  await db
    .update(bookings)
    .set({
      eventId: event.id,
      quantity,
      provider: s(form, "provider") || view.booking.provider,
      orderRef: s(form, "orderRef") || view.booking.orderRef,
      totalPence: poundsToPence(s(form, "total")) ?? view.booking.totalPence,
      pricePerTicketPence: poundsToPence(s(form, "perTicket")) ?? view.booking.pricePerTicketPence,
      needsReview: false,
    })
    .where(eq(bookings.id, bookingId));
  await syncLedgerForBooking(bookingId);
  refresh(bookingId);
  return { ok: true, message: "Saved" };
}

export async function toggleShared(form: FormData): Promise<ActionResult> {
  const bookingId = s(form, "bookingId");
  const { view } = await ownedBooking(bookingId);
  const db = await getDb();
  // Circle only: the gig's public page never shows who booked it, so it is not part of this choice.
  await db.update(bookings).set({ sharedWithCircle: !view.booking.sharedWithCircle }).where(eq(bookings.id, bookingId));
  refresh(bookingId);
  return { ok: true };
}

export async function deleteBooking(form: FormData) {
  const bookingId = s(form, "bookingId");
  await ownedBooking(bookingId);
  const db = await getDb();
  await db.delete(bookings).where(eq(bookings.id, bookingId));
  refresh();
  redirect("/dashboard");
}

/** For tickets someone sent you: record what you owe them. */
export async function recordOwedToSender(form: FormData): Promise<ActionResult> {
  const bookingId = s(form, "bookingId");
  const { user, view } = await ownedBooking(bookingId);
  const amount = poundsToPence(s(form, "amount"));
  if (!amount) return { ok: false, message: "Enter an amount." };
  const db = await getDb();
  const sender = await findOrCreatePerson(db, user.id, s(form, "sender") || view.booking.transferFromName || "Sender");
  const self = await ensureSelfPerson(user.id);
  await db.insert(ledgerEntries).values({
    bookingId,
    creditorPersonId: sender.id,
    debtorPersonId: self.id,
    amountPence: amount,
    note: "Tickets sent to me",
  });
  refresh(bookingId);
  return { ok: true };
}

/* ---------- Money ---------- */

export async function settle(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const ids = s(form, "entryIds").split(",").filter(Boolean);
  await markPaid(user.id, ids, s(form, "paid") !== "false");
  refresh(s(form, "bookingId") || undefined);
  return { ok: true };
}

/* ---------- Calendar ---------- */

export async function sendInvites(form: FormData): Promise<ActionResult> {
  const bookingId = s(form, "bookingId");
  const { user, view } = await ownedBooking(bookingId);
  const db = await getDb();
  const personIds = view.tickets
    .filter((t) => t.allocation && t.allocation.status !== "not_going" && !t.allocation.isMe)
    .map((t) => t.allocation!.personId);
  const invitees = personIds.length ? await db.select().from(people).where(inArray(people.id, personIds)) : [];
  const emails = invitees.map((p) => p.email).filter(Boolean) as string[];
  const missing = invitees.filter((p) => !p.email).map((p) => p.name);
  try {
    const ev = await upsertCalendarEvent(user.id, view, emails);
    await db.update(bookings).set({ calendarEventId: ev.id }).where(eq(bookings.id, bookingId));
    refresh(bookingId);
    const who = emails.length ? `Invites sent to ${emails.length} ${emails.length === 1 ? "person" : "people"}.` : "Added to your calendar.";
    return {
      ok: true,
      message: missing.length ? `${who} No email for ${missing.join(", ")}; add one on the People page.` : who,
      link: ev.htmlLink,
    };
  } catch (e) {
    if (e instanceof ReauthRequired) {
      return {
        ok: false,
        message: user.googleRefreshTokenEnc
          ? "Reconnect Gmail from Mailboxes to use your calendar."
          : "Calendar invites need Google Calendar for now. Connect Gmail from Mailboxes to turn them on.",
      };
    }
    return { ok: false, message: e instanceof Error ? e.message : "Calendar update failed" };
  }
}

/* ---------- People ---------- */

export async function addPerson(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const name = s(form, "name");
  if (!name) return { ok: false, message: "Add a name." };
  const db = await getDb();
  await db.insert(people).values({ ownerId: user.id, name, email: s(form, "email").toLowerCase() || null, phone: s(form, "phone") || null });
  revalidatePath("/people");
  return { ok: true };
}

export async function updatePerson(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const db = await getDb();
  const id = s(form, "personId");
  const householdId = s(form, "householdId") || null;
  if (householdId) {
    const [h] = await db.select().from(households).where(and(eq(households.id, householdId), eq(households.ownerId, user.id)));
    if (!h) return { ok: false };
  }
  await db
    .update(people)
    .set({ name: s(form, "name") || undefined, email: s(form, "email").toLowerCase() || null, householdId })
    .where(and(eq(people.id, id), eq(people.ownerId, user.id)));
  revalidatePath("/people");
  revalidatePath("/money");
  return { ok: true };
}

export async function addHousehold(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const name = s(form, "name");
  if (!name) return { ok: false, message: "Name the household, e.g. John and Gemma." };
  const db = await getDb();
  await db.insert(households).values({ ownerId: user.id, name });
  revalidatePath("/people");
  return { ok: true };
}

/* ---------- Scan log ---------- */

const OUTCOME_TEXT: Record<string, string> = {
  booking: "Added as a new booking.",
  transfer: "Added as tickets sent to you.",
  resale: "Applied as a resale update.",
  change: "Applied as an event change.",
  duplicate: "Matched to a booking you already have.",
  ignored: "Still not a ticket email.",
  unmatched: "A resale or change, but no matching booking yet.",
  unreadable: "Couldn't find an event date in it.",
  error: "Failed again.",
  attached: "",
};

/** Re-reads one email with Claude, skipping the marketing filter. Useful after fixing a booking or when something was missed. */
export async function reReadEmail(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const id = s(form, "messageId");
  if (!/^[0-9a-f]{8,32}$/i.test(id)) return { ok: false, message: "That email reference isn't valid." };
  const { processMessage } = await import("@/lib/capture");
  const r = await processMessage(user.id, id, new Date(), true);
  if (r.outcome === "reauth") return { ok: false, message: "Reconnect Gmail from Mailboxes to read that email." };
  refresh(r.bookingId);
  revalidatePath("/scan-log");
  return { ok: r.outcome !== "error", message: `${OUTCOME_TEXT[r.outcome] ?? r.outcome}${r.detail ? ` ${r.detail}` : ""}` };
}

/* ---------- Fixing emails the app couldn't place ---------- */

async function ownLoggedEmail(userId: string, messageId: string) {
  if (!/^[0-9a-f]{8,32}$/i.test(messageId)) return null;
  const db = await getDb();
  const [row] = await db
    .select()
    .from(schema.processedMessages)
    .where(and(eq(schema.processedMessages.userId, userId), eq(schema.processedMessages.messageId, messageId)));
  return row ?? null;
}

export async function attachEmail(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const messageId = s(form, "messageId");
  const bookingId = s(form, "bookingId");
  if (!bookingId) return { ok: false, message: "Pick the gig this email belongs to." };
  if (!(await ownLoggedEmail(user.id, messageId))) return { ok: false, message: "That email isn't in your scan log." };
  const { attachEmailToBooking } = await import("@/lib/capture");
  const r = await attachEmailToBooking(user.id, messageId, bookingId);
  if (r.outcome === "reauth") return { ok: false, message: "Reconnect Gmail from Mailboxes to read that email." };
  refresh(bookingId);
  revalidatePath("/scan-log");
  return { ok: r.outcome !== "error", message: r.outcome === "error" ? r.detail : `Done. ${OUTCOME_TEXT[r.outcome] ?? ""} ${r.detail ?? ""}`.trim() };
}

export async function dismissEmail(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const messageId = s(form, "messageId");
  if (!(await ownLoggedEmail(user.id, messageId))) return { ok: false };
  const { recordOutcome } = await import("@/lib/capture");
  await recordOutcome(user.id, messageId, { outcome: "dismissed", detail: "Dismissed by you" });
  revalidatePath("/dashboard");
  revalidatePath("/todo");
  revalidatePath("/scan-log");
  return { ok: true, message: "Dismissed." };
}

export async function addManualBooking(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const title = s(form, "title");
  const date = s(form, "date");
  if (!title) return { ok: false, message: "Add the gig's name." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, message: "Add the date." };
  const quantity = Number(s(form, "quantity")) || 1;
  const messageId = s(form, "messageId");

  let source: import("@/lib/persist").MessageMeta | undefined;
  if (messageId) {
    if (!(await ownLoggedEmail(user.id, messageId))) return { ok: false, message: "That email isn't in your scan log." };
    const { getMessage } = await import("@/lib/mail");
    try {
      source = await getMessage(user.id, messageId);
    } catch {
      return { ok: false, message: "Couldn't fetch that email. If it came from Gmail, reconnect Gmail from Mailboxes and try again." };
    }
  }

  const { createManualBooking } = await import("@/lib/manual");
  const { booking, existed } = await createManualBooking(
    user.id,
    {
      title,
      date,
      doors: s(form, "doors") || null,
      venue: s(form, "venue") || null,
      city: s(form, "city") || null,
      quantity,
      totalPence: poundsToPence(s(form, "total")),
      provider: s(form, "provider") || null,
      orderRef: s(form, "orderRef") || null,
    },
    source,
  );
  if (messageId) {
    const { recordOutcome } = await import("@/lib/capture");
    await recordOutcome(user.id, messageId, { outcome: "manual", bookingId: booking.id, detail: `Added by you as ${title}, ${date}` });
  }
  refresh(booking.id);
  revalidatePath("/scan-log");
  redirect(`/bookings/${booking.id}?${existed ? "existed" : "added"}=1`);
}

/* ---------- First run ---------- */

/** "Skip for now" and "Done" on the welcome screen. */
export async function leaveWelcome() {
  const user = await requireUser();
  await finishOnboarding(user.id);
  redirect("/dashboard");
}

/** Called when the first scan finishes, so the welcome screen doesn't come back. */
export async function firstScanDone() {
  const user = await requireUser();
  await finishOnboarding(user.id);
}

/* ---------- Circle ---------- */

export async function makeInvite(): Promise<ActionResult> {
  const user = await requireUser();
  const c = await myCircle(user.id);
  if (!c) return { ok: false };
  const token = await createInvite(user.id, c.circle.id);
  return { ok: true, link: `/invite/${token}` };
}

/** A link for one guest in your address book. Accepting it makes that guest the friend's own account. */
export async function makePersonInvite(personId: string): Promise<ActionResult> {
  const user = await requireUser();
  const c = await myCircle(user.id);
  if (!c) return { ok: false };
  const token = await createInvite(user.id, c.circle.id, String(personId));
  if (!token) return { ok: false, message: "They have already joined." };
  return { ok: true, link: `/invite/${token}` };
}

export async function renameCircle(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const c = await myCircle(user.id);
  const name = s(form, "name");
  if (!c || !name) return { ok: false };
  const db = await getDb();
  await db.update(schema.circles).set({ name }).where(eq(schema.circles.id, c.circle.id));
  revalidatePath("/people");
  return { ok: true };
}

export async function joinCircle(form: FormData) {
  const user = await requireUser();
  const token = s(form, "token");
  const r = await acceptInvite(user.id, token, { leaveCurrent: s(form, "leave") === "1" });
  // "own" and "confirm" are explained by the invite page itself; only a dead link gets the expired message.
  if (!r.ok) redirect(r.reason === "gone" ? `/invite/${token}?error=1` : `/invite/${token}`);
  refresh();
  revalidatePath("/people");
  // Joining counts as set up: the gigs shared with them are the point, and their own mailbox is optional.
  redirect("/dashboard?joined=1");
}

/* ---------- Community ---------- */

/** "I was there" / "I'm going" on a public gig page. Opt-in, one row per fan per gig, count shown, names never. */
export async function toggleAttendance(form: FormData): Promise<ActionResult> {
  const eventId = s(form, "eventId");
  const user = await requireUser();
  const ok = await setAttendance(user.id, eventId, s(form, "on") === "1");
  if (!ok) return { ok: false, message: "That gig isn't listed." };
  revalidatePath(`/gigs/${eventId}`);
  revalidatePath("/been");
  return { ok: true };
}

/* ---------- Claimable venue and artist pages ---------- */

const pagePath = (kind: string, id: string) => `/${kind === "venue" ? "venues" : "artists"}/${id}`;

export async function submitClaim(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const kind = s(form, "kind");
  if (!isKind(kind)) return { ok: false, message: "That page isn't listed." };
  const r = await requestClaim(user.id, kind, s(form, "id"), s(form, "role"), s(form, "evidence"));
  revalidatePath("/claims");
  return r;
}

export async function decideClaimAction(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const r = await decideClaim(user, s(form, "claimId"), s(form, "decision") === "approve", s(form, "note"));
  revalidatePath("/claims");
  const kind = s(form, "kind");
  if (isKind(kind)) revalidatePath(pagePath(kind, s(form, "id")));
  return r;
}

export async function saveProfile(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const kind = s(form, "kind");
  const id = s(form, "id");
  if (!isKind(kind)) return { ok: false, message: "That page isn't listed." };
  const r = await updateProfile(user.id, kind, id, { bio: s(form, "bio"), websiteUrl: s(form, "websiteUrl"), capacity: s(form, "capacity") });
  revalidatePath("/claims");
  revalidatePath(pagePath(kind, id));
  return r;
}

/* ---------- Gmail ---------- */

/** Forgets the user's Gmail connection. Bookings already found stay; nothing more is read from that mailbox. */
export async function disconnectGmail(): Promise<ActionResult> {
  const user = await requireUser();
  const { disconnectGoogle } = await import("@/lib/google");
  await disconnectGoogle(user.id);
  revalidatePath("/dashboard");
  revalidatePath("/mailboxes");
  return { ok: true, message: "Gmail disconnected. We've deleted our access to it." };
}

/* ---------- Outlook ---------- */

/** Forgets the user's Outlook connection. Bookings already found stay; nothing more is read from that mailbox. */
export async function disconnectOutlook(): Promise<ActionResult> {
  const user = await requireUser();
  const { disconnectMicrosoft } = await import("@/lib/microsoft");
  await disconnectMicrosoft(user.id);
  revalidatePath("/dashboard");
  revalidatePath("/mailboxes");
  return { ok: true, message: "Outlook disconnected. We've deleted our access to it." };
}

/* ---------- Account ---------- */

/** "Sign out everywhere else": every other session stops working; this device gets a fresh cookie and stays in. */
export async function signOutEverywhereElse() {
  const user = await requireUser();
  await revokeSessions(user.id);
  await createSession(user.id);
  redirect("/account?signedout=1");
}

/** The confirmation step on /account/delete. The address has to be typed out, so it can't happen by a stray tap. */
export async function deleteMyAccount(form: FormData) {
  const user = await requireUser();
  if (s(form, "email").toLowerCase() !== user.email.toLowerCase()) redirect("/account/delete?error=email");
  await requestDeletion(user.id);
  await clearSession();
  redirect("/?deleted=1");
}

/** "Keep my account" on /restore, for someone who signed in during the grace period. */
export async function keepMyAccount() {
  const user = await currentUser();
  if (!user) redirect("/");
  if (user.deletionRequestedAt) await restoreAccount(user.id);
  redirect("/account?restored=1");
}

/* ---------- Been ---------- */

/** One tap on a "what was good" chip on the Been page. Private to the fan. */
export async function praiseGig(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const ok = await setPraise(user.id, s(form, "eventId"), s(form, "tag"), s(form, "on") === "1");
  if (!ok) return { ok: false, message: "That gig isn't on your list." };
  revalidatePath("/been");
  return { ok: true };
}

/** Give a ticket to someone who isn't in the buyer's people yet: a name is enough, and it's added as it's given. */
export async function giveTicketToNew(form: FormData): Promise<ActionResult> {
  const ticketId = s(form, "ticketId");
  const name = s(form, "name").slice(0, 80);
  if (!name) return { ok: false, message: "Type a name." };
  const t = await ticketContext(ticketId);
  const { user } = await ownedBooking(t.bookingId);
  const person = await findOrCreatePerson(await getDb(), user.id, name);
  return allocateTicket(fd({ ticketId, personId: person.id }));
}

function fd(o: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
}
