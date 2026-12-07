"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import type { ActionResult } from "@/app/actions";
import { requireUser } from "@/lib/session";
import { isAdmin } from "@/lib/claims";
import { AGREED_HOW, previewListings, recordListingPermission, setListingEnabled } from "@/lib/listings";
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
  if (!r.ok) return { ok: false, message: ERRORS[r.error] ?? "Couldn't read that page." };
  return {
    ok: true,
    total: r.gigs.length,
    dropped: r.dropped,
    gigs: r.gigs.slice(0, 60).map((g) => ({ date: g.date, title: g.title, time: g.startTime ?? g.doorsTime, status: g.status, ticketUrl: g.ticketUrl })),
  };
}
