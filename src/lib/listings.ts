import "server-only";
import { createHash } from "node:crypto";
import { and, eq, gte, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { getDb, schema, type DB } from "@/db";
import { allowedByRobots, ListingReadError, politeFetch, type ListingErrorKind } from "./fetch-page";
import { cleanListings, looksBroken, pageText, type Dropped, type ListedGig, type RawListing } from "./listing-clean";
import { extractListings } from "./listing-extract";
import { bump, recordListingRun, type ListingTotals } from "./listing-runs";
import { describeError } from "./log";
import { findOrCreateEvent } from "./persist";
import { eventKey, matchListing, type ListingMatch } from "./text";
import { readTribe } from "./tribe";

const { listingSources, listingRuns, eventSources, events, venues, eventArtists, artists, bookings, attendances, gigPraise } = schema;

type Source = typeof listingSources.$inferSelect;
type Venue = typeof venues.$inferSelect;
type Event = typeof events.$inferSelect;

/**
 * Preview deployments share production's database, so only production (or a machine with no VERCEL_ENV,
 * i.e. local development on its own database) may import listings. Checked by the runner itself, not just the route.
 */
export const importsAllowed = () => {
  const e = process.env.VERCEL_ENV;
  return !e || e === "production";
};

/** Today's date where the venues are, as YYYY-MM-DD. */
export const londonToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now);

const RUN_BUDGET_MS = 240_000;

/* ---------- Reading a source ---------- */

type Read =
  | { kind: "unchanged"; etag?: string | null; lastModified?: string | null }
  | { kind: "read"; raw: RawListing[]; hash: string | null; etag: string | null; lastModified: string | null };

async function read(
  s: { kind: string; url: string | null; etag?: string | null; lastModified?: string | null; contentHash?: string | null },
  venueName: string,
  today: string,
  robots: Map<string, string>,
  purpose = "listings",
): Promise<Read> {
  if (!s.url) throw new ListingReadError("fetch");
  if (!(await allowedByRobots(s.url, robots))) throw new ListingReadError("robots");
  if (s.kind === "tribe_api") return { kind: "read", raw: await readTribe(s.url, today), hash: null, etag: null, lastModified: null };
  if (s.kind !== "page") throw new ListingReadError("fetch");
  const res = await politeFetch(s.url, { etag: s.etag, lastModified: s.lastModified });
  if (res.kind === "not_modified") return { kind: "unchanged" };
  const text = pageText(res.body, res.url);
  const hash = createHash("sha256").update(text).digest("hex");
  // The page's words haven't changed since the last good read: nothing to ask Claude.
  if (hash === s.contentHash) return { kind: "unchanged", etag: res.etag, lastModified: res.lastModified };
  return { kind: "read", raw: await extractListings(text, { venueName, today, purpose }), hash, etag: res.etag, lastModified: res.lastModified };
}

/**
 * What a venue's listings would give us, without storing anything: for vetting a venue before it's switched on.
 * It does read the page once and, for a page source, asks Claude (recorded in ai_usage as "listings_preview").
 */
export async function previewListings(s: { kind: "page" | "tribe_api"; url: string; venueName: string }, now = new Date()) {
  const today = londonToday(now);
  try {
    const r = await read({ kind: s.kind, url: s.url }, s.venueName, today, new Map(), "listings_preview");
    if (r.kind !== "read") return { ok: false as const, error: "fetch" as ListingErrorKind, status: undefined };
    return { ok: true as const, ...cleanListings(r.raw, { today, venueName: s.venueName }) };
  } catch (e) {
    return { ok: false as const, error: (e instanceof ListingReadError ? e.kind : "fetch") as ListingErrorKind, status: e instanceof ListingReadError ? e.status : undefined };
  }
}

/* ---------- Admin ---------- */

/** Every venue source, for the admin page. Venues are reference data; nothing here is about a person. */
export async function listingSourcesForAdmin() {
  const db = await getDb();
  return db
    .select({
      id: listingSources.id,
      venue: venues.name,
      area: venues.area,
      kind: listingSources.kind,
      url: listingSources.url,
      enabled: listingSources.enabled,
      permissionAt: listingSources.permissionAt,
      permissionNote: listingSources.permissionNote,
      lastSuccessAt: listingSources.lastSuccessAt,
      lastError: listingSources.lastError,
      lastGigCount: listingSources.lastGigCount,
    })
    .from(listingSources)
    .innerJoin(venues, eq(venues.id, listingSources.venueId))
    .orderBy(venues.area, venues.name);
}

/** How a venue agreed to be listed. Stored as one of these, never a person's name. */
export const AGREED_HOW = ["by email", "by phone", "in person", "on their claimed page"] as const;

/** Records that the venue agreed, which switches its source on for the next run. */
export async function recordListingPermission(sourceId: string, how: (typeof AGREED_HOW)[number], now = new Date()) {
  const db = await getDb();
  await db
    .update(listingSources)
    .set({ permissionAt: now, permissionNote: `Agreed ${how}`, enabled: true })
    .where(eq(listingSources.id, sourceId));
}

/** Switches a source off or back on. Off, its gigs stop counting as listed by it, and it isn't read. */
export async function setListingEnabled(sourceId: string, enabled: boolean) {
  const db = await getDb();
  await db.update(listingSources).set({ enabled }).where(eq(listingSources.id, sourceId));
}

/* ---------- The run ---------- */

/**
 * Reads every enabled venue source that has permission recorded, oldest read first, within the run's time budget,
 * and keeps a listing_runs row. One polite request per venue page a day; unchanged pages cost no Claude call.
 */
export async function importListings(trigger: "cron" | "manual", opts: { now?: Date; budgetMs?: number; sourceIds?: string[] } = {}) {
  if (!importsAllowed()) return { skipped: "preview" as const };
  if (await readRunning()) return { skipped: "running" as const };
  return recordListingRun(trigger, async (totals) => {
    const db = await getDb();
    const started = Date.now();
    const budget = opts.budgetMs ?? RUN_BUDGET_MS;
    const today = londonToday(opts.now);
    const robots = new Map<string, string>();
    const rows = await db
      .select({ source: listingSources, venue: venues })
      .from(listingSources)
      .innerJoin(venues, eq(venues.id, listingSources.venueId))
      .where(
        and(
          eq(listingSources.enabled, true),
          isNotNull(listingSources.permissionAt),
          ne(listingSources.kind, "manual"),
          opts.sourceIds ? (opts.sourceIds.length ? inArray(listingSources.id, opts.sourceIds) : sql`false`) : undefined,
        ),
      )
      .orderBy(sql`${listingSources.lastSuccessAt} asc nulls first`);
    for (const { source, venue } of rows) {
      if (Date.now() - started > budget) {
        totals.sourcesSkipped++;
        continue;
      }
      await importSource(db, source, venue, today, robots, totals);
    }
    return totals;
  });
}

/**
 * True while another read is under way: a run started in the last ten minutes that hasn't finished. Two reads at once
 * would fetch each venue twice and race to mark gigs. A run that died leaves no finished_at, so after ten minutes
 * (longer than any run can last on Vercel) it no longer blocks.
 */
async function readRunning(): Promise<boolean> {
  const db = await getDb();
  const since = new Date(Date.now() - 10 * 60_000);
  const [row] = await db
    .select({ id: listingRuns.id })
    .from(listingRuns)
    .where(and(isNull(listingRuns.finishedAt), gte(listingRuns.startedAt, since)))
    .limit(1);
  return !!row;
}

async function importSource(db: DB, source: Source, venue: Venue, today: string, robots: Map<string, string>, totals: ListingTotals) {
  const readAt = new Date();
  await db.update(listingSources).set({ lastAttemptAt: readAt }).where(eq(listingSources.id, source.id));
  try {
    const r = await read(source, venue.name, today, robots);
    if (r.kind === "unchanged") {
      // Same page as last time, so every gig it listed is still listed.
      await db.update(eventSources).set({ lastSeenAt: new Date() }).where(eq(eventSources.sourceId, source.id));
      await db
        .update(listingSources)
        .set({ lastSuccessAt: readAt, lastError: null, failures: 0, etag: r.etag ?? source.etag, lastModified: r.lastModified ?? source.lastModified })
        .where(eq(listingSources.id, source.id));
      totals.sourcesUnchanged++;
      return;
    }
    const { gigs, dropped } = cleanListings(r.raw, { today, venueName: venue.name });
    for (const [why, n] of Object.entries(dropped) as [Dropped, number][]) bump(totals.outcomes, `dropped_${why}`, n);
    if (looksBroken(gigs.length, source.lastGigCount)) throw new ListingReadError("empty");

    const counts = await applyListings(db, source, venue, gigs);
    for (const [k, n] of Object.entries(counts)) bump(totals.outcomes, k, n);
    bump(totals.outcomes, "unconfirmed", await markUnseen(db, source.id, readAt, today));

    await db
      .update(listingSources)
      .set({ lastSuccessAt: readAt, contentHash: r.hash, etag: r.etag, lastModified: r.lastModified, lastGigCount: gigs.length, lastError: null, failures: 0 })
      .where(eq(listingSources.id, source.id));
    totals.sourcesOk++;
  } catch (e) {
    const kind = e instanceof ListingReadError ? e.kind : "persist";
    const detail = e instanceof ListingReadError && e.status ? `${kind} ${e.status}` : kind;
    bump(totals.errorKinds, detail);
    totals.sourcesFailed++;
    await db
      .update(listingSources)
      .set({ lastError: detail, failures: sql`${listingSources.failures} + 1` })
      .where(eq(listingSources.id, source.id));
    // A venue's name is reference data, safe to log. The error's message is not: it can quote the page.
    console.error(`listings: ${venue.name} (${source.kind}) failed: ${kind}, ${describeError(e)}`);
  }
}

/* ---------- Storing what was read ---------- */

type Counts = { gigsSeen: number; created: number; matched: number; moved: number; ambiguous: number; reconfirmed: number };

/**
 * Matches each listed gig to an event and records it under this source. Each step is idempotent, so a run that
 * stops part-way simply finishes the job the next day.
 */
async function applyListings(db: DB, source: Source, venue: Venue, gigs: ListedGig[]): Promise<Counts> {
  const counts: Counts = { gigsSeen: 0, created: 0, matched: 0, moved: 0, ambiguous: 0, reconfirmed: 0 };
  const known = new Map((await db.select().from(eventSources).where(eq(eventSources.sourceId, source.id))).map((r) => [r.externalId, r]));

  for (const g of gigs) {
    counts.gigsSeen++;
    let eventId: string | null = null;
    let leftBehind: string | null = null;

    // 1. This source has listed it before, under the same id.
    const prior = known.get(g.externalId);
    const [was] = prior ? await db.select().from(events).where(eq(events.id, prior.eventId)) : [];
    if (was && was.eventDate === g.date) {
      eventId = was.id;
      counts.matched++;
    } else if (was) {
      // Same listing, new date: the gig moved.
      const moved = await moveEvent(db, venue, was, g);
      if (!moved) {
        counts.ambiguous++;
        continue;
      }
      eventId = moved;
      if (moved !== was.id) leftBehind = was.id;
      counts.moved++;
    }

    // 2. A gig we already know on that night (from a fan's ticket, or another source).
    if (!eventId) {
      const m = await matchOnDate(db, venue, g);
      if (m.kind === "ambiguous") {
        counts.ambiguous++;
        continue;
      }
      if (m.kind === "match") {
        eventId = m.id;
        await claimVenue(db, m.id, venue);
        counts.matched++;
      }
    }

    // 3. Otherwise it's new.
    if (!eventId) {
      const ev = await findOrCreateEvent(
        db,
        venue,
        { title: g.title, date: g.date, doorsTime: g.doorsTime, startTime: g.startTime, artists: g.artists },
        { anyVenue: false },
      );
      eventId = ev.id;
      counts.created++;
    }

    await db
      .insert(eventSources)
      .values({ eventId, sourceId: source.id, externalId: g.externalId, listedTitle: g.title, listedDate: g.date, ticketUrl: g.ticketUrl, promoter: g.promoter, status: g.status })
      .onConflictDoUpdate({
        target: [eventSources.sourceId, eventSources.externalId],
        set: { eventId, listedTitle: g.title, listedDate: g.date, ticketUrl: g.ticketUrl, promoter: g.promoter, status: g.status, lastSeenAt: new Date() },
      });

    const [before] = await db.select({ unconfirmedSince: events.unconfirmedSince }).from(events).where(eq(events.id, eventId));
    if (before?.unconfirmedSince) counts.reconfirmed++;
    // A venue's manager cancelling it here outranks their website still listing it.
    const [managerCancelled] = await db
      .select({ id: eventSources.id })
      .from(eventSources)
      .innerJoin(listingSources, eq(listingSources.id, eventSources.sourceId))
      .where(and(eq(eventSources.eventId, eventId), eq(listingSources.kind, "manual"), eq(eventSources.status, "cancelled")))
      .limit(1);
    const patch = statusPatch(g);
    if (managerCancelled) delete patch.status;
    await db.update(events).set(patch).where(eq(events.id, eventId));
    if (leftBehind) await deleteIfOrphan(db, leftBehind);
  }
  return counts;
}

/** What a listing says about the gig itself. A source never un-cancels by silence, only by listing it on sale again. */
function statusPatch(g: ListedGig) {
  const patch: PgUpdateSetSource<typeof events> = {
    unconfirmedSince: null,
    // Fill a time we didn't have; never overwrite one a ticket gave us.
    doorsTime: sql`coalesce(${events.doorsTime}, ${g.doorsTime})`,
    startTime: sql`coalesce(${events.startTime}, ${g.startTime})`,
  };
  if (g.status === "cancelled" || g.status === "postponed") patch.status = g.status;
  if (g.status === "on_sale" || g.status === "sold_out") {
    patch.status = "scheduled";
    patch.soldOut = g.status === "sold_out";
  }
  if (g.movedFrom) patch.movedFrom = g.movedFrom;
  return patch;
}

/** The events on the listing's night that it might be, with their venue and headliner, through matchListing. */
export async function matchOnDate(db: DB, venue: Venue, g: Pick<ListedGig, "title" | "artists" | "date">, except?: string): Promise<ListingMatch> {
  const night = await db
    .select({ id: events.id, title: events.title, venueKey: venues.nameKey })
    .from(events)
    .leftJoin(venues, eq(venues.id, events.venueId))
    .where(except ? and(eq(events.eventDate, g.date), ne(events.id, except)) : eq(events.eventDate, g.date));
  if (!night.length) return { kind: "none" };
  const heads = await db
    .select({ eventId: eventArtists.eventId, name: artists.name })
    .from(eventArtists)
    .innerJoin(artists, eq(artists.id, eventArtists.artistId))
    .where(and(inArray(eventArtists.eventId, night.map((n) => n.id)), eq(eventArtists.billing, 0)));
  const headliner = new Map(heads.map((h) => [h.eventId, h.name]));
  return matchListing(
    { title: g.title, artists: g.artists, venueKey: venue.nameKey },
    night.map((n) => ({ id: n.id, title: n.title, venueKey: n.venueKey, headliner: headliner.get(n.id) ?? null })),
  );
}

/** An event made from a ticket with no venue, or "Venue to be confirmed", takes the listing's venue. */
async function claimVenue(db: DB, eventId: string, venue: Venue) {
  const [row] = await db
    .select({ venueId: events.venueId, venueName: venues.name })
    .from(events)
    .leftJoin(venues, eq(venues.id, events.venueId))
    .where(eq(events.id, eventId));
  if (row && (!row.venueId || row.venueName === "Venue to be confirmed")) {
    await db.update(events).set({ venueId: venue.id }).where(eq(events.id, eventId));
  }
}

/**
 * A gig this source listed has a new date. If we already know a gig on the new date that it matches, the listing
 * moves to that one; otherwise the event itself moves, and fans' bookings move with it. Returns the event the
 * listing now belongs to, or null when the new night is ambiguous or the move would clash with another event.
 */
async function moveEvent(db: DB, venue: Venue, was: Event, g: ListedGig): Promise<string | null> {
  const m = await matchOnDate(db, venue, g, was.id);
  if (m.kind === "ambiguous") return null;
  if (m.kind === "match") {
    await db.update(events).set({ movedFrom: was.eventDate }).where(eq(events.id, m.id));
    return m.id;
  }
  const key = eventKey(g.date, venue.nameKey, was.title);
  const [clash] = await db.select({ id: events.id }).from(events).where(eq(events.eventKey, key));
  if (clash) return null;
  await db.update(events).set({ eventDate: g.date, movedFrom: was.eventDate, eventKey: key }).where(eq(events.id, was.id));
  return was.id;
}

/** Deletes an event nothing refers to any more: no bookings, no "I was there", no praise, no listing. */
async function deleteIfOrphan(db: DB, eventId: string) {
  const uses = await Promise.all([
    db.select({ id: bookings.id }).from(bookings).where(eq(bookings.eventId, eventId)).limit(1),
    db.select({ id: attendances.eventId }).from(attendances).where(eq(attendances.eventId, eventId)).limit(1),
    db.select({ id: gigPraise.eventId }).from(gigPraise).where(eq(gigPraise.eventId, eventId)).limit(1),
    db.select({ id: eventSources.id }).from(eventSources).where(eq(eventSources.eventId, eventId)).limit(1),
  ]);
  if (uses.some((rows) => rows.length)) return;
  await db.delete(events).where(eq(events.id, eventId));
}

/**
 * After a good read of one source: its future gigs it no longer lists become "Not confirmed", unless another
 * source still lists them (a row is current when it was seen at or after its source's last good read; gigs a
 * claimed venue added by hand are always current). Returns how many gigs newly became "Not confirmed".
 */
async function markUnseen(db: DB, sourceId: string, readAt: Date, today: string): Promise<number> {
  const unseen = await db
    .selectDistinct({ eventId: eventSources.eventId })
    .from(eventSources)
    .where(and(eq(eventSources.sourceId, sourceId), lt(eventSources.lastSeenAt, readAt), gte(eventSources.listedDate, today)));
  let n = 0;
  for (const { eventId } of unseen) {
    const [current] = await db
      .select({ id: eventSources.id })
      .from(eventSources)
      .innerJoin(listingSources, eq(listingSources.id, eventSources.sourceId))
      .where(
        and(
          eq(eventSources.eventId, eventId),
          eq(listingSources.enabled, true),
          sql`case when ${eventSources.sourceId} = ${sourceId}
                then ${eventSources.lastSeenAt} >= ${readAt.toISOString()}::timestamptz
                else ${eventSources.lastSeenAt} >= coalesce(${listingSources.lastSuccessAt}, 'epoch'::timestamptz) end`,
        ),
      )
      .limit(1);
    if (current) continue;
    const changed = await db
      .update(events)
      .set({ unconfirmedSince: new Date() })
      .where(and(eq(events.id, eventId), sql`${events.unconfirmedSince} is null`, gte(events.eventDate, today)))
      .returning({ id: events.id });
    n += changed.length;
  }
  return n;
}
