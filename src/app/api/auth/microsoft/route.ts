import { NextResponse, type NextRequest } from "next/server";
import { currentUserId } from "@/lib/session";
import { microsoftAuthUrl, microsoftEnabled } from "@/lib/microsoft";
import { randomToken } from "@/lib/crypto";
import { connectReturn } from "@/lib/onboarding";
import { env } from "@/lib/env";

/** Starts "Connect Outlook". Only for someone already signed in: Microsoft is a mail source, not a way to sign in. */
export async function GET(req: NextRequest) {
  const base = env.appUrl();
  const back = connectReturn(req.nextUrl.searchParams.get("next"));
  const userId = await currentUserId();
  if (!userId) return NextResponse.redirect(`${base}/?error=signin_first`);
  if (!microsoftEnabled()) return NextResponse.redirect(`${base}${back}?error=outlook_off`);
  const state = randomToken(16);
  const res = NextResponse.redirect(microsoftAuthUrl(state));
  // Tie the state to this user, so a callback can only ever connect a mailbox to the person who started it.
  res.cookies.set("tb_ms_oauth", `${state}|${userId}|${back}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });
  return res;
}
