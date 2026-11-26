import "server-only";
import { and, eq, inArray, lt } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { visibleBookings } from "./queries";
import { VENUE_TBC } from "./catalogue";

const { events, venues, artists, eventArtists, attendances, bookings, gigPraise } = schema;

/**
 * "Been": the gigs a fan has been to. Private to them. A gig is here because they held a ticket marked as going,
 * or because they pressed "I was there" on its public page. Tickets they bought for other people don't count.
 */

/** What you can say about a gig. Only good things: see `gigPraise` in the schema for why. */
export const PRAISE = [
  ["great_sound", "Great sound"],
  ["proper_crowd", "Proper crowd"],
  ["great_venue", "Great venue"],
  ["see_again", "Would see again"],
] as const;
export type PraiseTag = (typeof PRAISE)[number][0];
export const isPraiseTag = (s: string): s is PraiseTag => PRAISE.some(([tag]) => tag === s);

export type BeenGig = {
  eventId: string;
  title: string;
  eventDate: string;
  venue: { id: string; name: string; city: string | null } | null;
  artists: { id: string; name: string }[];
  /** Other people who went on the same booking, by the name the booking knows them under. */
  with: string[];
  /** The fan's own way in to the tickets and the money, when they can see a booking for it. */
  bookingId: string | null;
  /** True when the gig has a public page, which is also when "I was there" can be set. */
  listed: boolean;
  wasThere: boolean;
  praise: PraiseTag[];
};

export type Been = { gigs: BeenGig[]; stats: { gigs: number; artists: number; venues: number } };

const todayUk = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });

export async function beenFor(userId: string): Promise<Been> {
  const db = await getDb();
  const byEvent = new Map<string, BeenGig>();

  // Gigs with a ticket of their own, marked as going, that wasn't sold on or refunded.
  for (const v of await visibleBookings(userId)) {
    if (v.stage !== "done" || v.booking.status === "cancelled" || v.booking.status === "refunded") continue;
    const going = v.tickets.filter((t) => t.status !== "sold" && t.allocation?.status === "going");
    if (!going.some((t) => t.allocation?.isMe)) continue;
    const gig = byEvent.get(v.event.id) ?? {
      eventId: v.event.id,
      title: v.event.title,
      eventDate: v.event.eventDate,
      venue: v.venue && v.venue.name !== VENUE_TBC ? { id: v.venue.id, name: v.venue.name, city: v.venue.city } : null,
      artists: [],
      with: [],
      bookingId: v.booking.id,
      listed: false,
      wasThere: false,
      praise: [],
    };
    for (const t of going) {
      const name = t.allocation!.personName;
      if (!t.allocation!.isMe && !gig.with.includes(name)) gig.with.push(name);
    }
    byEvent.set(v.event.id, gig);
  }

  // Gigs they said they were at, whether or not a ticket for it ever reached us.
  const marked = await db
    .select({ event: events, venue: venues })
    .from(attendances)
    .innerJoin(events, eq(events.id, attendances.eventId))
    .leftJoin(venues, eq(venues.id, events.venueId))
    .where(and(eq(attendances.userId, userId), lt(events.eventDate, todayUk())));
  for (const { event, venue } of marked) {
    const gig = byEvent.get(event.id) ?? {
      eventId: event.id,
      title: event.title,
      eventDate: event.eventDate,
      venue: venue && venue.name !== VENUE_TBC ? { id: venue.id, name: venue.name, city: venue.city } : null,
      artists: [],
      with: [],
      bookingId: null,
      listed: false,
      wasThere: false,
      praise: [],
    };
    gig.wasThere = true;
    byEvent.set(event.id, gig);
  }

  const ids = [...byEvent.keys()];
  if (ids.length) {
    const lineUps = await db
      .select({ id: artists.id, name: artists.name, eventId: eventArtists.eventId })
      .from(eventArtists)
      .innerJoin(artists, eq(artists.id, eventArtists.artistId))
      .where(inArray(eventArtists.eventId, ids))
      .orderBy(eventArtists.billing, artists.name);
    for (const a of lineUps) byEvent.get(a.eventId)!.artists.push({ id: a.id, name: a.name });

    // The same rule as the public catalogue: a gig has a page while at least one booking for it is shared.
    const shared = await db.selectDistinct({ eventId: bookings.eventId }).from(bookings).where(and(inArray(bookings.eventId, ids), eq(bookings.shared, true)));
    for (const s of shared) byEvent.get(s.eventId)!.listed = true;

    const praise = await db.select().from(gigPraise).where(and(eq(gigPraise.userId, userId), inArray(gigPraise.eventId, ids)));
    for (const p of praise) if (isPraiseTag(p.tag)) byEvent.get(p.eventId)!.praise.push(p.tag);
  }

  const gigs = [...byEvent.values()].sort((a, b) => b.eventDate.localeCompare(a.eventDate));
  return {
    gigs,
    stats: {
      gigs: gigs.length,
      artists: new Set(gigs.flatMap((g) => g.artists.map((a) => a.id))).size,
      venues: new Set(gigs.map((g) => g.venue?.id).filter(Boolean)).size,
    },
  };
}

/** Adds or removes one piece of praise. Only for a gig on the fan's own Been list, and only from the fixed list. */
export async function setPraise(userId: string, eventId: string, tag: string, on: boolean): Promise<boolean> {
  if (!isPraiseTag(tag)) return false;
  if (!(await beenFor(userId)).gigs.some((g) => g.eventId === eventId)) return false;
  const db = await getDb();
  if (on) await db.insert(gigPraise).values({ userId, eventId, tag }).onConflictDoNothing();
  else await db.delete(gigPraise).where(and(eq(gigPraise.userId, userId), eq(gigPraise.eventId, eventId), eq(gigPraise.tag, tag)));
  return true;
}

/**
 * A search on setlist.fm for this gig. A plain link out: we don't use their API or store anything of theirs,
 * and whether a setlist exists is for the fan to find. Small gigs often have none.
 */
export function setlistSearchUrl(gig: Pick<BeenGig, "title" | "artists" | "venue">): string {
  const who = gig.artists[0]?.name ?? gig.title;
  return `https://www.setlist.fm/search?query=${encodeURIComponent([who, gig.venue?.name].filter(Boolean).join(" "))}`;
}
