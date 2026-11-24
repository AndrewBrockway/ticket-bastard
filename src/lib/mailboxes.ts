import type { schema } from "@/db";

type User = typeof schema.users.$inferSelect;

/** Which mailboxes a user has connected and when they were last read, for the Gigs home and the Mailboxes page. */
export function mailboxStatus(user: User) {
  const hasGmail = Boolean(user.googleRefreshTokenEnc);
  const hasOutlook = Boolean(user.microsoftRefreshTokenEnc);
  const lastScanAt = [hasGmail && user.lastScanAt, hasOutlook && user.microsoftLastScanAt]
    .filter((d): d is Date => d instanceof Date)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  return {
    hasGmail,
    hasOutlook,
    connected: hasGmail || hasOutlook,
    /** "Gmail", "Outlook" or "Gmail and Outlook"; empty when nothing is connected. */
    sources: [hasGmail && "Gmail", hasOutlook && "Outlook"].filter(Boolean).join(" and "),
    /** The most recent read across connected mailboxes, as "24 Nov 2026, 07:00", or null if none has been read. */
    lastScan: lastScanAt
      ? lastScanAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })
      : null,
  };
}
