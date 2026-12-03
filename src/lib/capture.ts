import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { ZodError } from "zod";
import { getDb, schema } from "@/db";
import { env } from "./env";
import { candidateQuery, listMessageIds, ticketLikeAttachments, type ParsedMessage } from "./gmail";
import { getAttachment, getMessage } from "./mail";
import { releaseInbound } from "./inbound";
import { listOutlookIds } from "./outlook";
import { extract, looksLikeMarketing, looksLikeTravel, wantsPdfPass, type Extraction, type PdfAttachment } from "./extract";
import { applyExtraction, type Outcome } from "./persist";
import { ReauthRequired } from "./google";
import { noteError, type ErrorKind } from "./scan-stats";

export type ScanSummary = {
  scanned: number;
  newBookings: number;
  transfers: number;
  resales: number;
  changes: number;
  ignored: number;
  needsAttention: number;
  errors: number;
  /** Gmail needs reconnecting. */
  reauth?: boolean;
  /** Outlook needs reconnecting. Gmail, if connected, was still scanned. */
  reauthOutlook?: boolean;
  /** More candidate emails are waiting; run again to continue. */
  more?: boolean;
};

type User = typeof schema.users.$inferSelect;

/** A connected mailbox the scan reads from, with its own watermark. */
type Source = {
  name: "gmail" | "outlook";
  lastScanAt: Date | null;
  list: (since: Date, max: number) => Promise<string[]>;
  markScanned: (at: Date) => Promise<void>;
};

function sourcesFor(user: User, db: Awaited<ReturnType<typeof getDb>>): Source[] {
  const sources: Source[] = [];
  if (user.googleRefreshTokenEnc) {
    sources.push({
      name: "gmail",
      lastScanAt: user.lastScanAt,
      list: (since, max) => listMessageIds(user.id, candidateQuery(Math.floor(since.getTime() / 1000)), max),
      markScanned: async (at) => void (await db.update(schema.users).set({ lastScanAt: at }).where(eq(schema.users.id, user.id))),
    });
  }
  if (user.microsoftRefreshTokenEnc) {
    sources.push({
      name: "outlook",
      lastScanAt: user.microsoftLastScanAt,
      list: (since, max) => listOutlookIds(user.id, since, max),
      markScanned: async (at) =>
        void (await db.update(schema.users).set({ microsoftLastScanAt: at }).where(eq(schema.users.id, user.id))),
    });
  }
  return sources;
}

/** Scan each of the user's connected mailboxes for new ticket emails and fold them into their bookings. */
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
  const flagReauth = (s: Source) => (s.name === "gmail" ? (summary.reauth = true) : (summary.reauthOutlook = true));
  const lookbackMs = env.scanLookbackDays() * 86_400_000;
  const today = new Date();
  // One per-run budget shared across mailboxes, so a run stays inside the function time limit.
  let budget = env.scanMaxMessages();
  let more = false;

  for (const source of sourcesFor(user, db)) {
    if (budget <= 0) {
      more = true;
      break;
    }
    const since = new Date(
      !opts.full && source.lastScanAt ? source.lastScanAt.getTime() - 2 * 86_400_000 : Date.now() - lookbackMs,
    );

    let ids: string[];
    try {
      // List well beyond the per-run cap so repeated runs work through a busy inbox instead of re-reading the newest.
      ids = await source.list(since, Math.min(500, env.scanMaxMessages() * 6));
    } catch (e) {
      if (e instanceof ReauthRequired) {
        flagReauth(source);
        continue;
      }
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
    const sourceMore = ids.length > budget;
    // The list is newest first. Take the oldest, then read them oldest first,
    // so a purchase is recorded before the resale or change emails that refer to it.
    ids = ids.slice(-budget).reverse();

    let reauth = false;
    for (const id of ids) {
      summary.scanned++;
      budget--;
      const result = await processMessage(userId, id, today);
      if (result.outcome === "reauth") {
        flagReauth(source);
        reauth = true;
        break;
      }
      tally(summary, result.outcome);
    }

    // Only move the watermark once the backlog is cleared, so the next run picks up where this one stopped.
    if (!reauth && !sourceMore) await source.markScanned(new Date());
    more ||= sourceMore;
  }
  return { ...summary, more };
}

/**
 * Reads one email, decides what it is, applies it, and records the outcome in the scan log.
 * `force` re-reads an email already in the log (used by "Read again").
 */
/**
 * Reads an email with Claude. If the text alone isn't enough (typically tickets emailed to yourself),
 * reads it again with up to two of its ticket PDFs.
 */
export async function readEmail(userId: string, msg: ParsedMessage, today = new Date()): Promise<Extraction> {
  const first = await extract(msg, today, [], userId);
  if (!wantsPdfPass(first, msg.subject, msg.from)) return first;
  const pdfs = ticketLikeAttachments(msg.attachments)
    .filter((a) => a.fileName.toLowerCase().endsWith(".pdf") || a.mimeType.includes("pdf"))
    .filter((a) => a.size <= MAX_PDF_BYTES)
    .slice(0, 2);
  if (!pdfs.length) return first;
  const loaded: PdfAttachment[] = [];
  for (const a of pdfs) loaded.push({ fileName: a.fileName, data: await getAttachment(userId, msg.id, a.attachmentId) });
  return extract(msg, today, loaded, userId);
}

const MAX_PDF_BYTES = 5_000_000;

export async function processMessage(userId: string, id: string, today = new Date(), force = false): Promise<Outcome> {
  const db = await getDb();
  let result: Outcome;
  let subject = "";
  // The step under way, so a failure can be filed under what broke.
  let step: ErrorKind = "fetch";
  try {
    const msg = await getMessage(userId, id);
    subject = msg.subject;
    if (!force && looksLikeMarketing(msg.subject, msg.from)) {
      result = { outcome: "ignored", detail: "Looks like marketing" };
    } else if (!force && looksLikeTravel(msg.subject, msg.from)) {
      result = { outcome: "ignored", detail: "Looks like travel, not a gig" };
    } else {
      step = "model";
      const x = await readEmail(userId, msg, today);
      step = "persist";
      result = await applyExtraction(userId, msg, x);
    }
  } catch (e) {
    if (e instanceof ReauthRequired) return { outcome: "reauth" };
    // A ZodError means the model answered, but not in the shape asked for.
    const errorKind = e instanceof ZodError ? "schema" : step;
    noteError(errorKind);
    result = { outcome: "error", detail: e instanceof Error ? e.message.slice(0, 300) : "Unknown error", errorKind };
  }
  await recordOutcome(userId, id, result, subject, db);
  return result;
}

/** Writes or updates an email's line in the scan log. */
export async function recordOutcome(userId: string, id: string, result: Outcome, subject?: string, db?: Awaited<ReturnType<typeof getDb>>) {
  db ??= await getDb();
  const row = {
    outcome: result.outcome,
    detail: result.detail ?? null,
    errorKind: result.outcome === "error" ? (result.errorKind ?? null) : null,
    processedAt: new Date(),
    ...(subject !== undefined ? { subject: subject.slice(0, 200) } : {}),
  };
  await db
    .insert(schema.processedMessages)
    .values({ userId, messageId: id, subject: subject?.slice(0, 200) ?? null, ...row })
    .onConflictDoUpdate({ target: [schema.processedMessages.userId, schema.processedMessages.messageId], set: row });
  // Forwarded mail: once handled, drop the email's text and any attachments that aren't ticket files.
  await releaseInbound(userId, id, result.outcome);
}

/**
 * The user's own fix for an email the app couldn't place: apply it to a booking they chose.
 * Resale and change emails update that booking; anything else attaches its ticket files and details.
 */
export async function attachEmailToBooking(userId: string, messageId: string, bookingId: string): Promise<Outcome> {
  try {
    const msg = await getMessage(userId, messageId);
    const x = await readEmail(userId, msg);
    const result = await applyExtraction(userId, msg, x, { bookingId });
    // An unmatched resale stays visible if it still can't be applied; anything that worked is marked attached.
    await recordOutcome(userId, messageId, result.outcome === "error" ? result : { ...result, outcome: "attached" }, msg.subject);
    return result;
  } catch (e) {
    if (e instanceof ReauthRequired) return { outcome: "reauth" };
    return { outcome: "error", detail: e instanceof Error ? e.message.slice(0, 300) : "Unknown error" };
  }
}

/** Prefill for "Create a gig from this email": whatever Claude could read, PDFs included. */
export async function draftFromEmail(userId: string, messageId: string) {
  const msg = await getMessage(userId, messageId);
  const x = await readEmail(userId, msg);
  return { msg, x };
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
