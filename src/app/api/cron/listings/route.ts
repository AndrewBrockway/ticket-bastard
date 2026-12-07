import { revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { importListings } from "@/lib/listings";
import { WHATS_ON_TAG } from "@/lib/whats-on-cache";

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
  const result = await importListings("cron");
  // What's on serves the old listing while the new one loads, as people visit.
  if (!("skipped" in result)) revalidateTag(WHATS_ON_TAG, "max");
  return NextResponse.json(result);
}
