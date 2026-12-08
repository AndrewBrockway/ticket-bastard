"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import type { ActionResult } from "@/app/actions";
import { requireUser } from "@/lib/session";
import { isAdmin } from "@/lib/claims";
import { AGREED_HOW, importListings, previewListings, recordListingPermission, setListingEnabled } from "@/lib/listings";
import { WHATS_ON_TAG } from "@/lib/whats-on-cache";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A venue agreed to be listed: record how, and the next daily run reads it. Admins only. */
export async function agreeListing(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  if (!isAdmin(user)) return { ok: false, message: "Admins only." };
  const id = String(form.get("source") ?? "");
  const how = AGREED_HOW.find((h) => h === form.get("how"));
  if (!UUID.test(id) || !how) return { ok: false, message: "Pick how they agreed." };
  await recordListingPermission(id, how);
  revalidatePath("/admin");
  revalidateTag(WHATS_ON_TAG, "max");
  return { ok: true, message: "Recorded. It's read in the next daily run." };
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * Reads venues' listings now rather than waiting for 06:00: every agreed venue, or the one in `source`. The same run as
 * the cron (polite fetching, Claude only for changed pages, a listing_runs row), marked "manual". Admins only.
 */
export async function readListingsNow(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  if (!isAdmin(user)) return { ok: false, message: "Admins only." };
  const one = String(form.get("source") ?? "");
  if (one && !UUID.test(one)) return { ok: false, message: "Unknown source." };
  const r = await importListings("manual", one ? { sourceIds: [one] } : {});
  if ("skipped" in r) {
    return {
      ok: false,
      message: r.skipped === "running" ? "A read is already running. Try again in a few minutes." : "Reads only run on the live site, never on a preview.",
    };
  }
  revalidatePath("/admin");
  revalidateTag(WHATS_ON_TAG, { expire: 0 });
  const tried = r.sourcesOk + r.sourcesUnchanged + r.sourcesFailed;
  const gigs = r.outcomes.gigsSeen ?? 0;
  if (!tried && !r.sourcesSkipped) return { ok: false, message: "No agreed venue to read." };
  const parts = [
    r.sourcesOk && `${r.sourcesOk} read`,
    r.sourcesUnchanged && `${r.sourcesUnchanged} unchanged`,
    r.sourcesFailed && `${r.sourcesFailed} failed`,
    r.sourcesSkipped && `${r.sourcesSkipped} left for the next run`,
  ].filter(Boolean);
  return { ok: r.sourcesFailed === 0, message: `${plural(tried, "venue")}: ${parts.join(", ")}. ${plural(gigs, "gig")} seen.` };
}

/** Switches a venue's source off, or back on. Admins only. */
export async function toggleListing(form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  if (!isAdmin(user)) return { ok: false, message: "Admins only." };
  const id = String(form.get("source") ?? "");
  if (!UUID.test(id)) return { ok: false, message: "Unknown source." };
  const on = form.get("on") === "1";
  await setListingEnabled(id, on);
  revalidatePath("/admin");
  revalidateTag(WHATS_ON_TAG, "max");
  return { ok: true, message: on ? "Switched on." : "Switched off." };
}

export type PreviewResult =
  | { ok: true; gigs: { date: string; title: string; time: string | null; status: string; ticketUrl: string | null }[]; total: number; dropped: Record<string, number> }
  | { ok: false; message: string };

const ERRORS: Record<string, string> = {
  fetch: "Couldn't read that address.",
  http: "The site answered with an error or a redirect to another site.",
  robots: "The site's robots.txt asks bots not to read this page.",
  timeout: "The site took longer than 15 seconds.",
  too_big: "The page is over 2 MB.",
  too_long: "Claude's answer ran out of room partway through the list.",
  model: "Claude couldn't be reached.",
  schema: "Claude's answer, or the site's data, wasn't in the expected shape.",
};

/**
 * Reads a venue's listings page once and shows what we'd list, storing nothing: for checking a venue before
 * it's switched on. Admins only.
 */
export async function previewVenueListings(_prev: PreviewResult | null, form: FormData): Promise<PreviewResult> {
  const user = await requireUser();
  if (!isAdmin(user)) return { ok: false, message: "Admins only." };
  const venueName = String(form.get("venue") ?? "").trim();
  const kind = form.get("kind") === "tribe_api" ? "tribe_api" : "page";
  let url: URL;
  try {
    url = new URL(String(form.get("url") ?? "").trim());
  } catch {
    return { ok: false, message: "That isn't a web address." };
  }
  if (url.protocol !== "https:") return { ok: false, message: "Use an https:// address." };
  if (!venueName) return { ok: false, message: "Give the venue's name." };

  const r = await previewListings({ kind, url: url.toString(), venueName });
  if (!r.ok) {
    // 403 and 429 from a site behind Cloudflare or similar usually mean it turns bots away: the venue can let ours in.
    const turnedAway = r.error === "http" && (r.status === 403 || r.status === 429 || r.status === 503);
    return {
      ok: false,
      message: turnedAway
        ? `The site turned our reader away (${r.status}). Ask the venue to allow "TicketBastardBot" in its bot protection, such as Cloudflare.`
        : `${ERRORS[r.error] ?? "Couldn't read that page."}${r.status ? ` (${r.status})` : ""}`,
    };
  }
  return {
    ok: true,
    total: r.gigs.length,
    dropped: r.dropped,
    gigs: r.gigs.slice(0, 60).map((g) => ({ date: g.date, title: g.title, time: g.startTime ?? g.doorsTime, status: g.status, ticketUrl: g.ticketUrl })),
  };
}
