import Link from "next/link";
import { requireUser } from "@/lib/session";
import { visibleBookingsOnce } from "@/lib/queries";
import { todoFor } from "@/lib/todo";
import { formatEventDate } from "@/lib/text";
import { NextGig, GigLine } from "@/components/next-gig";
import { mailboxStatus } from "@/lib/mailboxes";

/** The Gigs home: what's on. Chores live on the To do page, money on Money, mail setup on Mailboxes. */
export default async function Dashboard({ searchParams }: PageProps<"/dashboard">) {
  const user = await requireUser();
  const { joined } = await searchParams;
  const views = await visibleBookingsOnce(user.id);
  const upcoming = views.filter((v) => v.stage !== "done");
  const past = views.filter((v) => v.stage === "done").reverse();
  const { todos } = await todoFor(user.id);

  const mail = mailboxStatus(user);
  const [next, ...later] = upcoming;
  const toSort = next ? todos.filter((t) => t.bookingId === next.booking.id && t.tone === "act").length : 0;

  return (
    <main className="mx-auto max-w-3xl space-y-10">
      {/* Someone who joined through an invite lands here: their own mailbox is an offer, never a gate. */}
      {joined && (
        <div role="status" className="rounded-xl bg-ok-soft px-4 py-3 text-ok">
          <p className="font-semibold">You&apos;re in. Gigs your circle shares with you show up here.</p>
          {!mail.connected && (
            <p className="mt-1 text-sm">
              Got tickets of your own?{" "}
              <Link href="/mailboxes" className="link">
                Connect a mailbox
              </Link>{" "}
              and they&apos;ll show up for your circle too.
            </p>
          )}
        </div>
      )}

      {next && (
        <section aria-label="Next gig">
          <NextGig v={next} toSort={toSort} />
        </section>
      )}

      <section aria-labelledby="upcoming">
        <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
          {/* The next gig's card carries the page's main heading when there is one. */}
          {next ? (
            <h2 id="upcoming" className="text-3xl sm:text-4xl">
              After that
            </h2>
          ) : (
            <h1 id="upcoming" className="text-5xl sm:text-6xl">
              Your gigs
            </h1>
          )}
          <Link href="/bookings/new" className="btn btn-ghost btn-small">
            Add a gig
          </Link>
        </div>
        {later.length ? (
          <ul className="divide-y divide-line border-y border-line">
            {later.map((v) => (
              <GigLine key={v.booking.id} v={v} />
            ))}
          </ul>
        ) : next ? (
          <p className="text-muted">Nothing else booked yet.</p>
        ) : (
          <div className="panel">
            <p className="text-lg font-semibold">No gigs yet.</p>
            <p className="mt-1 text-muted">
              {mail.connected
                ? "Check your mailbox for tickets and your bookings appear here. Bookings your circle shares with you turn up too."
                : "Connect the inbox your ticket emails arrive in and we'll find your gigs. Bookings your circle shares with you turn up too."}
            </p>
            <Link href="/mailboxes" className="btn btn-pink mt-4">
              {mail.connected ? `Find my tickets in ${mail.sources}` : "Connect a mailbox"}
            </Link>
          </div>
        )}

        {/* Mail setup lives on its own page; the home only says how fresh the list is. */}
        {(next || later.length > 0) && (
          <p className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
            <span>
              {!mail.connected
                ? "No mailbox connected."
                : mail.lastScan
                  ? `${mail.sources} checked ${mail.lastScan}.`
                  : `${mail.sources} connected, not checked yet.`}
            </span>
            <Link href="/mailboxes" className="link">
              Mailboxes
            </Link>
          </p>
        )}

        {past.length > 0 && (
          <details className="mt-10">
            <summary className="cursor-pointer text-lg font-bold">Past bookings ({past.length})</summary>
            <ul className="mt-3 divide-y divide-line rounded-xl bg-paper">
              {past.map((v) => (
                <li key={v.booking.id}>
                  <Link href={`/bookings/${v.booking.id}`} className="flex justify-between gap-4 px-4 py-3 hover:bg-line">
                    <span className="font-semibold">{v.event.title}</span>
                    <span className="shrink-0 text-sm text-muted">{formatEventDate(v.event.eventDate)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
    </main>
  );
}
