import "server-only";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { ScanSummary } from "./capture";
import { describeError } from "./log";
import { collectStats, emptyStats } from "./scan-stats";

/** What a run adds up as it goes. Counts only: no user is named. */
export type RunTotals = {
  usersOk: number;
  usersFailed: number;
  usersReauth: number;
  usersMore: number;
  outcomes: Record<string, number>;
  purged: number;
  purgeFailed: number;
  inboundCleared: number;
};

const OUTCOME_KEYS = ["scanned", "newBookings", "transfers", "resales", "changes", "ignored", "needsAttention", "errors"] as const;

/** Folds one user's scan into the run's totals. */
export function addScan(t: RunTotals, s: ScanSummary) {
  if (s.reauth || s.reauthOutlook) t.usersReauth++;
  else t.usersOk++;
  if (s.more) t.usersMore++;
  for (const k of OUTCOME_KEYS) t.outcomes[k] = (t.outcomes[k] ?? 0) + s[k];
}

/**
 * Runs `work` and keeps a scan_runs row for it: started before the work, finished after it.
 * If the work throws or the function is cut off, the row stays without finished_at, which is how a failed run shows.
 * Keeping the record never fails the scan itself.
 */
export async function recordRun<T>(trigger: "cron" | "manual", work: (totals: RunTotals) => Promise<T>): Promise<T> {
  const totals: RunTotals = { usersOk: 0, usersFailed: 0, usersReauth: 0, usersMore: 0, outcomes: {}, purged: 0, purgeFailed: 0, inboundCleared: 0 };
  const stats = emptyStats();
  const db = await getDb();
  let runId: string | undefined;
  try {
    [{ id: runId }] = await db.insert(schema.scanRuns).values({ trigger }).returning({ id: schema.scanRuns.id });
  } catch (e) {
    console.error(`scan run could not be started: ${describeError(e)}`);
  }
  let finished = false;
  try {
    const out = await collectStats(stats, () => work(totals));
    finished = true;
    return out;
  } finally {
    if (runId) {
      try {
        await db
          .update(schema.scanRuns)
          .set({ ...totals, ...stats, finishedAt: finished ? new Date() : null })
          .where(eq(schema.scanRuns.id, runId));
      } catch (e) {
        console.error(`scan run could not be recorded: ${describeError(e)}`);
      }
    }
  }
}
