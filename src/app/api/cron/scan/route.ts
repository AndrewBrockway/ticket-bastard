import { NextResponse, type NextRequest } from "next/server";
import { isNotNull, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { scanUser } from "@/lib/capture";
import { env } from "@/lib/env";
import { sweepInbound } from "@/lib/inbound";
import { purgeDueAccounts } from "@/lib/account-deletion";

export const maxDuration = 300;

/** Called by Vercel Cron. Purges accounts due for deletion, then scans every connected Gmail and Outlook inbox for new ticket emails. */
export async function GET(req: NextRequest) {
  const secret = env.cronSecret();
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Unauthorised", { status: 401 });
  }
  const db = await getDb();
  const users = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(or(isNotNull(schema.users.googleRefreshTokenEnc), isNotNull(schema.users.microsoftRefreshTokenEnc)));
  const results: Record<string, unknown> = {};
  // Accounts whose owners asked to delete them, once the grace period has run out. First, so a long run of scans can never crowd it out.
  results.accounts = await purgeDueAccounts();
  for (const u of users) {
    try {
      results[u.id] = await scanUser(u.id);
    } catch (e) {
      results[u.id] = { error: e instanceof Error ? e.message : "failed" };
    }
  }
  // Forwarded emails nobody fixed: clear their text after the retention window.
  results.inboundCleared = await sweepInbound();
  return NextResponse.json(results);
}
