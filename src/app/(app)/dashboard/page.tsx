import Link from "next/link";
import { requireUser } from "@/lib/session";
import { visibleBookingsOnce } from "@/lib/queries";
import { todoFor } from "@/lib/todo";
import { formatEventDate, formatPence } from "@/lib/text";
import { shareOfOrder } from "@/lib/ledger";
import { NextGig, GigLine } from "@/components/next-gig";
import { GigsSwitch } from "@/components/gigs-switch";
import { ActionForm, Submit } from "@/components/action-form";
import { mailboxStatus } from "@/lib/mailboxes";
import { claimSpare } from "@/app/actions";

/**
 * Gigs, coming up. The question: what's next, and is it sorted?
 * Been is the other view of this tab (/been). To do is one line here rather than a place of its own; its page
 * opens from that line. Spare tickets from your circle sit here, next to the gigs they're for.
 */
export default async function Dashboard({ searchParams }: PageProps<"/dashboard">) {
  const user = await requireUser();
  const { joined } = await searchParams;
  const views = await visibleBookingsOnce(user.id);
  const upcoming = views.filter((v) => v.stage !== "done");
  const { todos, count } = await todoFor(user.id);
  const spares = upcoming.filter((v) => !v.isOwner).flatMap((v) => v.tickets.filter((t) => t.status === "spare").map((t) => ({ v, t })));

  const mail = mailboxStatus(user);
  const [next, ...later] = upcoming;
  const toSort = next ? todos.filter((t) => t.bookingId === next.booking.id && t.tone === "act").length : 0;

  return (
    <main className="mx-auto max-w-3xl">
      <h1 className="text-5xl sm:text-6xl">Gigs</h1>
      <GigsSwitch current="upcoming" />

      {/* Someone who joined through an invite lands here: their own mailbox is an offer, never a gate. */}
      {joined && (
        <div role="status" className="mt-4 rounded-xl bg-ok-soft px-4 py-3 text-ok">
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

      {count > 0 && (
        <Link href="/todo" className="mt-3 flex min-h-13 items-center justify-between border-b border-line font-bold text-warn">
          <span>
            {count} {count === 1 ? "thing needs" : "things need"} you
          </span>
          <span className="text-muted">›</span>
        </Link>
      )}

      {next && (
        <section aria-label="Next gig" className="mt-6">
          <NextGig v={next} toSort={toSort} />
        </section>
      )}

      {spares.length > 0 && (
        <section aria-labelledby="spares" className="mt-8">
          <h2 id="spares" className="kicker border-b border-line pb-2 text-muted">
            Spare from your circle
          </h2>
          <ul className="divide-y divide-line">
            {spares.map(({ v, t }) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <Link href={`/bookings/${v.booking.id}`} className="min-w-0">
                  <span className="block font-bold break-words">{v.event.title}</span>
                  <span className="block text-sm text-muted">
                    {formatEventDate(v.event.eventDate)}
                    {v.venue ? `, ${v.venue.name}` : ""} · from {v.ownerName.split(" ")[0]}
                  </span>
                </Link>
                <ActionForm action={claimSpare} feedback={false}>
                  <input type="hidden" name="ticketId" value={t.id} />
                  <Submit className="btn btn-ghost btn-small" pendingText="Saving">
                    Take it, {formatPence(shareOfOrder(v.booking))}
                  </Submit>
                </ActionForm>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="later" className="mt-8">
        <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
          <h2 id="later" className={next ? "text-3xl sm:text-4xl" : "sr-only"}>
            {next ? "After that" : "Coming up"}
          </h2>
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
            <p className="text-lg font-semibold">No gigs coming up.</p>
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
      </section>
    </main>
  );
}
