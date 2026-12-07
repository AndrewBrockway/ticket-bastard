import "server-only";
import { and, eq, inArray, like, ne } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { Extraction } from "./extract";
import { needsReview } from "./extract";
import type { Attachment } from "./gmail";
import { ticketLikeAttachments } from "./gmail";
import { canonicalProvider, eventKey, norm, titleMatch, titleSimilarity, venueKey } from "./text";
import { ensureSelfPerson } from "./users";
import { syncLedgerForBooking, syncLedgerForTicket } from "./ledger";
import type { ErrorKind } from "./scan-stats";

const { artists, venues, events, eventArtists, bookings, tickets, ticketFiles, allocations, resales, people } = schema;

/** Keep in step with VENUE_TBC in catalogue.ts, which hides this placeholder from public pages. */
const TBC = "Venue to be confirmed";

export type MessageMeta = { id: string; from: string; subject: string; attachments: Attachment[] };
export type Outcome = { outcome: string; bookingId?: string; detail?: string; errorKind?: ErrorKind };
type Booking = typeof bookings.$inferSelect;
type Match = { booking: Booking; event: typeof events.$inferSelect; venue: typeof venues.$inferSelect | null };

/**
 * Applies what an email says. `bookingId` forces it onto a booking the user picked
 * ("Attach to a booking"), bypassing automatic matching.
 */
export async function applyExtraction(
  userId: string,
  msg: MessageMeta,
  x: Extraction,
  opts: { bookingId?: string } = {},
): Promise<Outcome> {
  const db = await getDb();
  const target = opts.bookingId ? await loadMatch(db, userId, opts.bookingId) : undefined;
  if (opts.bookingId && !target) return { outcome: "error", detail: "That booking isn't yours to change" };

  if (target) {
    if (x.kind === "event_changed") return applyChange(db, userId, x, target);
    if (x.kind === "resale_listed" || x.kind === "resale_sold") return applyResale(db, userId, msg, x, target);
    // A purchase, transfer, or anything unreadable: treat it as more tickets or details for this booking.
    const merged = x.kind === "purchase" || x.kind === "transfer_received" ? await mergeInto(db, target, x, msg) : null;
    if (!merged) await attachTicketFiles(db, target.booking.id, msg);
    return { outcome: "attached", bookingId: target.booking.id, detail: `Attached to ${target.event.title}, ${target.event.eventDate}` };
  }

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

async function loadMatch(db: DB, userId: string, bookingId: string): Promise<Match | undefined> {
  const [row] = await db
    .select({ booking: bookings, event: events, venue: venues })
    .from(bookings)
    .innerJoin(events, eq(events.id, bookings.eventId))
    .leftJoin(venues, eq(venues.id, events.venueId))
    .where(and(eq(bookings.id, bookingId), eq(bookings.ownerId, userId)));
  return row;
}

/* ---------- Reference data ---------- */

/**
 * The venue row a ticket names, when its key isn't an exact hit, so a room isn't stored twice:
 * - the city written into the name ("Tramshed Cardiff" in Cardiff is Tramshed);
 * - no city on the ticket, and exactly one room of that name;
 * - a city on the ticket, and the only room of that name has none yet (the city is filled in).
 */
async function sameRoom(db: DB, name: string, city: string | null | undefined) {
  const room = norm(name);
  const town = norm(city);
  if (!room || room === norm(TBC)) return undefined;
  if (town && room.endsWith(` ${town}`)) {
    const [hit] = await db.select().from(venues).where(eq(venues.nameKey, venueKey(room.slice(0, -town.length - 1), city)));
    if (hit) return hit;
  }
  const named = await db.select().from(venues).where(like(venues.nameKey, `${room.replace(/[\\%_]/g, "\\$&")}|%`));
  if (!town) return named.length === 1 ? named[0] : undefined;
  if (named.length === 1 && named[0].nameKey === `${room}|`) {
    const [filled] = await db
      .update(venues)
      .set({ city: city ?? null, nameKey: venueKey(name, city) })
      .where(eq(venues.id, named[0].id))
      .returning();
    return filled;
  }
  return undefined;
}

async function upsertVenue(db: DB, ev: NonNullable<Extraction["event"]>) {
  const name = ev.venue_name?.trim() || TBC;
  const key = venueKey(name, ev.venue_city);
  const [exact] = await db.select().from(venues).where(eq(venues.nameKey, key));
  const found = exact ?? (await sameRoom(db, name, ev.venue_city));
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

/**
 * An event is identified by its date and title; the venue is an attribute.
 * Box offices often print their own address on e-tickets (Bristol Beacon's footer on a Strange Brew gig),
 * so the same show must not split into two events because two emails disagree about the venue.
 */
export async function upsertEvent(db: DB, ev: NonNullable<Extraction["event"]>, date: string) {
  const venue = await upsertVenue(db, ev);
  return findOrCreateEvent(db, venue, {
    title: ev.title,
    date,
    doorsTime: ev.doors_time ?? null,
    startTime: ev.start_time ?? null,
    artists: ev.artists ?? [],
  });
}

export type GigFacts = { title: string; date: string; doorsTime: string | null; startTime: string | null; artists: string[] };

/**
 * Finds the event for a gig at a known venue, or creates it. Tickets (through upsertEvent) and venue listings
 * both come through here, so a gig seen both ways is one event. Exact key first, then the same title on the
 * same night at any venue; an event with no real venue yet takes this one.
 * `anyVenue: false` skips that second step: a venue's own listing has already been matched more strictly
 * (matchListing), and must not attach to a same-titled gig at another room.
 */
export async function findOrCreateEvent(db: DB, venue: typeof venues.$inferSelect, gig: GigFacts, opts: { anyVenue?: boolean } = {}) {
  const key = eventKey(gig.date, venue.nameKey, gig.title);
  let [event] = await db.select().from(events).where(eq(events.eventKey, key));
  if (!event && opts.anyVenue !== false) {
    const sameNight = await db
      .select({ event: events, venue: venues })
      .from(events)
      .leftJoin(venues, eq(venues.id, events.venueId))
      .where(eq(events.eventDate, gig.date));
    const same = sameNight.find((r) => titleMatch(r.event.title, gig.title) === 1);
    if (same) {
      if ((!same.venue || same.venue.name === TBC) && venue.name !== TBC) {
        await db.update(events).set({ venueId: venue.id }).where(eq(events.id, same.event.id));
      }
      return same.event;
    }
  }
  if (!event) {
    [event] = await db
      .insert(events)
      .values({
        title: gig.title,
        venueId: venue.id,
        eventDate: gig.date,
        doorsTime: gig.doorsTime,
        startTime: gig.startTime,
        eventKey: key,
      })
      .onConflictDoNothing()
      .returning();
    event ??= (await db.select().from(events).where(eq(events.eventKey, key)))[0];
    let billing = 0;
    for (const name of gig.artists) {
      const a = await upsertArtist(db, name);
      await db.insert(eventArtists).values({ eventId: event.id, artistId: a.id, billing: billing++ }).onConflictDoNothing();
    }
  } else if ((!event.doorsTime && gig.doorsTime) || (!event.startTime && gig.startTime)) {
    await db
      .update(events)
      .set({ doorsTime: event.doorsTime ?? gig.doorsTime, startTime: event.startTime ?? gig.startTime })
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
      await attachTicketFiles(db, bought.booking.id, msg);
      return { outcome: "duplicate", bookingId: bought.booking.id, detail: "Tickets delivered for an existing purchase" };
    }
  }

  // A forwarded copy, a "your tickets are ready" email, or a self-emailed PDF: the same order, not a new one.
  const same = await findSameOrder(db, userId, provider, x);
  if (same) {
    await mergeInto(db, same, x, msg);
    return { outcome: "duplicate", bookingId: same.booking.id, detail: `More about ${same.event.title}, ${same.event.eventDate}, already recorded` };
  }

  const event = await upsertEvent(db, x.event, x.event.date);
  const quantity = x.quantity ?? 1;
  const dedupeKey = x.order_ref
    ? `${norm(provider)}|${refKey(x.order_ref)}`
    : `${event.eventKey}|${quantity}|${x.total_pence ?? ""}|${msg.id}`;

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
  await attachTicketFiles(db, booking.id, msg);
  return {
    outcome: x.kind === "purchase" ? "booking" : "transfer",
    bookingId: booking.id,
    detail: `${x.event.title}, ${x.event.date}, ${quantity} from ${provider}`,
  };
}

export const refKey = (r: string) => r.replace(/[^a-z0-9]/gi, "").toLowerCase();

/**
 * Finds an existing booking that this purchase email is really about.
 * - Same order reference: always the same order. Different references: always different orders.
 * - Otherwise, same night, same seller, and the same title (or nearly): the same order.
 *   Box offices send an order email then a "tickets are ready" email; people email PDFs to themselves.
 * - A title that only contains the other ("Simple Things" vs "Simple Things After Party") is used only when
 *   it is the sole booking that night and the email carries no order reference of its own.
 */
async function findSameOrder(db: DB, userId: string, provider: string, x: Extraction): Promise<Match | null> {
  const date = x.event?.date;
  if (!date || !x.event?.title) return null;
  const sameNight = await db
    .select({ booking: bookings, event: events, venue: venues })
    .from(bookings)
    .innerJoin(events, eq(events.id, bookings.eventId))
    .leftJoin(venues, eq(venues.id, events.venueId))
    .where(and(eq(bookings.ownerId, userId), eq(events.eventDate, date), ne(bookings.status, "refunded")));
  const kind = kindOf(x);
  const ref = x.order_ref ? refKey(x.order_ref) : null;

  const byRef = ref ? sameNight.find((r) => r.booking.orderRef && refKey(r.booking.orderRef) === ref) : undefined;
  if (byRef) return byRef;

  const sameSeller = (p: string) => p === provider || p === "Unknown" || provider === "Unknown";
  const candidates = sameNight
    .filter((r) => r.booking.kind === kind && sameSeller(r.booking.provider))
    // Two different order numbers are two different orders, however alike the titles.
    .filter((r) => !(ref && r.booking.orderRef && refKey(r.booking.orderRef) !== ref))
    .map((r) => ({ r, score: titleMatch(r.event.title, x.event!.title) }))
    .filter(({ score }) => score >= 0.6)
    .sort((a, b) => b.score - a.score);
  if (!candidates.length) return null;

  const strong = candidates.filter((c) => c.score >= 0.9);
  if (strong.length) {
    if (strong.length === 1) return strong[0].r;
    // Several orders for the same show: prefer the one with the same number of tickets.
    const qty = x.uncertain_fields.includes("quantity") ? null : x.quantity;
    return (qty && strong.find((c) => c.r.booking.quantity === qty)?.r) || strong[0].r;
  }
  return !ref && sameNight.length === 1 ? candidates[0].r : null;
}

/** Folds a second email about an order into the booking: files, missing details, and a firmer ticket count. */
async function mergeInto(db: DB, m: Match, x: Extraction, msg: MessageMeta): Promise<true> {
  await attachTicketFiles(db, m.booking.id, msg);
  const b = m.booking;
  const patch: Partial<Booking> = {};
  if (!b.orderRef && x.order_ref) patch.orderRef = x.order_ref;
  if (b.pricePerTicketPence == null && x.price_per_ticket_pence != null) patch.pricePerTicketPence = x.price_per_ticket_pence;
  if (b.faceValuePerTicketPence == null && x.face_value_per_ticket_pence != null) patch.faceValuePerTicketPence = x.face_value_per_ticket_pence;
  if (b.orderFeesPence == null && x.order_fees_pence != null) patch.orderFeesPence = x.order_fees_pence;
  if (b.totalPence == null && x.total_pence != null) patch.totalPence = x.total_pence;
  if (!b.ticketType && x.ticket_type) patch.ticketType = x.ticket_type;
  if (!b.manageUrl && x.manage_url) patch.manageUrl = x.manage_url;

  // The booking came from a weak email (no order number). An order confirmation knows better: venue and count.
  const stronger = !b.orderRef && !!x.order_ref;
  const uncertain = new Set((b.uncertainFields ?? "").split(",").filter(Boolean));
  const qty = x.uncertain_fields.includes("quantity") ? null : x.quantity;
  if (qty && qty > b.quantity && (stronger || uncertain.has("quantity"))) {
    const have = await db.select({ id: tickets.id }).from(tickets).where(eq(tickets.bookingId, b.id));
    await db.insert(tickets).values(Array.from({ length: qty - have.length }, (_, i) => ({ bookingId: b.id, idx: have.length + i })));
    patch.quantity = qty;
    uncertain.delete("quantity");
  }
  if (stronger && x.event?.date && x.event.venue_name && x.event.venue_name !== m.venue?.name) {
    const moved = await upsertEvent(db, x.event, x.event.date);
    if (moved.id !== b.eventId) patch.eventId = moved.id;
    else if (m.venue?.name !== x.event.venue_name) {
      const v = await upsertVenue(db, x.event);
      await db.update(events).set({ venueId: v.id }).where(eq(events.id, moved.id));
    }
  }
  if (stronger && x.confidence >= 0.75 && !needsReview(x)) {
    patch.needsReview = false;
    uncertain.clear();
  }
  patch.uncertainFields = [...uncertain].join(",") || null;
  await db.update(bookings).set(patch).where(eq(bookings.id, b.id));
  if (patch.quantity || patch.totalPence != null) await syncLedgerForBooking(b.id);
  return true;
}

/** Marketplaces whose tickets usually arrive later as a transfer from the original seller. */
const RESELLERS = new Set(["viagogo", "StubHub", "Twickets", "Tixel", "TicketSwap"]);

const kindOf = (x: Extraction) => (x.kind === "transfer_received" ? "transfer_in" : "purchase");

export async function attachTicketFiles(db: DB, bookingId: string, msg: MessageMeta) {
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
 * Finds the booking a resale, change or transfer email refers to. In order of trust:
 * 1. the same order reference;
 * 2. the same date and the closest title (exact beats "one contains the other");
 * 3. the same date and a similar venue (resellers often bill by tour name, e.g. Tixel);
 * 4. the only booking on that date.
 * A tie between two bookings returns nothing: the email shows under "couldn't place" for the user to attach,
 * which is better than filing a festival resale against the after party.
 */
export async function findBooking(db: DB, userId: string, x: Extraction, opts: { kinds?: string[] } = {}): Promise<Match | null> {
  const rows = (
    await db
      .select({ booking: bookings, event: events, venue: venues })
      .from(bookings)
      .innerJoin(events, eq(events.id, bookings.eventId))
      .leftJoin(venues, eq(venues.id, events.venueId))
      .where(and(eq(bookings.ownerId, userId), ne(bookings.status, "refunded")))
  ).filter((r) => !opts.kinds || opts.kinds.includes(r.booking.kind));
  if (x.order_ref) {
    const ref = refKey(x.order_ref);
    const byRef = rows.find((r) => r.booking.orderRef && refKey(r.booking.orderRef) === ref);
    if (byRef) return byRef;
  }
  if (!x.event?.title) return null;
  const date = x.event.date;
  const sameDay = date ? rows.filter((r) => r.event.eventDate === date) : rows;
  const scored = sameDay
    .map((r) => {
      const t = titleMatch(r.event.title, x.event!.title);
      const v = r.venue && x.event!.venue_name ? titleSimilarity(r.venue.name, x.event!.venue_name) : 0;
      return { r, score: Math.max(t, date && v >= 0.5 ? 0.55 : 0) };
    })
    .filter(({ score }) => score >= 0.5)
    .sort((a, b) => b.score - a.score);
  if (scored[0]) {
    const tie = scored[1] && scored[1].score === scored[0].score && scored[1].r.event.id !== scored[0].r.event.id;
    return tie ? null : scored[0].r;
  }
  // A single gig on that exact date is almost certainly the one.
  if (date && sameDay.length === 1) return sameDay[0];
  return null;
}

async function applyChange(db: DB, userId: string, x: Extraction, forced?: Match): Promise<Outcome> {
  const hit = forced ?? (await findBooking(db, userId, x));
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

async function applyResale(db: DB, userId: string, msg: MessageMeta, x: Extraction, forced?: Match): Promise<Outcome> {
  const hit = forced ?? (await findBooking(db, userId, x));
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
