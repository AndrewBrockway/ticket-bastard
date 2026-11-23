import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { redeemSignInToken } from "@/lib/magic";
import { upsertUser } from "@/lib/users";
import { createSession } from "@/lib/session";

export async function POST(req: NextRequest) {
  const base = env.appUrl();
  const form = await req.formData();
  const result = await redeemSignInToken(String(form.get("token") ?? ""));
  if (!result) return NextResponse.redirect(`${base}/?error=link`, 303);
  const user = await upsertUser({ email: result.email });
  await createSession(user.id);
  return NextResponse.redirect(`${base}${result.next}`, 303);
}
