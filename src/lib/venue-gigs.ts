import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, gte, inArray, ne } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import { managerOf } from "./claims";
import { cleanTime, cleanUrl } from "./listing-clean";
import { londonToday, matchOnDate } from "./listings";
import { findOrCreateEvent } from "./persist";
import { eventKey, norm } from "./text";

const { listingSources, eventSources, events, venues, artists, eventArtists, eventEdits } = schema;

/**
 * A claimed venue's managers add, change and cancel the venue's own gigs (What's on step 5).
 * They go live at once: a person already checked the claim. Each change is kept in event_edits with who made it.
 * Only gigs added this way can be changed here; gigs read from the venue's website are changed on the website.
 */

export type VenueGigInput = { headliner: string; support: string; date: string; doors: string; ticketUrl: string };
export type VenueGigResult = { ok: true; eventId: string; message: string } | { ok: false; message: string };

const MAX_MONTHS = 18;

/** The venue's "manual" source: gigs its managers add. Never read by the importer, so never "Not confirmed". */
async function manualSource(db: DB, venueId: string) {
  const [found] = await db.select().from(listingSources).where(and(eq(listingSources.venueId, venueId), eq(listingSources.kind, "manual")));
  if (found) return found;
  const [made] = await db
    .insert(listingSources)
    .values({ venueId, kind: "manual", permissionAt: new Date(), permissionNote: "Agreed on their claimed page" })
    .onConflictDoNothing()
    .returning();
  return made ?? (await db.select().from(listingSources).where(and(eq(listingSources.venueId, venueId), eq(listingSources.kind, "manual"))))[0];
}

/** Checks what a manager typed. Returns the clean gig, or what to fix, in words they'd use. */
export function checkGig(input: VenueGigInput, today: string): { ok: true; gig: { title: string; artists: string[]; date: string; doors: string | null; ticketUrl: string | null } } | { ok: false; message: string } {
  const title = input.headliner.replace(/\s+/g, " ").trim();
  if (!title) return { ok: false, message: "Say who's on." };
  if (title.length > 200) return { ok: false, message: "That name is too long." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || Number.isNaN(Date.parse(input.date))) return { ok: false, message: "Pick a date." };
  const until = new Date(`${today}T12:00:00Z`);
  until.setUTCMonth(until.getUTCMonth() + MAX_MONTHS);
  if (input.date < today) return { ok: false, message: "That date has passed." };
  if (input.date > until.toISOString().slice(0, 10)) return { ok: false, message: "That's more than 18 months away." };
  const doors = input.doors.trim() ? cleanTime(input.doors) : null;
  if (input.doors.trim() && !doors) return { ok: false, message: "Doors needs a time, like 19:30." };
  const ticketUrl = input.ticketUrl.trim() ? cleanUrl(input.ticketUrl.trim()) : null;
  if (input.ticketUrl.trim() && !ticketUrl) return { ok: false, message: "The ticket link needs to be a web address." };
  const support = input.support.split(",").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 10);
  return { ok: true, gig: { title, artists: [title, ...support.filter((s) => norm(s) !== norm(title))], date: input.date, doors, ticketUrl } };
}

async function setArtists(db: DB, eventId: string, names: string[]) {
  await db.delete(eventArtists).where(eq(eventArtists.eventId, eventId));
  let billing = 0;
  for (const name of names) {
    const key = norm(name) || name.toLowerCase();
    const [a] = (await db.select().from(artists).where(eq(artists.nameKey, key))).concat(
      await db.insert(artists).values({ name, nameKey: key }).onConflictDoNothing().returning(),
    );
    await db.insert(eventArtists).values({ eventId, artistId: a.id, billing: billing++ }).onConflictDoNothing();
  }
}

/** A manager adds a gig at their venue. If we already know it (from a fan's ticket or the venue's website), it's the same gig. */
export async function addVenueGig(userId: string, venueId: string, input: VenueGigInput, now = new Date()): Promise<VenueGigResult> {
  if (!(await managerOf(userId, "venue", venueId))) return { ok: false, message: "Only this venue's managers can add its gigs." };
  const checked = checkGig(input, londonToday(now));
  if (!checked.ok) return checked;
  const { gig } = checked;
  const db = await getDb();
  const [venue] = await db.select().from(venues).where(eq(venues.id, venueId));
  if (!venue) return { ok: false, message: "That venue isn't listed." };

  const m = await matchOnDate(db, venue, gig);
  if (m.kind === "ambiguous") return { ok: false, message: "There's more than one gig by that name that night. Give it a different name." };
  const eventId =
    m.kind === "match"
      ? m.id
      : (await findOrCreateEvent(db, venue, { title: gig.title, date: gig.date, doorsTime: gig.doors, startTime: null, artists: gig.artists }, { anyVenue: false })).id;

  const source = await manualSource(db, venueId);
  await db
    .insert(eventSources)
    .values({ eventId, sourceId: source.id, externalId: `manual:${randomUUID()}`, listedTitle: gig.title, listedDate: gig.date, ticketUrl: gig.ticketUrl, status: "on_sale" });
  await db.update(events).set({ status: "scheduled", unconfirmedSince: null }).where(eq(events.id, eventId));
  await db.insert(eventEdits).values({
    eventId,
    venueId,
    userId,
    action: "added",
    changes: { title: [null, gig.title], date: [null, gig.date], doors: [null, gig.doors], artists: [null, gig.artists], ticketUrl: [null, gig.ticketUrl] },
  });
  return { ok: true, eventId, message: "Added. It's on What's on now." };
}

/** The manual listing of an event at a venue the user manages, or null: managers change only gigs added this way. */
async function ownListing(db: DB, userId: string, eventId: string) {
  const [row] = await db
    .select({ es: eventSources, source: listingSources, event: events, venue: venues })
    .from(eventSources)
    .innerJoin(listingSources, eq(listingSources.id, eventSources.sourceId))
    .innerJoin(events, eq(events.id, eventSources.eventId))
    .innerJoin(venues, eq(venues.id, listingSources.venueId))
    .where(and(eq(eventSources.eventId, eventId), eq(listingSources.kind, "manual")));
  if (!row || !(await managerOf(userId, "venue", row.venue.id))) return null;
  return row;
}

/** A manager corrects a gig they added. A new date moves the gig, and fans' bookings with it. */
export async function changeVenueGig(userId: string, eventId: string, input: VenueGigInput, now = new Date()): Promise<VenueGigResult> {
  const db = await getDb();
  const own = await ownListing(db, userId, eventId);
  if (!own) return { ok: false, message: "Only gigs your venue added here can be changed here." };
  const checked = checkGig(input, londonToday(now));
  if (!checked.ok) return checked;
  const { gig } = checked;
  const was = own.event;
  const before = (
    await db
      .select({ name: artists.name })
      .from(eventArtists)
      .innerJoin(artists, eq(artists.id, eventArtists.artistId))
      .where(eq(eventArtists.eventId, eventId))
      .orderBy(eventArtists.billing)
  ).map((a) => a.name);

  const key = eventKey(gig.date, own.venue.nameKey, gig.title);
  if (key !== was.eventKey) {
    const [clash] = await db.select({ id: events.id }).from(events).where(eq(events.eventKey, key));
    if (clash) return { ok: false, message: "There's already a gig by that name on that date here." };
  }
  await db
    .update(events)
    .set({
      title: gig.title,
      eventDate: gig.date,
      doorsTime: gig.doors,
      eventKey: key,
      ...(gig.date !== was.eventDate ? { movedFrom: was.eventDate } : {}),
    })
    .where(eq(events.id, eventId));
  await setArtists(db, eventId, gig.artists);
  await db.update(eventSources).set({ listedTitle: gig.title, listedDate: gig.date, ticketUrl: gig.ticketUrl, lastSeenAt: new Date() }).where(eq(eventSources.id, own.es.id));

  const changes: Record<string, [unknown, unknown]> = {};
  const diff = (field: string, a: unknown, b: unknown) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) changes[field] = [a, b];
  };
  diff("title", was.title, gig.title);
  diff("date", was.eventDate, gig.date);
  diff("doors", was.doorsTime, gig.doors);
  diff("artists", before, gig.artists);
  diff("ticketUrl", own.es.ticketUrl, gig.ticketUrl);
  if (Object.keys(changes).length) await db.insert(eventEdits).values({ eventId, venueId: own.venue.id, userId, action: "changed", changes });
  return { ok: true, eventId, message: "Saved." };
}

/**
 * A manager cancels a gig they added, or takes the cancellation back. A cancelled gig stays on its date, struck through,
 * so people who planned to go see what happened.
 */
export async function setVenueGigCancelled(userId: string, eventId: string, cancelled: boolean): Promise<VenueGigResult> {
  const db = await getDb();
  const own = await ownListing(db, userId, eventId);
  if (!own) return { ok: false, message: "Only gigs your venue added here can be cancelled here." };
  const from = own.event.status;
  const to = cancelled ? "cancelled" : "scheduled";
  if (from === to) return { ok: true, eventId, message: cancelled ? "Already cancelled." : "It's on." };
  await db.update(events).set({ status: to }).where(eq(events.id, eventId));
  await db.update(eventSources).set({ status: cancelled ? "cancelled" : "on_sale" }).where(eq(eventSources.id, own.es.id));
  await db.insert(eventEdits).values({ eventId, venueId: own.venue.id, userId, action: cancelled ? "cancelled" : "restored", changes: { status: [from, to] } });
  return { ok: true, eventId, message: cancelled ? `${own.event.title} cancelled.` : `${own.event.title} is back on.` };
}

export type ManagedGig = {
  id: string;
  title: string;
  date: string;
  doors: string | null;
  support: string[];
  cancelled: boolean;
  /** Added here by the venue's managers, so they can change it here. Otherwise it came from their website or a fan's ticket. */
  own: boolean;
  /** Read from the venue's own website. */
  fromSite: boolean;
  ticketUrl: string | null;
};

/**
 * The venue's gigs from today on, for its managers: every gig the public can see at the venue, cancelled ones included,
 * with the ones they added here marked. Call only after checking managerOf.
 */
export async function upcomingForManager(venueId: string, now = new Date()): Promise<ManagedGig[]> {
  const db = await getDb();
  const today = londonToday(now);
  const rows = await db
    .select({ id: events.id, title: events.title, date: events.eventDate, doors: events.doorsTime, status: events.status })
    .from(events)
    .where(and(eq(events.venueId, venueId), gte(events.eventDate, today)))
    .orderBy(asc(events.eventDate), asc(events.title));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const own = await db
    .select({ eventId: eventSources.eventId, ticketUrl: eventSources.ticketUrl })
    .from(eventSources)
    .innerJoin(listingSources, eq(listingSources.id, eventSources.sourceId))
    .where(and(eq(listingSources.venueId, venueId), eq(listingSources.kind, "manual"), inArray(eventSources.eventId, ids)));
  const ownBy = new Map(own.map((o) => [o.eventId, o.ticketUrl]));
  const site = new Set(
    (
      await db
        .select({ eventId: eventSources.eventId })
        .from(eventSources)
        .innerJoin(listingSources, eq(listingSources.id, eventSources.sourceId))
        .where(and(eq(listingSources.venueId, venueId), ne(listingSources.kind, "manual"), inArray(eventSources.eventId, ids)))
    ).map((r) => r.eventId),
  );
  const support = await db
    .select({ eventId: eventArtists.eventId, name: artists.name })
    .from(eventArtists)
    .innerJoin(artists, eq(artists.id, eventArtists.artistId))
    .where(and(inArray(eventArtists.eventId, ids), gt(eventArtists.billing, 0)))
    .orderBy(asc(eventArtists.billing));
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    date: r.date,
    doors: r.doors,
    support: support.filter((s) => s.eventId === r.id).map((s) => s.name),
    cancelled: r.status === "cancelled",
    own: ownBy.has(r.id),
    fromSite: site.has(r.id),
    ticketUrl: ownBy.get(r.id) ?? null,
  }));
}

/** Which of a venue's events its managers added here, so the page knows which ones they can change. */
export async function manualEventIds(venueId: string, eventIds: string[]): Promise<Set<string>> {
  if (!eventIds.length) return new Set();
  const db = await getDb();
  const rows = await db
    .select({ eventId: eventSources.eventId })
    .from(eventSources)
    .innerJoin(listingSources, eq(listingSources.id, eventSources.sourceId))
    .where(and(eq(listingSources.venueId, venueId), eq(listingSources.kind, "manual"), inArray(eventSources.eventId, eventIds)));
  return new Set(rows.map((r) => r.eventId));
}
