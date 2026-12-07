import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BRAND } from "@/lib/brand";
import { londonToday } from "@/lib/listings";
import { currentUserId } from "@/lib/session";
import { flyerColour } from "@/lib/text";
import { areaName, friendsGoing, isKnownArea, type Going, type ListedGigRow } from "@/lib/whats-on";
import { cachedAreas, cachedCoverage, cachedListing } from "@/lib/whats-on-cache";
import { coverageLine, dayLabel, goingLine, shortDate, timeLabel, weeksWords } from "@/lib/whats-on-words";

/*
 * What's on. The question: what's on near me, and is anyone I know going?
 * One list by date. Each gig is a plain row with its flyer colour (a listing isn't a ticket yet); the friends line
 * is the only thing that changes when you're signed in, and it never moves a gig up the list.
 */

const CONTACT = "hello@ticket-bastard.com";
const STEP = 4;
const MAX_WEEKS = 24;

export async function generateMetadata({ params }: PageProps<"/whats-on/[area]">): Promise<Metadata> {
  const { area } = await params;
  return { title: `What's on in ${areaName(area)} | ${BRAND}` };
}

const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export default async function WhatsOn({ params, searchParams }: PageProps<"/whats-on/[area]">) {
  const { area } = await params;
  if (!/^[a-z-]{2,40}$/.test(area)) notFound();
  const asked = Number((await searchParams).weeks);
  const weeks = Number.isInteger(asked) && asked >= STEP && asked <= MAX_WEEKS && asked % STEP === 0 ? asked : STEP;
  const today = londonToday();

  const [areas, coverage, gigs, userId] = await Promise.all([
    cachedAreas(),
    cachedCoverage(area, today),
    cachedListing(area, today, addDays(today, weeks * 7 - 1)),
    currentUserId(),
  ]);
  if (!areas.some((a) => a.slug === area) && !isKnownArea(area)) notFound();
  // Worked out per request and never cached: names a friend.
  const going = userId ? await friendsGoing(userId, gigs.map((g) => g.id)) : new Map<string, Going>();
  const place = areaName(area);
  const cover = coverageLine(coverage);

  const days: [string, ListedGigRow[]][] = [];
  for (const g of gigs) {
    const last = days.at(-1);
    if (last && last[0] === g.date) last[1].push(g);
    else days.push([g.date, [g]]);
  }

  return (
    <main>
      <h1 className="text-5xl sm:text-7xl">What&apos;s on</h1>

      {areas.length > 1 && (
        <nav aria-label="Area" className="mt-5 grid auto-cols-fr grid-flow-col rounded-xl bg-paper p-1">
          {areas.map((a) => (
            <Link
              key={a.slug}
              href={`/whats-on/${a.slug}`}
              aria-current={a.slug === area ? "page" : undefined}
              className={`grid min-h-11 place-items-center rounded-lg font-semibold ${a.slug === area ? "bg-ink text-concrete" : "text-muted hover:text-ink"}`}
            >
              {a.name}
            </Link>
          ))}
        </nav>
      )}

      {coverage.venues > 0 && (
        <p className="mt-3 text-sm text-muted">
          {cover.text} {cover.stale ? <span className="text-warn">{cover.stale}</span> : null}{" "}
          <a className="link text-ink" href={`mailto:${CONTACT}?subject=${encodeURIComponent(`A venue missing from What's on in ${place}`)}`}>
            Missing one?
          </a>
        </p>
      )}
      {!userId && coverage.venues > 0 && (
        <p className="mt-1 text-sm text-muted">
          <Link href="/" className="link text-ink">
            Sign in
          </Link>{" "}
          to see which friends are going.
        </p>
      )}

      {days.length === 0 ? (
        <p className="mt-10 text-xl font-semibold text-balance">
          {coverage.venues ? `Nothing listed in ${place} for ${weeksWords(weeks)}.` : `Nothing listed in ${place} yet.`}
        </p>
      ) : (
        days.map(([date, list]) => (
          <section key={date} aria-labelledby={`d-${date}`} className="mt-7">
            <h2 id={`d-${date}`} className="font-display border-b border-line pb-2 text-2xl uppercase">
              {dayLabel(date, today)}
            </h2>
            <ul className="divide-y divide-line">
              {list.map((g) => (
                <Row key={g.id} g={g} going={going.get(g.id)} />
              ))}
            </ul>
          </section>
        ))
      )}

      {coverage.venues > 0 &&
        (weeks < MAX_WEEKS ? (
          <Link href={`/whats-on/${area}?weeks=${weeks + STEP}`} scroll={false} className="btn btn-ghost mt-8 w-full justify-center">
            Show the next four weeks
          </Link>
        ) : (
          <p className="mt-8 text-center text-sm text-muted">That&apos;s everything listed for {weeksWords(weeks)}.</p>
        ))}
    </main>
  );
}

function Row({ g, going }: { g: ListedGigRow; going: Going | undefined }) {
  const cancelled = g.status === "cancelled";
  const detail = [
    g.venue.name,
    cancelled ? "Cancelled" : g.status === "postponed" ? "Postponed" : null,
    !cancelled && g.soldOut ? "Sold out" : null,
    g.movedFrom ? `Moved from ${shortDate(g.movedFrom)}` : null,
    !cancelled && g.unconfirmed ? "Not confirmed" : null,
  ].filter(Boolean);
  const support = g.support.length > 2 ? `${g.support.slice(0, 2).join(", ")} and ${g.support.length - 2} more` : g.support.join(" and ");
  const who = cancelled && going?.you ? null : goingLine(going);

  return (
    <li>
      <Link href={`/gigs/${g.id}`} className="grid min-h-16 grid-cols-[3.25rem_1fr_auto] items-start gap-3 py-3 hover:bg-paper sm:px-3">
        <span className="pt-1 text-sm font-bold">{timeLabel(g.time)}</span>
        <span className="min-w-0">
          <span className={`block text-lg leading-tight font-bold break-words ${cancelled ? "text-muted line-through" : ""}`}>{g.title}</span>
          <span className="block text-sm text-muted">{detail.join(" · ")}</span>
          {support && <span className="block text-sm text-muted">with {support}</span>}
          {cancelled && going?.you ? (
            <span className="mt-1 block text-sm font-bold text-warn">You had tickets. Check your refund</span>
          ) : (
            who && <span className={`mt-1 block text-sm font-bold ${going?.you ? "text-ok" : ""}`}>{who}</span>
          )}
        </span>
        <span aria-hidden className={`mt-1 h-10 w-2.5 rounded-sm ${cancelled ? "opacity-35" : ""}`} style={{ background: flyerColour(g.title) }} />
      </Link>
    </li>
  );
}
