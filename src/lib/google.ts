import "server-only";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { env } from "./env";
import { encrypt, decrypt } from "./crypto";

/** Signing in asks for identity only. Mail and calendar access is a separate, optional step: see MAILBOX_SCOPES. */
export const SIGNIN_SCOPES = ["openid", "email", "profile"];

/** "Connect Gmail", from the Mailboxes page. `email` tells us which mailbox was connected. */
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
/** Calendar is limited to events on calendars the user owns: enough to add a gig to their primary calendar and invite people, without reach into calendars shared with them. */
export const MAILBOX_SCOPES = ["openid", "email", GMAIL_SCOPE, "https://www.googleapis.com/auth/calendar.events.owned"];

export class ReauthRequired extends Error {
  constructor(msg = "Gmail access has expired. Connect Gmail again from Mailboxes.") {
    super(msg);
  }
}

export const redirectUri = () => `${env.appUrl()}/api/auth/callback`;

const authUrl = (params: Record<string, string>) =>
  `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: env.googleClientId(),
    redirect_uri: redirectUri(),
    response_type: "code",
    ...params,
  })}`;

/** "Continue with Google": name and email only, no tokens kept. */
export const signInUrl = (state: string) => authUrl({ scope: SIGNIN_SCOPES.join(" "), prompt: "select_account", state });

/** "Connect Gmail": read-only mail and calendar events for someone already signed in. */
export const connectUrl = (state: string) =>
  authUrl({
    scope: MAILBOX_SCOPES.join(" "),
    access_type: "offline",
    // consent forces Google to return a refresh token every time, which matters in Testing mode (7-day expiry).
    prompt: "consent",
    state,
  });

type TokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
  error?: string;
};

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.googleClientId(),
      client_secret: env.googleClientSecret(),
      ...body,
    }),
    cache: "no-store",
  });
  const json = (await res.json()) as TokenResponse;
  if (!res.ok) {
    if (json.error === "invalid_grant") throw new ReauthRequired();
    throw new Error(`Google token request failed: ${json.error ?? res.status}`);
  }
  return json;
}

export async function exchangeCode(code: string) {
  return tokenRequest({ code, grant_type: "authorization_code", redirect_uri: redirectUri() });
}

export async function fetchProfile(accessToken: string) {
  const res = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Could not read Google profile");
  return (await res.json()) as { email: string; email_verified?: boolean; name?: string; picture?: string };
}

/** `mailbox` is the connected Gmail address, set when the connection is made and left alone on refresh. */
export async function storeTokens(userId: string, t: TokenResponse, mailbox?: string) {
  const db = await getDb();
  await db
    .update(schema.users)
    .set({
      googleAccessTokenEnc: await encrypt(t.access_token),
      googleTokenExpiresAt: new Date(Date.now() + t.expires_in * 1000),
      ...(t.refresh_token ? { googleRefreshTokenEnc: await encrypt(t.refresh_token) } : {}),
      ...(mailbox ? { googleEmail: mailbox.toLowerCase() } : {}),
    })
    .where(eq(schema.users.id, userId));
}

/**
 * Forgets the Gmail connection: asks Google to revoke our access, then drops the tokens, mailbox and watermark.
 * Bookings already found stay, and the user can still sign in with Google afterwards.
 */
export async function disconnectGoogle(userId: string) {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  if (u?.googleRefreshTokenEnc) {
    try {
      await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: await decrypt(u.googleRefreshTokenEnc) }),
        cache: "no-store",
      });
    } catch {
      // Revoking is best effort: a dead token or a network blip mustn't stop us forgetting the connection.
    }
  }
  await db
    .update(schema.users)
    .set({ googleEmail: null, googleAccessTokenEnc: null, googleRefreshTokenEnc: null, googleTokenExpiresAt: null, lastScanAt: null })
    .where(eq(schema.users.id, userId));
}

/** Returns a valid access token, refreshing if needed. */
export async function accessTokenFor(userId: string): Promise<string> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  if (!u?.googleRefreshTokenEnc) throw new ReauthRequired();
  const fresh = u.googleTokenExpiresAt && u.googleTokenExpiresAt.getTime() > Date.now() + 60_000;
  if (fresh && u.googleAccessTokenEnc) return decrypt(u.googleAccessTokenEnc);
  const t = await tokenRequest({
    grant_type: "refresh_token",
    refresh_token: await decrypt(u.googleRefreshTokenEnc),
  });
  await storeTokens(userId, t);
  return t.access_token;
}

/** Authenticated JSON fetch against a Google API. */
export async function googleFetch<T>(userId: string, url: string, init: RequestInit = {}): Promise<T> {
  const token = await accessTokenFor(userId);
  const res = await fetch(url, {
    ...init,
    headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}`, "content-type": "application/json" },
    cache: "no-store",
  });
  if (res.status === 401) throw new ReauthRequired();
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Google API ${res.status}: ${text.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}
