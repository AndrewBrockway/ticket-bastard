import "server-only";
import { and, eq, isNull, lt, ne, notInArray, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { BRAND } from "./brand";
import { env } from "./env";
import { sendMail } from "./mailer";
import { randomToken } from "./crypto";
import { htmlToText, PROVIDER_SENDERS, type Attachment, type ParsedMessage } from "./gmail";

/** Message IDs for forwarded mail carry this prefix, so the rest of the app can tell them from Gmail IDs. */
export const INBOUND_PREFIX = "in_";
export const isInboundId = (id: string) => id.startsWith(INBOUND_PREFIX);

const MAX_ATTACHMENT_BYTES = 8_000_000;

/* ---------- Addresses ---------- */

/** The user's personal forwarding address, creating their alias on first use. Null when forwarding isn't configured. */
export async function forwardingAddress(userId: string): Promise<string | null> {
  const base = env.inboundAddress();
  if (!base || !base.includes("@")) return null;
  const db = await getDb();
  const [u] = await db.select({ alias: schema.users.inboundAlias }).from(schema.users).where(eq(schema.users.id, userId));
  let alias = u?.alias;
  if (!alias) {
    alias = randomToken(6).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8).padEnd(8, "x");
    await db.update(schema.users).set({ inboundAlias: alias }).where(eq(schema.users.id, userId));
  }
  const [local, domain] = base.split("@");
  return `${local.split("+")[0]}+${alias}@${domain}`;
}

/* ---------- Postmark payload ---------- */

export type PostmarkInbound = {
  MessageID?: string;
  From?: string;
  FromFull?: { Email?: string; Name?: string };
  To?: string;
  ToFull?: { Email?: string; MailboxHash?: string }[];
  OriginalRecipient?: string;
  MailboxHash?: string;
  Subject?: string;
  Date?: string;
  TextBody?: string;
  HtmlBody?: string;
  Attachments?: { Name?: string; Content?: string; ContentType?: string; ContentLength?: number }[];
};

/** Finds the alias in the recipient: Postmark's MailboxHash, or the part after "+" in any recipient address. */
export function aliasFrom(p: PostmarkInbound): string | null {
  if (p.MailboxHash) return p.MailboxHash.toLowerCase();
  const addresses = [p.OriginalRecipient, ...(p.ToFull ?? []).map((t) => t.Email), p.To].filter(Boolean) as string[];
  for (const a of addresses) {
    const hash = a.match(/\+([a-z0-9]+)@/i)?.[1];
    if (hash) return hash.toLowerCase();
  }
  return null;
}

const emailOf = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();

/**
 * Forwarded by hand, the email is "from" the user and the ticket seller is in the quoted header.
 * Pulls that original sender out so provider detection still works.
 */
export function originalSender(text: string): string | null {
  const block = text.split(/-{3,}\s*Forwarded message\s*-{3,}|Begin forwarded message:/i)[1];
  if (!block) return null;
  return block.match(/^\s*From:\s*(.+)$/im)?.[1]?.trim() ?? null;
}

const fromProvider = (from: string) => {
  const f = from.toLowerCase();
  return PROVIDER_SENDERS.some((p) => f.includes(p));
};

export type InboundResult =
  | { status: "stored"; userId: string; messageId: string }
  | { status: "duplicate"; userId: string; messageId: string }
  | { status: "rejected"; reason: string; wrongSender?: { userId: string; sender: string } };

/**
 * Stores a forwarded email against its user. Accepted when it comes from the user's own address
 * (forwarded by hand) or from a known ticket seller (an automatic forwarding rule keeps the original sender).
 */
export async function storeInbound(p: PostmarkInbound): Promise<InboundResult> {
  const alias = aliasFrom(p);
  if (!alias) return { status: "rejected", reason: "No alias in recipient" };
  const db = await getDb();
  const [user] = await db.select().from(schema.users).where(eq(schema.users.inboundAlias, alias));
  if (!user) return { status: "rejected", reason: "Unknown alias" };

  const sender = (p.FromFull?.Email ?? emailOf(p.From ?? "")).toLowerCase();
  if (sender !== user.email.toLowerCase() && !fromProvider(sender)) {
    return {
      status: "rejected",
      reason: "Sender is neither the account holder nor a ticket seller",
      wrongSender: { userId: user.id, sender },
    };
  }

  if (p.MessageID) {
    const [seen] = await db
      .select({ id: schema.inboundMessages.id })
      .from(schema.inboundMessages)
      .where(and(eq(schema.inboundMessages.userId, user.id), eq(schema.inboundMessages.providerMessageId, p.MessageID)));
    if (seen) return { status: "duplicate", userId: user.id, messageId: INBOUND_PREFIX + seen.id };
  }

  const plain = p.TextBody ?? "";
  const text = plain.trim().length > 200 ? plain : p.HtmlBody ? htmlToText(p.HtmlBody) : plain;
  const from = sender === user.email.toLowerCase() ? (originalSender(plain || text) ?? p.From ?? sender) : (p.From ?? sender);

  const [row] = await db
    .insert(schema.inboundMessages)
    .values({
      userId: user.id,
      providerMessageId: p.MessageID ?? null,
      fromAddress: from.slice(0, 300),
      subject: (p.Subject ?? "").replace(/^\s*(fwd?|fw):\s*/i, "").slice(0, 500),
      text: text.replace(/\n\s*\n+/g, "\n").trim().slice(0, 200_000),
      receivedAt: p.Date && !Number.isNaN(Date.parse(p.Date)) ? new Date(p.Date) : new Date(),
    })
    .returning();

  const files = (p.Attachments ?? []).filter(
    (a) => a.Content && a.Name && (a.ContentLength ?? Buffer.byteLength(a.Content, "base64")) <= MAX_ATTACHMENT_BYTES,
  );
  if (files.length) {
    await db.insert(schema.inboundAttachments).values(
      files.map((a) => ({
        messageId: row.id,
        fileName: a.Name!,
        mimeType: (a.ContentType ?? "application/octet-stream").toLowerCase(),
        size: a.ContentLength ?? Buffer.byteLength(a.Content!, "base64"),
        dataB64: a.Content!,
      })),
    );
  }
  return { status: "stored", userId: user.id, messageId: INBOUND_PREFIX + row.id };
}

/* ---------- Dropped forwards ---------- */

const NOTICE_GAP_MS = 24 * 3_600_000;

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * Tells the account holder that a forward was dropped because it came from another address.
 * Goes to the holder, never the sender: an automatic forwarding rule keeps the original sender,
 * so replying would mail strangers. At most one notice a day. Returns whether one was sent.
 */
export async function noticeDroppedForward(userId: string, sender: string, now = new Date()): Promise<boolean> {
  const db = await getDb();
  const [user] = await db
    .update(schema.users)
    .set({ inboundNoticeAt: now })
    .where(
      and(
        eq(schema.users.id, userId),
        or(isNull(schema.users.inboundNoticeAt), lt(schema.users.inboundNoticeAt, new Date(now.getTime() - NOTICE_GAP_MS))),
      ),
    )
    .returning({ email: schema.users.email });
  if (!user) return false;

  const from = sender.slice(0, 254);
  const lines = [
    `An email sent to your ${BRAND} forwarding address from ${from} was not added.`,
    `We only take forwards sent from ${user.email}, the address you sign in with, or sent straight from a ticket seller.`,
    `To add it, forward it again from ${user.email}. If you'd rather use ${from}, sign in with that address and use the forwarding address on its Mailboxes page.`,
    "We haven't kept the email. We send this notice at most once a day.",
  ];
  await sendMail({
    to: user.email,
    subject: `${BRAND} couldn't add a forwarded email`,
    text: lines.join("\n\n"),
    html: lines.map((l, i) => `<p${i === lines.length - 1 ? ' style="color:#666"' : ""}>${escapeHtml(l)}</p>`).join(""),
  });
  return true;
}

/* ---------- Reading back ---------- */

const rawId = (id: string) => id.slice(INBOUND_PREFIX.length);

export async function getInboundMessage(userId: string, id: string): Promise<ParsedMessage> {
  const db = await getDb();
  const [m] = await db
    .select()
    .from(schema.inboundMessages)
    .where(and(eq(schema.inboundMessages.id, rawId(id)), eq(schema.inboundMessages.userId, userId)));
  if (!m) throw new Error("Forwarded email not found");
  const atts = await db
    .select({
      id: schema.inboundAttachments.id,
      fileName: schema.inboundAttachments.fileName,
      mimeType: schema.inboundAttachments.mimeType,
      size: schema.inboundAttachments.size,
    })
    .from(schema.inboundAttachments)
    .where(eq(schema.inboundAttachments.messageId, m.id));
  const attachments: Attachment[] = atts.map((a) => ({ attachmentId: a.id, fileName: a.fileName, mimeType: a.mimeType, size: a.size }));
  return { id, subject: m.subject, from: m.fromAddress, date: m.receivedAt, text: m.text, attachments };
}

export async function getInboundAttachment(userId: string, messageId: string, attachmentId: string): Promise<Buffer> {
  const db = await getDb();
  const [a] = await db
    .select({ data: schema.inboundAttachments.dataB64 })
    .from(schema.inboundAttachments)
    .innerJoin(schema.inboundMessages, eq(schema.inboundMessages.id, schema.inboundAttachments.messageId))
    .where(
      and(
        eq(schema.inboundAttachments.id, attachmentId),
        eq(schema.inboundAttachments.messageId, rawId(messageId)),
        eq(schema.inboundMessages.userId, userId),
      ),
    );
  if (!a) throw new Error("Attachment not found");
  return Buffer.from(a.data, "base64");
}

/* ---------- Retention ---------- */

/** Outcomes that leave an email waiting for the user's fix, so its text is still needed. */
const AWAITING_FIX = new Set(["unreadable", "unmatched", "error"]);

/** How long an unplaced forwarded email keeps its text before it is cleared anyway. */
export const INBOUND_RETENTION_DAYS = 30;

/**
 * Clears a forwarded email's text once it has been handled, and deletes attachments that did not
 * become ticket files. Kept: the scan-log line, and ticket files the user can still open.
 */
export async function releaseInbound(userId: string, id: string, outcome: string): Promise<void> {
  if (!isInboundId(id) || AWAITING_FIX.has(outcome)) return;
  const db = await getDb();
  const [m] = await db
    .select({ id: schema.inboundMessages.id })
    .from(schema.inboundMessages)
    .where(and(eq(schema.inboundMessages.id, rawId(id)), eq(schema.inboundMessages.userId, userId)));
  if (!m) return;
  await db.update(schema.inboundMessages).set({ text: "" }).where(eq(schema.inboundMessages.id, m.id));
  const keep = (
    await db.select({ id: schema.ticketFiles.attachmentId }).from(schema.ticketFiles).where(eq(schema.ticketFiles.messageId, id))
  ).map((k) => k.id);
  await db
    .delete(schema.inboundAttachments)
    .where(
      keep.length
        ? and(eq(schema.inboundAttachments.messageId, m.id), notInArray(schema.inboundAttachments.id, keep))
        : eq(schema.inboundAttachments.messageId, m.id),
    );
}

/** Daily sweep: clears the text of forwarded emails older than the retention window. Returns how many. */
export async function sweepInbound(now = new Date()): Promise<number> {
  const db = await getDb();
  const cutoff = new Date(now.getTime() - INBOUND_RETENTION_DAYS * 86_400_000);
  const rows = await db
    .update(schema.inboundMessages)
    .set({ text: "" })
    .where(and(lt(schema.inboundMessages.receivedAt, cutoff), ne(schema.inboundMessages.text, "")))
    .returning({ id: schema.inboundMessages.id });
  return rows.length;
}
