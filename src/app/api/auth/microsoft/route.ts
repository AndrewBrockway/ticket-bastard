import { NextResponse } from "next/server";
import { currentUserId } from "@/lib/session";
import { microsoftAuthUrl, microsoftEnabled } from "@/lib/microsoft";
import { randomToken } from "@/lib/crypto";
import { env } from "@/lib/env";

/** Starts "Connect Outlook". Only for someone already signed in: Microsoft is a mail source, not a way to sign in. */
export async function GET() {
  const base = env.appUrl();
  const userId = await currentUserId();
  if (!userId) return NextResponse.redirect(`${base}/?error=signin_first`);
  if (!microsoftEnabled()) return NextResponse.redirect(`${base}/mailboxes?error=outlook_off`);
  const state = randomToken(16);
  const res = NextResponse.redirect(microsoftAuthUrl(state));
  // Tie the state to this user, so a callback can only ever connect a mailbox to the person who started it.
  res.cookies.set("tb_ms_oauth", `${state}|${userId}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });
  return res;
}
