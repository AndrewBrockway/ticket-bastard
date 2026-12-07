import type { Metadata } from "next";
import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { Wordmark } from "@/components/wordmark";

export const metadata: Metadata = { title: `Our listings reader · ${BRAND}` };

const CONTACT = "hello@ticket-bastard.com";

/** Where the user agent of our listings reader points, so a venue that sees it in its logs knows who and why. */
export default function Bot() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-8">
      <header>
        <Link href="/">
          <Wordmark />
        </Link>
      </header>
      <article className="mt-10 space-y-4">
        <h1 className="text-5xl sm:text-6xl">Our listings reader</h1>
        <p>
          {BRAND} lists gigs at independent venues, with links to each venue&apos;s own ticket shop. We only read the listings of venues that
          have agreed to it.
        </p>
        <p>
          It reads each venue&apos;s listings page once a day, follows your robots.txt, and only fetches the page again when it has changed.
          We keep the gig details, never a copy of your page.
        </p>
        <p>
          To stop it or change what it reads, email{" "}
          <a className="link" href={`mailto:${CONTACT}`}>
            {CONTACT}
          </a>
          .
        </p>
      </article>
    </main>
  );
}
