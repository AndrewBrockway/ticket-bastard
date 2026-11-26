import { NextResponse, type NextRequest } from "next/server";
import { isNotNull, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { scanUser } from "@/lib/capture";
import { env } from "@/lib/env";
import { sweepInbound } from "@/lib/inbound";
import { purgeDueAccounts } from "@/lib/account-deletion";
import { heartbeat } from "@/lib/heartbeat";
import { addScan, recordRun } from "@/lib/scan-runs";

export const maxDuration = 300;

/**
 * Called by Vercel Cron. Purges accounts due for deletion, then scans every connected Gmail and Outlook inbox for new ticket emails.
 * Each run leaves a scan_runs row and pings the heartbeat, so a run that failed or never happened can be noticed.
 */
export async function GET(req: NextRequest) {
  const secret = env.cronSecret();
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Unauthorised", { status: 401 });
  }
  await heartbeat("start");
  try {
    const { results, purgeFailed } = await recordRun("cron", async (totals) => {
      const db = await getDb();
      const users = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(or(isNotNull(schema.users.googleRefreshTokenEnc), isNotNull(schema.users.microsoftRefreshTokenEnc)));
      const results: Record<string, unknown> = {};
      // Accounts whose owners asked to delete them, once the grace period has run out. First, so a long run of scans can never crowd it out.
      const accounts = await purgeDueAccounts();
      results.accounts = accounts;
      totals.purged = accounts.purged;
      totals.purgeFailed = accounts.failed;
      for (const u of users) {
        try {
          const summary = await scanUser(u.id);
          addScan(totals, summary);
          results[u.id] = summary;
        } catch (e) {
          totals.usersFailed++;
          results[u.id] = { error: e instanceof Error ? e.message : "failed" };
        }
      }
      // Forwarded emails nobody fixed: clear their text after the retention window.
      totals.inboundCleared = await sweepInbound();
      results.inboundCleared = totals.inboundCleared;
      return { results, purgeFailed: accounts.failed };
    });
    // A purge that failed is a broken promise to someone who asked to leave, so it counts as a failed run.
    await heartbeat(purgeFailed ? "fail" : "success");
    return NextResponse.json(results);
  } catch (e) {
    await heartbeat("fail");
    throw e;
  }
}
