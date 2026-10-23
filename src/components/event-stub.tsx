import Link from "next/link";
import type { BookingView } from "@/lib/queries";
import { STAGE_LABEL, formatPence } from "@/lib/text";

const STAGE_COLOUR = {
  booked: "text-muted",
  decide: "text-pink",
  prepare: "text-cobalt",
  today: "text-pink",
  done: "text-muted",
} as const;

export function EventStub({ v, large = false }: { v: BookingView; large?: boolean }) {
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
    <div className={`stub ${large ? "" : "stub-hover"}`}>
      <div className={`min-w-0 ${large ? "p-6 sm:p-8" : "p-4 sm:p-5"}`}>
        <h3 className={`${large ? "text-3xl sm:text-5xl" : "text-xl sm:text-2xl"} font-extrabold break-words ${cancelled ? "line-through decoration-pink" : ""}`}>
          {v.event.title}
        </h3>
        <p className={`mt-1 text-muted ${large ? "text-lg" : ""}`}>
          {v.venue ? [v.venue.name, v.venue.city].filter(Boolean).join(", ") : "Venue to be confirmed"}
          {v.event.doorsTime ? `. Doors ${v.event.doorsTime}` : ""}
        </p>
        <p className="mt-3 text-sm">
          {names.length ? <span className="font-semibold">{names.join(", ")}</span> : <span className="text-muted">Nobody assigned yet</span>}
          <span className="text-muted">
            . {v.booking.quantity} {v.booking.quantity === 1 ? "ticket" : "tickets"} from {v.booking.provider}
            {v.isOwner ? "" : `, bought by ${v.ownerName.split(" ")[0]}`}
          </span>
        </p>
        {(spare > 0 || owed > 0 || v.booking.needsReview || v.booking.status !== "confirmed") && (
          <p className="mt-2 flex flex-wrap gap-2 text-xs font-semibold">
            {v.booking.status !== "confirmed" && <span className="rounded-full bg-warn-soft px-2 py-0.5 text-warn capitalize">{v.booking.status}</span>}
            {v.booking.needsReview && v.isOwner && <span className="rounded-full bg-warn-soft px-2 py-0.5 text-warn">Check details</span>}
            {spare > 0 && <span className="rounded-full bg-pink-soft px-2 py-0.5 text-pink">{spare} spare</span>}
            {owed > 0 && v.isOwner && <span className="rounded-full bg-cobalt-soft px-2 py-0.5 text-cobalt">{formatPence(owed)} owed to you</span>}
          </p>
        )}
      </div>
      <div className="stub-tear absolute top-0 bottom-0" style={{ right: "var(--stub-w)" }} aria-hidden />
      <div className="flex flex-col items-center justify-center gap-1 px-2 py-4 text-center">
        <span className="text-xs font-semibold text-muted">{weekday}</span>
        <span className={`font-display ${large ? "text-6xl" : "text-4xl"} font-extrabold leading-none`}>{day}</span>
        <span className="text-sm font-semibold">
          {month} {year !== new Date().getFullYear() ? year : ""}
        </span>
        {!cancelled && <span className={`stamp mt-2 ${STAGE_COLOUR[v.stage]}`}>{STAGE_LABEL[v.stage]}</span>}
      </div>
    </div>
  );

  return large ? (
    body
  ) : (
    <Link href={`/bookings/${v.booking.id}`} className="block rounded-[14px]" aria-label={`${v.event.title}, ${weekday} ${day} ${month}`}>
      {body}
    </Link>
  );
}
