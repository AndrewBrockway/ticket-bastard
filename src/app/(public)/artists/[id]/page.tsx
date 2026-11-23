import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { flyerColour } from "@/lib/text";
import { notFound } from "next/navigation";
import { artistPage } from "@/lib/catalogue";
import { GigList } from "@/components/gig-list";
import { PageProfile, VerifiedBadge } from "@/components/page-profile";
import { currentUserId } from "@/lib/session";
import { managerOf } from "@/lib/claims";

export async function generateMetadata({ params }: PageProps<"/artists/[id]">): Promise<Metadata> {
  const { id } = await params;
  const page = await artistPage(id);
  return { title: page ? `${page.artist.name} | Ticket Bastard` : "Artist not found | Ticket Bastard" };
}

export default async function ArtistPage({ params }: PageProps<"/artists/[id]">) {
  const { id } = await params;
  const page = await artistPage(id);
  if (!page) notFound();
  const { artist } = page;
  const isManager = await managerOf(await currentUserId(), "artist", artist.id);

  return (
    <main className="space-y-6">
      <section className="panel flyer sm:p-8" style={{ "--flyer": flyerColour(artist.name) } as CSSProperties}>
        <p className="kicker">Artist {artist.verified && <VerifiedBadge />}</p>
        <h1 className="mt-1 text-5xl break-words sm:text-7xl">{artist.name}</h1>
        <PageProfile kind="artist" id={artist.id} verified={artist.verified} bio={artist.bio} websiteUrl={artist.websiteUrl} isManager={isManager} />
      </section>
      <GigList gigs={page.gigs} />
    </main>
  );
}
