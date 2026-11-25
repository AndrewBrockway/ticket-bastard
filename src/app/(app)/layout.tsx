import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { Nav } from "@/components/nav";
import { Wordmark } from "@/components/wordmark";
import { todoFor } from "@/lib/todo";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  // New accounts set up a mailbox first. Done here rather than in the sign-in callbacks, so an invite link's own `next` is never overridden.
  if (!user.onboardedAt) redirect("/welcome");
  const { count } = await todoFor(user.id);
  const initials = (user.name ?? user.email)
    .split(/[\s.@]+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
  return (
    // Only the home-screen bottom tab bar needs room at the foot of the page.
    <div className="mx-auto max-w-6xl px-4 pb-12 standalone:pb-28 sm:px-8 sm:standalone:pb-12">
      <header className="flex flex-wrap items-center justify-between gap-3 py-5">
        <Link href="/dashboard">
          <Wordmark />
        </Link>
        <Nav todoCount={count} placement="header" />
        <div className="flex items-center gap-3 text-sm">
          {/* Mailboxes and sign out live behind the account button, so a phone's header stays clear. */}
          <Link href="/mailboxes" className="flex items-center gap-2" aria-label="Mailboxes and account">
            <span className="hidden text-muted sm:inline">{user.name ?? user.email}</span>
            <span aria-hidden className="grid h-9 w-9 place-items-center rounded-full bg-paper text-xs font-extrabold ring-[1.5px] ring-line ring-inset">
              {initials}
            </span>
          </Link>
          <form action="/api/auth/logout" method="post" className="hidden sm:block">
            <button className="btn btn-ghost btn-small">Sign out</button>
          </form>
        </div>
      </header>
      <Nav todoCount={count} placement="bar" />
      {children}
    </div>
  );
}
