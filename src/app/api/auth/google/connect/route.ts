import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/session";
import { connectUrl } from "@/lib/google";
import { randomToken } from "@/lib/crypto";
import { env } from "@/lib/env";

/** Starts "Connect Gmail". Only for someone already signed in, however they signed in. */
export async function GET() {
  const base = env.appUrl();
  const userId = await currentUserId();
  if (!userId) return NextResponse.redirect(`${base}/?error=signin_first`);
  // Local development usually runs without a Google client.
  if (!process.env.GOOGLE_CLIENT_ID) return NextResponse.redirect(`${base}/dashboard?error=gmail_off`);
  const state = randomToken(16);
  const res = NextResponse.redirect(connectUrl(state));
  // Tie the state to this user, so a callback can only ever connect a mailbox to the person who started it.
  res.cookies.set("tb_gmail_oauth", `${state}|${userId}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });
  return res;
}
