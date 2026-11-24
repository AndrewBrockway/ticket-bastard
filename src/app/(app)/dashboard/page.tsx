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
import { GmailConnection } from "@/components/gmail-connection";
import { OutlookConnection } from "@/components/outlook-connection";
import { microsoftEnabled } from "@/lib/microsoft";

const NOTICES: Record<string, { ok: boolean; text: string }> = {
  "connected=gmail": { ok: true, text: "Gmail connected. Press the button to find your tickets there." },
  "error=gmail_denied": { ok: false, text: "You cancelled connecting Gmail." },
  "error=gmail_scope": { ok: false, text: "Ticket Bastard needs read access to Gmail to find your tickets. Tick the Gmail box when Google asks." },
  "error=gmail_failed": { ok: false, text: "Connecting Gmail didn't work. Try again." },
  "error=gmail_off": { ok: false, text: "Connecting Gmail isn't set up on this server." },
  "connected=outlook": { ok: true, text: "Outlook connected. Press the button to find your tickets there." },
  "error=outlook_denied": { ok: false, text: "You cancelled connecting Outlook." },
  "error=outlook_scope": { ok: false, text: "Ticket Bastard needs read access to your mail to find tickets. Allow it when Microsoft asks." },
  "error=outlook_failed": { ok: false, text: "Connecting Outlook didn't work. Try again." },
  "error=outlook_off": { ok: false, text: "Connecting Outlook isn't switched on yet." },
  "error=state": { ok: false, text: "That took too long. Try connecting your mailbox again." },
};

export default async function Dashboard({ searchParams }: PageProps<"/dashboard">) {
  const user = await requireUser();
  const params = await searchParams;
  const notice = Object.entries(params)
    .map(([k, v]) => NOTICES[`${k}=${typeof v === "string" ? v : ""}`])
    .find(Boolean);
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
  const hasOutlook = Boolean(user.microsoftRefreshTokenEnc);
  const sources = [hasGmail && "Gmail", hasOutlook && "Outlook"].filter(Boolean).join(" and ");
  const lastScanAt = [hasGmail && user.lastScanAt, hasOutlook && user.microsoftLastScanAt]
    .filter((d): d is Date => d instanceof Date)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  const forwardTo = await forwardingAddress(user.id);

  const lastScan = lastScanAt
    ? lastScanAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })
    : null;

  const [next, ...later] = upcoming;
  // Mail setup leads only while it is the main thing to do; once gigs are in, it sits under Money.
  const mailFirst = views.length === 0 || Boolean(notice) || ((hasGmail || hasOutlook) && !lastScanAt);
  const mail = (
    <section className="panel space-y-6" aria-label="Your mail">
      {notice && (
        <p role="status" className={`rounded-xl px-4 py-3 ${notice.ok ? "bg-concrete" : "bg-warn-soft text-warn"}`}>
          {notice.text}
        </p>
      )}
      {hasGmail || hasOutlook ? (
        <ScanButton lastScan={lastScan} firstRun={!lastScanAt} sources={sources} />
      ) : (
        <div>
          <h2 className="text-2xl font-extrabold">Where do your tickets land?</h2>
          <p className="mt-1 text-muted">
            Connect the inbox your ticket emails arrive in and we&apos;ll find your gigs. You can also{" "}
            <Link href="/bookings/new" className="underline">add a gig</Link> by hand.
          </p>
        </div>
      )}
      {/* Accounts connected before the mailbox address was recorded signed in with that Gmail address. */}
      <GmailConnection mailbox={hasGmail ? (user.googleEmail ?? user.email) : null} lead={!hasGmail && !hasOutlook} />
      {microsoftEnabled() && <OutlookConnection mailbox={hasOutlook ? (user.microsoftEmail ?? "your mailbox") : null} />}
      {forwardTo && <ForwardingAddress address={forwardTo} />}
    </section>
  );

  return (
    <main className="space-y-10">
      {mailFirst && mail}

      {next && (
        <section aria-label="Next gig">
          <EventStub v={next} large linked kicker={`Next up. ${when(next.days)}`} />
        </section>
      )}

      <div className="grid gap-10 lg:grid-cols-[1fr_20rem]">
        <section aria-labelledby="upcoming">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <h1 id="upcoming" className="text-5xl sm:text-6xl">
              Coming up
            </h1>
            <Link href="/bookings/new" className="btn btn-ghost btn-small">
              Add a gig
            </Link>
          </div>
          {later.length ? (
            <div className="flyers space-y-4">
              {later.map((v) => (
                <EventStub key={v.booking.id} v={v} />
              ))}
            </div>
          ) : next ? (
            <p className="text-muted">Nothing else booked yet.</p>
          ) : (
            <div className="panel">
              <p className="text-lg font-semibold">No gigs yet.</p>
              <p className="mt-1 text-muted">
                Check your mail above and your bookings appear here. Bookings your circle shares with you turn up too.
              </p>
            </div>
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

          {!mailFirst && mail}
        </aside>
      </div>
    </main>
  );
}

/** "Tonight", "Tomorrow" or "In 5 days". */
function when(days: number) {
  return days <= 0 ? "Tonight" : days === 1 ? "Tomorrow" : `In ${days} days`;
}
