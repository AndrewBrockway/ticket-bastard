import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { describeError } from "@/lib/log";
import { rememberLinkSent, safeNext, sendSignInLink, validEmail } from "@/lib/magic";

/** Emails a one-time sign-in link. For people who don't use Gmail. */
export async function POST(req: NextRequest) {
  const base = env.appUrl();
  const form = await req.formData();
  const email = String(form.get("email") ?? "").trim();
  const next = safeNext(String(form.get("next") ?? ""));
  const back = next.startsWith("/invite/") ? next : "/";
  const go = (q: string) => NextResponse.redirect(`${base}${back}?${q}`, 303);

  if (!validEmail(email)) return go("error=email");
  try {
    const ok = await sendSignInLink(email, next);
    if (!ok) return go("error=too_many");
  } catch (e) {
    // The type and any status only: the message can quote the address the link was for.
    console.error(`sign-in link failed: ${describeError(e)}`);
    return go("error=send");
  }
  // The address goes in a cookie, not the URL, so it isn't left in the address bar or history.
  const res = go("sent=1");
  rememberLinkSent(res, email.toLowerCase());
  return res;
}
