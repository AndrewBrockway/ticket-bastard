"use server";

import { requireUser } from "@/lib/session";
import { isAdmin } from "@/lib/claims";
import { previewListings } from "@/lib/listings";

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
