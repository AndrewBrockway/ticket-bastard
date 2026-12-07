"use client";

import { useActionState } from "react";
import { previewVenueListings, type PreviewResult } from "./actions";

const DROPPED: Record<string, string> = {
  not_a_gig: "not gigs (club nights, comedy and so on)",
  bad_date: "with no readable date",
  out_of_window: "in the past or over 18 months away",
  elsewhere: "at another venue",
  duplicate: "listed twice",
  over_cap: "over the 200 limit",
};

/** Try a venue's listings page before switching it on. Nothing is stored. */
export function ListingPreview() {
  const [result, run, pending] = useActionState<PreviewResult | null, FormData>(previewVenueListings, null);
  return (
    <div className="mt-4">
      <form action={run} className="grid gap-3 sm:grid-cols-[1fr_2fr_auto_auto] sm:items-end">
        <label className="block">
          <span className="text-sm text-muted">Venue</span>
          <input name="venue" required className="field mt-1 w-full" placeholder="Fuel Rock Club" />
        </label>
        <label className="block">
          <span className="text-sm text-muted">Listings address</span>
          <input name="url" type="url" required className="field mt-1 w-full" placeholder="https://fuelrockclub.co.uk/events/" />
        </label>
        <label className="block">
          <span className="text-sm text-muted">Read as</span>
          <select name="kind" className="field mt-1 w-full">
            <option value="page">Web page</option>
            <option value="tribe_api">Events Calendar API</option>
          </select>
        </label>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Reading" : "Try it"}
        </button>
      </form>

      {result && !result.ok && (
        <p role="status" className="mt-3 text-sm text-warn">
          {result.message}
        </p>
      )}
      {result?.ok && (
        <div role="status" className="mt-4">
          <p className="text-sm">
            {result.total} gig{result.total === 1 ? "" : "s"} we&apos;d list
            {Object.entries(result.dropped).map(([why, n]) => `, ${n} left out ${DROPPED[why] ?? why}`)}.
          </p>
          <ul className="mt-2 divide-y divide-line text-sm">
            {result.gigs.map((g, i) => (
              <li key={i} className="grid grid-cols-[6.5rem_1fr_auto] gap-3 py-2">
                <span className="text-muted">
                  {g.date}
                  {g.time ? ` ${g.time}` : ""}
                </span>
                <span className="min-w-0 wrap-anywhere">
                  {g.ticketUrl ? (
                    <a href={g.ticketUrl} className="link" target="_blank" rel="nofollow noopener noreferrer">
                      {g.title}
                    </a>
                  ) : (
                    g.title
                  )}
                </span>
                <span className="text-muted">{g.status === "unknown" ? "" : g.status.replace("_", " ")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
