import "server-only";
import { googleFetch } from "./google";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

/** Senders that issue gig, theatre, comedy and festival tickets, or handle face-value resale, in the UK. */
export const PROVIDER_SENDERS = [
  "ticketmaster",
  "livenation",
  "seetickets",
  "gigantic",
  "dice.fm",
  "axs",
  "eventim",
  "skiddle",
  "ticketweb",
  "gigsandtours",
  "theticketsellers",
  "fane.co.uk",
  "twickets",
  "tixel",
  "viagogo",
  "stubhub",
  "ticketsolve",
  "trafalgar",
  "atgtickets",
  "boxoffice",
  "fatsoma",
  "eventbrite",
  "wegottickets",
  "ents24",
  "festicket",
  "citizenticket",
  "ticketswap",
];

/** Gmail query for candidate ticket emails. Deliberately broad: the classifier discards the noise. */
export function candidateQuery(afterEpochSeconds: number) {
  const senders = PROVIDER_SENDERS.map((s) => `from:${s}`).join(" OR ");
  const subjects =
    'subject:(ticket OR tickets OR e-ticket OR eticket OR "order confirmation" OR "booking confirmation" OR "your order" OR "you\'re going" OR "sold" OR postponed OR rescheduled OR cancelled)';
  return `after:${afterEpochSeconds} -category:promotions -category:social -in:chats ({${senders}} OR ${subjects})`;
}

type ListResponse = { messages?: { id: string; threadId: string }[]; nextPageToken?: string };

export async function listMessageIds(userId: string, q: string, max: number): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const p = new URLSearchParams({ q, maxResults: String(Math.min(100, max - ids.length)) });
    if (pageToken) p.set("pageToken", pageToken);
    const res = await googleFetch<ListResponse>(userId, `${API}/messages?${p}`);
    for (const m of res.messages ?? []) ids.push(m.id);
    pageToken = res.nextPageToken;
  } while (pageToken && ids.length < max);
  return ids;
}

type Part = {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: Part[];
};

type RawMessage = { id: string; threadId: string; internalDate: string; snippet: string; payload: Part };

export type Attachment = { attachmentId: string; fileName: string; mimeType: string; size: number };

export type ParsedMessage = {
  id: string;
  subject: string;
  from: string;
  date: Date;
  text: string;
  attachments: Attachment[];
};

export async function getMessage(userId: string, id: string): Promise<ParsedMessage> {
  const m = await googleFetch<RawMessage>(userId, `${API}/messages/${id}?format=full`);
  return parseMessage(m);
}

export function parseMessage(m: RawMessage): ParsedMessage {
  const headers = new Map((m.payload.headers ?? []).map((h) => [h.name.toLowerCase(), h.value]));
  let plain = "";
  let html = "";
  const attachments: Attachment[] = [];

  const walk = (p: Part) => {
    const mime = (p.mimeType ?? "").toLowerCase();
    if (p.filename && p.body?.attachmentId) {
      attachments.push({
        attachmentId: p.body.attachmentId,
        fileName: p.filename,
        mimeType: mime,
        size: p.body.size ?? 0,
      });
    } else if (mime === "text/plain" && p.body?.data) {
      plain += decodeB64(p.body.data) + "\n";
    } else if (mime === "text/html" && p.body?.data) {
      html += decodeB64(p.body.data) + "\n";
    }
    p.parts?.forEach(walk);
  };
  walk(m.payload);

  const fromHtml = html ? htmlToText(html) : "";
  const text = plain.trim().length > 200 ? plain : fromHtml || plain || m.snippet;

  return {
    id: m.id,
    subject: headers.get("subject") ?? "",
    from: headers.get("from") ?? "",
    date: new Date(Number(m.internalDate)),
    text: tidy(text),
    attachments,
  };
}

/** Attachments that are plausibly tickets (PDF, Apple Wallet pass, image tickets). */
export function ticketLikeAttachments(atts: Attachment[]) {
  return atts.filter((a) => {
    const n = a.fileName.toLowerCase();
    return n.endsWith(".pdf") || n.endsWith(".pkpass") || a.mimeType.includes("pdf") || a.mimeType.includes("pkpass");
  });
}

export async function getAttachment(userId: string, messageId: string, attachmentId: string): Promise<Buffer> {
  const res = await googleFetch<{ data: string }>(userId, `${API}/messages/${messageId}/attachments/${attachmentId}`);
  return Buffer.from(res.data, "base64url");
}

function decodeB64(data: string) {
  return Buffer.from(data, "base64url").toString("utf8");
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  pound: "£",
  euro: "€",
  ndash: "-",
  mdash: "-",
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  hellip: "...",
};

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, inner: string) => {
      const label = inner.replace(/<[^>]+>/g, " ").trim();
      // Keep links that help manage or download the booking; drop tracking-only links.
      return /ticket|order|manage|account|download|view|wallet|resale|sell/i.test(label) && href.length < 300
        ? ` ${label} [${href}] `
        : ` ${label} `;
    })
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|table)>/gi, "\n")
    .replace(/<\/(td|th)>/gi, " | ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m);
}

function tidy(s: string) {
  return s
    .replace(/\[\]\([^)]*\)/g, "")
    .replace(/[ \t ]+/g, " ")
    .replace(/(\s*\|\s*)+\n/g, "\n")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}
