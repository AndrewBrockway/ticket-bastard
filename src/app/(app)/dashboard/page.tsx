import Link from "next/link";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireUser } from "@/lib/session";
import { myBookingOptions, todosFor, visibleBookings } from "@/lib/queries";
import { UnplacedActions } from "@/components/unplaced-actions";
import { balancesFor } from "@/lib/ledger";
import { formatEventDate, formatPence } from "@/lib/text";
import { EventStub } from "@/components/event-stub";
import { ScanButton } from "@/components/scan-button";
import { ForwardingAddress } from "@/components/forwarding-address";
import { forwardingAddress } from "@/lib/inbound";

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

  const hasGmail = Boolean(user.googleRefreshTokenEnc);
  const forwardTo = await forwardingAddress(user.id);

  const lastScan = user.lastScanAt
    ? user.lastScanAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })
    : null;

  return (
    <main className="space-y-8">
      <section className="panel space-y-6">
        {hasGmail && <ScanButton lastScan={lastScan} firstRun={!user.lastScanAt} />}
        {forwardTo && <ForwardingAddress address={forwardTo} primary={!hasGmail} />}
        {!hasGmail && !forwardTo && (
          <p className="text-muted">
            Add gigs with <Link href="/bookings/new" className="underline">Add a gig</Link>, or{" "}
            <a href="/api/auth/google" className="underline">connect Gmail</a> to find them automatically.
          </p>
        )}
      </section>

      <div className="grid gap-8 lg:grid-cols-[1fr_20rem]">
        <section aria-labelledby="upcoming">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <h1 id="upcoming" className="text-4xl font-extrabold">
              Coming up
            </h1>
            <Link href="/bookings/new" className="btn btn-ghost btn-small">
              Add a gig
            </Link>
          </div>
          {upcoming.length ? (
            <div className="space-y-4">
              {upcoming.map((v) => (
                <EventStub key={v.booking.id} v={v} />
              ))}
            </div>
          ) : (
            <div className="panel">
              <p className="text-lg font-semibold">No gigs yet.</p>
              <p className="mt-1 text-muted">
                Check Gmail above and your bookings appear here. Bookings your circle shares with you turn up too.
              </p>
            </div>
          )}

          {past.length > 0 && (
            <details className="mt-10">
              <summary className="cursor-pointer text-lg font-bold">Been ({past.length})</summary>
              <ul className="mt-3 divide-y divide-line rounded-xl bg-paper">
                {past.map((v) => (
                  <li key={v.booking.id}>
                    <Link href={`/bookings/${v.booking.id}`} className="flex justify-between gap-4 px-4 py-3 hover:bg-white">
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
                    <Link href={`/bookings/${t.bookingId}`} className="group block">
                      <span className={`block font-semibold group-hover:underline ${t.tone === "act" ? "" : "text-muted"}`}>{t.text}</span>
                      <span className="text-sm text-muted">{t.title}</span>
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
