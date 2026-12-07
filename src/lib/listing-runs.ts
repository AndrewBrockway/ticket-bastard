import "server-only";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { describeError } from "./log";
import { collectStats, emptyStats } from "./scan-stats";

/** What a listings run adds up as it goes. Counts only: venues are reference data, and no person is involved. */
export type ListingTotals = {
  sourcesOk: number;
  sourcesUnchanged: number;
  sourcesFailed: number;
  sourcesSkipped: number;
  outcomes: Record<string, number>;
  errorKinds: Record<string, number>;
};

export const bump = (counts: Record<string, number>, key: string, by = 1) => {
  if (by) counts[key] = (counts[key] ?? 0) + by;
};

/**
 * Runs `work` and keeps a listing_runs row for it, written before the work and finished after it,
 * so a run that threw or was cut off shows with no finished_at. Keeping the record never fails the import.
 */
export async function recordListingRun<T>(trigger: "cron" | "manual", work: (totals: ListingTotals) => Promise<T>): Promise<T> {
  const totals: ListingTotals = { sourcesOk: 0, sourcesUnchanged: 0, sourcesFailed: 0, sourcesSkipped: 0, outcomes: {}, errorKinds: {} };
  const stats = emptyStats();
  const db = await getDb();
  let runId: string | undefined;
  try {
    [{ id: runId }] = await db.insert(schema.listingRuns).values({ trigger }).returning({ id: schema.listingRuns.id });
  } catch (e) {
    console.error(`listing run could not be started: ${describeError(e)}`);
  }
  let finished = false;
  try {
    const out = await collectStats(stats, () => work(totals));
    finished = true;
    return out;
  } finally {
    if (runId) {
      try {
        const { claudeCalls, inputTokens, outputTokens, claudeMs } = stats;
        await db
          .update(schema.listingRuns)
          .set({ ...totals, claudeCalls, inputTokens, outputTokens, claudeMs, finishedAt: finished ? new Date() : null })
          .where(eq(schema.listingRuns.id, runId));
      } catch (e) {
        console.error(`listing run could not be recorded: ${describeError(e)}`);
      }
    }
  }
}
