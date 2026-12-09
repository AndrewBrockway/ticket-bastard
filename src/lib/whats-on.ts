import "server-only";
import { and, asc, eq, gte, inArray, isNotNull, lte, ne, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { circleMateIds } from "./queries";
import { KNOWN_SELLERS } from "./text";

const { events, venues, eventArtists, artists, eventSources, listingSources, bookings, tickets, allocations, people } = schema;

/**
 * What's on: the gigs at venues that agreed to be listed, in one area, by date.
 *
 * The public part (listingFor, coverageFor) takes no user and reads no cookies, so it can be cached and shared.
 * The friends line (friendsGoing) is per person and is never cached: it is worked out per request on top.
 */

export type ListedGigRow = {
  id: string;
  title: string;
  date: string;
  /** Doors, else start. "HH:MM" or null. */
  time: string | null;
  venue: { id: string; name: string };
  support: string[];
  status: "scheduled" | "cancelled" | "postponed";
  soldOut: boolean;
  movedFrom: string | null;
  unconfirmed: boolean;
};

const AREA_NAMES: Record<string, string> = { cardiff: "Cardiff", bristol: "Bristol" };
export const areaName = (slug: string) => AREA_NAMES[slug] ?? slug.charAt(0).toUpperCase() + slug.slice(1);
/** An area we're building listings for, shown (empty) before its first venue agrees. */
export const isKnownArea = (slug: string) => slug in AREA_NAMES;

/** A venue is listed while it has a source that is switched on and the venue agreed to. */
const venueListed = sql`exists (
  select 1 from ${listingSources} s
  where s.venue_id = ${venues.id} and s.enabled and s.permission_at is not null
)`;

/** Areas with at least one listed venue, most venues first. */
export async function listedAreas(): Promise<{ slug: string; name: string; venues: number }[]> {
  const db = await getDb();
  const rows = await db
    .select({ slug: venues.area, venues: sql<number>`count(*)::int` })
    .from(venues)
    .where(and(isNotNull(venues.area), venueListed))
    .groupBy(venues.area);
  return rows
    .filter((r): r is { slug: string; venues: number } => !!r.slug)
    .map((r) => ({ slug: r.slug, name: areaName(r.slug), venues: r.venues }))
    .sort((a, b) => b.venues - a.venues || a.name.localeCompare(b.name));
}

/**
 * The listed gigs in `area` from `from` to `to` (YYYY-MM-DD, inclusive). A gig appears when a venue source lists it,
 * or when it is at a listed venue and a fan bought it from a ticket seller we recognise: that keeps a private party
 * booked some other way off the page. Nothing about who bought is returned.
 */
export async function listingFor(area: string, from: string, to: string): Promise<ListedGigRow[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: events.id,
      title: events.title,
      date: events.eventDate,
      doors: events.doorsTime,
      start: events.startTime,
      status: events.status,
      soldOut: events.soldOut,
      movedFrom: events.movedFrom,
      unconfirmedSince: events.unconfirmedSince,
      venueId: venues.id,
      venueName: venues.name,
    })
    .from(events)
    .innerJoin(venues, eq(venues.id, events.venueId))
    .where(
      and(
        eq(venues.area, area),
        gte(events.eventDate, from),
        lte(events.eventDate, to),
        venueListed,
        or(
          sql`exists (
            select 1 from ${eventSources} es join ${listingSources} s on s.id = es.source_id
            where es.event_id = ${events.id} and s.enabled and s.permission_at is not null
          )`,
          sql`exists (
            select 1 from ${bookings} b
            where b.event_id = ${events.id} and b.shared and b.kind = 'purchase'
              and b.provider in (${sql.join(KNOWN_SELLERS.map((s) => sql`${s}`), sql`, `)})
          )`,
        ),
      ),
    )
    .orderBy(asc(events.eventDate), sql`coalesce(${events.doorsTime}, ${events.startTime}) asc nulls last`, asc(events.title));
  if (!rows.length) return [];

  const billed = await db
    .select({ eventId: eventArtists.eventId, name: artists.name, billing: eventArtists.billing })
    .from(eventArtists)
    .innerJoin(artists, eq(artists.id, eventArtists.artistId))
    .where(and(inArray(eventArtists.eventId, rows.map((r) => r.id)), ne(eventArtists.billing, 0)))
    .orderBy(asc(eventArtists.billing));

  return rows.map((r) => {
    const title = r.title.toLowerCase();
    return {
      id: r.id,
      title: r.title,
      date: r.date,
      time: r.doors ?? r.start,
      venue: { id: r.venueId, name: r.venueName },
      // Support acts not already in the title ("Concrete Swans + Bramble" already names Bramble).
      support: billed.filter((b) => b.eventId === r.id && !title.includes(b.name.toLowerCase())).map((b) => b.name),
      status: r.status === "cancelled" || r.status === "postponed" ? r.status : "scheduled",
      soldOut: r.soldOut,
      movedFrom: r.movedFrom,
      unconfirmed: !!r.unconfirmedSince,
    };
  });
}

/** How many venues the area's listings come from, and which haven't been read successfully for 3 days. */
export async function coverageFor(area: string, now = new Date()): Promise<{ venues: number; stale: string[] }> {
  const db = await getDb();
  const staleBefore = new Date(now.getTime() - 3 * 86_400_000);
  const rows = await db
    .select({ venue: venues.name, kind: listingSources.kind, lastSuccessAt: listingSources.lastSuccessAt })
    .from(listingSources)
    .innerJoin(venues, eq(venues.id, listingSources.venueId))
    .where(and(eq(venues.area, area), eq(listingSources.enabled, true), isNotNull(listingSources.permissionAt)));
  const listed = new Set(rows.map((r) => r.venue));
  // Gigs a venue adds by hand are never out of date. One read source going stale is enough to say so.
  const stale = new Set(rows.filter((r) => r.kind !== "manual" && (!r.lastSuccessAt || r.lastSuccessAt < staleBefore)).map((r) => r.venue));
  return { venues: listed.size, stale: [...stale].sort() };
}

export type Going = { you: boolean; names: string[] };

/**
 * Who the user knows that holds a ticket marked as going, per gig: from their own bookings, bookings their circle
 * shared with them, and bookings where they hold a ticket (the same rules as the gig page). Never from "I'm going",
 * which fans pressed for an anonymous count. First names only.
 */
export async function friendsGoing(userId: string, eventIds: string[]): Promise<Map<string, Going>> {
  const out = new Map<string, Going>();
  if (!eventIds.length) return out;
  const db = await getDb();
  const mates = await circleMateIds(userId);
  const meAsPeople = (await db.select({ id: people.id }).from(people).where(eq(people.linkedUserId, userId))).map((p) => p.id);
  const visible = [eq(bookings.ownerId, userId)];
  if (mates.length) visible.push(and(inArray(bookings.ownerId, mates), eq(bookings.sharedWithCircle, true))!);
  if (meAsPeople.length)
    visible.push(
      inArray(
        bookings.id,
        db.select({ id: tickets.bookingId }).from(tickets).innerJoin(allocations, eq(allocations.ticketId, tickets.id)).where(inArray(allocations.personId, meAsPeople)),
      ),
    );

  const rows = await db
    .select({ eventId: bookings.eventId, name: people.name, linkedUserId: people.linkedUserId, personId: people.id })
    .from(bookings)
    .innerJoin(tickets, eq(tickets.bookingId, bookings.id))
    .innerJoin(allocations, eq(allocations.ticketId, tickets.id))
    .innerJoin(people, eq(people.id, allocations.personId))
    .where(and(inArray(bookings.eventId, eventIds), or(...visible), eq(allocations.status, "going"), ne(tickets.status, "sold")));

  const seen = new Map<string, Set<string>>();
  for (const r of rows) {
    const g = out.get(r.eventId) ?? { you: false, names: [] };
    out.set(r.eventId, g);
    if (r.linkedUserId === userId) {
      g.you = true;
      continue;
    }
    // The same friend can be in two address books; count them once.
    const who = r.linkedUserId ?? r.personId;
    const s = seen.get(r.eventId) ?? new Set<string>();
    seen.set(r.eventId, s);
    if (s.has(who)) continue;
    s.add(who);
    g.names.push(r.name.trim().split(/\s+/)[0]);
  }
  return out;
}
