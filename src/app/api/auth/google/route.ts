import { NextResponse, type NextRequest } from "next/server";
import { signInUrl } from "@/lib/google";
import { randomToken } from "@/lib/crypto";
import { safeNext } from "@/lib/magic";

/** Starts "Continue with Google". Asks for name and email only: connecting Gmail is a separate step, /api/auth/google/connect. */
export async function GET(req: NextRequest) {
  const next = safeNext(req.nextUrl.searchParams.get("next"));
  const state = randomToken(16);
  const res = NextResponse.redirect(signInUrl(state));
  res.cookies.set("tb_oauth", `${state}|${next}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });
  return res;
}
