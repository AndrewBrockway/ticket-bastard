import Link from "next/link";
import type { CSSProperties } from "react";
import type { BookingView } from "@/lib/queries";
import { flyerColour } from "@/lib/text";
import { EventStub } from "@/components/event-stub";

/** Within this many days the next gig gets the countdown card; further off it is a plain flyer. */
const COUNTDOWN_DAYS = 14;

const dateParts = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  const part = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-GB", { ...o, timeZone: "Europe/London" });
  return { weekday: part({ weekday: "short" }), day: part({ day: "numeric" }), month: part({ month: "short" }), year: d.getUTCFullYear() };
};

const goingCount = (v: BookingView) => v.tickets.filter((t) => t.allocation && t.allocation.status !== "not_going").length;
const spareCount = (v: BookingView) => v.tickets.filter((t) => t.status === "spare" || t.status === "listed").length;
const place = (v: BookingView) => (v.venue ? [v.venue.name, v.venue.city].filter(Boolean).join(", ") : "Venue to be confirmed");

/**
 * The top of the Gigs home. Close to the night it is a countdown with the things you'd reach for
 * (tickets, the journey, what's left to sort); further out, the same big flyer as the gig's own page.
 * `toSort` is how many to-dos for this gig still need the user.
 */
export function NextGig({ v, toSort }: { v: BookingView; toSort: number }) {
  if (v.days > COUNTDOWN_DAYS || v.booking.status === "cancelled") {
    return <EventStub v={v} large linked kicker={`Next up. In ${v.days} days`} />;
  }
  const { weekday, day, month } = dateParts(v.event.eventDate);
  const href = `/bookings/${v.booking.id}`;
  const going = v.tickets.filter((t) => t.allocation && t.allocation.status !== "not_going");
  const names = going.map((t) => (t.allocation!.isMe ? "You" : t.allocation!.personName.split(" ")[0]));
  const spare = spareCount(v);

  return (
    <div className="flyer rounded-[18px] p-5 sm:p-8" style={{ "--flyer": flyerColour(v.event.title) } as CSSProperties}>
      <p className="kicker">Next up{v.booking.status !== "confirmed" ? `. ${v.booking.status}` : ""}</p>
      <p className="font-display text-7xl sm:text-8xl">{v.days <= 0 ? "Tonight" : v.days === 1 ? "Tomorrow" : `${v.days} days`}</p>
      <h1 className="mt-3 text-3xl break-words sm:text-5xl">
        <Link href={href} className="hover:underline">
          {v.event.title}
        </Link>
      </h1>
      <p className="mt-1.5 font-medium text-muted sm:text-lg">
        {weekday} {day} {month}. {place(v)}
        {v.event.doorsTime ? `. Doors ${v.event.doorsTime}` : ""}
      </p>
      <p className="mt-3 text-sm">
        {names.length ? <span className="font-bold">{names.join(", ")}</span> : <span className="text-muted">Nobody assigned yet</span>}
        {spare > 0 && <span className="text-muted">. {spare} spare</span>}
      </p>
      <p className="mt-4 flex flex-wrap gap-2">
        <Link href={`${href}#tix`} className="btn btn-primary">
          Tickets
        </Link>
        {v.venue && (
          <Link href={`${href}#there`} className="btn btn-ghost">
            Getting there
          </Link>
        )}
        {toSort > 0 && (
          <Link href={`/todo#gig-${v.booking.id}`} className="btn btn-ghost">
            {toSort} to sort
          </Link>
        )}
      </p>
    </div>
  );
}

/** One later gig as a plain row: date, title, venue and who's going, with the gig's flyer colour as a marker. */
export function GigLine({ v }: { v: BookingView }) {
  const { weekday, day, month, year } = dateParts(v.event.eventDate);
  const going = goingCount(v);
  const spare = spareCount(v);
  const cancelled = v.booking.status === "cancelled";
  const detail = [
    v.venue?.name ?? "Venue to be confirmed",
    v.booking.status !== "confirmed" ? v.booking.status : going ? `${going} going` : "nobody assigned yet",
    spare > 0 && !cancelled ? `${spare} spare` : null,
  ].filter(Boolean);

  return (
    <li>
      <Link href={`/bookings/${v.booking.id}`} className="grid grid-cols-[3rem_1fr_auto] items-center gap-4 py-3.5 hover:bg-paper sm:px-3">
        <span className="text-center">
          <span className="kicker block text-muted">{weekday}</span>
          <span className="font-display block text-3xl">{day}</span>
          <span className="kicker block text-muted">
            {month}
            {year !== new Date().getFullYear() ? ` ${String(year).slice(2)}` : ""}
          </span>
        </span>
        <span className="min-w-0">
          <span className={`block text-lg leading-tight font-bold break-words ${cancelled ? "line-through" : ""}`}>{v.event.title}</span>
          <span className="block text-sm text-muted first-letter:uppercase">{detail.join(". ")}</span>
        </span>
        <span aria-hidden className="h-10 w-2.5 rounded-sm" style={{ background: flyerColour(v.event.title) }} />
      </Link>
    </li>
  );
}
