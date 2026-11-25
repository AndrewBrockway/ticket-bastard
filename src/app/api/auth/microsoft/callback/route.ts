import { NextResponse, type NextRequest } from "next/server";
import { currentUserId } from "@/lib/session";
import { exchangeMicrosoftCode, fetchMailboxAddress, storeMicrosoftTokens } from "@/lib/microsoft";
import { connectReturn } from "@/lib/onboarding";
import { env } from "@/lib/env";

/** Microsoft sends people back here after "Connect Outlook". Stores the mailbox's tokens against the signed-in user. */
export async function GET(req: NextRequest) {
  const url = req.nextUrl;
  const base = env.appUrl();
  const [expected, startedBy, returnTo] = (req.cookies.get("tb_ms_oauth")?.value ?? "").split("|");
  const page = connectReturn(returnTo);
  const back = (error?: string) => {
    const res = NextResponse.redirect(`${base}${page}${error ? `?error=${encodeURIComponent(error)}` : "?connected=outlook"}`);
    res.cookies.delete("tb_ms_oauth");
    return res;
  };

  const userId = await currentUserId();
  if (!userId) return NextResponse.redirect(`${base}/?error=signin_first`);
  if (url.searchParams.get("error")) return back(url.searchParams.get("error") === "access_denied" ? "outlook_denied" : "outlook_failed");

  const code = url.searchParams.get("code");
  if (!code || !expected || url.searchParams.get("state") !== expected || startedBy !== userId) return back("state");

  const tokens = await exchangeMicrosoftCode(code);
  const granted = (tokens.scope ?? "").toLowerCase();
  if (!granted.includes("mail.read") || !tokens.refresh_token) return back("outlook_scope");

  const mailbox = await fetchMailboxAddress(tokens.access_token);
  await storeMicrosoftTokens(userId, tokens, mailbox);
  return back();
}
