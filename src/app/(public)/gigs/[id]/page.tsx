import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BRAND } from "@/lib/brand";
import { currentUserId } from "@/lib/session";
import { gigPage } from "@/lib/catalogue";
import { visibleBookings } from "@/lib/queries";
import { daysUntil, flyerColour } from "@/lib/text";
import { friendsGoing } from "@/lib/whats-on";
import { shortDate, timeLabel } from "@/lib/whats-on-words";
import { gigAnswer, readWhen } from "@/lib/gig-answer";
import { ActionForm, Submit } from "@/components/action-form";
import { EventStub } from "@/components/event-stub";
import { toggleAttendance } from "@/app/actions";

/*
 * The public gig page, where every What's on listing lands. The question: who's going, and how do I get in?
 * A gig you hold is your ticket stub; any other gig is a poster with its flyer colour. One sentence answers the
 * question. Sellers are listed alphabetically at the same weight. At most one pink button: "I was there", afterwards.
 */

const CONTACT = "hello@ticket-bastard.com";

export async function generateMetadata({ params }: PageProps<"/gigs/[id]">): Promise<Metadata> {
  const { id } = await params;
  const page = await gigPage(id, null);
  return { title: page ? `${page.gig.title} | ${BRAND}` : `Gig not found | ${BRAND}` };
}

const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export default async function GigPage({ params }: PageProps<"/gigs/[id]">) {
  const { id } = await params;
  const userId = await currentUserId();
  const page = await gigPage(id, userId);
  if (!page) notFound();
  const { gig, artists, mine } = page;
  const past = daysUntil(gig.eventDate) < 0;
  const cancelled = page.status === "cancelled";

  const going = userId ? (await friendsGoing(userId, [id])).get(id) : undefined;
  const yours = userId ? (await visibleBookings(userId)).find((v) => v.event.id === id && (v.isOwner || v.myTicketIds.length > 0)) : undefined;
  const answer = gigAnswer({
    signedIn: !!userId,
    past,
    status: page.status,
    soldOut: page.soldOut,
    movedFrom: page.movedFrom ? shortDate(page.movedFrom) : null,
    unconfirmed: page.unconfirmed,
    holding: !!yours,
    you: !!going?.you || mine,
    names: going?.names ?? [],
    count: gig.count,
    source: page.source?.venue ?? null,
  });
  // The headliner is usually the title ("Panic Shack (Matinee 14+)"), so only acts the title doesn't name are listed.
  const lineUp = artists.filter((a) => !gig.title.toLowerCase().includes(a.name.toLowerCase()));

  return (
    <main className="pb-24">
      {page.area && (
        <Link href={`/whats-on/${page.area}`} className="text-muted hover:text-ink">
          ‹ What&apos;s on
        </Link>
      )}

      {yours && !cancelled ? (
        <div className="mt-3">
          <EventStub v={yours} large linked kicker="Your tickets" />
          {gig.venue && (
            <p className="mt-2 text-sm">
              <Link href={`/venues/${gig.venue.id}`} className="link">
                {[gig.venue.name, gig.venue.city].filter(Boolean).join(", ")}
              </Link>
            </p>
          )}
        </div>
      ) : (
        <header className="mt-3 border-l-[10px] py-1 pl-4" style={{ borderColor: cancelled ? "var(--color-line)" : flyerColour(gig.title) } as CSSProperties}>
          <p className="kicker">{longDate(gig.eventDate)}</p>
          <h1 className={`mt-2 text-5xl break-words sm:text-7xl ${cancelled ? "text-muted line-through" : ""}`}>{gig.title}</h1>
          {gig.venue && (
            <p className="mt-2 text-lg">
              <Link href={`/venues/${gig.venue.id}`} className="link">
                {[gig.venue.name, gig.venue.city].filter(Boolean).join(", ")}
              </Link>
            </p>
          )}
        </header>
      )}
      {lineUp.length > 0 && (
        <p className="mt-2 text-muted">
          with{" "}
          {lineUp.map((a, i) => (
            <span key={a.id}>
              {i > 0 && (i === lineUp.length - 1 ? " and " : ", ")}
              <Link href={`/artists/${a.id}`} className="text-ink hover:underline">
                {a.name}
              </Link>
            </span>
          ))}
        </p>
      )}

      {answer.say && (
        <p className="mt-6 text-xl leading-tight font-semibold text-balance">
          {answer.say.map((part, i) => (
            <span key={i} className={part.tone === "ok" ? "text-ok" : part.tone === "warn" ? "text-warn" : ""}>
              {part.text}
            </span>
          ))}
        </p>
      )}
      {cancelled && yours && (
        <p className="mt-1 text-sm">
          <Link href={`/bookings/${yours.booking.id}`} className="link">
            Check your refund
          </Link>
        </p>
      )}
      {answer.note && <p className="mt-1 text-sm text-muted">{answer.note}</p>}
      {answer.count && <p className="mt-1 text-sm text-muted">{answer.count}</p>}
      {!userId && (
        <p className="mt-1 text-sm text-muted">
          <Link href="/" className="link text-ink">
            Sign in
          </Link>{" "}
          {past ? "to say you were there." : "to see which friends are going."}
        </p>
      )}

      {!cancelled && !past && page.sellers.length > 0 && (
        <section aria-labelledby="tickets" className="mt-8">
          <h2 id="tickets" className="kicker border-b border-line pb-2 text-muted">
            {page.soldOut ? "Returns may come up on" : "Get tickets"}
          </h2>
          <ul className="divide-y divide-line border-b border-line">
            {page.sellers.map((s) => (
              <li key={s.name}>
                <a href={s.url} rel="nofollow noopener noreferrer" className="flex min-h-14 items-center justify-between font-semibold hover:text-pink">
                  {s.name}
                  <span className="text-muted" aria-label={`opens ${s.name}`}>
                    ↗
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {userId && !cancelled && !yours && !past && (
        <ActionForm action={toggleAttendance} className={page.sellers.length ? "" : "mt-6 border-t border-line"} feedback={false}>
          <input type="hidden" name="eventId" value={gig.id} />
          <input type="hidden" name="on" value={mine ? "0" : "1"} />
          <Submit className="flex min-h-14 w-full items-center justify-between border-b border-line font-semibold" pendingText="Saving">
            <span>{mine ? "You're going" : "I'm going"}</span>
            <span className={mine ? "text-ok" : "text-sm font-normal text-muted"}>{mine ? "✓ Undo" : "Only the number is shown"}</span>
          </Submit>
        </ActionForm>
      )}

      {!cancelled && !past && (gig.doorsTime || page.startTime) && (
        <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
          {gig.doorsTime && (
            <>
              <dt className="text-muted">Doors</dt>
              <dd>{timeLabel(gig.doorsTime)}</dd>
            </>
          )}
          {page.startTime && (
            <>
              <dt className="text-muted">On stage</dt>
              <dd>{timeLabel(page.startTime)}</dd>
            </>
          )}
        </dl>
      )}

      {page.source && !past && (
        <p className="mt-6 text-sm text-muted">
          From {page.source.venue}&apos;s listings{page.source.lastReadAt ? `, checked ${readWhen(page.source.lastReadAt)}` : ""}.{" "}
          <a className="link text-ink" href={`mailto:${CONTACT}?subject=${encodeURIComponent(`Something wrong with ${gig.title}`)}`}>
            Something wrong?
          </a>
        </p>
      )}

      {/* A ticket marked going already counts as having been there (Been), so it needs no button. */}
      {userId && past && (mine || !going?.you) && (
        <ActionForm action={toggleAttendance} className="mt-8" feedback={false}>
          <input type="hidden" name="eventId" value={gig.id} />
          <input type="hidden" name="on" value={mine ? "0" : "1"} />
          {mine ? (
            <Submit className="btn btn-ghost btn-small" pendingText="Removing">
              Remove &ldquo;I was there&rdquo;
            </Submit>
          ) : (
            <Submit className="btn btn-pink w-full justify-center sm:w-auto" pendingText="Saving">
              I was there
            </Submit>
          )}
        </ActionForm>
      )}
    </main>
  );
}
