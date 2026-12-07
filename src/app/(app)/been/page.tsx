import Link from "next/link";
import { requireUser } from "@/lib/session";
import { beenFor, PRAISE, setlistSearchUrl, type BeenGig } from "@/lib/been";
import { praiseGig, toggleAttendance } from "@/app/actions";
import { ActionForm, Submit } from "@/components/action-form";
import { GigsSwitch } from "@/components/gigs-switch";
import { visibleBookingsOnce } from "@/lib/queries";
import { formatEventDate } from "@/lib/text";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const listOf = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);

function dateParts(iso: string) {
  const d = new Date(`${iso}T12:00:00Z`);
  const part = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-GB", { ...o, timeZone: "Europe/London" });
  return { weekday: part({ weekday: "short" }), day: part({ day: "numeric" }), month: part({ month: "short" }) };
}

/**
 * Been, the second view of Gigs: the gigs you went to, newest first. Private. The public record of a gig is its own page.
 * Every past booking, including ones nobody went to, is listed once at the foot.
 */
export default async function BeenPage() {
  const user = await requireUser();
  const { gigs, stats } = await beenFor(user.id);
  const years = [...new Set(gigs.map((g) => g.eventDate.slice(0, 4)))];
  const past = (await visibleBookingsOnce(user.id)).filter((v) => v.stage === "done").reverse();

  return (
    <main className="mx-auto max-w-2xl">
      <h1 className="text-5xl sm:text-6xl">Gigs</h1>
      <GigsSwitch current="been" />

      {gigs.length === 0 ? (
        <div className="panel mt-6">
          <p className="text-lg font-semibold">No past gigs yet.</p>
          <p className="mt-1 text-muted">
            Gigs you had a ticket for show up here once they&apos;ve happened. Connect a mailbox and we&apos;ll find the ones you&apos;ve
            already been to.
          </p>
          <Link href="/mailboxes" className="btn btn-pink mt-4">
            Go to Mailboxes
          </Link>
        </div>
      ) : (
        <>
          <p className="mt-2 text-lg font-semibold">
            {plural(stats.gigs, "gig")} · {plural(stats.artists, "artist")} · {plural(stats.venues, "venue")}
          </p>
          <p className="mt-1 text-sm text-muted">
            Only you can see this page, and what you liked about each gig. &ldquo;I was there&rdquo; adds one to the gig&apos;s public count,
            never your name.
          </p>
          {years.map((year) => {
            const inYear = gigs.filter((g) => g.eventDate.startsWith(year));
            return (
              <section key={year} aria-labelledby={`y${year}`} className="mt-8">
                <h2 id={`y${year}`} className="flex items-baseline gap-3 text-3xl">
                  {year} <span className="font-sans text-sm font-semibold tracking-normal text-muted normal-case">{plural(inYear.length, "gig")}</span>
                </h2>
                <ul className="mt-3 space-y-3">
                  {inYear.map((g) => (
                    <Gig key={g.eventId} g={g} />
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      )}

      {past.length > 0 && (
        <details className="mt-10">
          <summary className="cursor-pointer text-lg font-bold">All past bookings ({past.length})</summary>
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {past.map((v) => (
              <li key={v.booking.id}>
                <Link href={`/bookings/${v.booking.id}`} className="flex justify-between gap-4 py-3 hover:bg-paper sm:px-3">
                  <span className="font-semibold">{v.event.title}</span>
                  <span className="shrink-0 text-sm text-muted">{formatEventDate(v.event.eventDate)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </main>
  );
}

function Gig({ g }: { g: BeenGig }) {
  const { weekday, day, month } = dateParts(g.eventDate);
  const support = g.artists.filter((a) => a.name.toLowerCase() !== g.title.toLowerCase());
  return (
    <li className="grid grid-cols-[4.25rem_1fr] overflow-hidden rounded-[14px] bg-paper">
      <p className="grid content-center border-r-2 border-dashed border-line px-1 py-3 text-center">
        <span className="text-xs font-bold tracking-wider text-muted uppercase">{weekday}</span>
        <span className="font-display text-3xl leading-none">{day}</span>
        <span className="text-xs font-bold tracking-wider text-muted uppercase">{month}</span>
      </p>
      <div className="min-w-0 px-4 py-3">
        <h3 className="text-xl break-words">{g.bookingId ? <Link href={`/bookings/${g.bookingId}`}>{g.title}</Link> : g.title}</h3>
        <p className="mt-0.5 text-sm">
          {g.venue ? [g.venue.name, g.venue.city].filter(Boolean).join(", ") : "Venue not recorded"}
          {g.with.length > 0 && <span className="text-muted"> · with {listOf(g.with)}</span>}
        </p>
        {support.length > 0 && <p className="mt-0.5 text-sm text-muted">Line-up: {listOf(support.map((a) => a.name))}</p>}

        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={`What was good about ${g.title}`}>
          {PRAISE.map(([tag, label]) => {
            const on = g.praise.includes(tag);
            return (
              <ActionForm key={tag} action={praiseGig} feedback={false}>
                <input type="hidden" name="eventId" value={g.eventId} />
                <input type="hidden" name="tag" value={tag} />
                <input type="hidden" name="on" value={on ? "0" : "1"} />
                <Submit className={`praise ${on ? "praise-on" : ""}`}>
                  <span className="sr-only">{on ? "Remove: " : "Add: "}</span>
                  {label}
                </Submit>
              </ActionForm>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
          {g.listed && (
            <ActionForm action={toggleAttendance} feedback={false}>
              <input type="hidden" name="eventId" value={g.eventId} />
              <input type="hidden" name="on" value={g.wasThere ? "0" : "1"} />
              <Submit className="link cursor-pointer py-1">{g.wasThere ? "You said you were there · undo" : "Say “I was there”"}</Submit>
            </ActionForm>
          )}
          {g.listed && (
            <Link href={`/gigs/${g.eventId}`} className="link py-1">
              Gig page
            </Link>
          )}
          <a href={setlistSearchUrl(g)} target="_blank" rel="noopener noreferrer" className="link py-1">
            Look for the setlist on setlist.fm ↗
          </a>
        </div>
      </div>
    </li>
  );
}
