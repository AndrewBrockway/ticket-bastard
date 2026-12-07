import "server-only";
import { desc, eq, gte, sql, type SQL } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import { env } from "./env";

/**
 * Numbers for the admin dashboard. Counts only: nothing here names a user, an email address or a gig,
 * and nothing is derived from what people do in the app beyond the rows they already created.
 * Call only after checking isAdmin.
 */
export type AdminStats = {
  people: { total: number; new7: number; new30: number; withTickets: number; leaving: number };
  mailboxes: { gmail: number; outlook: number; forwarding: number; none: number };
  gigs: {
    gigs: number;
    upcoming: number;
    venues: number;
    artists: number;
    bookings: number;
    tickets: number;
    sharedCircles: number;
    wasThere: number;
    claimsPending: number;
  };
  scans: {
    /** The most recent daily run, if there has been one. */
    lastCron: { startedAt: Date; finishedAt: Date | null; usersOk: number; usersFailed: number; usersReauth: number; purgeFailed: number } | null;
    /** The last 30 days, cron and manual scans together. */
    runs: number;
    unfinished: number;
    emailsRead: number;
    errors: number;
    claudeCalls: number;
    inputTokens: number;
    outputTokens: number;
  };
  /** Venue listings for What's on, last 30 days. Venues are reference data; no person is involved. */
  listings: {
    sources: number;
    /** Enabled, permission recorded, and not read successfully in the last 3 days. */
    stale: number;
    runs: number;
    unfinished: number;
    readsFailed: number;
    gigsSeen: number;
    claudeCalls: number;
    inputTokens: number;
    outputTokens: number;
  };
  costs: {
    model: string;
    /** Estimate for the last 30 days at list price, or null when the model's price isn't known here. */
    claudeUsd: number | null;
    /** From ai_usage, last 30 days: where the Claude spend goes. Aggregates only. */
    claudeSplit: { calls: number; notTicketCalls: number; notTicketUsd: number | null; pdfCalls: number; pdfUsd: number | null } | null;
    databaseBytes: number | null;
    /** Whatever MONTHLY_COSTS lists, shown as written. */
    fixed: [string, string][];
  };
};

/** US dollars per million tokens, list price for prompts up to 100K tokens. Checked 2026-11-29. */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};

/** What these tokens cost at list price, or null for a model with no price above. */
export function claudeCostUsd(model: string, inputTokens: number, outputTokens: number): number | null {
  const p = PRICES[model];
  return p ? (inputTokens * p.input + outputTokens * p.output) / 1_000_000 : null;
}

/** One row from raw SQL. The Postgres and PGlite drivers hand rows back in different shapes. */
async function one<T>(db: DB, query: SQL): Promise<T> {
  const res = (await db.execute(query)) as unknown as T[] | { rows: T[] };
  return (Array.isArray(res) ? res : res.rows)[0];
}

export async function adminStats(now = new Date()): Promise<AdminStats> {
  const db = await getDb();
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const d7 = ago(7).toISOString();
  const d30 = ago(30).toISOString();

  const people = await one<AdminStats["people"] & AdminStats["mailboxes"]>(
    db,
    sql`
      select
        count(*)::int as "total",
        (count(*) filter (where u.created_at >= ${d7}::timestamptz))::int as "new7",
        (count(*) filter (where u.created_at >= ${d30}::timestamptz))::int as "new30",
        (count(*) filter (where b.owner_id is not null))::int as "withTickets",
        (count(*) filter (where u.deletion_requested_at is not null))::int as "leaving",
        (count(*) filter (where u.google_refresh_token_enc is not null))::int as "gmail",
        (count(*) filter (where u.microsoft_refresh_token_enc is not null))::int as "outlook",
        (count(*) filter (where f.user_id is not null))::int as "forwarding",
        (count(*) filter (where u.google_refresh_token_enc is null and u.microsoft_refresh_token_enc is null and f.user_id is null))::int as "none"
      from users u
      left join (select distinct owner_id from bookings) b on b.owner_id = u.id
      -- Forwarded emails are logged with ids that start "in_".
      left join (select distinct user_id from processed_messages where left(message_id, 3) = 'in_') f on f.user_id = u.id
    `,
  );

  const gigs = await one<AdminStats["gigs"]>(
    db,
    sql`
      select
        (select count(*)::int from events) as "gigs",
        (select count(*)::int from events where event_date >= current_date) as "upcoming",
        (select count(*)::int from venues) as "venues",
        (select count(*)::int from artists) as "artists",
        (select count(*)::int from bookings) as "bookings",
        (select count(*)::int from tickets) as "tickets",
        (select count(*)::int from (select circle_id from circle_members group by circle_id having count(*) >= 2) c) as "sharedCircles",
        (select count(*)::int from attendances) as "wasThere",
        (select count(*)::int from claims where status = 'pending') as "claimsPending"
    `,
  );

  const { scanRuns } = schema;
  const [lastCron] = await db.select().from(scanRuns).where(eq(scanRuns.trigger, "cron")).orderBy(desc(scanRuns.startedAt)).limit(1);
  const recent = await db.select().from(scanRuns).where(gte(scanRuns.startedAt, ago(30)));
  const sum = (pick: (r: (typeof recent)[number]) => number) => recent.reduce((n, r) => n + pick(r), 0);
  const inputTokens = sum((r) => r.inputTokens);
  const outputTokens = sum((r) => r.outputTokens);

  const { listingRuns, listingSources } = schema;
  const listingRecent = await db.select().from(listingRuns).where(gte(listingRuns.startedAt, ago(30)));
  const lsum = (pick: (r: (typeof listingRecent)[number]) => number) => listingRecent.reduce((n, r) => n + pick(r), 0);
  const d3 = ago(3).toISOString();
  const sources = await one<{ sources: number; stale: number }>(
    db,
    sql`
      select
        (count(*) filter (where ${listingSources.enabled} and ${listingSources.permissionAt} is not null))::int as "sources",
        (count(*) filter (where ${listingSources.enabled} and ${listingSources.permissionAt} is not null and ${listingSources.kind} <> 'manual'
          and (${listingSources.lastSuccessAt} is null or ${listingSources.lastSuccessAt} < ${d3}::timestamptz)))::int as "stale"
      from ${listingSources}
    `,
  );
  const listings: AdminStats["listings"] = {
    sources: sources.sources,
    stale: sources.stale,
    runs: listingRecent.length,
    unfinished: listingRecent.filter((r) => !r.finishedAt).length,
    readsFailed: lsum((r) => r.sourcesFailed),
    gigsSeen: lsum((r) => r.outcomes.gigsSeen ?? 0),
    claudeCalls: lsum((r) => r.claudeCalls),
    inputTokens: lsum((r) => r.inputTokens),
    outputTokens: lsum((r) => r.outputTokens),
  };

  let databaseBytes: number | null = null;
  try {
    const size = await one<{ bytes: string | number }>(db, sql`select pg_database_size(current_database()) as "bytes"`);
    databaseBytes = Number(size.bytes);
  } catch {
    // Not every database lets the app ask. The dashboard just leaves the figure out.
  }

  const model = env.anthropicModel();
  const split = await one<{ calls: number; ntCalls: number; ntIn: string | number; ntOut: string | number; pdfCalls: number; pdfIn: string | number; pdfOut: string | number }>(
    db,
    sql`
      select
        count(*)::int as "calls",
        (count(*) filter (where outcome = 'not_a_ticket'))::int as "ntCalls",
        coalesce(sum(input_tokens) filter (where outcome = 'not_a_ticket'), 0) as "ntIn",
        coalesce(sum(output_tokens) filter (where outcome = 'not_a_ticket'), 0) as "ntOut",
        (count(*) filter (where with_pdf))::int as "pdfCalls",
        coalesce(sum(input_tokens) filter (where with_pdf), 0) as "pdfIn",
        coalesce(sum(output_tokens) filter (where with_pdf), 0) as "pdfOut"
      from ai_usage
      where created_at >= ${d30}::timestamptz
    `,
  ).catch(() => null);
  return {
    people: { total: people.total, new7: people.new7, new30: people.new30, withTickets: people.withTickets, leaving: people.leaving },
    mailboxes: { gmail: people.gmail, outlook: people.outlook, forwarding: people.forwarding, none: people.none },
    gigs,
    scans: {
      lastCron: lastCron
        ? {
            startedAt: lastCron.startedAt,
            finishedAt: lastCron.finishedAt,
            usersOk: lastCron.usersOk,
            usersFailed: lastCron.usersFailed,
            usersReauth: lastCron.usersReauth,
            purgeFailed: lastCron.purgeFailed,
          }
        : null,
      runs: recent.length,
      unfinished: recent.filter((r) => !r.finishedAt).length,
      emailsRead: sum((r) => r.outcomes.scanned ?? 0),
      errors: sum((r) => r.outcomes.errors ?? 0),
      claudeCalls: sum((r) => r.claudeCalls),
      inputTokens,
      outputTokens,
    },
    listings,
    costs: {
      model,
      claudeUsd: claudeCostUsd(model, inputTokens + listings.inputTokens, outputTokens + listings.outputTokens),
      claudeSplit: split
        ? {
            calls: split.calls,
            notTicketCalls: split.ntCalls,
            notTicketUsd: claudeCostUsd(model, Number(split.ntIn), Number(split.ntOut)),
            pdfCalls: split.pdfCalls,
            pdfUsd: claudeCostUsd(model, Number(split.pdfIn), Number(split.pdfOut)),
          }
        : null,
      databaseBytes,
      fixed: env.monthlyCosts(),
    },
  };
}
