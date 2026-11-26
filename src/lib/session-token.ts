import "server-only";
import { SignJWT, jwtVerify } from "jose";
import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { env } from "./env";

/** Session tokens, apart from the cookie that carries them (src/lib/session.ts), so they can be tested without Next. */

export const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

const secret = () => new TextEncoder().encode(`tb-session:${env.appSecret()}`);

export type SessionUser = typeof schema.users.$inferSelect;

/** A session token for the user, stamped with their current session version (`sv`). */
export async function signSessionToken(userId: string): Promise<string> {
  const db = await getDb();
  const [u] = await db.select({ sv: schema.users.sessionVersion }).from(schema.users).where(eq(schema.users.id, userId));
  return new SignJWT({ sub: userId, sv: u?.sv ?? 0 })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE}s`)
    .sign(secret());
}

/**
 * The user a session token belongs to, or null if the token is forged or expired, the account has gone,
 * or the user has signed out everywhere since it was issued. Tokens from before `sv` existed count as version 0.
 */
export async function userFromToken(token: string | undefined): Promise<SessionUser | null> {
  if (!token) return null;
  let sub: unknown, sv: unknown;
  try {
    ({ sub, sv } = (await jwtVerify(token, secret())).payload);
  } catch {
    return null;
  }
  if (typeof sub !== "string") return null;
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, sub));
  return u && u.sessionVersion === (typeof sv === "number" ? sv : 0) ? u : null;
}

/**
 * "Sign out everywhere": makes every session token issued so far invalid, and throws away sign-in links
 * that were sent but not yet used. The caller issues a fresh cookie if this device should stay signed in.
 */
export async function revokeSessions(userId: string) {
  const db = await getDb();
  const [u] = await db
    .update(schema.users)
    .set({ sessionVersion: sql`${schema.users.sessionVersion} + 1` })
    .where(eq(schema.users.id, userId))
    .returning({ email: schema.users.email });
  if (u) await db.delete(schema.loginTokens).where(and(eq(schema.loginTokens.email, u.email), isNull(schema.loginTokens.usedAt)));
}
