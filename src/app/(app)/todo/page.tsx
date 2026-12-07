import Link from "next/link";
import type { CSSProperties } from "react";
import { requireUser } from "@/lib/session";
import { myBookingOptions } from "@/lib/queries";
import { todoFor } from "@/lib/todo";
import { flyerColour, formatEventDate, formatPence } from "@/lib/text";
import { ActionForm, Submit } from "@/components/action-form";
import { UnplacedActions } from "@/components/unplaced-actions";
import { settle } from "@/app/actions";

/** Everything that needs the user, in one place: emails to place first, then each gig's chores, soonest gig first. */
export default async function TodoPage() {
  const user = await requireUser();
  const { unplaced, gigs } = await todoFor(user.id);
  const options = unplaced.length ? await myBookingOptions(user.id) : [];

  return (
    <main className="mx-auto max-w-2xl space-y-8">
      <div>
        <Link href="/dashboard" className="text-muted hover:text-ink">
          ‹ Gigs
        </Link>
        <h1 className="mt-1 text-5xl sm:text-6xl">To do</h1>
        <p className="mt-2 text-muted">Everything that needs you, soonest gig first.</p>
      </div>

      {!unplaced.length && !gigs.length && (
        <div className="panel">
          <p className="text-lg font-semibold">Nothing needs you right now.</p>
          <p className="mt-1 text-muted">Unassigned tickets, people to chase and emails we couldn&apos;t place turn up here.</p>
        </div>
      )}

      {/* These go first: an email we couldn't place may be a gig that isn't on the list at all yet. */}
      {unplaced.length > 0 && (
        <section aria-labelledby="unplaced">
          <h2 id="unplaced" className="kicker text-muted">
            Emails we couldn&apos;t place
          </h2>
          <ul className="mt-2 space-y-3">
            {unplaced.map((m) => (
              <li key={m.messageId} className="panel">
                <p className="flex gap-3">
                  <span aria-hidden className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-pink" />
                  <span className="min-w-0">
                    <span className="block font-bold break-words">{m.subject || "(no subject)"}</span>
                    {m.detail && <span className="block text-sm text-muted">{m.detail}</span>}
                  </span>
                </p>
                <UnplacedActions messageId={m.messageId} bookings={options} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {gigs.map(({ v, chores, debts }) => (
        <section key={v.booking.id} id={`gig-${v.booking.id}`} aria-label={v.event.title} className="scroll-mt-4 overflow-hidden rounded-[14px] bg-paper">
          <Link
            href={`/bookings/${v.booking.id}`}
            className="flyer flex items-baseline justify-between gap-4 px-4 py-3"
            style={{ "--flyer": flyerColour(v.event.title) } as CSSProperties}
          >
            <h2 className="min-w-0 text-xl break-words">{v.event.title}</h2>
            <span className="kicker shrink-0">{formatEventDate(v.event.eventDate)}</span>
          </Link>
          <ul className="divide-y divide-line">
            {chores.map((c) => (
              <li key={c.key} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className={c.tone === "act" ? "font-semibold" : "text-muted"}>{c.text}</span>
                <Link href={c.href} className={`btn btn-small shrink-0 ${c.tone === "act" ? "btn-primary" : "btn-ghost"}`}>
                  {c.label}
                </Link>
              </li>
            ))}
            {debts.map((d) => (
              <li key={d.entryIds[0]} className="px-4 py-3">
                <ActionForm action={settle} feedback={false} className="flex items-center justify-between gap-3">
                  <input type="hidden" name="entryIds" value={d.entryIds.join(",")} />
                  <input type="hidden" name="bookingId" value={v.booking.id} />
                  <span>
                    {d.personName.split(" ")[0]} owes you <span className="font-semibold">{formatPence(d.amountPence)}</span>
                  </span>
                  <Submit className="btn btn-ghost btn-small shrink-0" pendingText="Saving...">
                    Paid
                  </Submit>
                </ActionForm>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
