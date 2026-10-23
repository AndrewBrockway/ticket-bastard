import { NextResponse, type NextRequest } from "next/server";
import { exchangeCode, fetchProfile, storeTokens } from "@/lib/google";
import { upsertUser } from "@/lib/users";
import { createSession } from "@/lib/session";
import { env } from "@/lib/env";

export async function GET(req: NextRequest) {
  const url = req.nextUrl;
  const base = env.appUrl();
  const [expected, next = "/dashboard"] = (req.cookies.get("tb_oauth")?.value ?? "").split("|");

  if (url.searchParams.get("error")) {
    return NextResponse.redirect(`${base}/?error=${encodeURIComponent(url.searchParams.get("error")!)}`);
  }
  const code = url.searchParams.get("code");
  if (!code || !expected || url.searchParams.get("state") !== expected) {
    return NextResponse.redirect(`${base}/?error=state`);
  }

  const granted = (url.searchParams.get("scope") ?? "").split(" ");
  if (!granted.includes("https://www.googleapis.com/auth/gmail.readonly")) {
    return NextResponse.redirect(`${base}/?error=gmail_scope`);
  }

  const tokens = await exchangeCode(code);
  const profile = await fetchProfile(tokens.access_token);
  const user = await upsertUser({ email: profile.email, name: profile.name, picture: profile.picture });
  await storeTokens(user.id, tokens);
  await createSession(user.id);

  const res = NextResponse.redirect(`${base}${next}`);
  res.cookies.delete("tb_oauth");
  return res;
}
