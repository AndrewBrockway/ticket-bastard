import type { Metadata } from "next";
import Link from "next/link";
import { currentUser } from "@/lib/session";
import { Nav } from "@/components/nav";
import { Wordmark } from "@/components/wordmark";
import { todoFor } from "@/lib/todo";

/** Catalogue pages are shareable by link but kept out of search engines while the catalogue is small. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  // The same tabs as inside the app, so Gigs carries its count here too.
  const todo = user ? (await todoFor(user.id)).count : 0;
  return (
    <div className="mx-auto max-w-4xl px-4 pb-12 standalone:pb-28 sm:px-8 sm:standalone:pb-12">
      <header className="flex flex-wrap items-center justify-between gap-3 py-5">
        <Link href={user ? "/dashboard" : "/"}>
          <Wordmark />
        </Link>
        {user ? (
          <Nav todoCount={todo} placement="header" />
        ) : (
          <Link href="/" className="btn btn-ghost btn-small">
            Sign in
          </Link>
        )}
      </header>
      {user && <Nav todoCount={todo} placement="bar" />}
      {children}
      <footer className="mt-10 text-sm text-muted">
        No adverts and no tracking. Gig pages show how many fans chose to say they were there, never who.{" "}
        <Link href="/privacy" className="link">
          Privacy policy
        </Link>
      </footer>
    </div>
  );
}
