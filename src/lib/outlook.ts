import "server-only";
import { htmlToText, PROVIDER_SENDERS, type Attachment, type ParsedMessage } from "./gmail";
import { graphFetch, graphJson } from "./microsoft";

/** Outlook message IDs carry this prefix, so the rest of the app can route them (see mail.ts). */
export const OUTLOOK_PREFIX = "ms_";
export const isOutlookId = (id: string) => id.startsWith(OUTLOOK_PREFIX);
const rawId = (id: string) => encodeURIComponent(id.slice(OUTLOOK_PREFIX.length));

const SUBJECT_WORDS = ["ticket", "tickets", "e-ticket", "eticket", "confirmation", "sold", "postponed", "rescheduled", "cancelled"];

/**
 * KQL for Graph's $search: received since the watermark, and from a ticket seller or with a ticket-sounding subject.
 * Deliberately broad, like the Gmail query: the marketing filter and the classifier discard the noise.
 */
export function outlookSearch(since: Date) {
  const day = since.toISOString().slice(0, 10);
  const who = [...PROVIDER_SENDERS.map((s) => `from:${s}`), ...SUBJECT_WORDS.map((w) => `subject:${w}`)].join(" OR ");
  return `received>=${day} AND (${who})`;
}

type ListPage = { value?: { id: string }[]; "@odata.nextLink"?: string };

/** Candidate message IDs, newest first, prefixed for routing. */
export async function listOutlookIds(userId: string, since: Date, max: number): Promise<string[]> {
  const ids: string[] = [];
  // Percent-encode by hand: Graph expects %20 for spaces in $search, not the "+" URLSearchParams writes.
  const search = encodeURIComponent(`"${outlookSearch(since)}"`);
  let url: string | undefined = `/me/messages?$search=${search}&$select=id&$top=${Math.min(100, max)}`;
  while (url && ids.length < max) {
    const page: ListPage = await graphJson<ListPage>(userId, url);
    for (const m of page.value ?? []) ids.push(OUTLOOK_PREFIX + m.id);
    url = page["@odata.nextLink"];
  }
  return ids.slice(0, max);
}

type GraphMessage = {
  id: string;
  subject?: string | null;
  receivedDateTime?: string;
  from?: { emailAddress?: { name?: string; address?: string } };
  body?: { contentType?: string; content?: string };
  hasAttachments?: boolean;
};

type GraphAttachment = { "@odata.type"?: string; id: string; name?: string; contentType?: string; size?: number; isInline?: boolean };

export async function getOutlookMessage(userId: string, id: string): Promise<ParsedMessage> {
  const m = await graphJson<GraphMessage>(
    userId,
    `/me/messages/${rawId(id)}?$select=subject,from,receivedDateTime,body,hasAttachments`,
    { prefer: 'IdType="ImmutableId", outlook.body-content-type="html"' },
  );
  const body = m.body?.content ?? "";
  const text = m.body?.contentType?.toLowerCase() === "text" ? body : htmlToText(body);
  const sender = m.from?.emailAddress;
  const from = sender?.name && sender.address ? `${sender.name} <${sender.address}>` : (sender?.address ?? "");

  let attachments: Attachment[] = [];
  if (m.hasAttachments) {
    const list = await graphJson<{ value?: GraphAttachment[] }>(
      userId,
      `/me/messages/${rawId(id)}/attachments?$select=id,name,contentType,size,isInline`,
    );
    attachments = (list.value ?? [])
      // Only real files: forwarded emails (itemAttachment) and cloud links (referenceAttachment) have no bytes to read.
      .filter((a) => (a["@odata.type"] ?? "").endsWith("fileAttachment") && a.name)
      .map((a) => ({
        attachmentId: a.id,
        fileName: a.name!,
        mimeType: (a.contentType ?? "application/octet-stream").toLowerCase(),
        size: a.size ?? 0,
      }));
  }

  return {
    id,
    subject: m.subject ?? "",
    from,
    date: m.receivedDateTime ? new Date(m.receivedDateTime) : new Date(),
    text,
    attachments,
  };
}

export async function getOutlookAttachment(userId: string, messageId: string, attachmentId: string): Promise<Buffer> {
  const res = await graphFetch(userId, `/me/messages/${rawId(messageId)}/attachments/${encodeURIComponent(attachmentId)}/$value`);
  return Buffer.from(await res.arrayBuffer());
}
