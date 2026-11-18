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
  contactEmail: () => process.env.CONTACT_EMAIL ?? "ticketbastard@example.com",
  /** People who can approve or reject claims on venue and artist pages. Comma-separated emails. */
  adminEmails: () =>
    (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  /** Local only: lets you sign in as a seeded user without Google. Never enabled in production. */
  devLogin: () => process.env.DEV_LOGIN === "true" && process.env.NODE_ENV !== "production",
};
