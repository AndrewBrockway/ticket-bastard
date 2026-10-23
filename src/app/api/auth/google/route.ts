import { NextResponse, type NextRequest } from "next/server";
import { authUrl } from "@/lib/google";
import { randomToken } from "@/lib/crypto";

export async function GET(req: NextRequest) {
  const next = safeNext(req.nextUrl.searchParams.get("next"));
  const state = randomToken(16);
  const res = NextResponse.redirect(authUrl(state));
  res.cookies.set("tb_oauth", `${state}|${next}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });
  return res;
}

function safeNext(v: string | null) {
  return v && v.startsWith("/") && !v.startsWith("//") ? v : "/dashboard";
}
