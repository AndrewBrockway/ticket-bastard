import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { upsertUser } from "@/lib/users";
import { createSession } from "@/lib/session";

/** Local development only: sign in as any email without Google. Disabled unless DEV_LOGIN=true outside production. */
export async function GET(req: NextRequest) {
  if (!env.devLogin()) return new NextResponse("Not found", { status: 404 });
  const email = req.nextUrl.searchParams.get("email") ?? "andy@example.com";
  const name = req.nextUrl.searchParams.get("name") ?? email.split("@")[0];
  const user = await upsertUser({ email, name });
  await createSession(user.id);
  return NextResponse.redirect(`${env.appUrl()}${req.nextUrl.searchParams.get("next") ?? "/dashboard"}`);
}
