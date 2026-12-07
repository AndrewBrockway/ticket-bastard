"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { useFormStatus } from "react-dom";
import { addGigAction, cancelGigAction, changeGigAction, type GigFormResult } from "./actions";
import type { ManagedGig } from "@/lib/venue-gigs";
import { timeLabel } from "@/lib/whats-on-words";

/*
 * For a claimed venue's managers only: is our programme right on here?
 * One pink button adds a gig. Gigs they added have Change; gigs read from their website are changed on the website.
 * The form lives in a sheet that comes up from the button that opened it, and closes on success with a quiet note.
 */

type Sheet = { kind: "add" } | { kind: "change"; gig: ManagedGig } | { kind: "cancel"; gig: ManagedGig } | null;

const dateParts = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  const part = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
  return { weekday: part({ weekday: "short" }), day: part({ day: "numeric" }), month: part({ month: "short" }) };
};

export function VenueGigsManager({ venueId, gigs, onWhatsOn }: { venueId: string; gigs: ManagedGig[]; onWhatsOn: boolean }) {
  const [sheet, setSheet] = useState<Sheet>(null);
  const [toast, setToast] = useState<GigFormResult>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (sheet && !d.open) d.showModal();
    if (!sheet && d.open) d.close();
  }, [sheet]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const done = (r: GigFormResult) => {
    setSheet(null);
    setToast(r);
  };
  const live = gigs.filter((g) => !g.cancelled).length;

  return (
    <section aria-labelledby="your-gigs" className="mt-8">
      <p className="text-xl leading-tight font-semibold text-balance">
        {live === 0 ? "No gigs coming up here yet." : `${live} ${live === 1 ? "gig" : "gigs"} coming up ${onWhatsOn ? "on What's on" : "here"}.`}
      </p>
      <p className="mt-1 text-sm text-muted">Gigs you add show {onWhatsOn ? "on What's on and " : ""}on each gig&apos;s page straight away.</p>
      <button type="button" className="btn btn-pink mt-4 w-full justify-center sm:w-auto" onClick={() => setSheet({ kind: "add" })}>
        Add a gig
      </button>

      <h2 id="your-gigs" className="kicker mt-8 border-b border-line pb-2 text-muted">
        Coming up
      </h2>
      <ul className="divide-y divide-line border-b border-line">
        {gigs.map((g) => {
          const { weekday, day, month } = dateParts(g.date);
          return (
            <li key={g.id} className="grid min-h-16 grid-cols-[3rem_1fr_auto] items-center gap-3 py-2.5">
              <span className="text-center">
                <span className="kicker block text-muted">{weekday}</span>
                <span className="font-display block text-2xl">{day}</span>
                <span className="kicker block text-muted">{month}</span>
              </span>
              <a href={`/gigs/${g.id}`} className="min-w-0">
                <span className={`block leading-tight font-bold break-words ${g.cancelled ? "text-muted line-through" : ""}`}>{g.title}</span>
                <span className="block text-sm text-muted">
                  {g.cancelled
                    ? "Cancelled"
                    : [g.support.length ? `with ${g.support.join(", ")}` : null, g.doors ? `Doors ${timeLabel(g.doors)}` : null].filter(Boolean).join(" · ") ||
                      " "}
                </span>
              </a>
              {g.own ? (
                g.cancelled ? (
                  <UndoForm venueId={venueId} eventId={g.id} cancelled={false} label="Put back on" onDone={done} />
                ) : (
                  <button type="button" className="min-h-11 px-1 text-sm font-bold underline underline-offset-4" onClick={() => setSheet({ kind: "change", gig: g })}>
                    Change
                  </button>
                )
              ) : (
                <span className="max-w-28 text-right text-xs text-muted">{g.fromSite ? "From your website" : "From a ticket"}</span>
              )}
            </li>
          );
        })}
      </ul>

      <dialog
        ref={dialog}
        onClose={() => setSheet(null)}
        aria-labelledby="sheet-title"
        className="m-0 mt-auto w-full max-w-none rounded-t-[22px] bg-paper p-0 text-ink backdrop:bg-black/60 sm:m-auto sm:max-w-lg sm:rounded-[22px]"
      >
        {sheet && (
          <div className="px-5 pt-2 pb-6">
            <div className="flex min-h-13 items-center justify-between">
              <h2 id="sheet-title" className="text-xl font-semibold">
                {sheet.kind === "add" ? "Add a gig" : sheet.kind === "change" ? `Change ${sheet.gig.title}` : `Cancel ${sheet.gig.title}?`}
              </h2>
              <button type="button" className="min-h-11 pl-3 font-bold text-muted" onClick={() => setSheet(null)}>
                {sheet.kind === "cancel" ? "Keep it" : "Close"}
              </button>
            </div>
            {sheet.kind === "add" && <GigForm key="add" action={addGigAction} venueId={venueId} onDone={done} submit="Add to What's on" />}
            {sheet.kind === "change" && (
              <>
                <GigForm key={sheet.gig.id} action={changeGigAction} venueId={venueId} gig={sheet.gig} onDone={done} submit="Save" />
                <button type="button" className="mt-2 min-h-12 w-full font-bold text-warn" onClick={() => setSheet({ kind: "cancel", gig: sheet.gig })}>
                  Cancel this gig
                </button>
              </>
            )}
            {sheet.kind === "cancel" && (
              <>
                <p className="text-muted">
                  It stays on its date, struck through, so people who planned to go see what happened. Anyone with tickets is told to check their refund.
                </p>
                <UndoForm venueId={venueId} eventId={sheet.gig.id} cancelled label="Cancel the gig" big onDone={done} />
              </>
            )}
          </div>
        )}
      </dialog>

      {toast?.ok && (
        <div role="status" className="fixed inset-x-4 bottom-24 z-30 mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl bg-ink py-1 pr-1.5 pl-4 font-semibold text-concrete sm:bottom-8">
          <span>{toast.message}</span>
          {toast.undo && <UndoForm venueId={venueId} eventId={toast.undo.eventId} cancelled={toast.undo.cancelled} label="Undo" plain onDone={(r) => setToast(r?.ok ? null : r)} />}
        </div>
      )}
    </section>
  );
}

function GigForm({
  action,
  venueId,
  gig,
  onDone,
  submit,
}: {
  action: (prev: GigFormResult, f: FormData) => Promise<GigFormResult>;
  venueId: string;
  gig?: ManagedGig;
  onDone: (r: GigFormResult) => void;
  submit: string;
}) {
  const [state, run] = useActionState(async (prev: GigFormResult, f: FormData) => {
    const r = await action(prev, f);
    if (r?.ok) onDone(r);
    return r;
  }, null);
  const field = "field mt-1 w-full min-h-12";
  return (
    <form action={run} className="grid gap-3">
      <input type="hidden" name="venueId" value={venueId} />
      {gig && <input type="hidden" name="eventId" value={gig.id} />}
      <label className="block">
        <span className="text-sm text-muted">Headliner</span>
        <input name="headliner" required defaultValue={gig?.title} className={field} placeholder="Who's on" autoComplete="off" />
      </label>
      <label className="block">
        <span className="text-sm text-muted">Support, if any</span>
        <input name="support" defaultValue={gig?.support.join(", ")} className={field} placeholder="Separate names with commas" autoComplete="off" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="text-sm text-muted">Date</span>
          <input name="date" type="date" required defaultValue={gig?.date} className={field} />
        </label>
        <label className="block">
          <span className="text-sm text-muted">Doors</span>
          <input name="doors" type="time" defaultValue={gig?.doors ?? ""} className={field} />
        </label>
      </div>
      <label className="block">
        <span className="text-sm text-muted">Ticket link, if there is one</span>
        <input name="ticketUrl" type="url" defaultValue={gig?.ticketUrl ?? ""} className={field} placeholder="https://" />
      </label>
      {state && !state.ok && (
        <p role="alert" className="text-sm text-warn">
          {state.message}
        </p>
      )}
      <Save label={submit} />
    </form>
  );
}

function Save({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="mt-2 min-h-13 w-full rounded-full bg-ink font-bold text-concrete">
      {pending ? "Saving" : label}
    </button>
  );
}

/** Cancels a gig, or puts it back on. Used by the confirm sheet, the row, and the toast's Undo. */
function UndoForm({
  venueId,
  eventId,
  cancelled,
  label,
  big,
  plain,
  onDone,
}: {
  venueId: string;
  eventId: string;
  cancelled: boolean;
  label: string;
  big?: boolean;
  plain?: boolean;
  onDone: (r: GigFormResult) => void;
}) {
  const [, run] = useActionState(async (prev: GigFormResult, f: FormData) => {
    const r = await cancelGigAction(prev, f);
    onDone(r);
    return r;
  }, null);
  const style: CSSProperties | undefined = big ? { background: "var(--color-warn)" } : undefined;
  return (
    <form action={run}>
      <input type="hidden" name="venueId" value={venueId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="on" value={cancelled ? "1" : "0"} />
      <UndoButton label={label} big={big} plain={plain} style={style} />
    </form>
  );
}

function UndoButton({ label, big, plain, style }: { label: string; big?: boolean; plain?: boolean; style?: CSSProperties }) {
  const { pending } = useFormStatus();
  const cls = big
    ? "mt-4 min-h-13 w-full rounded-full font-bold text-concrete"
    : plain
      ? "min-h-11 px-3 font-bold underline underline-offset-4"
      : "min-h-11 px-1 text-sm font-bold underline underline-offset-4";
  return (
    <button type="submit" disabled={pending} className={cls} style={style}>
      {pending ? "Saving" : label}
    </button>
  );
}

