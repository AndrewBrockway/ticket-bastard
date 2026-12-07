import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { importListings } from "@/lib/listings";

export const maxDuration = 300;

/**
 * Called by Vercel Cron at 06:00 UTC, an hour before the mailbox scan, so the morning's tickets meet that day's listings.
 * Reads each venue that agreed to be listed and leaves a listing_runs row. Does nothing on preview deployments.
 */
export async function GET(req: NextRequest) {
  const secret = env.cronSecret();
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Unauthorised", { status: 401 });
  }
  return NextResponse.json(await importListings("cron"));
}
