import Link from "next/link";
import type { GigSummary } from "@/lib/catalogue";
import { daysUntil, formatEventDate } from "@/lib/text";

export const fans = (n: number, past: boolean) => `${n} ${n === 1 ? "fan" : "fans"} ${past ? (n === 1 ? "was" : "were") + " there" : (n === 1 ? "is" : "are") + " going"}`;

/** Gigs split into coming up (soonest first) and past (latest first). */
export function GigList({ gigs, showVenue = true }: { gigs: GigSummary[]; showVenue?: boolean }) {
  const upcoming = gigs.filter((g) => daysUntil(g.eventDate) >= 0).reverse();
  const past = gigs.filter((g) => daysUntil(g.eventDate) < 0);
  return (
    <div className="space-y-6">
      {[
        ["Coming up", upcoming, false] as const,
        ["Past gigs", past, true] as const,
      ].map(
        ([heading, list, isPast]) =>
          list.length > 0 && (
            <section key={heading} className="panel">
              <h2 className="text-xl font-bold">{heading}</h2>
              <ul className="mt-3 divide-y divide-line">
                {list.map((g) => (
                  <li key={g.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
                    <div className="min-w-0">
                      <Link href={`/gigs/${g.id}`} className="link font-semibold break-words">
                        {g.title}
                      </Link>
                      <p className="text-sm text-muted">
                        {formatEventDate(g.eventDate)}
                        {showVenue && g.venue ? `. ${[g.venue.name, g.venue.city].filter(Boolean).join(", ")}` : ""}
                      </p>
                    </div>
                    {g.count > 0 && <span className="text-sm font-semibold">{fans(g.count, isPast)}</span>}
                  </li>
                ))}
              </ul>
            </section>
          ),
      )}
    </div>
  );
}
