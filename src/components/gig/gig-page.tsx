"use client";

import Link from "next/link";
import { useEffect, useOptimistic, useRef, useState, useTransition, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { doorsClock, firstName, gigAnswer, isSpare, pounds, ticketLine, type GigAction, type GigModel, type GigTicket } from "@/lib/gig";
import {
  allocateTicket,
  claimSpare,
  deleteBooking,
  giveTicketToNew,
  praiseGig,
  recordOwedToSender,
  sendInvites,
  setGoing,
  setTicketStatus,
  settle,
  toggleAttendance,
  toggleShared,
  updateBooking,
  type ActionResult,
} from "@/app/actions";

/**
 * The gig page. Its question: who's going, and am I sorted?
 *
 * The ticket is the only container. Under it, one sentence answers the question and at most one pink button acts on it.
 * Each ticket is a person; the controls for it live in a sheet until someone taps the row. See goal.md.
 */

export type GigExtras = {
  /** The buyer's people, for giving a ticket to. Empty for a friend's view. */
  contacts: { id: string; name: string; isSelf: boolean }[];
  maps: { transit: string; walk: string; drive: string; parking: string } | null;
  resale: { name: string; url: string; note: string }[];
  /** What the "fix something" form starts from. */
  details: { title: string; date: string; doors: string; venue: string; city: string; quantity: number; perTicket: string; total: string; provider: string; orderRef: string };
  /** After the gig, for someone who went: what they liked, and whether they've said they were there. */
  after: { tags: [string, string][]; liked: string[]; wasThere: boolean; listed: boolean } | null;
};

type Sheet =
  | { kind: "ticket" | "give" | "sell"; id: string }
  | { kind: "tickets" | "there" | "change" | "fix" | "owed" | "remove" };
type Toast = { text: string; undo?: () => void; link?: string };
type Patch = (g: GigModel) => GigModel;

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const withTicket = (id: string, change: (t: GigTicket) => GigTicket): Patch => (g) => ({ ...g, tickets: g.tickets.map((t) => (t.id === id ? change(t) : t)) });
const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

export function GigPage({ model, extras, notice }: { model: GigModel; extras: GigExtras; notice?: string }) {
  // Changes show at once: the model is patched here, and the server's version replaces it when it arrives.
  const [g, patch] = useOptimistic(model, (m: GigModel, fn: Patch) => fn(m));
  const [liked, likePatch] = useOptimistic(extras.after?.liked ?? [], (_: string[], next: string[]) => next);
  const [wasThere, therePatch] = useOptimistic(extras.after?.wasThere ?? false, (_: boolean, next: boolean) => next);
  const [, start] = useTransition();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [toast, setToast] = useState<Toast | null>(notice ? { text: notice } : null);
  const [flipped, setFlipped] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (sheet && !d.open) d.showModal();
    if (!sheet && d.open) d.close();
  }, [sheet]);
  // The dashboard and To do link straight to a part of this page (#tix, #there, #details, #sell). Those parts are sheets
  // now, so open the one asked for, then drop the hash so closing it stays closed. #who and #plan are the top of the page.
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (!hash) return;
    const spare = model.tickets.find(isSpare);
    const hasFiles = model.files.length > 0 || !!model.manageUrl || !!model.emailUrl;
    const open: Sheet | null =
      hash === "tix" && hasFiles
        ? { kind: "tickets" }
        : hash === "there" && model.venue
          ? { kind: "there" }
          : hash === "details" && model.mine
            ? { kind: "fix" }
            : hash === "sell" && model.mine && spare
              ? { kind: "sell", id: spare.id }
              : null;
    history.replaceState(null, "", window.location.pathname + window.location.search);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the hash only exists in the browser, after hydration
    if (open) setSheet(open);
  }, [model]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  /** Apply a change now, send it, then say what happened where it can be seen, with a way back when there is one. */
  function run(o: { patch?: Patch; call: () => Promise<ActionResult | void>; done?: string; undo?: () => void }) {
    setSheet(null);
    start(async () => {
      if (o.patch) patch(o.patch);
      const r = await o.call();
      if (r && !r.ok) return setToast({ text: r.message ?? "That didn't work. Try again." });
      const text = r?.message ?? o.done;
      if (text) setToast({ text, undo: o.undo, link: r?.link });
    });
  }

  const ticket = (id: string) => g.tickets.find((t) => t.id === id);
  const who = (t: GigTicket) => (t.holder ? (t.holder.isMe ? "You" : firstName(t.holder.name)) : "Nobody");

  function going(t: GigTicket, status: "going" | "undecided" | "not_going", canUndo = true) {
    const before = t.going;
    run({
      patch: withTicket(t.id, (x) => ({
        ...x,
        going: status,
        status: status === "not_going" ? "spare" : x.status === "spare" ? "held" : x.status,
        ledger: status === "not_going" && x.ledger && !x.ledger.paid ? null : x.ledger,
      })),
      call: () => setGoing(fd({ ticketId: t.id, status })),
      done: status === "going" ? `${who(t)} ${t.holder?.isMe ? "are" : "is"} going` : status === "undecided" ? `${who(t)} ${t.holder?.isMe ? "are" : "is"} a maybe` : `${who(t)} can't go`,
      undo: canUndo && before && before !== status ? () => going({ ...t, going: status }, before, false) : undefined,
    });
  }
  function pay(entryIds: string[], paid: boolean, name: string, canUndo = true) {
    const ids = entryIds.filter((id) => id !== "pending");
    if (!ids.length) return;
    run({
      patch: (m) => ({ ...m, tickets: m.tickets.map((t) => (t.ledger && ids.includes(t.ledger.id) ? { ...t, ledger: { ...t.ledger, paid } } : t)) }),
      call: () => settle(fd({ entryIds: ids.join(","), bookingId: g.bookingId, paid: String(paid) })),
      done: paid ? `${name} marked as paid` : `${name} marked as not paid`,
      undo: canUndo ? () => pay(ids, !paid, name, false) : undefined,
    });
  }
  function give(t: GigTicket, to: { id: string; name: string; isSelf: boolean } | { name: string } | null, canUndo = true) {
    const person = to && "id" in to ? to : null;
    const before = t.holder ? extras.contacts.find((c) => c.id === t.holder!.personId) : null;
    run({
      patch: withTicket(t.id, (x) => ({
        ...x,
        status: x.status === "spare" || x.status === "listed" ? "held" : x.status,
        going: to ? "going" : null,
        holder: to ? { personId: person?.id ?? "pending", name: to.name, isMe: !!person?.isSelf, isBuyer: !!person?.isSelf } : null,
        ledger: to && !person?.isSelf && g.pricePence ? { id: "pending", amountPence: g.pricePence, paid: false } : x.ledger?.paid ? x.ledger : null,
      })),
      call: () => (to && !person ? giveTicketToNew(fd({ ticketId: t.id, name: to.name })) : allocateTicket(fd({ ticketId: t.id, personId: person?.id ?? "" }))),
      done: to ? `Ticket given to ${person?.isSelf ? "you" : firstName(to.name)}` : "Nobody has it now",
      undo: canUndo ? () => give({ ...t, holder: null }, before ?? null, false) : undefined,
    });
  }
  function status(t: GigTicket, next: GigTicket["status"], proceeds = "") {
    run({
      patch: withTicket(t.id, (x) => ({ ...x, status: next, holder: next === "sold" ? null : x.holder, going: next === "sold" ? null : x.going, ledger: next === "sold" ? null : x.ledger })),
      call: () => setTicketStatus(fd({ ticketId: t.id, status: next, proceeds })),
      done: next === "sold" ? "Marked as sold" : next === "spare" ? "Your circle can take it now" : next === "listed" ? "Marked as listed" : "It's yours to give again",
    });
  }

  function act(a: GigAction) {
    if (a.kind === "give") return setSheet({ kind: "give", id: a.ticketId });
    if (a.kind === "fix") return setSheet({ kind: "fix" });
    if (a.kind === "tickets") return setSheet({ kind: "tickets" });
    if (a.kind === "pay") return pay(a.entryIds, true, g.mine ? a.who : "It's");
    if (a.kind === "imIn") return going(ticket(a.ticketId)!, "going");
    if (a.kind === "claim") return run({ call: () => claimSpare(fd({ ticketId: a.ticketId })) });
    if (a.kind === "calendar") return run({ patch: (m) => ({ ...m, calendarSent: true }), call: () => sendInvites(fd({ bookingId: g.bookingId })) });
  }

  const answer = gigAnswer(g);
  const after = g.stage === "after" && extras.after;
  const stamp = g.state !== "confirmed" ? g.state : g.stage === "after" ? "Been" : "";
  const live = g.tickets.filter((t) => t.status !== "sold").length;
  const canOpen = (t: GigTicket) => t.status !== "sold" && (g.mine || !!t.holder?.isMe || (g.canClaim && t.status === "spare" && !t.holder));
  const hasTickets = g.files.length > 0 || !!g.manageUrl || !!g.emailUrl;
  const facts = [
    `${live} ticket${live === 1 ? "" : "s"}${g.pricePence ? `, ${pounds(g.pricePence)} each` : ""}`,
    g.sender ? `Sent by ${g.sender}` : !g.mine ? `Bought by ${g.buyer}` : g.provider ? `${g.totalPence ? `${pounds(g.totalPence)} from` : "From"} ${g.provider}` : g.totalPence ? `${pounds(g.totalPence)} in all` : "",
    g.mine && g.orderRef ? `Order ${g.orderRef}` : "",
    g.mine ? (g.sharedWithCircle ? "Your circle can see this gig" : "Only the people going can see this") : "",
  ].filter(Boolean);

  return (
    <main className="gig">
      <article className={`gig-ticket ${flipped ? "is-flipped" : ""}`} style={{ "--flyer": g.flyer } as CSSProperties}>
        <div className="gig-card">
          <div className="gig-side flyer" inert={flipped}>
            <div className="gig-face">
              <div className="gig-line">
                <span className="gig-when">{g.when}</span>
                <button type="button" className="gig-turn" onClick={() => setFlipped(true)} aria-label="Turn the ticket over for the small print">
                  <span aria-hidden>↻</span>
                </button>
              </div>
              <h1 className={g.state === "cancelled" ? "line-through" : ""}>{g.title}</h1>
              {(g.venue || g.doors) && (
                <p className="gig-where">{[g.venue ? [g.venue.name, g.venue.city].filter(Boolean).join(", ") : "", g.doors && g.stage !== "after" ? `doors ${doorsClock(g.doors)}` : ""].filter(Boolean).join(" · ")}</p>
              )}
            </div>
            <div className="gig-tear">
              <span>{g.weekday}</span>
              <b className="font-display">{g.day}</b>
              <span>{g.month}</span>
              {stamp && <span className="gig-stamp">{stamp}</span>}
            </div>
          </div>
          <div className="gig-side gig-rear flyer" inert={!flipped}>
            <div className="gig-tear">
              <b className="font-display">×{live}</b>
            </div>
            <div className="gig-face">
              <div className="gig-line">
                <span className="gig-when">The small print</span>
                <button type="button" className="gig-turn" onClick={() => setFlipped(false)} aria-label="Turn the ticket back">
                  <span aria-hidden>↻</span>
                </button>
              </div>
              <ul className="gig-print">
                {facts.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              {g.mine && (
                <button type="button" className="gig-change" onClick={() => setSheet({ kind: "change" })}>
                  Change something
                </button>
              )}
            </div>
          </div>
        </div>
      </article>

      {answer.say && (
        <p className={`gig-answer ${answer.tone === "warn" ? "text-warn" : ""}`} role="status">
          {answer.say}
        </p>
      )}

      <ul className="gig-rows" aria-label="Who has each ticket">
        {g.tickets.map((t) => {
          const line = ticketLine(g, t);
          const body = (
            <>
              <span className={`gig-avatar ${t.holder ? (t.going === "not_going" ? "is-out" : "") : "is-empty"}`} aria-hidden>
                {t.holder ? initials(t.holder.name) : t.status === "sold" ? "" : "+"}
              </span>
              <span className="gig-who">
                <b>{t.holder ? (t.holder.isMe ? "You" : t.holder.name) : t.status === "sold" ? "One ticket" : "Spare ticket"}</b>
                {/* Amber only once the money is due, after the gig. Before then it's a fact, not a problem. */}
                <span className={line.money === "paid" ? "text-ok" : line.money === "owes" && g.stage === "after" ? "text-warn" : ""}>{line.text}</span>
              </span>
            </>
          );
          return (
            <li key={t.id}>
              {canOpen(t) ? (
                <button type="button" className="gig-row" onClick={() => setSheet({ kind: t.holder || !g.mine ? "ticket" : "give", id: t.id })}>
                  {body}
                  <span className="gig-go" aria-hidden>
                    ›
                  </span>
                </button>
              ) : (
                <div className="gig-row">{body}</div>
              )}
            </li>
          );
        })}
        {g.mine && g.sender && (
          <li>
            <Row label={`From ${g.sender}`} value={g.owedToSenderPence ? `You owe ${pounds(g.owedToSenderPence)}` : "Owe them anything?"} onClick={() => setSheet({ kind: "owed" })} />
          </li>
        )}
      </ul>

      {after && (
        <section className="gig-section" aria-labelledby="good">
          <p id="good" className="gig-small text-muted">
            What was good? Only you see this.
          </p>
          <div className="gig-chips">
            {after.tags.map(([tag, label]) => {
              const on = liked.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  className="gig-chip"
                  aria-pressed={on}
                  onClick={() =>
                    start(async () => {
                      likePatch(on ? liked.filter((x) => x !== tag) : [...liked, tag]);
                      await praiseGig(fd({ eventId: g.eventId, tag, on: on ? "0" : "1" }));
                    })
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>
          {after.listed && (
            <ul className="gig-rows">
              <li>
                <Row
                  label={wasThere ? "You've said you were there" : "Say you were there"}
                  value={wasThere ? "Undo" : "Adds one to the public count, never your name"}
                  onClick={() =>
                    start(async () => {
                      therePatch(!wasThere);
                      await toggleAttendance(fd({ eventId: g.eventId, on: wasThere ? "0" : "1" }));
                    })
                  }
                  plain
                />
              </li>
            </ul>
          )}
        </section>
      )}

      {g.stage !== "after" && (hasTickets || g.venue) && (
        <ul className="gig-rows gig-section">
          {hasTickets && (
            <li>
              <Row label="Tickets" value={g.files.length ? `${g.files.length} file${g.files.length === 1 ? "" : "s"}` : g.provider ? `With ${g.provider}` : ""} onClick={() => setSheet({ kind: "tickets" })} />
            </li>
          )}
          {g.venue && (
            <li>
              <Row label="Getting there" value={g.weather ?? ""} onClick={() => setSheet({ kind: "there" })} />
            </li>
          )}
        </ul>
      )}

      {answer.action && (
        <div className="gig-dock">
          {answer.action.kind === "link" ? (
            <a className="gig-primary" href={answer.action.href} target="_blank" rel="noreferrer">
              {answer.action.label}
            </a>
          ) : (
            <button type="button" className="gig-primary" onClick={() => act(answer.action!)}>
              {answer.action.label}
            </button>
          )}
        </div>
      )}

      <div className={`gig-toast ${toast ? "is-on" : ""}`} role="status" inert={!toast}>
        <span>
          {toast?.text}{" "}
          {toast?.link && (
            <a href={toast.link} target="_blank" rel="noreferrer">
              Open
            </a>
          )}
        </span>
        {toast?.undo && (
          <button
            type="button"
            onClick={() => {
              toast.undo!();
            }}
          >
            Undo
          </button>
        )}
      </div>

      <dialog ref={dialog} className="gig-sheet" aria-labelledby="sheet-title" onClose={() => setSheet(null)} onClick={(e) => e.target === e.currentTarget && setSheet(null)}>
        {sheet && <div className="gig-sheet-body">{renderSheet(sheet)}</div>}
      </dialog>
    </main>
  );

  function renderSheet(s: Sheet): ReactNode {
    const done = () => setSheet(null);
    if (s.kind === "ticket" || s.kind === "give" || s.kind === "sell") {
      const t = ticket(s.id);
      if (!t) return null;
      if (s.kind === "sell") return <SellSheet g={g} extras={extras} onDone={done} onListed={() => status(t, "listed")} onSold={(p) => status(t, "sold", p)} />;
      if (s.kind === "give") {
        return (
          <Shell title="Who's it for?" sub={g.pricePence ? `${pounds(g.pricePence)} each. Someone can have two.` : ""} onDone={done}>
            <div className="gig-people">
              {extras.contacts
                .filter((c) => c.id !== t.holder?.personId)
                .map((c) => (
                  <button key={c.id} type="button" className="gig-person" onClick={() => give(t, c)}>
                    <span className="gig-avatar" aria-hidden>
                      {initials(c.name)}
                    </span>
                    {c.isSelf ? "Me" : c.name}
                  </button>
                ))}
            </div>
            <form
              className="gig-inline"
              onSubmit={(e) => {
                e.preventDefault();
                const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
                if (name) give(t, { name });
              }}
            >
              <label className="sr-only" htmlFor="gig-new">
                Someone new
              </label>
              <input id="gig-new" name="name" placeholder="Someone new" autoComplete="off" maxLength={80} />
              <button className="gig-plain">Add</button>
            </form>
            <ul className="gig-rows">
              {t.holder && (
                <li>
                  <Row label="Nobody: take it back" onClick={() => give(t, null)} plain />
                </li>
              )}
              {!t.holder && t.status === "held" && (
                <li>
                  <Row label="Offer it to my circle" onClick={() => status(t, "spare")} plain />
                </li>
              )}
              <li>
                <Row label="Sell it" onClick={() => setSheet({ kind: "sell", id: t.id })} />
              </li>
            </ul>
          </Shell>
        );
      }
      // A spare, seen by someone in the buyer's circle.
      if (!t.holder) {
        return (
          <Shell title="Spare ticket" sub={g.pricePence ? `${pounds(g.pricePence)}, what ${g.buyer} paid.` : ""} onDone={done}>
            <button type="button" className="gig-plain gig-wide" onClick={() => run({ call: () => claimSpare(fd({ ticketId: t.id })) })}>
              I&apos;ll take it
            </button>
          </Shell>
        );
      }
      const mine = t.holder.isMe;
      return (
        <Shell title={mine ? "Your ticket" : `${firstName(t.holder.name)}'s ticket`} sub={t.label ?? ""} onDone={done}>
          <div className="gig-seg" role="group" aria-label="Going?">
            {(
              [
                ["going", "Going"],
                ["undecided", "Maybe"],
                ["not_going", "Can't go"],
              ] as const
            ).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={t.going === value} onClick={() => (t.going === value ? done() : going(t, value))}>
                {label}
              </button>
            ))}
          </div>
          <ul className="gig-rows">
            {t.ledger && (
              <li>
                <div className="gig-row">
                  <span className="gig-label">
                    {g.mine ? (t.ledger.paid ? "Paid you" : "Owes you") : t.ledger.paid ? `You paid ${g.buyer}` : `You owe ${g.buyer}`} {pounds(t.ledger.amountPence)}
                  </span>
                  <button type="button" className="gig-plain" onClick={() => pay([t.ledger!.id], !t.ledger!.paid, g.mine ? who(t) : "It's")}>
                    {t.ledger.paid ? "Undo" : g.mine ? "Mark paid" : "I've paid"}
                  </button>
                </div>
              </li>
            )}
            {g.mine && (
              <li>
                <Row label={`Give ${mine ? "my" : "this"} ticket to someone else`} onClick={() => setSheet({ kind: "give", id: t.id })} />
              </li>
            )}
          </ul>
        </Shell>
      );
    }
    if (s.kind === "tickets") {
      return (
        <Shell title="Tickets" sub={g.files.length ? "" : g.provider ? `${g.provider} keeps these in your account.` : ""} onDone={done}>
          <ul className="gig-rows">
            {g.files.map((f) => (
              <li key={f.id}>
                <RowLink label={`Open ${f.name}`} href={`/api/files/${f.id}`} />
              </li>
            ))}
            {g.manageUrl && (
              <li>
                <RowLink label={`Open ${g.provider ?? "your order"}`} href={g.manageUrl} />
              </li>
            )}
            {g.emailUrl && (
              <li>
                <RowLink label="Open the confirmation email" href={g.emailUrl} />
              </li>
            )}
          </ul>
        </Shell>
      );
    }
    if (s.kind === "there" && g.venue) {
      return (
        <Shell title={g.venue.name} sub={[g.venue.address, g.weather].filter(Boolean).join(". ")} onDone={done}>
          {extras.maps && (
            <ul className="gig-rows">
              <li>
                <RowLink label="Train or bus" href={extras.maps.transit} />
              </li>
              <li>
                <RowLink label="Walking" href={extras.maps.walk} />
              </li>
              <li>
                <RowLink label="Driving" href={extras.maps.drive} />
              </li>
              <li>
                <RowLink label="Parking nearby" href={extras.maps.parking} />
              </li>
            </ul>
          )}
        </Shell>
      );
    }
    if (s.kind === "change") {
      return (
        <Shell title="Change something" onDone={done}>
          <ul className="gig-rows">
            <li>
              <Row label="Fix something we got wrong" onClick={() => setSheet({ kind: "fix" })} />
            </li>
            <li>
              <div className="gig-row">
                <span className="gig-label">{g.sharedWithCircle ? "Your circle can see this gig" : "Only the people going can see this"}</span>
                <button
                  type="button"
                  className="gig-plain"
                  onClick={() => run({ patch: (m) => ({ ...m, sharedWithCircle: !m.sharedWithCircle }), call: () => toggleShared(fd({ bookingId: g.bookingId })), done: g.sharedWithCircle ? "Hidden from your circle" : "Your circle can see it" })}
                >
                  {g.sharedWithCircle ? "Hide" : "Share with circle"}
                </button>
              </div>
            </li>
            {g.calendarSent && g.canCalendar && (
              <li>
                <Row label="Send calendar invites again" onClick={() => run({ call: () => sendInvites(fd({ bookingId: g.bookingId })) })} plain />
              </li>
            )}
            {g.shared && (
              <li>
                <Link className="gig-row" href={`/gigs/${g.eventId}`}>
                  <span className="gig-label">Public gig page</span>
                  <span className="gig-go" aria-hidden>
                    ›
                  </span>
                </Link>
              </li>
            )}
            <li>
              <Row label="Remove from my gigs" onClick={() => setSheet({ kind: "remove" })} />
            </li>
          </ul>
        </Shell>
      );
    }
    if (s.kind === "remove") {
      return (
        <Shell title="Remove this gig?" sub="The tickets and who owes what go with it, for everyone who can see it." onDone={done}>
          <button type="button" className="gig-plain gig-wide" onClick={() => run({ call: () => deleteBooking(fd({ bookingId: g.bookingId })) })}>
            Remove it
          </button>
        </Shell>
      );
    }
    if (s.kind === "owed") {
      return (
        <Shell title={`What do you owe ${g.sender}?`} onDone={done}>
          <form
            className="gig-inline"
            onSubmit={(e) => {
              e.preventDefault();
              const amount = String(new FormData(e.currentTarget).get("amount") ?? "");
              const pence = Math.round(Number(amount.replace(/[£,\s]/g, "")) * 100);
              run({
                patch: (m) => ({ ...m, owedToSenderPence: m.owedToSenderPence + (Number.isFinite(pence) ? pence : 0) }),
                call: () => recordOwedToSender(fd({ bookingId: g.bookingId, sender: g.sender ?? "", amount })),
                done: "Saved",
              });
            }}
          >
            <label className="sr-only" htmlFor="gig-owed">
              Amount in pounds
            </label>
            <input id="gig-owed" name="amount" inputMode="decimal" placeholder="£" autoComplete="off" />
            <button className="gig-plain">Save</button>
          </form>
        </Shell>
      );
    }
    if (s.kind === "fix") {
      const d = extras.details;
      const submit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        form.set("bookingId", g.bookingId);
        run({ call: () => updateBooking(form), done: "Saved" });
      };
      return (
        <Shell title="What does the ticket say?" sub={g.unsure.length ? `We weren't sure about ${g.unsure.join(", ")}.` : ""} onDone={done}>
          <form className="gig-fields" onSubmit={submit}>
            <Field name="title" label="Who's playing" value={d.title} wide />
            <Field name="date" label="Date" type="date" value={d.date} />
            <Field name="doors" label="Doors" type="time" value={d.doors} />
            <Field name="venue" label="Venue" value={d.venue} />
            <Field name="city" label="Town or city" value={d.city} />
            <Field name="quantity" label="Tickets" type="number" value={String(d.quantity)} />
            <Field name="perTicket" label="Each, with fees (£)" value={d.perTicket} decimal />
            <Field name="total" label="Total (£)" value={d.total} decimal />
            <Field name="provider" label="Bought from" value={d.provider} />
            <Field name="orderRef" label="Order number" value={d.orderRef} wide />
            <button className="gig-plain gig-wide">{g.unsure.length ? "These are right" : "Save"}</button>
          </form>
        </Shell>
      );
    }
    return null;
  }
}

function Shell({ title, sub, onDone, children }: { title: string; sub?: string; onDone: () => void; children?: ReactNode }) {
  return (
    <>
      <div className="gig-sheet-head">
        <h2 id="sheet-title">{title}</h2>
        <button type="button" onClick={onDone}>
          Done
        </button>
      </div>
      {sub && <p className="gig-small text-muted">{sub}</p>}
      {children}
    </>
  );
}

function Row({ label, value, onClick, plain }: { label: string; value?: string; onClick: () => void; plain?: boolean }) {
  return (
    <button type="button" className="gig-row" onClick={onClick}>
      <span className="gig-label">{label}</span>
      {value && <span className="gig-value">{value}</span>}
      {!plain && (
        <span className="gig-go" aria-hidden>
          ›
        </span>
      )}
    </button>
  );
}

function RowLink({ label, href }: { label: string; href: string }) {
  return (
    <a className="gig-row" href={href} target="_blank" rel="noreferrer">
      <span className="gig-label">{label}</span>
      <span className="gig-go" aria-hidden>
        ↗
      </span>
    </a>
  );
}

function Field({ name, label, value, type = "text", wide, decimal }: { name: string; label: string; value: string; type?: string; wide?: boolean; decimal?: boolean }) {
  return (
    <label className={wide ? "gig-wide" : ""}>
      <span>{label}</span>
      <input name={name} type={type} defaultValue={value} inputMode={decimal ? "decimal" : undefined} autoComplete="off" />
    </label>
  );
}

function SellSheet({ g, extras, onDone, onListed, onSold }: { g: GigModel; extras: GigExtras; onDone: () => void; onListed: () => void; onSold: (proceeds: string) => void }) {
  const proof = [g.pricePence ? `Resale is capped at what you paid: ${pounds(g.pricePence)}.` : "", g.orderRef ? `Your proof is order ${g.orderRef}.` : ""].filter(Boolean).join(" ");
  return (
    <Shell title="Sell the spare" sub={proof} onDone={onDone}>
      <ul className="gig-rows">
        {extras.resale.map((r) => (
          <li key={r.name}>
            <a className="gig-row" href={r.url} target="_blank" rel="noreferrer">
              <span className="gig-who">
                <b>{r.name}</b>
                <span>{r.note}</span>
              </span>
              <span className="gig-go" aria-hidden>
                ↗
              </span>
            </a>
          </li>
        ))}
        <li>
          <Row label="I've listed it" onClick={onListed} plain />
        </li>
      </ul>
      <form
        className="gig-inline"
        onSubmit={(e) => {
          e.preventDefault();
          onSold(String(new FormData(e.currentTarget).get("proceeds") ?? ""));
        }}
      >
        <label className="sr-only" htmlFor="gig-sold">
          Sold for, in pounds
        </label>
        <input id="gig-sold" name="proceeds" inputMode="decimal" placeholder="Sold for £" autoComplete="off" />
        <button className="gig-plain">Sold</button>
      </form>
    </Shell>
  );
}
