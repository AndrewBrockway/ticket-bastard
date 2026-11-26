import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { mailboxStatus } from "@/lib/mailboxes";
import { mailboxNotice } from "@/lib/mailbox-notices";
import { forwardingAddress } from "@/lib/inbound";
import { microsoftEnabled } from "@/lib/microsoft";
import { leaveWelcome } from "@/app/actions";
import { Wordmark } from "@/components/wordmark";
import { FirstScan } from "@/components/first-scan";
import { ForwardingAddress } from "@/components/forwarding-address";

const PROMISES = [
  "No adverts, ever.",
  "We don't sell or share your data.",
  "You only appear on public gig pages if you tap “I was there”.",
];

/**
 * First-run setup: pick where ticket emails land, then read them straight away. Two steps, both skippable.
 * The circle isn't set up here: it's asked for from a gig, when there are tickets to share.
 */
export default async function Welcome({ searchParams }: PageProps<"/welcome">) {
  const user = await requireUser();
  if (user.onboardedAt) redirect("/dashboard");
  const notice = mailboxNotice(await searchParams);
  const mail = mailboxStatus(user);
  const forwardTo = mail.connected ? null : await forwardingAddress(user.id);

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col px-5 py-6">
      <header>
        <Wordmark />
      </header>

      <div className="flex-1 py-10">
        {mail.connected ? (
          <FirstScan sources={mail.sources} />
        ) : (
          <>
            <h1 className="text-5xl sm:text-6xl">Where do your tickets land?</h1>
            <p className="mt-4 text-lg">
              We read the confirmation emails from DICE, See Tickets, Ticketmaster, Skiddle and the rest, and turn them into your gigs.
              Your actual tickets stay in their apps.
            </p>

            {notice && !notice.ok && (
              <p role="alert" className="mt-6 rounded-xl bg-warn-soft px-4 py-3 text-warn">
                {notice.text}
              </p>
            )}

            <div className="mt-8 space-y-4">
              <section className="panel" aria-labelledby="gmail">
                <h2 id="gmail" className="text-2xl">
                  Gmail
                </h2>
                <p className="mt-2 text-sm text-muted">
                  Read-only, and only emails that look like ticket orders. We never send, move or delete anything.
                </p>
                <p className="mt-2 text-sm text-muted">
                  Google also asks about your calendar, so we can add gigs and invite the people going. That one&apos;s optional: untick it if
                  you&apos;d rather not.
                </p>
                <a href="/api/auth/google/connect?next=/welcome" className="btn btn-pink mt-4 w-full sm:w-auto">
                  Connect Gmail
                </a>
              </section>

              {microsoftEnabled() && (
                <section className="panel" aria-labelledby="outlook">
                  <h2 id="outlook" className="text-2xl">
                    Outlook or Hotmail
                  </h2>
                  <p className="mt-2 text-sm text-muted">Read-only, ticket emails only. Works with work Microsoft 365 inboxes too.</p>
                  <a href="/api/auth/microsoft?next=/welcome" className="btn btn-primary mt-4 w-full sm:w-auto">
                    Connect Outlook
                  </a>
                </section>
              )}

              {forwardTo && (
                <section className="panel" aria-label="Forward your tickets">
                  <h2 className="text-2xl">Tickets somewhere else?</h2>
                  <p className="mt-2 mb-4 text-sm text-muted">
                    Forward your ticket emails here, attachments and all. They turn up as gigs within a minute.
                  </p>
                  <ForwardingAddress address={forwardTo} from={user.email} />
                  <form action={leaveWelcome} className="mt-4">
                    <button className="btn btn-ghost btn-small">I&apos;ve forwarded one, take me to my gigs</button>
                  </form>
                </section>
              )}
            </div>

            <ul className="mt-8 space-y-2 text-sm">
              {PROMISES.map((p) => (
                <li key={p} className="flex gap-2">
                  <span aria-hidden className="font-bold text-ok">
                    ✓
                  </span>
                  {p}
                </li>
              ))}
              <li>
                <a href="/privacy" className="link">
                  Privacy policy
                </a>
              </li>
            </ul>

            <form action={leaveWelcome} className="mt-8">
              <button className="link text-sm">Skip for now, I&apos;ll add gigs by hand</button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
