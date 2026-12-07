/** Pure helpers shared by capture and UI. No server-only imports so they can be unit tested. */

export function norm(s: string | null | undefined): string {
  return (s ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(the|tickets?|live|presents|tour)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const PROVIDERS: [RegExp, string][] = [
  [/ticketmaster|livenation|live nation/i, "Ticketmaster"],
  [/see ?tickets/i, "See Tickets"],
  [/gigantic/i, "Gigantic"],
  [/\bdice\b|dice\.fm/i, "DICE"],
  [/\baxs\b/i, "AXS"],
  [/eventim/i, "Eventim"],
  [/skiddle/i, "Skiddle"],
  [/ticketweb/i, "TicketWeb"],
  [/gigs ?and ?tours/i, "Gigs and Tours"],
  [/ticket ?sellers/i, "TicketSellers"],
  [/\bfane\b/i, "Fane"],
  [/twickets/i, "Twickets"],
  [/tixel/i, "Tixel"],
  [/viagogo/i, "viagogo"],
  [/stubhub/i, "StubHub"],
  [/ticket ?swap/i, "TicketSwap"],
  [/trafalgar/i, "Trafalgar Tickets"],
  [/\batg\b|atgtickets/i, "ATG Tickets"],
  [/eventbrite/i, "Eventbrite"],
  [/fatsoma/i, "Fatsoma"],
  [/wegottickets/i, "WeGotTickets"],
];

/** Every ticket seller we recognise, by its canonical name. A booking from one of these is a public gig, not a private party. */
export const KNOWN_SELLERS: readonly string[] = PROVIDERS.map(([, name]) => name);

/** Sellers venues use that tickets rarely come from, so they aren't in PROVIDERS. */
const MORE_SELLERS: [RegExp, string][] = [
  [/(^|\.)tixr\./i, "Tixr"],
  [/(^|\.)universe\.com$/i, "Universe"],
  [/ticketsolve\./i, "Ticketsolve"],
  [/tickettailor\./i, "Ticket Tailor"],
  [/ticketek\./i, "Ticketek"],
  [/headfirstbristol\./i, "Headfirst Bristol"],
];

/**
 * What to call a ticket link on a gig page: the seller ("See Tickets", "DICE"), the venue itself when the link is
 * the venue's own site ("Fuel Rock Club"), else the site's address. Venues' own shops on a seller
 * (clwbiforbach.seetickets.com) are called by the seller's name.
 */
export function sellerName(url: string, venueName: string): string {
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return venueName;
  }
  const seller = canonicalProvider(host);
  if (KNOWN_SELLERS.includes(seller)) return seller;
  for (const [re, name] of MORE_SELLERS) if (re.test(host)) return name;
  const squash = (s: string) => s.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]/g, "");
  return squash(host).includes(squash(venueName)) ? venueName : host;
}

export function canonicalProvider(raw: string | null | undefined, fromHeader = ""): string {
  const hay = `${raw ?? ""} ${fromHeader}`;
  for (const [re, name] of PROVIDERS) if (re.test(hay)) return name;
  return (raw ?? "").trim() || "Unknown";
}

/** Jaccard similarity on normalised word sets. */
export function titleSimilarity(a: string, b: string): number {
  const A = new Set(norm(a).split(" ").filter(Boolean));
  const B = new Set(norm(b).split(" ").filter(Boolean));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  const jac = inter / (A.size + B.size - inter);
  const contains = [...A].every((w) => B.has(w)) || [...B].every((w) => A.has(w));
  return contains ? Math.max(jac, 0.8) : jac;
}

/**
 * Graded title match, used where a wrong match is worse than no match.
 * 1 = same title once normalised; 0.9 = nearly identical; 0.6 = one title contains the other
 * ("Simple Things" vs "Simple Things After Party"); 0.5 = loose overlap; 0 = different.
 */
export function titleMatch(a: string, b: string): number {
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const A = new Set(na.split(" "));
  const B = new Set(nb.split(" "));
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  const jac = inter / (A.size + B.size - inter);
  if (jac >= 0.75) return 0.9;
  if ([...A].every((w) => B.has(w)) || [...B].every((w) => A.has(w))) return 0.6;
  return jac >= 0.5 ? 0.5 : 0;
}

export function venueKey(name: string, city?: string | null) {
  return `${norm(name)}|${norm(city)}`;
}

export function eventKey(date: string, vKey: string, title: string) {
  return `${date}|${vKey}|${norm(title)}`;
}

/** The name part of a venue key: "clwb ifor bach|cardiff" and "clwb ifor bach|" are the same room. */
const venueName = (vKey: string) => vKey.split("|")[0];
/** Keep in step with TBC in persist.ts. */
const TBC_NAME = norm("Venue to be confirmed");

/** An event a listing might be: one on the same date. `venueKey` is its venue's name_key, null if it has none. */
export type ListingCandidate = { id: string; title: string; venueKey: string | null; headliner: string | null };
export type ListingMatch = { kind: "match"; id: string; score: number } | { kind: "ambiguous"; ids: string[] } | { kind: "none" };

/**
 * Which existing event, if any, a gig on a venue's listings is. Pure, so it can be tested; the caller passes
 * every event on the listing's date. A candidate must be at the listing's venue, at a venue of the same name
 * in another (or no) city, or at no venue yet. It matches when the titles are near-identical, or when the
 * listing's headliner is the event's headliner or title: venue pages say "Headliner + Support", tickets say "Headliner".
 * A wrong match is worse than none, so two equally good candidates match nothing (early and late shows, double bills).
 */
export function matchListing(
  listing: { title: string; artists: string[]; venueKey: string },
  candidates: ListingCandidate[],
): ListingMatch {
  const here = venueName(listing.venueKey);
  const headliner = norm(listing.artists[0] ?? listing.title.split(/\s+(?:\+|with|w\/|support from)\s+/i)[0]);
  const scored = candidates
    .filter((c) => !c.venueKey || venueName(c.venueKey) === here || venueName(c.venueKey) === TBC_NAME)
    .map((c) => {
      const byTitle = titleMatch(listing.title, c.title);
      const byHeadliner = headliner && (headliner === norm(c.headliner) || headliner === norm(c.title)) ? 0.95 : 0;
      return { id: c.id, score: Math.max(byTitle, byHeadliner) };
    })
    .filter((c) => c.score >= 0.9);
  if (!scored.length) return { kind: "none" };
  const best = Math.max(...scored.map((c) => c.score));
  const top = scored.filter((c) => c.score === best);
  return top.length === 1 ? { kind: "match", id: top[0].id, score: best } : { kind: "ambiguous", ids: top.map((c) => c.id) };
}

export function formatPence(p: number | null | undefined, currency = "GBP"): string {
  if (p == null) return "-";
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(p / 100);
}

/** Whole days from today (UK) to an ISO date. */
export function daysUntil(isoDate: string, now = new Date()): number {
  const today = new Date(now.toLocaleDateString("en-CA", { timeZone: "Europe/London" }));
  const d = new Date(isoDate);
  return Math.round((d.getTime() - today.getTime()) / 86_400_000);
}

export type Stage = "booked" | "decide" | "prepare" | "today" | "done";

/** Lifecycle stage from days to the event: T-14 decide, T-7 prepare. */
export function stageFor(days: number): Stage {
  if (days < 0) return "done";
  if (days === 0) return "today";
  if (days <= 7) return "prepare";
  if (days <= 14) return "decide";
  return "booked";
}

export const STAGE_LABEL: Record<Stage, string> = {
  booked: "Booked",
  decide: "Still going?",
  prepare: "Get ready",
  today: "Tonight",
  done: "Been",
};

export function formatEventDate(iso: string) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/London",
  });
}

/** Flyer paper colours. Each takes black ink, and a gig's colour is set inline as `--flyer` (see `.flyer` in globals.css). */
export const FLYER_COLOURS = ["#ff4f9a", "#f6e04a", "#8ea2ff", "#ff8a4c", "#5ee0a8", "#c9a2ff"] as const;

/** The flyer colour for a gig, picked from its title so the same gig is the same colour everywhere. */
export function flyerColour(title: string): string {
  let h = 0;
  for (const ch of norm(title) || title) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return FLYER_COLOURS[h % FLYER_COLOURS.length];
}
