import "server-only";
import { and, eq, exists, inArray, sql, type SQL } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";

const { events, venues, artists, eventArtists, bookings, attendances } = schema;

/**
 * The public catalogue: gig, venue and artist pages built from what ticket capture already recorded.
 *
 * The line between public and private:
 * - Public: the gig's title, date, doors, venue and artists, and how many fans chose to say they were there.
 * - Never public: who bought, who holds a ticket, prices, order references, or who pressed "I was there".
 * - A gig is listed only while at least one booking for it is shared. Hide every booking and the page goes.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID.test(s);

export const VENUE_TBC = "Venue to be confirmed";

const listed = (db: DB) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(bookings)
      .where(and(eq(bookings.eventId, events.id), eq(bookings.shared, true))),
  );

export type GigSummary = {
  id: string;
  title: string;
  eventDate: string;
  doorsTime: string | null;
  venue: { id: string; name: string; city: string | null } | null;
  /** Fans who chose to say they were there (or are going). */
  count: number;
};

async function gigSummaries(db: DB, where: SQL | undefined): Promise<GigSummary[]> {
  const rows = await db
    .select({ event: events, venue: venues })
    .from(events)
    .leftJoin(venues, eq(venues.id, events.venueId))
    .where(and(listed(db), where));
  if (!rows.length) return [];
  const counts = await db
    .select({ eventId: attendances.eventId, n: sql<number>`count(*)::int` })
    .from(attendances)
    .where(inArray(attendances.eventId, rows.map((r) => r.event.id)))
    .groupBy(attendances.eventId);
  const byId = new Map(counts.map((c) => [c.eventId, c.n]));
  return rows
    .map(({ event, venue }) => ({
      id: event.id,
      title: event.title,
      eventDate: event.eventDate,
      doorsTime: event.doorsTime,
      venue: venue && venue.name !== VENUE_TBC ? { id: venue.id, name: venue.name, city: venue.city } : null,
      count: byId.get(event.id) ?? 0,
    }))
    .sort((a, b) => b.eventDate.localeCompare(a.eventDate));
}

export type ArtistRef = { id: string; name: string };

async function artistsFor(db: DB, eventIds: string[]): Promise<(ArtistRef & { eventId: string })[]> {
  if (!eventIds.length) return [];
  return db
    .select({ id: artists.id, name: artists.name, eventId: eventArtists.eventId })
    .from(eventArtists)
    .innerJoin(artists, eq(artists.id, eventArtists.artistId))
    .where(inArray(eventArtists.eventId, eventIds))
    .orderBy(eventArtists.billing, artists.name);
}

const distinct = (list: ArtistRef[]) => [...new Map(list.map((a) => [a.id, { id: a.id, name: a.name }])).values()];

export async function gigPage(id: string, userId: string | null) {
  if (!isUuid(id)) return null;
  const db = await getDb();
  const [gig] = await gigSummaries(db, eq(events.id, id));
  if (!gig) return null;
  const lineUp = distinct(await artistsFor(db, [id]));
  const mine = userId
    ? (await db.select().from(attendances).where(and(eq(attendances.eventId, id), eq(attendances.userId, userId)))).length > 0
    : false;
  return { gig, artists: lineUp, mine };
}

export async function venuePage(id: string) {
  if (!isUuid(id)) return null;
  const db = await getDb();
  const [venue] = await db.select().from(venues).where(eq(venues.id, id));
  if (!venue || venue.name === VENUE_TBC) return null;
  const gigs = await gigSummaries(db, eq(events.venueId, id));
  if (!gigs.length) return null;
  const played = distinct(await artistsFor(db, gigs.map((g) => g.id))).sort((a, b) => a.name.localeCompare(b.name));
  return { venue: { id: venue.id, name: venue.name, city: venue.city, postcode: venue.postcode }, gigs, artists: played };
}

export async function artistPage(id: string) {
  if (!isUuid(id)) return null;
  const db = await getDb();
  const [artist] = await db.select().from(artists).where(eq(artists.id, id));
  if (!artist) return null;
  const eventIds = (await db.select({ id: eventArtists.eventId }).from(eventArtists).where(eq(eventArtists.artistId, id))).map((r) => r.id);
  if (!eventIds.length) return null;
  const gigs = await gigSummaries(db, inArray(events.id, eventIds));
  if (!gigs.length) return null;
  return { artist: { id: artist.id, name: artist.name }, gigs };
}

/** Marks or clears the fan's own attendance. Returns false when the gig is not in the public catalogue. */
export async function setAttendance(userId: string, eventId: string, on: boolean): Promise<boolean> {
  if (!isUuid(eventId)) return false;
  const db = await getDb();
  const [gig] = await gigSummaries(db, eq(events.id, eventId));
  if (!gig) return false;
  if (on) await db.insert(attendances).values({ userId, eventId }).onConflictDoNothing();
  else await db.delete(attendances).where(and(eq(attendances.userId, userId), eq(attendances.eventId, eventId)));
  return true;
}
