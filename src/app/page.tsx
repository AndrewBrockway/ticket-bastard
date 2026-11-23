import type { CSSProperties } from "react";
import { redirect } from "next/navigation";
import { currentUserId } from "@/lib/session";
import { EmailSignIn } from "@/components/email-signin";
import { Wordmark } from "@/components/wordmark";
import { FLYER_COLOURS } from "@/lib/text";

const ERRORS: Record<string, string> = {
  state: "Sign-in timed out. Try again.",
  access_denied: "You cancelled the Google sign-in.",
  gmail_scope: "Ticket Bastard needs read access to Gmail to find your tickets. Tick the Gmail box when Google asks.",
  email: "That doesn't look like an email address.",
  too_many: "Too many sign-in links for that address. Wait an hour and try again.",
  send: "Couldn't send the sign-in link. Try again in a minute.",
  signin_first: "Sign in first, then connect Outlook from your dashboard.",
  link: "That sign-in link has expired or was already used. Request a new one.",
};

export default async function Home({ searchParams }: PageProps<"/">) {
  if (await currentUserId()) redirect("/dashboard");
  const { error, sent } = await searchParams;
  const devLogin = process.env.DEV_LOGIN === "true" && process.env.NODE_ENV !== "production";

  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col px-5 py-8 sm:px-8">
      <header>
        <Wordmark className="text-3xl" />
      </header>

      <section className="flex flex-1 flex-col justify-center py-16">
        <h1 className="max-w-3xl text-5xl font-extrabold sm:text-7xl">Who bought the tickets, who&apos;s going, and who still owes.</h1>
        <p className="mt-6 max-w-xl text-lg text-muted">
          Connect Gmail and every gig you&apos;ve booked turns up in one place, from whichever site you bought it. Assign tickets to
          friends, see who&apos;s paid, get everyone a calendar invite, and sell the spares while there&apos;s still time.
        </p>
        {typeof error === "string" && (
          <p role="alert" className="mt-6 max-w-xl rounded-xl bg-warn-soft px-4 py-3 text-warn">
            {ERRORS[error] ?? "Sign-in didn't work. Try again."}
          </p>
        )}
        <div className="mt-8 flex flex-wrap items-center gap-4">
          <a href="/api/auth/google" className="btn btn-pink px-6 py-3 text-base">
            Sign in with Google
          </a>
          {devLogin && (
            <a href="/api/auth/dev?email=andy@example.com&name=Andy%20Brockway" className="btn btn-ghost">
              Local test sign-in
            </a>
          )}
        </div>
        <EmailSignIn sent={typeof sent === "string" ? sent : undefined} />
        <p className="mt-4 max-w-xl text-sm text-muted">
          With Google: read-only Gmail access. We look at ticket emails only and never send mail from your account. Calendar access is
          used to add gigs and invite the people going. With email: you forward your ticket emails to your own Ticket Bastard address.
        </p>
      </section>

      <section className="grid gap-4 pb-8 sm:grid-cols-3">
        {[
          ["It finds the tickets", "Receipts from Ticketmaster, See Tickets, Gigantic, DICE, venue box offices and more, read as they land."],
          ["It keeps score", "Assign seats to friends and it works out who owes whom, across every gig, with one running balance."],
          ["It gets you there", "Calendar invites, a still-going check two weeks out, directions, parking and the weather on the night."],
        ].map(([t, d], i) => (
          <div key={t} className="panel flyer" style={{ "--flyer": FLYER_COLOURS[i + 1] } as CSSProperties}>
            <h2 className="text-2xl">{t}</h2>
            <p className="mt-2 text-muted">{d}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
