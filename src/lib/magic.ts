import "server-only";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { env } from "./env";
import { randomToken } from "./crypto";
import { sendMail } from "./mailer";

const TTL_MS = 15 * 60 * 1000;
const MAX_PER_HOUR = 5;

const sha256 = async (s: string) =>
  Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))).toString("base64url");

export const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;

export function safeNext(v: string | null | undefined) {
  return v && v.startsWith("/") && !v.startsWith("//") ? v : "/dashboard";
}

/**
 * Where the last sign-in link went, for the "Check your inbox" note. Only a masked address
 * (an•••••@icloud.com) is kept, in a short-lived cookie rather than the URL, so the full address
 * never sits in the address bar, browser history or the browser's cookie store.
 */
const SENT_COOKIE = "tb_link_sent";

/** First two letters of the name (one if it's that short), a fixed run of dots so the length isn't given away, then the domain. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  const local = email.slice(0, at);
  return `${local.slice(0, local.length > 2 ? 2 : 1)}•••••${email.slice(at)}`;
}

export function rememberLinkSent(res: NextResponse, email: string) {
  res.cookies.set(SENT_COOKIE, maskEmail(email), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: TTL_MS / 1000,
  });
}

/** The masked address the last link went to, or null once the cookie has gone. */
export async function linkSentTo(): Promise<string | null> {
  const v = (await cookies()).get(SENT_COOKIE)?.value;
  return v && /^[^\s@]{1,2}•••••@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 260 ? v : null;
}

/** Creates a one-time sign-in link and emails it. Returns false when the address has asked too often. */
export async function sendSignInLink(rawEmail: string, next?: string | null): Promise<boolean> {
  const email = rawEmail.trim().toLowerCase();
  const db = await getDb();
  const recent = await db
    .select({ h: schema.loginTokens.tokenHash })
    .from(schema.loginTokens)
    .where(and(eq(schema.loginTokens.email, email), gt(schema.loginTokens.createdAt, new Date(Date.now() - 3_600_000))));
  if (recent.length >= MAX_PER_HOUR) return false;

  const token = randomToken(32);
  await db.insert(schema.loginTokens).values({
    tokenHash: await sha256(token),
    email,
    next: safeNext(next),
    expiresAt: new Date(Date.now() + TTL_MS),
  });

  // The link opens a confirm page rather than signing in on GET, so mail scanners that prefetch links can't use it up.
  const link = `${env.appUrl()}/auth/verify?token=${token}`;
  await sendMail({
    to: email,
    subject: "Your Ticket Bastard sign-in link",
    text: `Sign in to Ticket Bastard:\n\n${link}\n\nThe link works once and expires in 15 minutes. If you didn't ask for it, ignore this email.`,
    html: `<p>Sign in to Ticket Bastard:</p><p><a href="${link}" style="display:inline-block;padding:12px 20px;background:#ff2e88;color:#fff;border-radius:999px;text-decoration:none;font-weight:700">Sign in</a></p><p style="color:#666">The link works once and expires in 15 minutes. If you didn't ask for it, ignore this email.</p>`,
  });
  return true;
}

/** Uses up a sign-in token. Returns the email and where to go next, or null if it's invalid, used or expired. */
export async function redeemSignInToken(token: string): Promise<{ email: string; next: string } | null> {
  if (!token) return null;
  const db = await getDb();
  const [row] = await db
    .update(schema.loginTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(schema.loginTokens.tokenHash, await sha256(token)),
        isNull(schema.loginTokens.usedAt),
        gt(schema.loginTokens.expiresAt, new Date()),
      ),
    )
    .returning();
  return row ? { email: row.email, next: safeNext(row.next) } : null;
}
