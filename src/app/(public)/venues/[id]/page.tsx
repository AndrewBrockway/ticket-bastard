import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { venuePage } from "@/lib/catalogue";
import { GigList } from "@/components/gig-list";
import { PageProfile, VerifiedBadge } from "@/components/page-profile";
import { currentUserId } from "@/lib/session";
import { managerOf } from "@/lib/claims";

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

  return (
    <main className="space-y-6">
      <section className="panel">
        <p className="text-sm font-semibold text-muted">Venue {venue.verified && <VerifiedBadge />}</p>
        <h1 className="mt-1 text-4xl font-extrabold break-words sm:text-5xl">{venue.name}</h1>
        <p className="mt-2 text-lg text-muted">
          {[venue.city, venue.postcode, venue.verified && venue.capacity ? `Capacity ${venue.capacity.toLocaleString("en-GB")}` : null].filter(Boolean).join(", ")}
        </p>
        <PageProfile kind="venue" id={venue.id} verified={venue.verified} bio={venue.bio} websiteUrl={venue.websiteUrl} isManager={isManager} />
      </section>
      <GigList gigs={gigs} showVenue={false} />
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
