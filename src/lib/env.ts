import "server-only";

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}. See README "Configure".`);
  return v;
}

export const env = {
  appUrl: () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, ""),
  appSecret: () => req("APP_SECRET"),
  googleClientId: () => req("GOOGLE_CLIENT_ID"),
  googleClientSecret: () => req("GOOGLE_CLIENT_SECRET"),
  anthropicKey: () => req("ANTHROPIC_API_KEY"),
  anthropicModel: () => process.env.ANTHROPIC_MODEL ?? "claude-haiku-5-5",
  scanLookbackDays: () => Number(process.env.SCAN_LOOKBACK_DAYS ?? 365),
  scanMaxMessages: () => Number(process.env.SCAN_MAX_MESSAGES ?? 60),
  cronSecret: () => process.env.CRON_SECRET,
  /** Ping address of the outside watchdog for the daily cron (Healthchecks.io or similar). A secret. Unset: no pings. */
  heartbeatUrl: () => process.env.HEARTBEAT_URL?.replace(/\/$/, "") || undefined,
  contactEmail: () => process.env.CONTACT_EMAIL ?? "ticketbastard@example.com",
  /** People who can approve or reject claims on venue and artist pages. Comma-separated emails. */
  adminEmails: () =>
    (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  /**
   * Fixed monthly costs to show on the admin dashboard, as "Name=amount" pairs separated by commas,
   * e.g. "Vercel=$0 (Hobby), Supabase=$0 (Free), Domain=£12 a year". Shown as written; nothing is added up.
   */
  monthlyCosts: () =>
    (process.env.MONTHLY_COSTS ?? "")
      .split(",")
      .map((pair): [string, string] => {
        const at = pair.indexOf("=");
        return at < 0 ? [pair.trim(), ""] : [pair.slice(0, at).trim(), pair.slice(at + 1).trim()];
      })
      .filter(([name, amount]) => name && amount),

  /** Postmark server token for sending sign-in links. Unset locally: links are printed to the server log instead. */
  postmarkToken: () => process.env.POSTMARK_SERVER_TOKEN,
  mailFrom: () => process.env.MAIL_FROM ?? "Ticket Bastard <hello@example.com>",
  /**
   * Base forwarding address, e.g. tickets@in.gigtab.app or your Postmark inbound address.
   * Each user gets tickets+ALIAS@... Unset hides forwarding in the app.
   */
  inboundAddress: () => process.env.INBOUND_ADDRESS,
  /** Password Postmark sends (basic auth) when it posts inbound mail to /api/inbound. */
  inboundWebhookSecret: () => process.env.INBOUND_WEBHOOK_SECRET,
  /** Microsoft Entra app (personal and work accounts) for reading Outlook mail. Unset hides "Connect Outlook". */
  microsoftClientId: () => process.env.MICROSOFT_CLIENT_ID,
  microsoftClientSecret: () => req("MICROSOFT_CLIENT_SECRET"),
  /** Local only: lets you sign in as a seeded user without Google. Never enabled in production. */
  devLogin: () => process.env.DEV_LOGIN === "true" && process.env.NODE_ENV !== "production",
};
