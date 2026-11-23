import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";
import { bookingFor, myPeople } from "@/lib/queries";
import { ensureGeocoded, forecastFor, mapsLinks, resaleRoutes } from "@/lib/place";
import { formatEventDate, formatPence } from "@/lib/text";
import { shareOfOrder } from "@/lib/ledger";
import { EventStub } from "@/components/event-stub";
import { ActionForm, AutoSelect, Submit } from "@/components/action-form";
import {
  allocateTicket,
  claimSpare,
  deleteBooking,
  recordOwedToSender,
  sendInvites,
  setGoing,
  setTicketStatus,
  settle,
  toggleShared,
  updateBooking,
} from "@/app/actions";

const STATUS_TEXT: Record<string, string> = { held: "", spare: "Spare", listed: "Listed for resale", sold: "Sold" };

export default async function BookingPage({ params, searchParams }: PageProps<"/bookings/[id]">) {
  const { id } = await params;
  const { claimed, added, existed } = await searchParams;
  const user = await requireUser();
  const v = await bookingFor(user.id, id);
  if (!v) notFound();

  const share = shareOfOrder(v.booking);
  const contacts = v.isOwner ? await myPeople(user.id) : [];
  const venue = v.venue && v.days >= 0 ? await ensureGeocoded(v.venue) : v.venue;
  const forecast =
    venue?.lat != null && venue.lng != null && v.days >= 0 && v.days <= 10 ? await forecastFor(venue.lat, venue.lng, v.event.eventDate) : null;
  const links = venue ? mapsLinks(venue) : null;
  const t14 = shift(v.event.eventDate, -14);
  const t7 = shift(v.event.eventDate, -7);
  const unpaid = v.tickets.filter((t) => t.ledger && !t.ledger.paidAt);
  const spares = v.tickets.filter((t) => t.status === "spare");
  const proceeds = v.resales.filter((r) => r.status === "sold").reduce((n, r) => n + (r.proceedsPence ?? 0), 0);

  return (
    <main className="space-y-6">
      <Link href="/dashboard" className="link text-sm">
        All gigs
      </Link>
      <EventStub v={v} large />

      {v.booking.shared && (
        <p className="text-sm">
          <Link href={`/gigs/${v.event.id}`} className="link">
            Public gig page
          </Link>
          <span className="text-muted">. Shows the gig and how many fans were there, nothing about your tickets.</span>
        </p>
      )}

      {(added || existed) && (
        <p role="status" className="rounded-xl bg-ok-soft px-4 py-3 font-semibold text-ok">
          {existed ? "You already had a booking with that order reference, so here it is." : "Gig added. Assign the tickets below and send calendar invites when you're ready."}
        </p>
      )}

      {claimed && (
        <p role="status" className="rounded-xl bg-ok-soft px-4 py-3 font-semibold text-ok">
          The ticket is yours. You owe {v.ownerName.split(" ")[0]} {formatPence(share)}, shown under Money.
        </p>
      )}

      {v.booking.status !== "confirmed" && (
        <p role="alert" className="rounded-xl bg-warn-soft px-4 py-3 font-semibold text-warn capitalize">
          {v.booking.status}. {v.booking.statusNote}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          {/* ---------- Who's going ---------- */}
          <section className="panel" aria-labelledby="who">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="who" className="text-2xl font-extrabold">
                Who&apos;s going
              </h2>
              <p className="text-sm text-muted">
                {formatPence(share, v.booking.currency)} a ticket, fees included
                {v.booking.faceValuePerTicketPence ? `. Face value ${formatPence(v.booking.faceValuePerTicketPence)}` : ""}
              </p>
            </div>
            <ul className="mt-4 divide-y divide-line">
              {v.tickets.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                  <span className="w-20 shrink-0 text-sm font-semibold text-muted">{t.label ?? `Ticket ${t.idx + 1}`}</span>

                  <div className="min-w-40 flex-1">
                    {v.isOwner && t.status !== "sold" ? (
                      <ActionForm action={allocateTicket} feedback={false}>
                        <input type="hidden" name="ticketId" value={t.id} />
                        <label className="sr-only" htmlFor={`p-${t.id}`}>
                          Who has {t.label ?? `ticket ${t.idx + 1}`}
                        </label>
                        <AutoSelect id={`p-${t.id}`} name="personId" defaultValue={t.allocation?.personId ?? ""} className="field py-1.5">
                          <option value="">Nobody yet</option>
                          {contacts.map(({ person }) => (
                            <option key={person.id} value={person.id}>
                              {person.isSelf ? "Me" : person.name}
                            </option>
                          ))}
                        </AutoSelect>
                      </ActionForm>
                    ) : (
                      <span className="font-semibold">
                        {t.allocation ? (t.allocation.isMe ? "You" : t.allocation.personName) : t.status === "sold" ? "Sold on" : "Nobody yet"}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {STATUS_TEXT[t.status] && (
                      <span className="rounded-full bg-pink-soft px-2 py-0.5 text-xs font-semibold text-pink">{STATUS_TEXT[t.status]}</span>
                    )}
                    {t.allocation && t.status !== "sold" && (v.isOwner || t.allocation.isMe) && (
                      <GoingToggle ticketId={t.id} status={t.allocation.status} />
                    )}
                    {t.ledger && (
                      <ActionForm action={settle} feedback={false}>
                        <input type="hidden" name="entryIds" value={t.ledger.id} />
                        <input type="hidden" name="bookingId" value={v.booking.id} />
                        <input type="hidden" name="paid" value={t.ledger.paidAt ? "false" : "true"} />
                        <Submit className={`btn btn-small ${t.ledger.paidAt ? "btn-ghost" : "btn-primary"}`}>
                          {t.ledger.paidAt ? `Paid ${formatPence(t.ledger.amountPence)}` : `Owes ${formatPence(t.ledger.amountPence)}. Mark paid`}
                        </Submit>
                      </ActionForm>
                    )}
                    {!v.isOwner && t.status === "spare" && (
                      <ActionForm action={claimSpare}>
                        <input type="hidden" name="ticketId" value={t.id} />
                        <Submit className="btn btn-pink btn-small">I&apos;ll take it for {formatPence(share)}</Submit>
                      </ActionForm>
                    )}
                    {v.isOwner && t.status !== "sold" && <TicketMenu ticketId={t.id} status={t.status} />}
                  </div>
                </li>
              ))}
            </ul>
            {v.isOwner && (
              <p className="mt-3 text-sm text-muted">
                Missing someone?{" "}
                <Link href="/people" className="link">
                  Add them to your people
                </Link>
                . Anyone in your circle is there already.
              </p>
            )}
            {v.isOwner && v.booking.kind === "transfer_in" && (
              <ActionForm action={recordOwedToSender} className="mt-4 flex flex-wrap items-end gap-2 border-t border-line pt-4">
                <input type="hidden" name="bookingId" value={v.booking.id} />
                <label className="text-sm">
                  <span className="block text-muted">Sent by</span>
                  <input name="sender" className="field" defaultValue={v.booking.transferFromName ?? ""} />
                </label>
                <label className="text-sm">
                  <span className="block text-muted">You owe them (£)</span>
                  <input name="amount" inputMode="decimal" className="field w-28" placeholder="0.00" />
                </label>
                <Submit className="btn btn-ghost">Record it</Submit>
              </ActionForm>
            )}
          </section>

          {/* ---------- Sell a spare ---------- */}
          {v.isOwner && (spares.length > 0 || v.resales.length > 0) && (
            <section className="panel" aria-labelledby="sell">
              <h2 id="sell" className="text-2xl font-extrabold">
                Spare tickets
              </h2>
              {spares.length > 0 && (
                <>
                  <p className="mt-2">
                    {spares.length} spare. Your circle sees {spares.length > 1 ? "them" : "it"} first and can claim at {formatPence(share)}.
                    {v.days >= 0 && v.days > 14 ? ` Two weeks before, we'll nudge you to sell elsewhere.` : ""}
                  </p>
                  <ul className="mt-4 space-y-3">
                    {resaleRoutes(v.booking.provider).map((r) => (
                      <li key={r.name} className="flex flex-wrap items-baseline justify-between gap-2">
                        <a className="link font-semibold" href={r.url} target="_blank" rel="noreferrer">
                          {r.name}
                        </a>
                        <span className="text-sm text-muted">{r.note}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-4 rounded-xl bg-concrete px-4 py-3 text-sm">
                    Face-value proof from your receipt: {formatPence(v.booking.pricePerTicketPence ?? share)} a ticket
                    {v.booking.orderRef ? `, order ${v.booking.orderRef}` : ""} with {v.booking.provider}. UK resale rules cap the price at
                    what you paid.
                  </p>
                </>
              )}
              {v.resales.length > 0 && (
                <p className="mt-3 text-sm text-muted">
                  {v.resales.filter((r) => r.status === "sold").length} sold
                  {proceeds ? `, ${formatPence(proceeds)} back to you` : ""}.
                </p>
              )}
            </section>
          )}

          {/* ---------- Getting there ---------- */}
          {venue && v.days >= 0 && (
            <section className="panel" aria-labelledby="there">
              <h2 id="there" className="text-2xl font-extrabold">
                Getting there
              </h2>
              <p className="mt-1 text-muted">{[venue.name, venue.address, venue.city, venue.postcode].filter(Boolean).join(", ")}</p>
              {links && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <a className="btn btn-ghost btn-small" href={links.transit} target="_blank" rel="noreferrer">
                    Train or bus
                  </a>
                  <a className="btn btn-ghost btn-small" href={links.drive} target="_blank" rel="noreferrer">
                    Driving
                  </a>
                  <a className="btn btn-ghost btn-small" href={links.parking} target="_blank" rel="noreferrer">
                    Parking nearby
                  </a>
                  <a className="btn btn-ghost btn-small" href={links.walk} target="_blank" rel="noreferrer">
                    Walking
                  </a>
                </div>
              )}
              <div className="mt-4 border-t border-line pt-4">
                <h3 className="text-lg font-bold">Weather</h3>
                {forecast ? (
                  <p className="mt-1">
                    {forecast.summary}, {forecast.minC} to {forecast.maxC}°C, {forecast.rainChance}% chance of rain, wind up to {forecast.windKph} km/h.
                  </p>
                ) : (
                  <p className="mt-1 text-muted">
                    {v.days > 10 ? `Forecast appears ten days before (from ${formatEventDate(shift(v.event.eventDate, -10))}).` : "Forecast unavailable for this venue."}
                  </p>
                )}
              </div>
            </section>
          )}
        </div>

        <aside className="space-y-6">
          {/* ---------- Plan ---------- */}
          <section className="panel" aria-labelledby="plan">
            <h2 id="plan" className="text-2xl font-extrabold">
              Plan
            </h2>
            <ol className="mt-3 space-y-2 text-sm">
              <Step done={v.days < 14} label={`${formatEventDate(t14)}: still going?`} hint="Anyone dropping out frees a ticket to sell" />
              <Step done={v.days < 7} label={`${formatEventDate(t7)}: get ready`} hint="Travel, weather, settle up" />
              <Step done={v.days < 0} label={`${formatEventDate(v.event.eventDate)}: the night`} hint={v.event.doorsTime ? `Doors ${v.event.doorsTime}` : "Check doors time"} />
            </ol>
            {v.isOwner && v.days >= 0 && (
              <ActionForm action={sendInvites} className="mt-4">
                <input type="hidden" name="bookingId" value={v.booking.id} />
                <Submit className="btn btn-pink w-full" pendingText="Updating calendar...">
                  {v.booking.calendarEventId ? "Update calendar invites" : "Add to calendar and invite everyone"}
                </Submit>
                <p className="mt-2 text-xs text-muted">Reminders go to your calendar at two weeks, one week and the day before.</p>
              </ActionForm>
            )}
            {unpaid.length > 0 && v.isOwner && (
              <ActionForm action={settle} className="mt-4 border-t border-line pt-4">
                <input type="hidden" name="entryIds" value={unpaid.map((t) => t.ledger!.id).join(",")} />
                <input type="hidden" name="bookingId" value={v.booking.id} />
                <p className="text-sm">
                  {formatPence(unpaid.reduce((n, t) => n + t.ledger!.amountPence, 0))} still owed on this gig.
                </p>
                <Submit className="btn btn-ghost btn-small mt-2">Mark all paid</Submit>
              </ActionForm>
            )}
          </section>

          {/* ---------- Tickets ---------- */}
          <section className="panel" aria-labelledby="tix">
            <h2 id="tix" className="text-2xl font-extrabold">
              The tickets
            </h2>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted">Bought from</dt>
              <dd className="font-semibold">{v.booking.provider}</dd>
              {v.booking.orderRef && (
                <>
                  <dt className="text-muted">Order</dt>
                  <dd className="font-semibold">{v.booking.orderRef}</dd>
                </>
              )}
              <dt className="text-muted">Bought by</dt>
              <dd>{v.isOwner ? "You" : v.ownerName}</dd>
              {v.booking.totalPence != null && (
                <>
                  <dt className="text-muted">Total</dt>
                  <dd>{formatPence(v.booking.totalPence, v.booking.currency)}</dd>
                </>
              )}
            </dl>
            {(v.isOwner || v.myTicketIds.length > 0) && v.files.length > 0 && (
              <ul className="mt-4 space-y-1">
                {v.files.map((f) => (
                  <li key={f.id}>
                    <a className="link text-sm font-semibold" href={`/api/files/${f.id}`} target="_blank" rel="noreferrer">
                      Open {f.fileName}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {v.files.length === 0 && (
              <p className="mt-3 text-sm text-muted">
                No ticket file in the email. {v.booking.provider} tickets usually live in its app or account.
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-3 text-sm">
              {v.booking.manageUrl && (
                <a className="link" href={v.booking.manageUrl} target="_blank" rel="noreferrer">
                  Manage on {v.booking.provider}
                </a>
              )}
              {v.isOwner && v.booking.sourceMessageId && (
                <a className="link" href={`https://mail.google.com/mail/u/0/#all/${v.booking.sourceMessageId}`} target="_blank" rel="noreferrer">
                  Original email
                </a>
              )}
            </div>
            {v.isOwner && (
              <ActionForm action={toggleShared} className="mt-4 border-t border-line pt-4" feedback={false}>
                <input type="hidden" name="bookingId" value={v.booking.id} />
                <p className="text-sm">{v.booking.shared ? "Your circle can see this booking." : "Only you and the people going can see this."}</p>
                <Submit className="btn btn-ghost btn-small mt-2">{v.booking.shared ? "Hide from circle" : "Share with circle"}</Submit>
              </ActionForm>
            )}
          </section>

          {/* ---------- Details ---------- */}
          {v.isOwner && (
            <section className="panel" aria-labelledby="details">
              <details open={v.booking.needsReview}>
                <summary id="details" className="cursor-pointer text-xl font-extrabold">
                  {v.booking.needsReview ? "Check these details" : "Edit details"}
                </summary>
                {v.booking.needsReview && v.booking.status === "confirmed" && v.booking.statusNote && (
                  <p className="mt-2 text-sm text-warn">{v.booking.statusNote}</p>
                )}
                {v.booking.needsReview && v.booking.uncertainFields && (
                  <p className="mt-2 text-sm text-warn">We weren&apos;t sure about: {v.booking.uncertainFields.replaceAll(",", ", ").replaceAll("_", " ")}.</p>
                )}
                <ActionForm action={updateBooking} className="mt-3 space-y-3">
                  <input type="hidden" name="bookingId" value={v.booking.id} />
                  <Field name="title" label="Event" value={v.event.title} />
                  <div className="grid grid-cols-2 gap-2">
                    <Field name="date" label="Date" type="date" value={v.event.eventDate} />
                    <Field name="doors" label="Doors" type="time" value={v.event.doorsTime ?? ""} />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Field name="venue" label="Venue" value={v.venue?.name ?? ""} />
                    <Field name="city" label="Town or city" value={v.venue?.city ?? ""} />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <Field name="quantity" label="Tickets" type="number" value={String(v.booking.quantity)} />
                    <Field name="perTicket" label="Each (£)" value={pounds(v.booking.pricePerTicketPence)} />
                    <Field name="total" label="Total (£)" value={pounds(v.booking.totalPence)} />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Field name="provider" label="Bought from" value={v.booking.provider} />
                    <Field name="orderRef" label="Order ref" value={v.booking.orderRef ?? ""} />
                  </div>
                  <Submit pendingText="Saving...">{v.booking.needsReview ? "These are right" : "Save"}</Submit>
                </ActionForm>
                <ActionForm action={deleteBookingAction} className="mt-6 border-t border-line pt-4" feedback={false}>
                  <input type="hidden" name="bookingId" value={v.booking.id} />
                  <p className="text-sm text-muted">Not a real booking, or a duplicate?</p>
                  <Submit className="btn btn-ghost btn-small mt-2">Remove this booking</Submit>
                </ActionForm>
              </details>
            </section>
          )}
        </aside>
      </div>
    </main>
  );
}

async function deleteBookingAction(form: FormData) {
  "use server";
  await deleteBooking(form);
  return { ok: true };
}

function GoingToggle({ ticketId, status }: { ticketId: string; status: string }) {
  return (
    <ActionForm action={setGoing} feedback={false} className="flex overflow-hidden rounded-full ring-1 ring-line">
      <input type="hidden" name="ticketId" value={ticketId} />
      {[
        ["going", "Going"],
        ["undecided", "Maybe"],
        ["not_going", "Can't go"],
      ].map(([value, label]) => (
        <Submit
          key={value}
          name="status"
          value={value}
          className={`px-2.5 py-1 text-xs font-semibold ${status === value ? (value === "not_going" ? "bg-pink text-concrete" : "bg-ink text-concrete") : "text-muted hover:text-ink"}`}
        >
          {label}
        </Submit>
      ))}
    </ActionForm>
  );
}

function TicketMenu({ ticketId, status }: { ticketId: string; status: string }) {
  return (
    <details className="relative">
      <summary className="btn btn-ghost btn-small list-none" aria-label="More for this ticket">
        More
      </summary>
      <div className="absolute right-0 z-10 mt-1 w-60 space-y-3 rounded-xl bg-concrete p-3 shadow-lg ring-1 ring-line">
        {status !== "spare" && (
          <ActionForm action={setTicketStatus} feedback={false}>
            <input type="hidden" name="ticketId" value={ticketId} />
            <input type="hidden" name="status" value="spare" />
            <Submit className="btn btn-ghost btn-small w-full">Mark as spare</Submit>
          </ActionForm>
        )}
        {status !== "listed" && (
          <ActionForm action={setTicketStatus} feedback={false}>
            <input type="hidden" name="ticketId" value={ticketId} />
            <input type="hidden" name="status" value="listed" />
            <Submit className="btn btn-ghost btn-small w-full">I&apos;ve listed it for resale</Submit>
          </ActionForm>
        )}
        <ActionForm action={setTicketStatus} feedback={false} className="space-y-2">
          <input type="hidden" name="ticketId" value={ticketId} />
          <input type="hidden" name="status" value="sold" />
          <label className="block text-xs text-muted">
            Sold for (£)
            <input name="proceeds" inputMode="decimal" className="field mt-1 py-1" placeholder="0.00" />
          </label>
          <Submit className="btn btn-primary btn-small w-full">Mark sold</Submit>
        </ActionForm>
        {status !== "held" && (
          <ActionForm action={setTicketStatus} feedback={false}>
            <input type="hidden" name="ticketId" value={ticketId} />
            <input type="hidden" name="status" value="held" />
            <Submit className="btn btn-ghost btn-small w-full">Keep it after all</Submit>
          </ActionForm>
        )}
      </div>
    </details>
  );
}

function Step({ done, label, hint }: { done: boolean; label: string; hint: string }) {
  return (
    <li className={`flex gap-3 ${done ? "text-muted" : ""}`}>
      <span aria-hidden className={`mt-1 h-3 w-3 shrink-0 rounded-full ${done ? "bg-line" : "bg-pink"}`} />
      <span>
        <span className="block font-semibold">{label}</span>
        <span className="text-muted">{hint}</span>
      </span>
    </li>
  );
}

function Field({ name, label, value, type = "text" }: { name: string; label: string; value: string; type?: string }) {
  return (
    <label className="block text-sm">
      <span className="text-muted">{label}</span>
      <input name={name} type={type} defaultValue={value} className="field mt-1" />
    </label>
  );
}

const pounds = (p: number | null) => (p == null ? "" : (p / 100).toFixed(2));

function shift(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
