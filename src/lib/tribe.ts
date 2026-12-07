import "server-only";
import { ListingReadError, politeFetch } from "./fetch-page";
import { decodeEntities, type RawListing } from "./listing-clean";

/**
 * Venues on WordPress with The Events Calendar (DEPOT) publish their listings as JSON at
 * /wp-json/tribe/events/v1/events. Reading that needs no Claude call. The source's URL is the API address
 * with any filter the venue's data needs, e.g. `?categories=live-music`.
 */
type TribeEvent = {
  id: number;
  title: string;
  url?: string;
  website?: string;
  start_date?: string;
  status?: string;
  categories?: { name?: string; slug?: string }[];
  /** Where it's on. DEPOT also lists shows it runs at Cardiff Castle and Blackweir Fields. */
  venue?: { venue?: string } | unknown[];
  organizer?: { organizer?: string }[] | Record<string, never>;
};
type TribePage = { events?: TribeEvent[]; next_rest_url?: string };

const MAX_PAGES = 10;

const tidy = (s: string) => decodeEntities(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/** The listings a Tribe API source publishes from today on, as raw listings for cleanListings. */
export async function readTribe(sourceUrl: string, today: string): Promise<RawListing[]> {
  const first = new URL(sourceUrl);
  first.searchParams.set("start_date", today);
  first.searchParams.set("per_page", "50");
  const out: RawListing[] = [];
  let next: string | undefined = first.toString();
  for (let page = 0; next && page < MAX_PAGES; page++) {
    const res = await politeFetch(next, { accept: "application/json" });
    if (res.kind !== "ok") break;
    let data: TribePage;
    try {
      data = JSON.parse(res.body) as TribePage;
    } catch {
      throw new ListingReadError("schema");
    }
    for (const e of data.events ?? []) out.push(toListing(e));
    // Only follow the API's own next page on the same host.
    next = data.next_rest_url && new URL(data.next_rest_url).host === first.host ? data.next_rest_url : undefined;
  }
  return out;
}

function toListing(e: TribeEvent): RawListing {
  const title = tidy(e.title ?? "");
  const [date, time] = (e.start_date ?? "").split(" ");
  const sold = /\bsold\s*out\b/i.test(title);
  const cancelled = /\bcancell?ed\b/i.test(title) || e.status === "canceled";
  const postponed = /\bpostponed\b/i.test(title) || e.status === "postponed";
  const organisers = Array.isArray(e.organizer) ? e.organizer.map((o) => tidy(o.organizer ?? "")).filter(Boolean) : [];
  return {
    external_id: `tribe:${e.id}`,
    title: title.replace(/\s*[-–:|]?\s*\b(sold\s*out|cancell?ed|postponed)\b\s*[-–:|]?\s*/gi, " ").trim(),
    date: date || null,
    start_time: time ? time.slice(0, 5) : null,
    ticket_url: e.website || null,
    detail_url: e.url || null,
    status: cancelled ? "cancelled" : postponed ? "postponed" : sold ? "sold_out" : "on_sale",
    category: "gig",
    promoter: organisers[0] ?? null,
    venue_name: e.venue && !Array.isArray(e.venue) && e.venue.venue ? tidy(e.venue.venue) : null,
  };
}
