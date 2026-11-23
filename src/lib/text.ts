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
