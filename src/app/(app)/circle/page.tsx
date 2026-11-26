import Link from "next/link";
import { requireUser } from "@/lib/session";
import { myCircle } from "@/lib/circle";
import { visibleBookings } from "@/lib/queries";
import { formatEventDate, formatPence } from "@/lib/text";
import { shareOfOrder } from "@/lib/ledger";
import { EventStub } from "@/components/event-stub";
import { InviteLink } from "@/components/invite-link";
import { ActionForm, Submit } from "@/components/action-form";
import { claimSpare, makeInvite, renameCircle } from "@/app/actions";

export default async function CirclePage({ searchParams }: PageProps<"/circle">) {
  const user = await requireUser();
  const { joined } = await searchParams;
  const c = await myCircle(user.id);
  const views = await visibleBookings(user.id);
  const theirs = views.filter((v) => !v.isOwner && v.stage !== "done");
  const spares = views
    .filter((v) => !v.isOwner && v.stage !== "done")
    .flatMap((v) => v.tickets.filter((t) => t.status === "spare").map((t) => ({ v, t })));

  return (
    <main className="space-y-6">
      {joined && (
        <p role="status" className="rounded-xl bg-ok-soft px-4 py-3 font-semibold text-ok">
          You&apos;re in. Your circle can now see each other&apos;s shared bookings and assign tickets to you.
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <section className="space-y-6">
          <h1 className="text-4xl font-extrabold">{c?.circle.name ?? "Your circle"}</h1>

          <section aria-labelledby="spares">
            <h2 id="spares" className="mb-3 text-2xl font-extrabold">
              Spare tickets going
            </h2>
            {spares.length ? (
              <ul className="space-y-3">
                {spares.map(({ v, t }) => (
                  <li key={t.id} className="panel flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-bold">{v.event.title}</p>
                      <p className="text-sm text-muted">
                        {formatEventDate(v.event.eventDate)}, {v.venue?.name}. From {v.ownerName.split(" ")[0]}
                      </p>
                    </div>
                    <ActionForm action={claimSpare}>
                      <input type="hidden" name="ticketId" value={t.id} />
                      <Submit className="btn btn-pink btn-small">I&apos;ll take it for {formatPence(shareOfOrder(v.booking))}</Submit>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">None right now. When someone can&apos;t make a gig, their ticket shows up here first.</p>
            )}
          </section>

          <section aria-labelledby="theirs">
            <h2 id="theirs" className="mb-3 text-2xl font-extrabold">
              What everyone else has booked
            </h2>
            {theirs.length ? (
              <div className="space-y-4">
                {theirs.map((v) => (
                  <EventStub key={v.booking.id} v={v} />
                ))}
              </div>
            ) : (
              <p className="text-muted">Nothing shared yet. Once friends join and connect a mailbox, their gigs appear here.</p>
            )}
          </section>
        </section>

        <aside className="space-y-6">
          <section className="panel" aria-labelledby="members">
            <h2 id="members" className="text-2xl font-extrabold">
              Members
            </h2>
            <ul className="mt-3 space-y-1">
              {c?.members.map((m) => (
                <li key={m.user.id} className="flex justify-between gap-2">
                  <span className="font-semibold">{m.user.id === user.id ? "You" : m.user.name ?? m.user.email}</span>
                  {(m.user.lastScanAt || m.user.microsoftLastScanAt) && <span className="text-sm text-muted">Mailbox connected</span>}
                </li>
              ))}
            </ul>
          </section>
          <section className="panel" aria-labelledby="invite">
            <h2 id="invite" className="text-2xl font-extrabold">
              Invite a friend
            </h2>
            <p className="mt-2 text-sm text-muted">
              Send them a link. They sign in, join this circle, and you can see each other&apos;s shared bookings. Links work once and
              expire after two weeks. Already given someone a ticket? Invite them from{" "}
              <Link className="link" href="/people">
                People
              </Link>{" "}
              so it comes with them.
            </p>
            <div className="mt-3">
              <InviteLink make={makeInvite} />
            </div>
          </section>
          {c && c.circle.ownerId === user.id && (
            <section className="panel" aria-labelledby="rename">
              <h2 id="rename" className="text-xl font-extrabold">
                Rename
              </h2>
              <ActionForm action={renameCircle} className="mt-3 flex gap-2" feedback={false}>
                <input name="name" defaultValue={c.circle.name} className="field" aria-label="Circle name" />
                <Submit className="btn btn-ghost shrink-0">Save</Submit>
              </ActionForm>
            </section>
          )}
        </aside>
      </div>
    </main>
  );
}
