import Link from "next/link";
import type { CSSProperties } from "react";
import type { BookingView } from "@/lib/queries";
import { STAGE_LABEL, flyerColour, formatPence } from "@/lib/text";

type Props = {
  v: BookingView;
  /** The big version: the booking page header and the dashboard's next gig. */
  large?: boolean;
  /** Whether the stub links to its booking. Defaults to yes for small stubs, no for large ones. */
  linked?: boolean;
  /** A short line above the title, such as "Next up, in 5 days". */
  kicker?: string;
};

export function EventStub({ v, large = false, linked = !large, kicker }: Props) {
  const d = new Date(`${v.event.eventDate}T12:00:00Z`);
  const day = d.toLocaleDateString("en-GB", { day: "numeric", timeZone: "Europe/London" });
  const month = d.toLocaleDateString("en-GB", { month: "short", timeZone: "Europe/London" });
  const weekday = d.toLocaleDateString("en-GB", { weekday: "short", timeZone: "Europe/London" });
  const year = d.getUTCFullYear();
  const going = v.tickets.filter((t) => t.allocation && t.allocation.status !== "not_going");
  const names = going.map((t) => (t.allocation!.isMe ? "You" : t.allocation!.personName.split(" ")[0]));
  const spare = v.tickets.filter((t) => t.status === "spare" || t.status === "listed").length;
  const owed = v.tickets.filter((t) => t.ledger && !t.ledger.paidAt).reduce((n, t) => n + t.ledger!.amountPence, 0);
  const cancelled = v.booking.status === "cancelled";

  const body = (
    <div
      className={`stub flyer ${large ? "stub-large" : ""} ${linked ? "stub-hover" : ""}`}
      style={{ "--flyer": flyerColour(v.event.title) } as CSSProperties}
    >
      <div className={`min-w-0 ${large ? "p-5 sm:p-8" : "p-4 sm:p-5"}`}>
        {kicker && <p className="kicker mb-1">{kicker}</p>}
        <h3 className={`${large ? "text-4xl sm:text-6xl" : "text-2xl sm:text-3xl"} break-words ${cancelled ? "line-through" : ""}`}>
          {v.event.title}
        </h3>
        <p className={`mt-1.5 font-medium text-muted ${large ? "sm:text-lg" : ""}`}>
          {v.venue ? [v.venue.name, v.venue.city].filter(Boolean).join(", ") : "Venue to be confirmed"}
          {v.event.doorsTime ? `. Doors ${v.event.doorsTime}` : ""}
        </p>
        <p className="mt-3 text-sm">
          {names.length ? <span className="font-bold">{names.join(", ")}</span> : <span className="text-muted">Nobody assigned yet</span>}
          <span className="text-muted">
            . {v.booking.quantity} {v.booking.quantity === 1 ? "ticket" : "tickets"} from {v.booking.provider}
            {v.isOwner ? "" : `, bought by ${v.ownerName.split(" ")[0]}`}
          </span>
        </p>
        {(spare > 0 || owed > 0 || v.booking.needsReview || v.booking.status !== "confirmed") && (
          <p className="mt-2.5 flex flex-wrap gap-2">
            {v.booking.status !== "confirmed" && <span className="chip capitalize">{v.booking.status}</span>}
            {v.booking.needsReview && v.isOwner && <span className="chip">Check details</span>}
            {spare > 0 && <span className="chip">{spare} spare</span>}
            {owed > 0 && v.isOwner && <span className="chip">{formatPence(owed)} owed to you</span>}
          </p>
        )}
      </div>
      <div className="stub-tear absolute top-0 bottom-0" style={{ right: "var(--stub-w)" }} aria-hidden />
      <div className="flex flex-col items-center justify-center gap-1 px-2 py-4 text-center">
        <span className="kicker">{weekday}</span>
        <span className={`font-display ${large ? "text-6xl sm:text-8xl" : "text-5xl"}`}>{day}</span>
        <span className="kicker">
          {month} {year !== new Date().getFullYear() ? year : ""}
        </span>
        {!cancelled && <span className="stamp mt-2">{STAGE_LABEL[v.stage]}</span>}
      </div>
    </div>
  );

  return linked ? (
    <Link
      href={`/bookings/${v.booking.id}`}
      className={`block ${large ? "rounded-[18px]" : "rounded-[14px]"}`}
      aria-label={`${v.event.title}, ${weekday} ${day} ${month}`}
    >
      {body}
    </Link>
  ) : (
    body
  );
}
