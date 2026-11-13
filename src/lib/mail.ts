import "server-only";
import * as gmail from "./gmail";
import { getInboundAttachment, getInboundMessage, isInboundId } from "./inbound";

/** Reads an email from wherever it came from: the user's Gmail, or a copy forwarded to their Ticket Bastard address. */
export function getMessage(userId: string, id: string): Promise<gmail.ParsedMessage> {
  return isInboundId(id) ? getInboundMessage(userId, id) : gmail.getMessage(userId, id);
}

export function getAttachment(userId: string, messageId: string, attachmentId: string): Promise<Buffer> {
  return isInboundId(messageId) ? getInboundAttachment(userId, messageId, attachmentId) : gmail.getAttachment(userId, messageId, attachmentId);
}
