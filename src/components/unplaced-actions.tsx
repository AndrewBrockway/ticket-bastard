import Link from "next/link";
import { ActionForm, Submit } from "@/components/action-form";
import { attachEmail, dismissEmail } from "@/app/actions";
import { formatEventDate } from "@/lib/text";

export type BookingOption = { id: string; title: string; date: string; quantity: number };

/** Three ways to resolve an email the app couldn't place: attach it, make a gig from it, or dismiss it. */
export function UnplacedActions({ messageId, bookings }: { messageId: string; bookings: BookingOption[] }) {
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-sm font-semibold text-cobalt">Fix this</summary>
      <div className="mt-2 space-y-3 rounded-xl bg-concrete p-3 ring-1 ring-line">
        {bookings.length > 0 && (
          <ActionForm action={attachEmail} className="space-y-2">
            <input type="hidden" name="messageId" value={messageId} />
            <label className="block text-xs text-muted" htmlFor={`b-${messageId}`}>
              It belongs to one of my gigs
            </label>
            <div className="flex gap-2">
              <select id={`b-${messageId}`} name="bookingId" className="field py-1.5 text-sm" defaultValue="">
                <option value="" disabled>
                  Choose a gig
                </option>
                {bookings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}, {formatEventDate(b.date)} ({b.quantity})
                  </option>
                ))}
              </select>
              <Submit className="btn btn-primary btn-small shrink-0" pendingText="Attaching...">
                Attach
              </Submit>
            </div>
          </ActionForm>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/bookings/new?from=${messageId}`} className="btn btn-ghost btn-small">
            Make a new gig from it
          </Link>
          <ActionForm action={dismissEmail} feedback={false}>
            <input type="hidden" name="messageId" value={messageId} />
            <Submit className="btn btn-ghost btn-small" pendingText="...">
              Not a ticket, dismiss
            </Submit>
          </ActionForm>
        </div>
      </div>
    </details>
  );
}
