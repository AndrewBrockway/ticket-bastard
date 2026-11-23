import "server-only";
import * as gmail from "./gmail";
import { getInboundAttachment, getInboundMessage, isInboundId } from "./inbound";
import { getOutlookAttachment, getOutlookMessage, isOutlookId } from "./outlook";

/** Reads an email from wherever it came from: the user's Gmail or Outlook, or a copy forwarded to their Ticket Bastard address. */
export function getMessage(userId: string, id: string): Promise<gmail.ParsedMessage> {
  if (isInboundId(id)) return getInboundMessage(userId, id);
  if (isOutlookId(id)) return getOutlookMessage(userId, id);
  return gmail.getMessage(userId, id);
}

export function getAttachment(userId: string, messageId: string, attachmentId: string): Promise<Buffer> {
  if (isInboundId(messageId)) return getInboundAttachment(userId, messageId, attachmentId);
  if (isOutlookId(messageId)) return getOutlookAttachment(userId, messageId, attachmentId);
  return gmail.getAttachment(userId, messageId, attachmentId);
}
