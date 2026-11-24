import Link from "next/link";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireUser } from "@/lib/session";
import { myBookingOptions, todosFor, visibleBookings } from "@/lib/queries";
import { UnplacedActions } from "@/components/unplaced-actions";
import { balancesFor } from "@/lib/ledger";
import { formatEventDate, formatPence } from "@/lib/text";
import { NextGig, GigLine } from "@/components/next-gig";
import { mailboxStatus } from "@/lib/mailboxes";

export default async function Dashboard() {
  const user = await requireUser();
  const views = await visibleBookings(user.id);
  const upcoming = views.filter((v) => v.stage !== "done");
  const past = views.filter((v) => v.stage === "done").reverse();
  const todos = todosFor(upcoming);
  const balances = (await balancesFor(user.id)).filter((b) => b.netPence !== 0);

  const db = await getDb();
  const unplaced = await db
    .select()
    .from(schema.processedMessages)
    .where(
      and(
        eq(schema.processedMessages.userId, user.id),
        inArray(schema.processedMessages.outcome, ["unreadable", "unmatched", "error"]),
      ),
    )
    .orderBy(desc(schema.processedMessages.processedAt))
    .limit(8);
  const options = unplaced.length ? await myBookingOptions(user.id) : [];

  const mail = mailboxStatus(user);
  const [next, ...later] = upcoming;
  const toSort = next ? todos.filter((t) => t.bookingId === next.booking.id && t.tone === "act").length : 0;

  return (
    <main className="space-y-10">
      {next && (
        <section aria-label="Next gig">
          <NextGig v={next} toSort={toSort} />
        </section>
      )}

      <div className="grid gap-10 lg:grid-cols-[1fr_20rem]">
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
              <summary className="cursor-pointer text-lg font-bold">Been ({past.length})</summary>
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

        <aside className="space-y-6">
          <section className="panel" aria-labelledby="todo">
            <h2 id="todo" className="text-2xl font-extrabold">
              To do
            </h2>
            {todos.length ? (
              <ul className="mt-3 space-y-3">
                {todos.map((t, i) => (
                  <li key={i}>
                    <Link href={`/bookings/${t.bookingId}`} className="group flex gap-3">
                      <span aria-hidden className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${t.tone === "act" ? "bg-pink" : "bg-line"}`} />
                      <span>
                        <span className={`block font-semibold group-hover:underline ${t.tone === "act" ? "" : "text-muted"}`}>{t.text}</span>
                        <span className="text-sm text-muted">{t.title}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-muted">Nothing needs you right now.</p>
            )}
          </section>

          <section className="panel" aria-labelledby="money">
            <h2 id="money" className="text-2xl font-extrabold">
              Money
            </h2>
            {balances.length ? (
              <ul className="mt-3 space-y-2">
                {balances.slice(0, 6).map((b) => (
                  <li key={b.party.key} className="flex justify-between gap-3">
                    <span>{b.party.name}</span>
                    <span className={`font-semibold ${b.netPence > 0 ? "text-ok" : "text-pink"}`}>
                      {b.netPence > 0 ? `owes you ${formatPence(b.netPence)}` : `you owe ${formatPence(-b.netPence)}`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-muted">All square.</p>
            )}
            <Link href="/money" className="link mt-3 inline-block text-sm">
              See every balance
            </Link>
          </section>

          {unplaced.length > 0 && (
            <section className="panel" aria-labelledby="unplaced">
              <h2 id="unplaced" className="text-xl font-extrabold">
                Emails we couldn&apos;t place
              </h2>
              <p className="mt-1 text-sm text-muted">Attach each to the right gig, make a new gig from it, or dismiss it.</p>
              <ul className="mt-3 space-y-4 text-sm">
                {unplaced.map((m) => (
                  <li key={m.messageId}>
                    <a className="link" href={`https://mail.google.com/mail/u/0/#all/${m.messageId}`} target="_blank" rel="noreferrer">
                      {m.subject || "(no subject)"}
                    </a>
                    {m.detail && <span className="block text-muted">{m.detail}</span>}
                    <UnplacedActions messageId={m.messageId} bookings={options} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </main>
  );
}
