import "server-only";
import { and, eq, exists, gte, inArray, or, sql, type SQL } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import { sellerName } from "./text";

const { events, venues, artists, eventArtists, bookings, attendances, claims, eventSources, listingSources } = schema;

/**
 * The public catalogue: gig, venue and artist pages built from what ticket capture already recorded.
 *
 * The line between public and private:
 * - Public: the gig's title, date, doors, venue and artists, and how many fans chose to say they were there.
 * - Never public: who bought, who holds a ticket, prices, order references, or who pressed "I was there".
 * - A gig is listed while at least one booking for it is shared, or while a venue that agreed to be listed lists it
 *   (What's on). Hide every booking of a gig no venue lists and the page goes.
 * - Venue and artist pages show "verified" and the profile their managers wrote, never who the managers are.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID.test(s);

export const VENUE_TBC = "Venue to be confirmed";

const listed = (db: DB) =>
  or(
    exists(
      db
        .select({ one: sql`1` })
        .from(bookings)
        .where(and(eq(bookings.eventId, events.id), eq(bookings.shared, true))),
    ),
    exists(
      db
        .select({ one: sql`1` })
        .from(eventSources)
        .innerJoin(listingSources, eq(listingSources.id, eventSources.sourceId))
        .where(and(eq(eventSources.eventId, events.id), eq(listingSources.enabled, true), sql`${listingSources.permissionAt} is not null`)),
    ),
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
  const [row] = await db
    .select({ event: events, area: venues.area })
    .from(events)
    .leftJoin(venues, eq(venues.id, events.venueId))
    .where(eq(events.id, id));
  // Ticket links from venues that agreed to be listed, each seller once, alphabetically: no seller is placed first.
  const listings = await db
    .select({ ticketUrl: eventSources.ticketUrl, venue: venues.name, lastSuccessAt: listingSources.lastSuccessAt, kind: listingSources.kind })
    .from(eventSources)
    .innerJoin(listingSources, eq(listingSources.id, eventSources.sourceId))
    .innerJoin(venues, eq(venues.id, listingSources.venueId))
    .where(and(eq(eventSources.eventId, id), eq(listingSources.enabled, true), sql`${listingSources.permissionAt} is not null`));
  const sellers = new Map<string, string>();
  for (const l of listings) if (l.ticketUrl) sellers.set(sellerName(l.ticketUrl, l.venue), l.ticketUrl);
  const read = listings.filter((l) => l.kind !== "manual").sort((a, b) => (b.lastSuccessAt?.getTime() ?? 0) - (a.lastSuccessAt?.getTime() ?? 0))[0];
  return {
    gig,
    artists: lineUp,
    mine,
    status: (row.event.status === "cancelled" || row.event.status === "postponed" ? row.event.status : "scheduled") as "scheduled" | "cancelled" | "postponed",
    soldOut: row.event.soldOut,
    movedFrom: row.event.movedFrom,
    unconfirmed: !!row.event.unconfirmedSince,
    startTime: row.event.startTime,
    area: row.area,
    sellers: [...sellers].map(([name, url]) => ({ name, url })).sort((a, b) => a.name.localeCompare(b.name)),
    /** Whose listings this gig came from, and when they were last read. Null for a gig known only from tickets. */
    source: read ? { venue: read.venue, lastReadAt: read.lastSuccessAt } : null,
  };
}

/** True when an admin has approved at least one claim on this page. */
async function isVerified(db: DB, kind: "venue" | "artist", id: string): Promise<boolean> {
  const rows = await db
    .select({ id: claims.id })
    .from(claims)
    .where(and(kind === "venue" ? eq(claims.venueId, id) : eq(claims.artistId, id), eq(claims.status, "approved")))
    .limit(1);
  return rows.length > 0;
}

export async function venuePage(id: string) {
  if (!isUuid(id)) return null;
  const db = await getDb();
  const [venue] = await db.select().from(venues).where(eq(venues.id, id));
  if (!venue || venue.name === VENUE_TBC) return null;
  // Upcoming gigs and the last year's: a venue whose listings we read would otherwise list every gig it ever had.
  const since = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  // A venue whose gigs are all older keeps its page and shows them.
  const recent = await gigSummaries(db, and(eq(events.venueId, id), gte(events.eventDate, since)));
  const gigs = recent.length ? recent : await gigSummaries(db, eq(events.venueId, id));
  // A venue What's on covers, or one with a verified manager, has its page before it has gigs, so it can be claimed and add them.
  const verified = await isVerified(db, "venue", id);
  if (!gigs.length && !venue.area && !verified) return null;
  const played = distinct(await artistsFor(db, gigs.map((g) => g.id))).sort((a, b) => a.name.localeCompare(b.name));
  return {
    venue: {
      id: venue.id,
      name: venue.name,
      city: venue.city,
      postcode: venue.postcode,
      bio: venue.bio,
      websiteUrl: venue.websiteUrl,
      capacity: venue.capacity,
      verified,
    },
    /** The What's on area it's listed in, if any. */
    area: venue.area,
    gigs,
    artists: played,
  };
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
  return {
    artist: { id: artist.id, name: artist.name, bio: artist.bio, websiteUrl: artist.websiteUrl, verified: await isVerified(db, "artist", id) },
    gigs,
  };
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
