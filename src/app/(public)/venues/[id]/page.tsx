import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { flyerColour } from "@/lib/text";
import Link from "next/link";
import { notFound } from "next/navigation";
import { venuePage } from "@/lib/catalogue";
import { GigList } from "@/components/gig-list";
import { PageProfile, VerifiedBadge } from "@/components/page-profile";
import { currentUserId } from "@/lib/session";
import { managerOf } from "@/lib/claims";
import { londonToday } from "@/lib/listings";
import { upcomingForManager } from "@/lib/venue-gigs";
import { VenueGigsManager } from "./venue-gigs-manager";

export async function generateMetadata({ params }: PageProps<"/venues/[id]">): Promise<Metadata> {
  const { id } = await params;
  const page = await venuePage(id);
  return { title: page ? `${page.venue.name} | Ticket Bastard` : "Venue not found | Ticket Bastard" };
}

export default async function VenuePage({ params }: PageProps<"/venues/[id]">) {
  const { id } = await params;
  const page = await venuePage(id);
  if (!page) notFound();
  const { venue, gigs, artists } = page;
  const isManager = await managerOf(await currentUserId(), "venue", venue.id);
  // A manager sees the gigs the public sees here, plus any they added and cancelled, never a private booking.
  const publicIds = new Set(gigs.map((g) => g.id));
  const managed = isManager ? (await upcomingForManager(venue.id)).filter((g) => g.own || publicIds.has(g.id)) : [];
  const today = londonToday();

  return (
    <main className="space-y-6">
      <section className="panel flyer sm:p-8" style={{ "--flyer": flyerColour(venue.name) } as CSSProperties}>
        <p className="kicker">Venue {venue.verified && <VerifiedBadge />}</p>
        <h1 className="mt-1 text-5xl break-words sm:text-7xl">{venue.name}</h1>
        <p className="mt-2 text-lg text-muted">
          {[venue.city, venue.postcode, venue.verified && venue.capacity ? `Capacity ${venue.capacity.toLocaleString("en-GB")}` : null].filter(Boolean).join(", ")}
        </p>
        <PageProfile kind="venue" id={venue.id} verified={venue.verified} bio={venue.bio} websiteUrl={venue.websiteUrl} isManager={isManager} />
      </section>
      {isManager ? (
        <>
          <VenueGigsManager venueId={venue.id} gigs={managed} onWhatsOn={!!page.area} />
          {/* Past gigs as everyone sees them; managers change only what's coming up. */}
          <GigList gigs={gigs.filter((g) => g.eventDate < today)} showVenue={false} />
        </>
      ) : gigs.length ? (
        <GigList gigs={gigs} showVenue={false} />
      ) : (
        <p className="text-lg font-semibold">No gigs listed here yet.</p>
      )}
      {artists.length > 0 && (
        <section className="panel">
          <h2 className="text-xl font-bold">Who has played here</h2>
          <p className="mt-3 flex flex-wrap gap-2">
            {artists.map((a) => (
              <Link key={a.id} href={`/artists/${a.id}`} className="rounded-full bg-cobalt-soft px-3 py-1 text-sm font-semibold text-cobalt">
                {a.name}
              </Link>
            ))}
          </p>
        </section>
      )}
    </main>
  );
}
