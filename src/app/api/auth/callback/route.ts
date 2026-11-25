import { NextResponse, type NextRequest } from "next/server";
import { GMAIL_SCOPE, exchangeCode, fetchProfile, storeTokens } from "@/lib/google";
import { upsertUser } from "@/lib/users";
import { createSession, currentUserId } from "@/lib/session";
import { connectReturn } from "@/lib/onboarding";
import { env } from "@/lib/env";

/**
 * Google sends people back here from both flows, told apart by which cookie holds the returned state:
 * "Continue with Google" (tb_oauth) signs in and keeps no tokens; "Connect Gmail" (tb_gmail_oauth) stores
 * the mailbox's tokens against the person already signed in.
 */
export async function GET(req: NextRequest) {
  const state = req.nextUrl.searchParams.get("state");
  const [connectState] = (req.cookies.get("tb_gmail_oauth")?.value ?? "").split("|");
  return state && state === connectState ? connectGmail(req) : signIn(req);
}

async function signIn(req: NextRequest) {
  const url = req.nextUrl;
  const base = env.appUrl();
  const [expected, next = "/dashboard"] = (req.cookies.get("tb_oauth")?.value ?? "").split("|");
  const fail = (error: string) => {
    const res = NextResponse.redirect(`${base}/?error=${encodeURIComponent(error)}`);
    res.cookies.delete("tb_oauth");
    return res;
  };

  if (url.searchParams.get("error")) return fail(url.searchParams.get("error")!);
  const code = url.searchParams.get("code");
  if (!code || !expected || url.searchParams.get("state") !== expected) return fail("state");

  const tokens = await exchangeCode(code);
  const profile = await fetchProfile(tokens.access_token);
  // Accounts are matched by email address, so only take Google's word for one it has verified.
  if (!profile.email || profile.email_verified === false) return fail("unverified");
  const user = await upsertUser({ email: profile.email, name: profile.name, picture: profile.picture });
  await createSession(user.id);

  const res = NextResponse.redirect(`${base}${next}`);
  res.cookies.delete("tb_oauth");
  return res;
}

async function connectGmail(req: NextRequest) {
  const url = req.nextUrl;
  const base = env.appUrl();
  const [, startedBy, returnTo] = (req.cookies.get("tb_gmail_oauth")?.value ?? "").split("|");
  const page = connectReturn(returnTo);
  const back = (error?: string) => {
    const res = NextResponse.redirect(`${base}${page}${error ? `?error=${encodeURIComponent(error)}` : "?connected=gmail"}`);
    res.cookies.delete("tb_gmail_oauth");
    return res;
  };

  const userId = await currentUserId();
  if (!userId) return NextResponse.redirect(`${base}/?error=signin_first`);
  if (startedBy !== userId) return back("state");
  if (url.searchParams.get("error")) return back(url.searchParams.get("error") === "access_denied" ? "gmail_denied" : "gmail_failed");

  const code = url.searchParams.get("code");
  if (!code) return back("state");
  // Google lets people untick individual permissions. Without Gmail there is nothing to connect.
  if (!(url.searchParams.get("scope") ?? "").split(" ").includes(GMAIL_SCOPE)) return back("gmail_scope");

  const tokens = await exchangeCode(code);
  if (!tokens.refresh_token) return back("gmail_failed");
  const profile = await fetchProfile(tokens.access_token);
  await storeTokens(userId, tokens, profile.email);
  return back();
}
