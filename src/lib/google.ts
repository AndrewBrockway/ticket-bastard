import "server-only";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { env } from "./env";
import { encrypt, decrypt } from "./crypto";

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/calendar.events",
];

export class ReauthRequired extends Error {
  constructor(msg = "Google access has expired. Sign in again to reconnect Gmail.") {
    super(msg);
  }
}

export const redirectUri = () => `${env.appUrl()}/api/auth/callback`;

export function authUrl(state: string) {
  const p = new URLSearchParams({
    client_id: env.googleClientId(),
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    include_granted_scopes: "true",
    // consent forces Google to return a refresh token every time, which matters in Testing mode (7-day expiry).
    prompt: "consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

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
  return (await res.json()) as { email: string; name?: string; picture?: string };
}

export async function storeTokens(userId: string, t: TokenResponse) {
  const db = await getDb();
  await db
    .update(schema.users)
    .set({
      googleAccessTokenEnc: await encrypt(t.access_token),
      googleTokenExpiresAt: new Date(Date.now() + t.expires_in * 1000),
      ...(t.refresh_token ? { googleRefreshTokenEnc: await encrypt(t.refresh_token) } : {}),
    })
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
