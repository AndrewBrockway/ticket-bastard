import Link from "next/link";
import { requireUser } from "@/lib/session";
import { signOutEverywhereElse } from "@/app/actions";

const longDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });

/** The account itself, as opposed to its mailboxes: who you are here, where you're signed in, and how to leave. */
export default async function Account({ searchParams }: PageProps<"/account">) {
  const user = await requireUser();
  const { signedout, restored } = await searchParams;

  return (
    <main className="mx-auto max-w-2xl space-y-6">
      <div>
        <Link href="/dashboard" className="link text-sm">
          Back to gigs
        </Link>
        <h1 className="mt-2 text-5xl sm:text-6xl">Account</h1>
        {restored !== undefined && (
          <p role="status" className="mt-4 rounded-xl bg-ok-soft px-4 py-3 text-ok">
            Your account is staying. Connect your mailboxes again from Mailboxes to pick up new tickets.
          </p>
        )}
      </div>

      <section aria-labelledby="you" className="panel">
        <h2 id="you" className="text-2xl">
          Your account
        </h2>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
          {user.name && (
            <>
              <dt className="text-muted">Name</dt>
              <dd className="text-right break-words">{user.name}</dd>
            </>
          )}
          <dt className="text-muted">Email</dt>
          <dd className="text-right wrap-anywhere">{user.email}</dd>
          <dt className="text-muted">Member since</dt>
          <dd className="text-right">{longDate(user.createdAt)}</dd>
        </dl>
      </section>

      <section aria-labelledby="signing-in" className="panel">
        <h2 id="signing-in" className="text-2xl">
          Signing in
        </h2>
        <p className="mt-2 text-muted">
          You sign in with Google or with an email link sent to <span className="wrap-anywhere">{user.email}</span>. There&apos;s no password.
        </p>
        {signedout !== undefined ? (
          <p role="status" className="mt-4 rounded-xl bg-ok-soft px-4 py-3 text-ok">
            Signed out everywhere else. You&apos;re still signed in here.
          </p>
        ) : (
          <form action={signOutEverywhereElse} className="mt-4">
            <button className="btn btn-ghost min-h-12 w-full sm:w-auto sm:px-6">Sign out everywhere else</button>
            <p className="mt-2 text-sm text-muted">
              Signs you out on every other phone, tablet and computer, and cancels any sign-in links you haven&apos;t used. You&apos;ll stay signed
              in here.
            </p>
          </form>
        )}
      </section>

      <section aria-labelledby="delete" className="panel">
        <h2 id="delete" className="text-2xl">
          Delete account
        </h2>
        <p className="mt-2 text-muted">
          This removes your bookings, tickets, mailbox connections and gig history. Friends keep the tickets they hold and their record of
          what was owed. You&apos;ll see exactly what goes before anything is deleted.
        </p>
        <Link href="/account/delete" className="btn btn-danger mt-4 min-h-12 w-full sm:w-auto sm:px-6">
          Delete my account
        </Link>
        <p className="mt-4 text-sm text-muted">
          Just want a break?{" "}
          <Link href="/mailboxes" className="link">
            Disconnect your mailboxes
          </Link>{" "}
          and we stop reading for tickets.
        </p>
      </section>
    </main>
  );
}
