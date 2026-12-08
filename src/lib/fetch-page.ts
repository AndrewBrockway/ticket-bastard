import "server-only";
import { BRAND } from "./brand";
import { env } from "./env";
import { robotsAllow } from "./listing-clean";

/** Kinds of failure for a listings read. Stored on listing_sources.last_error and counted on listing_runs. Never page text. */
export type ListingErrorKind = "fetch" | "http" | "robots" | "timeout" | "too_big" | "too_long" | "model" | "schema" | "empty";

export class ListingReadError extends Error {
  constructor(
    readonly kind: ListingErrorKind,
    readonly status?: number,
  ) {
    super(kind);
    this.name = "ListingReadError";
  }
}

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;

/** Who we say we are when we read a venue's page, with a page explaining why. */
export const botAgent = () => `${BRAND.replace(/\s+/g, "")}Bot/1.0 (+${env.appUrl()}/bot)`;

export type Fetched =
  | { kind: "ok"; body: string; url: string; etag: string | null; lastModified: string | null }
  | { kind: "not_modified" };

/**
 * One polite GET: https only, our own user agent, a 15-second limit, at most 2 MB, and redirects only within
 * the same site (example.co.uk and www.example.co.uk count as one). Sends the stored ETag and Last-Modified so an unchanged page costs the venue next to nothing.
 * Throws ListingReadError; a 429 or 503 is reported as "http" so the run leaves the venue alone until tomorrow.
 */
export async function politeFetch(url: string, opts: { etag?: string | null; lastModified?: string | null; accept?: string } = {}): Promise<Fetched> {
  let current = new URL(url);
  if (current.protocol !== "https:") throw new ListingReadError("fetch");
  const site = (h: string) => h.toLowerCase().replace(/^www./, "");
  const host = site(current.host);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res: Response;
    try {
      res = await globalThis.fetch(current, {
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          "user-agent": botAgent(),
          accept: opts.accept ?? "text/html,application/xhtml+xml",
          ...(opts.etag ? { "if-none-match": opts.etag } : {}),
          ...(opts.lastModified ? { "if-modified-since": opts.lastModified } : {}),
        },
      });
    } catch (e) {
      throw new ListingReadError(e instanceof Error && e.name === "TimeoutError" ? "timeout" : "fetch");
    }
    if (res.status === 304) return { kind: "not_modified" };
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      const to = next ? new URL(next, current) : null;
      if (!to || to.protocol !== "https:" || site(to.host) !== host) throw new ListingReadError("http", res.status);
      current = to;
      continue;
    }
    if (!res.ok) throw new ListingReadError("http", res.status);
    return { kind: "ok", body: await readCapped(res), url: current.toString(), etag: res.headers.get("etag"), lastModified: res.headers.get("last-modified") };
  }
  throw new ListingReadError("http");
}

async function readCapped(res: Response): Promise<string> {
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_BYTES) throw new ListingReadError("too_big");
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new ListingReadError("too_big");
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * Whether robots.txt lets us read `url`. Read once per host per run (`cache`). A missing or unreadable
 * robots.txt allows everything, as the convention says.
 */
export async function allowedByRobots(url: string, cache: Map<string, string>): Promise<boolean> {
  const u = new URL(url);
  let robots = cache.get(u.host);
  if (robots === undefined) {
    try {
      const r = await politeFetch(`${u.origin}/robots.txt`, { accept: "text/plain" });
      robots = r.kind === "ok" ? r.body : "";
    } catch {
      robots = "";
    }
    cache.set(u.host, robots);
  }
  return robotsAllow(robots, botAgent(), u.pathname + u.search);
}
