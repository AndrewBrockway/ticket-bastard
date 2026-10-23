import { NextResponse, type NextRequest } from "next/server";
import { currentUserId } from "@/lib/session";
import { scanUser } from "@/lib/capture";

export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const full = req.nextUrl.searchParams.get("full") === "1";
  try {
    return NextResponse.json(await scanUser(userId, { full }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Scan failed" }, { status: 500 });
  }
}
