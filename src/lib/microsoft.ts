import "server-only";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { env } from "./env";
import { encrypt, decrypt } from "./crypto";
import { ReauthRequired } from "./google";

/**
 * Microsoft (Outlook.com, Hotmail, Live and Microsoft 365) as a mail source.
 * Connected from an existing session only. It is never used to sign in or to match accounts by email,
 * because work-account email addresses are set by the tenant and aren't proof of ownership.
 */

const AUTHORITY = "https://login.microsoftonline.com/common/oauth2/v2.0";
export const GRAPH = "https://graph.microsoft.com/v1.0";

/** Read-only mail, the user's own profile (for the mailbox address), and a refresh token for the daily scan. */
export const MICROSOFT_SCOPES = ["offline_access", "https://graph.microsoft.com/User.Read", "https://graph.microsoft.com/Mail.Read"];

export class MicrosoftReauthRequired extends ReauthRequired {
  constructor() {
    super("Outlook access has expired. Connect Outlook again to keep scanning it.");
  }
}

export const microsoftEnabled = () => Boolean(env.microsoftClientId());
export const microsoftRedirectUri = () => `${env.appUrl()}/api/auth/microsoft/callback`;

export function microsoftAuthUrl(state: string) {
  const p = new URLSearchParams({
    client_id: env.microsoftClientId()!,
    redirect_uri: microsoftRedirectUri(),
    response_type: "code",
    response_mode: "query",
    scope: MICROSOFT_SCOPES.join(" "),
    // Always show the account picker, so people can choose which mailbox to connect.
    prompt: "select_account",
    state,
  });
  return `${AUTHORITY}/authorize?${p}`;
}

export type MicrosoftTokens = { access_token: string; expires_in: number; refresh_token?: string; scope?: string; error?: string };

async function tokenRequest(body: Record<string, string>): Promise<MicrosoftTokens> {
  const res = await fetch(`${AUTHORITY}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.microsoftClientId()!,
      client_secret: env.microsoftClientSecret(),
      scope: MICROSOFT_SCOPES.join(" "),
      ...body,
    }),
    cache: "no-store",
  });
  const json = (await res.json()) as MicrosoftTokens;
  if (!res.ok) {
    if (json.error === "invalid_grant" || json.error === "interaction_required") throw new MicrosoftReauthRequired();
    throw new Error(`Microsoft token request failed: ${json.error ?? res.status}`);
  }
  return json;
}

export const exchangeMicrosoftCode = (code: string) =>
  tokenRequest({ code, grant_type: "authorization_code", redirect_uri: microsoftRedirectUri() });

/** The connected mailbox's address, for display. Personal accounts often have no `mail`, only the sign-in name. */
export async function fetchMailboxAddress(accessToken: string): Promise<string> {
  const res = await fetch(`${GRAPH}/me?$select=mail,userPrincipalName`, {
    headers: { authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Could not read the Microsoft profile");
  const me = (await res.json()) as { mail?: string | null; userPrincipalName?: string };
  return (me.mail || me.userPrincipalName || "").toLowerCase();
}

export async function storeMicrosoftTokens(userId: string, t: MicrosoftTokens, mailbox?: string) {
  const db = await getDb();
  await db
    .update(schema.users)
    .set({
      microsoftAccessTokenEnc: await encrypt(t.access_token),
      microsoftTokenExpiresAt: new Date(Date.now() + t.expires_in * 1000),
      // Microsoft rotates refresh tokens: keep the newest one.
      ...(t.refresh_token ? { microsoftRefreshTokenEnc: await encrypt(t.refresh_token) } : {}),
      ...(mailbox ? { microsoftEmail: mailbox } : {}),
    })
    .where(eq(schema.users.id, userId));
}

/** Forgets the connection: tokens, mailbox and watermark. Bookings already found stay. */
export async function disconnectMicrosoft(userId: string) {
  const db = await getDb();
  await db
    .update(schema.users)
    .set({
      microsoftEmail: null,
      microsoftAccessTokenEnc: null,
      microsoftRefreshTokenEnc: null,
      microsoftTokenExpiresAt: null,
      microsoftLastScanAt: null,
    })
    .where(eq(schema.users.id, userId));
}

async function microsoftAccessToken(userId: string): Promise<string> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  if (!u?.microsoftRefreshTokenEnc) throw new MicrosoftReauthRequired();
  const fresh = u.microsoftTokenExpiresAt && u.microsoftTokenExpiresAt.getTime() > Date.now() + 60_000;
  if (fresh && u.microsoftAccessTokenEnc) return decrypt(u.microsoftAccessTokenEnc);
  const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: await decrypt(u.microsoftRefreshTokenEnc) });
  await storeMicrosoftTokens(userId, t);
  return t.access_token;
}

/** Authenticated Graph request. Asks for immutable IDs, so a message keeps its ID when the user files it away. */
export async function graphFetch(userId: string, url: string, headers: Record<string, string> = {}): Promise<Response> {
  const token = await microsoftAccessToken(userId);
  const res = await fetch(url.startsWith("http") ? url : `${GRAPH}${url}`, {
    headers: { authorization: `Bearer ${token}`, prefer: 'IdType="ImmutableId"', ...headers },
    cache: "no-store",
  });
  if (res.status === 401) throw new MicrosoftReauthRequired();
  if (!res.ok) throw new Error(`Microsoft Graph ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res;
}

export async function graphJson<T>(userId: string, url: string, headers: Record<string, string> = {}): Promise<T> {
  return (await (await graphFetch(userId, url, headers)).json()) as T;
}
