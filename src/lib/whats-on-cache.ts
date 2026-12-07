import "server-only";
import { unstable_cache } from "next/cache";
import { coverageFor, listedAreas, listingFor } from "./whats-on";

/**
 * The shared, public parts of What's on, cached for an hour and refreshed early by revalidateTag("whats-on", "max")
 * after an import or an admin change. Nothing here takes a user or reads cookies, so no friend's name can reach
 * this cache: the friends line is added per request (friendsGoing).
 */
export const WHATS_ON_TAG = "whats-on";

export const cachedListing = unstable_cache(listingFor, ["whats-on-listing"], { tags: [WHATS_ON_TAG], revalidate: 3600 });
export const cachedAreas = unstable_cache(listedAreas, ["whats-on-areas"], { tags: [WHATS_ON_TAG], revalidate: 3600 });
// Coverage depends on the time (stale after 3 days), so it's keyed by the day the caller passes.
export const cachedCoverage = unstable_cache(
  (area: string, day: string) => coverageFor(area, new Date(`${day}T12:00:00Z`)),
  ["whats-on-coverage"],
  { tags: [WHATS_ON_TAG], revalidate: 3600 },
);
