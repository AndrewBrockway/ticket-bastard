import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUserId } from "@/lib/session";
import { gigPage } from "@/lib/catalogue";
import { daysUntil, flyerColour, formatEventDate } from "@/lib/text";
import { ActionForm, Submit } from "@/components/action-form";
import { fans } from "@/components/gig-list";
import { toggleAttendance } from "@/app/actions";

export async function generateMetadata({ params }: PageProps<"/gigs/[id]">): Promise<Metadata> {
  const { id } = await params;
  const page = await gigPage(id, null);
  return { title: page ? `${page.gig.title} | Ticket Bastard` : "Gig not found | Ticket Bastard" };
}

export default async function GigPage({ params }: PageProps<"/gigs/[id]">) {
  const { id } = await params;
  const userId = await currentUserId();
  const page = await gigPage(id, userId);
  if (!page) notFound();
  const { gig, artists, mine } = page;
  const past = daysUntil(gig.eventDate) < 0;

  return (
    <main className="space-y-6">
      <section className="panel flyer sm:p-8" style={{ "--flyer": flyerColour(gig.title) } as CSSProperties}>
        <p className="kicker">
          {formatEventDate(gig.eventDate)}
          {gig.doorsTime ? `. Doors ${gig.doorsTime}` : ""}
        </p>
        <h1 className="mt-1 text-5xl break-words sm:text-7xl">{gig.title}</h1>
        <p className="mt-2 text-lg">
          {gig.venue ? (
            <Link href={`/venues/${gig.venue.id}`} className="link">
              {[gig.venue.name, gig.venue.city].filter(Boolean).join(", ")}
            </Link>
          ) : (
            <span className="text-muted">Venue to be confirmed</span>
          )}
        </p>
        {artists.length > 0 && (
          <p className="mt-4 flex flex-wrap gap-2">
            {artists.map((a) => (
              <Link key={a.id} href={`/artists/${a.id}`} className="rounded-full bg-cobalt-soft px-3 py-1 text-sm font-semibold text-cobalt">
                {a.name}
              </Link>
            ))}
          </p>
        )}
      </section>

      <section className="panel">
        <h2 className="text-xl font-bold">{past ? "Were you there?" : "Are you going?"}</h2>
        <p className="mt-1 text-muted">
          {gig.count > 0 ? `${fans(gig.count, past)}.` : past ? "Nobody has said they were there yet." : "Nobody has said they are going yet."}
        </p>
        {userId ? (
          <ActionForm action={toggleAttendance} className="mt-4">
            <input type="hidden" name="eventId" value={gig.id} />
            <input type="hidden" name="on" value={mine ? "0" : "1"} />
            {mine ? (
              <div className="flex flex-wrap items-center gap-3">
                <span className="rounded-full bg-ok-soft px-3 py-1 text-sm font-semibold text-ok">{past ? "You were there" : "You're going"}</span>
                <Submit className="btn btn-ghost btn-small" pendingText="Removing">
                  Remove
                </Submit>
              </div>
            ) : (
              <Submit className="btn btn-pink" pendingText="Saving">
                {past ? "I was there" : "I'm going"}
              </Submit>
            )}
          </ActionForm>
        ) : (
          <p className="mt-4">
            <Link href="/" className="link">
              Sign in
            </Link>{" "}
            to add yourself.
          </p>
        )}
        <p className="mt-4 text-sm text-muted">Only the number is shown. Nobody sees your name here, and you can remove yourself at any time.</p>
      </section>
    </main>
  );
}
