import Link from "next/link";
import { requireUser } from "@/lib/session";
import { Nav } from "@/components/nav";
import { Wordmark } from "@/components/wordmark";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return (
    <div className="mx-auto max-w-6xl px-4 pb-28 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3 py-5">
        <Link href="/dashboard">
          <Wordmark />
        </Link>
        <Nav />
        <form action="/api/auth/logout" method="post" className="flex items-center gap-3 text-sm">
          <span className="hidden text-muted sm:inline">{user.name ?? user.email}</span>
          <button className="btn btn-ghost btn-small">Sign out</button>
        </form>
      </header>
      {children}
    </div>
  );
}
