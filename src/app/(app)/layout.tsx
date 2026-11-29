import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { AccountMenu } from "@/components/account-menu";
import { isAdmin } from "@/lib/claims";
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
        {/* Mailboxes and sign out live behind the avatar, so the header stays clear at every width. */}
        <AccountMenu name={user.name} email={user.email} initials={initials} admin={isAdmin(user)} />
      </header>
      <Nav todoCount={count} placement="bar" />
      {children}
    </div>
  );
}
