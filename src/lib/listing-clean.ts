/**
 * Pure helpers for venue listings: turning a listings page into text, and checking what was read from it.
 * No server-only imports, so they can be unit tested.
 */
import { norm } from "./text";

export const LISTING_STATUSES = ["on_sale", "sold_out", "cancelled", "postponed", "unknown"] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];

/** One gig as a source lists it, before any checks. Field names follow the extraction tool. */
export type RawListing = {
  title: string;
  artists?: string[] | null;
  date?: string | null;
  doors_time?: string | null;
  start_time?: string | null;
  ticket_url?: string | null;
  detail_url?: string | null;
  status?: string | null;
  moved_from?: string | null;
  category?: string | null;
  promoter?: string | null;
  /** Where the source says it's on, when that isn't the source's own venue (Clwb Ifor Bach promotes at other rooms). */
  venue_name?: string | null;
  /** The source's own id for it, when it has one (The Events Calendar). */
  external_id?: string | null;
};

/** A gig that passed every check and can be matched and stored. */
export type ListedGig = {
  externalId: string;
  title: string;
  artists: string[];
  date: string;
  doorsTime: string | null;
  startTime: string | null;
  ticketUrl: string | null;
  status: ListingStatus;
  movedFrom: string | null;
  promoter: string | null;
};

/** Why a listed item was left out. Counted on the run, never stored per gig. */
export type Dropped = "not_a_gig" | "bad_date" | "out_of_window" | "elsewhere" | "duplicate" | "over_cap";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_GIGS = 200;
const WINDOW_MONTHS = 18;

/** Query parameters that only track the click. Removed so the link is the seller's, not an ad campaign's. */
const TRACKING = /^(utm_[a-z]+|fbclid|gclid|dclid|msclkid|mc_[a-z]+|_gl|_ga|ref|referrer|aff|affiliate|wt_[a-z]+)$/i;

/** An http(s) URL without tracking parameters, or null. Anything else (javascript:, mailto:, junk) is dropped. */
export function cleanUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.hash = "";
  return u.toString();
}

/** "19:30", "7.30", "7:30pm" or "7pm" as 24-hour "HH:MM"; anything else null. */
export function cleanTime(raw: string | null | undefined): string | null {
  const m = raw?.trim().toLowerCase().match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (m[3] === "pm" && h < 12) h += 12;
  if (m[3] === "am" && h === 12) h = 0;
  if (!m[2] && !m[3]) return null; // a bare number isn't a time
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

const addMonths = (iso: string, months: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
};

/** True when `listed` is this venue or names no other: "Clwb Ifor Bach, Womanby St" is Clwb; "Le Pub, Newport" isn't. */
function atVenue(listed: string | null | undefined, venueName: string): boolean {
  const l = norm(listed);
  if (!l) return true;
  const v = norm(venueName);
  return l.includes(v) || v.includes(l);
}

/**
 * Keeps the gigs worth storing from what a source listed: music gigs only (no club nights, comedy or bingo),
 * at this venue, dated from today up to 18 months ahead, with clean links and times, each once.
 * `today` is the date in Europe/London as YYYY-MM-DD.
 */
export function cleanListings(raw: RawListing[], opts: { today: string; venueName: string }) {
  const gigs: ListedGig[] = [];
  const dropped: Partial<Record<Dropped, number>> = {};
  const drop = (why: Dropped) => (dropped[why] = (dropped[why] ?? 0) + 1);
  const until = addMonths(opts.today, WINDOW_MONTHS);
  const seen = new Set<string>();

  for (const r of raw) {
    const title = r.title?.replace(/\s+/g, " ").trim();
    if (!title || (r.category && r.category !== "gig")) {
      drop("not_a_gig");
      continue;
    }
    if (!r.date || !ISO_DATE.test(r.date) || Number.isNaN(Date.parse(r.date))) {
      drop("bad_date");
      continue;
    }
    if (r.date < opts.today || r.date > until) {
      drop("out_of_window");
      continue;
    }
    if (!atVenue(r.venue_name, opts.venueName)) {
      drop("elsewhere");
      continue;
    }
    const detail = cleanUrl(r.detail_url);
    const externalId = r.external_id?.trim() || detail || `${r.date}|${norm(title)}`;
    if (seen.has(externalId)) {
      drop("duplicate");
      continue;
    }
    if (gigs.length >= MAX_GIGS) {
      drop("over_cap");
      continue;
    }
    seen.add(externalId);
    const status = (LISTING_STATUSES as readonly string[]).includes(r.status ?? "") ? (r.status as ListingStatus) : "unknown";
    const artists = (r.artists ?? []).map((a) => a.replace(/\s+/g, " ").trim()).filter(Boolean);
    gigs.push({
      externalId,
      title,
      artists: artists.length ? artists : [title.split(/\s+(?:\+|with|w\/|support from)\s+/i)[0].trim()],
      date: r.date,
      doorsTime: cleanTime(r.doors_time),
      startTime: cleanTime(r.start_time),
      ticketUrl: cleanUrl(r.ticket_url) ?? detail,
      status,
      movedFrom: r.moved_from && ISO_DATE.test(r.moved_from) && r.moved_from !== r.date ? r.moved_from : null,
      promoter: r.promoter?.trim() || null,
    });
  }
  return { gigs, dropped };
}

/**
 * A read that finds nothing, or far fewer gigs than last time, is far more likely a redesigned or broken page
 * than a venue that cancelled its programme. Such a read counts as a failure and marks nothing as gone.
 */
export function looksBroken(found: number, lastCount: number | null): boolean {
  if (found === 0) return true;
  return lastCount != null && lastCount >= 5 && found < lastCount / 3;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", pound: "£", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m);
}

/**
 * The readable text of a listings page, for hashing and for Claude: scripts, styles and markup gone,
 * links kept as `text [absolute url]` so ticket and detail links survive. Hashing this rather than the HTML
 * means nonces and timestamps in the markup don't make an unchanged page look changed.
 */
export function pageText(html: string, baseUrl: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|svg|head|template)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, inner: string) => {
        const label = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        let abs: string | null = null;
        try {
          const u = new URL(decodeEntities(href), baseUrl);
          if (u.protocol === "https:" || u.protocol === "http:") abs = cleanUrl(u.toString());
        } catch {
          abs = null;
        }
        return abs && abs.length < 400 ? ` ${label} [${abs}] ` : ` ${label} `;
      })
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6]|article|section|header|footer|time)>/gi, "\n")
      .replace(/<\/(td|th)>/gi, " | ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n[\s]*/g, "\n")
    .trim();
}

/** Whether robots.txt lets our bot fetch `path`. Simple reading: our own group if there is one, else `*`; longest matching rule wins. */
export function robotsAllow(robots: string, agent: string, path: string): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; prefix: string }[] }[] = [];
  let current: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const line of robots.split(/\r?\n/)) {
    const m = line.replace(/#.*/, "").trim().match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const [key, value] = [m[1].toLowerCase(), m[2].trim()];
    if (key === "user-agent") {
      if (!current || !lastWasAgent) groups.push((current = { agents: [], rules: [] }));
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (current && (key === "allow" || key === "disallow") && value) current.rules.push({ allow: key === "allow", prefix: value });
    }
  }
  // Our group is the one naming our bot's product token ("TicketBastardBot"), else the one for everyone.
  const token = agent.split("/")[0].trim().toLowerCase();
  const group = groups.find((g) => g.agents.includes(token)) ?? groups.find((g) => g.agents.includes("*"));
  if (!group) return true;
  // As robots.txt defines it (RFC 9309): * matches any run of characters, a trailing $ anchors the end,
  // the longest matching rule wins, and Allow wins a tie.
  let best: { allow: boolean; length: number } | null = null;
  for (const r of group.rules) {
    const anchored = r.prefix.endsWith("$");
    const body = anchored ? r.prefix.slice(0, -1) : r.prefix;
    const re = new RegExp(`^${body.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}${anchored ? "$" : ""}`);
    if (!re.test(path)) continue;
    if (!best || r.prefix.length > best.length || (r.prefix.length === best.length && r.allow)) best = { allow: r.allow, length: r.prefix.length };
  }
  return best ? best.allow : true;
}
