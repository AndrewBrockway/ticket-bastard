import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { env } from "./env";
import { candidateQuery, getMessage, listMessageIds } from "./gmail";
import { extract, looksLikeMarketing } from "./extract";
import { applyExtraction, type Outcome } from "./persist";
import { ReauthRequired } from "./google";

export type ScanSummary = {
  scanned: number;
  newBookings: number;
  transfers: number;
  resales: number;
  changes: number;
  ignored: number;
  needsAttention: number;
  errors: number;
  reauth?: boolean;
  /** More candidate emails are waiting; run again to continue. */
  more?: boolean;
};

/** Scan one user's Gmail for new ticket emails and fold them into their bookings. */
export async function scanUser(userId: string, opts: { full?: boolean } = {}): Promise<ScanSummary> {
  const db = await getDb();
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  const summary: ScanSummary = {
    scanned: 0,
    newBookings: 0,
    transfers: 0,
    resales: 0,
    changes: 0,
    ignored: 0,
    needsAttention: 0,
    errors: 0,
  };

  const lookbackMs = env.scanLookbackDays() * 86_400_000;
  const since =
    !opts.full && user.lastScanAt ? user.lastScanAt.getTime() - 2 * 86_400_000 : Date.now() - lookbackMs;

  let ids: string[];
  try {
    // List well beyond the per-run cap so repeated runs work through a busy inbox instead of re-reading the newest.
    ids = await listMessageIds(userId, candidateQuery(Math.floor(since / 1000)), Math.min(500, env.scanMaxMessages() * 6));
  } catch (e) {
    if (e instanceof ReauthRequired) return { ...summary, reauth: true };
    throw e;
  }
  if (ids.length) {
    const done = await db
      .select({ id: schema.processedMessages.messageId })
      .from(schema.processedMessages)
      .where(and(eq(schema.processedMessages.userId, userId), inArray(schema.processedMessages.messageId, ids)));
    const seen = new Set(done.map((d) => d.id));
    ids = ids.filter((id) => !seen.has(id));
  }
  const more = ids.length > env.scanMaxMessages();
  // The list is newest first; work from the oldest so purchases land before the resale emails that refer to them.
  ids = ids.slice(-env.scanMaxMessages());

  // Oldest first, so a purchase is recorded before the resale or change emails that refer to it.
  ids.reverse();
  const today = new Date();

  for (const id of ids) {
    summary.scanned++;
    let result: Outcome;
    let subject = "";
    try {
      const msg = await getMessage(userId, id);
      subject = msg.subject;
      if (looksLikeMarketing(msg.subject)) {
        result = { outcome: "ignored", detail: "Looks like marketing" };
      } else {
        const x = await extract(msg, today);
        result = await applyExtraction(userId, msg, x);
      }
    } catch (e) {
      if (e instanceof ReauthRequired) {
        summary.reauth = true;
        break;
      }
      result = { outcome: "error", detail: e instanceof Error ? e.message.slice(0, 300) : "Unknown error" };
    }
    tally(summary, result.outcome);
    await db
      .insert(schema.processedMessages)
      .values({ userId, messageId: id, outcome: result.outcome, subject: subject.slice(0, 200), detail: result.detail ?? null })
      .onConflictDoNothing();
  }

  // Only move the watermark once the backlog is cleared, so the next run picks up where this one stopped.
  if (!summary.reauth && !more) {
    await db.update(schema.users).set({ lastScanAt: new Date() }).where(eq(schema.users.id, userId));
  }
  return { ...summary, more };
}

function tally(s: ScanSummary, outcome: string) {
  if (outcome === "booking") s.newBookings++;
  else if (outcome === "transfer") s.transfers++;
  else if (outcome === "resale") s.resales++;
  else if (outcome === "change") s.changes++;
  else if (outcome === "ignored" || outcome === "duplicate") s.ignored++;
  else if (outcome === "error") s.errors++;
  else s.needsAttention++;
}
