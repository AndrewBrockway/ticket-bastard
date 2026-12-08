import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";
import { isAdmin } from "@/lib/claims";
import { adminStats } from "@/lib/admin-stats";
import { ListingPreview } from "./listing-preview";
import { agreeListing, readListingsNow, toggleListing } from "./actions";
import { ActionForm, Submit } from "@/components/action-form";
import { AGREED_HOW, listingSourcesForAdmin } from "@/lib/listings";

export const metadata = { title: "Admin" };
// "Read all venues now" runs the listings import here, which can take a few minutes, like the 06:00 cron.
export const maxDuration = 300;

const num = (n: number) => n.toLocaleString("en-GB");
const when = (d: Date) =>
  d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
const megabytes = (bytes: number) => `${(bytes / 1_048_576).toLocaleString("en-GB", { maximumFractionDigits: 1 })} MB`;
const dollars = (usd: number) => (usd > 0 && usd < 0.01 ? "under $0.01" : `$${usd.toFixed(2)}`);

function Stats({ id, title, note, items }: { id: string; title: string; note?: React.ReactNode; items: [string, string][] }) {
  return (
    <section aria-labelledby={id} className="panel">
      <h2 id={id} className="text-2xl">
        {title}
      </h2>
      {note && <p className="mt-1 text-sm text-muted">{note}</p>}
      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-5">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="text-3xl font-extrabold wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** How Ticket Bastard is doing, at a glance. Admins only, and counts only: no one is named here. */
export default async function Admin() {
  const user = await requireUser();
  // Not found rather than refused, so the page doesn't advertise itself.
  if (!isAdmin(user)) notFound();
  const [{ people, mailboxes, gigs, scans, listings, costs }, sources] = await Promise.all([adminStats(), listingSourcesForAdmin()]);
  const last = scans.lastCron;

  return (
    <main className="space-y-6">
      <div>
        <Link href="/dashboard" className="link text-sm">
          Back to gigs
        </Link>
        <h1 className="mt-2 text-5xl sm:text-6xl">Admin</h1>
        <p className="mt-2 text-muted">Counts from the app&apos;s own database, as of now. Nobody is named and nothing here tracks what people do.</p>
      </div>

      <Stats
        id="people"
        title="People"
        items={[
          ["Signed up", num(people.total)],
          ["New in 7 days", num(people.new7)],
          ["New in 30 days", num(people.new30)],
          ["With a ticket", num(people.withTickets)],
          ["Leaving", num(people.leaving)],
        ]}
        note="Leaving means they asked to delete their account and are in the 14 days before it goes. Deleted accounts drop out of every count."
      />

      <Stats
        id="mailboxes"
        title="Mailboxes"
        items={[
          ["Gmail connected", num(mailboxes.gmail)],
          ["Outlook connected", num(mailboxes.outlook)],
          ["Forwarding email", num(mailboxes.forwarding)],
          ["No mail source", num(mailboxes.none)],
        ]}
        note="Forwarding counts people who have forwarded at least one email. One person can appear under more than one source."
      />

      <Stats
        id="gigs"
        title="Gigs"
        items={[
          ["Gigs", num(gigs.gigs)],
          ["Still to come", num(gigs.upcoming)],
          ["Venues", num(gigs.venues)],
          ["Artists", num(gigs.artists)],
          ["Bookings", num(gigs.bookings)],
          ["Tickets", num(gigs.tickets)],
          ["Circles of 2 or more", num(gigs.sharedCircles)],
          ["“I was there” marks", num(gigs.wasThere)],
          ["Claims waiting", num(gigs.claimsPending)],
        ]}
        note={
          gigs.claimsPending > 0 ? (
            <>
              There are claims to check on{" "}
              <Link href="/claims" className="link">
                Your pages
              </Link>
              .
            </>
          ) : undefined
        }
      />

      <Stats
        id="scans"
        title="Scans, last 30 days"
        items={[
          ["Runs", num(scans.runs)],
          ["Did not finish", num(scans.unfinished)],
          ["Emails read", num(scans.emailsRead)],
          ["Emails that failed", num(scans.errors)],
          ["Claude calls", num(scans.claudeCalls)],
        ]}
        note={
          last ? (
            <>
              Last daily run started {when(last.startedAt)}
              {last.finishedAt ? ` and finished ${when(last.finishedAt)}` : " and did not finish"}: {num(last.usersOk)} scanned, {num(last.usersFailed)} failed,{" "}
              {num(last.usersReauth)} need to reconnect a mailbox{last.purgeFailed > 0 ? `, ${num(last.purgeFailed)} account deletions failed` : ""}.
            </>
          ) : (
            "No daily run has been recorded yet."
          )
        }
      />

      <section aria-labelledby="listings" className="panel">
        <h2 id="listings" className="text-2xl">
          Venue listings, last 30 days
        </h2>
        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-5">
          {(
            [
              ["Venues listed", num(listings.sources)],
              ["Not read in 3 days", num(listings.stale)],
              ["Runs", num(listings.runs)],
              ["Reads that failed", num(listings.readsFailed)],
              ["Claude calls", num(listings.claudeCalls)],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="text-3xl font-extrabold">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-bold">Venues</h3>
          <ActionForm action={readListingsNow} className="text-right">
            <Submit className="btn btn-ghost btn-small" pendingText="Reading venues, this can take a few minutes">
              Read all venues now
            </Submit>
          </ActionForm>
        </div>
        {sources.length === 0 ? (
          <p className="mt-1 text-sm text-muted">No venue sources yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {sources.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                <div className="min-w-0">
                  <p className="font-bold">
                    {s.venue} <span className="text-sm font-normal text-muted">{s.kind === "tribe_api" ? "API" : "page"}</span>
                  </p>
                  <p className="text-sm text-muted">
                    {!s.permissionAt
                      ? "Not agreed yet, so not read"
                      : !s.enabled
                        ? "Switched off"
                        : s.lastError
                          ? `Last read failed (${s.lastError})`
                          : s.lastSuccessAt
                            ? `Read ${when(s.lastSuccessAt)}, ${num(s.lastGigCount ?? 0)} gigs`
                            : "Agreed; read in the next daily run"}
                    {s.permissionNote ? ` · ${s.permissionNote}` : ""}
                  </p>
                </div>
                {!s.permissionAt ? (
                  <ActionForm action={agreeListing} className="flex items-center gap-2" feedback={false}>
                    <input type="hidden" name="source" value={s.id} />
                    <select name="how" className="field" aria-label={`How ${s.venue} agreed`} defaultValue="by email">
                      {AGREED_HOW.map((h) => (
                        <option key={h} value={h}>
                          Agreed {h}
                        </option>
                      ))}
                    </select>
                    <Submit className="btn btn-ghost btn-small" pendingText="Saving">
                      Record
                    </Submit>
                  </ActionForm>
                ) : (
                  <div className="flex flex-wrap items-start justify-end gap-2">
                    {s.enabled && s.kind !== "manual" && (
                      <ActionForm action={readListingsNow} className="max-w-56 text-right">
                        <input type="hidden" name="source" value={s.id} />
                        <Submit className="btn btn-ghost btn-small" pendingText="Reading">
                          Read now
                        </Submit>
                      </ActionForm>
                    )}
                    <ActionForm action={toggleListing} feedback={false}>
                      <input type="hidden" name="source" value={s.id} />
                      <input type="hidden" name="on" value={s.enabled ? "0" : "1"} />
                      <Submit className="btn btn-ghost btn-small" pendingText="Saving">
                        {s.enabled ? "Switch off" : "Switch on"}
                      </Submit>
                    </ActionForm>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        <h3 className="mt-6 font-bold">Try a venue</h3>
        <p className="mt-1 text-sm text-muted">Reads the page once and shows what we&apos;d list. Nothing is stored, so check a venue here before switching it on.</p>
        <ListingPreview />
      </section>

      <section aria-labelledby="costs" className="panel">
        <h2 id="costs" className="text-2xl">
          Costs
        </h2>
        <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-6 gap-y-2">
          <dt className="text-muted">Claude, last 30 days (estimate)</dt>
          <dd className="text-right font-bold">{costs.claudeUsd === null ? "No price known" : dollars(costs.claudeUsd)}</dd>
          <dt className="text-muted">Tokens in and out</dt>
          <dd className="text-right">
            {num(scans.inputTokens)} / {num(scans.outputTokens)}
          </dd>
          {costs.claudeSplit && costs.claudeSplit.calls > 0 && (
            <>
              <dt className="text-muted">Spent on emails that weren&rsquo;t tickets</dt>
              <dd className="text-right">
                {num(costs.claudeSplit.notTicketCalls)} of {num(costs.claudeSplit.calls)} calls
                {costs.claudeSplit.notTicketUsd !== null && ` (${dollars(costs.claudeSplit.notTicketUsd)})`}
              </dd>
              <dt className="text-muted">Calls that sent ticket PDFs</dt>
              <dd className="text-right">
                {num(costs.claudeSplit.pdfCalls)}
                {costs.claudeSplit.pdfUsd !== null && ` (${dollars(costs.claudeSplit.pdfUsd)})`}
              </dd>
            </>
          )}
          {costs.databaseBytes !== null && (
            <>
              <dt className="text-muted">Database size</dt>
              <dd className="text-right">{megabytes(costs.databaseBytes)}</dd>
            </>
          )}
          {costs.fixed.map(([name, amount]) => (
            <div key={name} className="contents">
              <dt className="text-muted">{name}</dt>
              <dd className="text-right wrap-anywhere">{amount}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm text-muted">
          The Claude figure is tokens from recorded scans and venue listings at the list price for <span className="wrap-anywhere">{costs.model}</span>. It leaves out emails
          read as they are forwarded, so the real bill is a little higher.{" "}
          {costs.fixed.length === 0 && "Hosting and other fixed costs appear here once MONTHLY_COSTS is set."}
        </p>
      </section>
    </main>
  );
}
