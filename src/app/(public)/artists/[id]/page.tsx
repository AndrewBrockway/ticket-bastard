import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { artistPage } from "@/lib/catalogue";
import { GigList } from "@/components/gig-list";

export async function generateMetadata({ params }: PageProps<"/artists/[id]">): Promise<Metadata> {
  const { id } = await params;
  const page = await artistPage(id);
  return { title: page ? `${page.artist.name} | Ticket Bastard` : "Artist not found | Ticket Bastard" };
}

export default async function ArtistPage({ params }: PageProps<"/artists/[id]">) {
  const { id } = await params;
  const page = await artistPage(id);
  if (!page) notFound();

  return (
    <main className="space-y-6">
      <section className="panel">
        <p className="text-sm font-semibold text-muted">Artist</p>
        <h1 className="mt-1 text-4xl font-extrabold break-words sm:text-5xl">{page.artist.name}</h1>
      </section>
      <GigList gigs={page.gigs} />
    </main>
  );
}
