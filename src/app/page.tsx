import { redirect } from "next/navigation";
import { currentUser } from "@/lib/session";
import { SignIn } from "@/components/email-signin";
import { Wordmark } from "@/components/wordmark";
import { FLYER_COLOURS } from "@/lib/text";
import { BRAND } from "@/lib/brand";
import { GRACE_DAYS } from "@/lib/account-deletion";
import Link from "next/link";

const ERRORS: Record<string, string> = {
  state: "Sign-in timed out. Try again.",
  access_denied: "You cancelled the Google sign-in.",
  unverified: "Google hasn't verified that email address. Sign in with an email link instead.",
  email: "That doesn't look like an email address.",
  too_many: "Too many sign-in links for that address. Wait an hour and try again.",
  send: "Couldn't send the sign-in link. Try again in a minute.",
  signin_first: "Sign in first, then connect your mailbox from Mailboxes.",
  link: "That sign-in link has expired or was already used. Request a new one.",
};

export default async function Home({ searchParams }: PageProps<"/">) {
  const user = await currentUser();
  if (user) redirect(user.deletionRequestedAt ? "/restore" : "/dashboard");
  const { error, sent, deleted } = await searchParams;
  const devLogin = process.env.DEV_LOGIN === "true" && process.env.NODE_ENV !== "production";

  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col px-5 py-8 sm:px-8">
      <header>
        <Wordmark className="text-3xl" />
      </header>

      <section className="grid flex-1 items-center gap-8 py-10 lg:grid-cols-[1fr_auto] lg:gap-12 lg:py-16">
        <div>
          <h1 className="max-w-2xl text-4xl font-extrabold sm:text-6xl">Who bought the tickets, who&apos;s going, and who still owes.</h1>
          <p className="mt-4 max-w-xl text-lg text-muted">
            Connect your mailbox and every gig you&apos;ve booked turns up in one place. See who&apos;s going and who owes.
          </p>
        </div>
        <div className="w-full lg:w-[26rem]">
          {typeof error === "string" && (
            <p role="alert" className="mb-4 max-w-md rounded-xl bg-warn-soft px-4 py-3 text-warn">
              {ERRORS[error] ?? "Sign-in didn't work. Try again."}
            </p>
          )}
          {deleted !== undefined && (
            <p role="status" className="mb-4 max-w-md rounded-xl bg-concrete px-4 py-3 ring-[1.5px] ring-line ring-inset">
              You&apos;re signed out everywhere and your mailboxes are disconnected. Your account will be deleted in {GRACE_DAYS} days; we&apos;ve
              emailed you the date. Sign in before then if you change your mind.
            </p>
          )}
          <SignIn sent={sent !== undefined} />
          {devLogin && (
            <a href="/api/auth/dev?email=andy@example.com&name=Andy%20Brockway" className="btn btn-ghost mt-4">
              Local test sign-in
            </a>
          )}
        </div>
      </section>

      <ul className="grid gap-5 pb-10 sm:grid-cols-3 sm:gap-8">
        {[
          ["It finds the tickets", "From Ticketmaster, See Tickets, DICE, venue box offices and more."],
          ["It keeps score", "Who's going, who's paid, and one running balance between friends."],
          ["It gets you there", "Calendar invites, directions, and a still-going check two weeks out."],
        ].map(([t, d], i) => (
          <li key={t} className="border-l-[3px] pl-4" style={{ borderColor: FLYER_COLOURS[i] }}>
            <strong className="block">{t}</strong>
            <span className="mt-1 block text-muted">{d}</span>
          </li>
        ))}
      </ul>

      {/* Google's OAuth verification asks the homepage to say what the app does with Google data and link the privacy policy. */}
      <section aria-labelledby="your-data" className="max-w-3xl border-t border-line py-8">
        <h2 id="your-data" className="text-3xl">
          What we do with your email
        </h2>
        <p className="mt-3 text-muted">
          If you connect Gmail or Outlook, {BRAND} gets read-only access and looks only for ticket emails: orders, transfers, resales and
          changes to a gig. It pulls out the ticket details and doesn&apos;t keep the emails. It never sends, moves or deletes anything. If you
          allow calendar access, it adds a gig to your Google Calendar only when you ask. No adverts, no tracking, and your data is never sold.
          Disconnect at any time from the Mailboxes page.
        </p>
        <p className="mt-3">
          <Link href="/privacy" className="link">
            Read the privacy policy
          </Link>
        </p>
      </section>

      <footer className="flex flex-wrap gap-x-6 gap-y-2 border-t border-line pt-6 text-sm text-muted">
        <span>
          © {new Date().getFullYear()} {BRAND}
        </span>
        <Link href="/privacy" className="link">
          Privacy policy
        </Link>
        <a href="mailto:hello@ticket-bastard.com" className="link">
          hello@ticket-bastard.com
        </a>
      </footer>
    </main>
  );
}
