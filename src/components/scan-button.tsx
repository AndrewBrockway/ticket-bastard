"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

type Summary = {
  scanned: number;
  newBookings: number;
  transfers: number;
  resales: number;
  changes: number;
  ignored: number;
  needsAttention: number;
  errors: number;
  reauth?: boolean;
  reauthOutlook?: boolean;
  more?: boolean;
  error?: string;
};

const ZERO: Summary = { scanned: 0, newBookings: 0, transfers: 0, resales: 0, changes: 0, ignored: 0, needsAttention: 0, errors: 0 };
const MAX_ROUNDS = 15;

/** `sources` names the connected mailboxes for the button, e.g. "Gmail" or "Gmail and Outlook". */
export function ScanButton({ lastScan, firstRun, sources = "Gmail" }: { lastScan: string | null; firstRun: boolean; sources?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();
  const [result, setResult] = useState<Summary | null>(null);
  const [progress, setProgress] = useState(0);

  /** Runs scan batches back to back until Gmail has nothing left, refreshing the page as bookings arrive. */
  async function scan(full = false) {
    setBusy(true);
    setResult(null);
    setProgress(0);
    let total = { ...ZERO };
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const res = await fetch(`/api/scan${full && round === 0 ? "?full=1" : ""}`, { method: "POST" });
        const json = (await res.json()) as Summary;
        if (json.error || json.reauth) {
          total = { ...total, error: json.error, reauth: json.reauth, reauthOutlook: total.reauthOutlook || json.reauthOutlook };
          break;
        }
        total = {
          scanned: total.scanned + json.scanned,
          newBookings: total.newBookings + json.newBookings,
          transfers: total.transfers + json.transfers,
          resales: total.resales + json.resales,
          changes: total.changes + json.changes,
          ignored: total.ignored + json.ignored,
          needsAttention: total.needsAttention + json.needsAttention,
          errors: total.errors + json.errors,
          more: json.more,
          reauthOutlook: total.reauthOutlook || json.reauthOutlook,
        };
        setProgress(total.scanned);
        startTransition(() => router.refresh());
        if (!json.more) break;
      }
      setResult(total);
    } catch {
      setResult({ ...total, error: "Lost contact with the server. Press the button again to carry on." });
    } finally {
      setBusy(false);
      startTransition(() => router.refresh());
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <button className={firstRun ? "btn btn-pink" : "btn btn-primary"} onClick={() => scan(false)} disabled={busy}>
        {busy ? "Reading your inbox..." : firstRun ? `Find my tickets in ${sources}` : `Check ${sources} for new tickets`}
      </button>
      {!firstRun && !busy && (
        <button className="btn btn-ghost btn-small" onClick={() => scan(true)}>
          Rescan the past year
        </button>
      )}
      <p className="text-sm text-muted" role="status">
        {busy
          ? progress
            ? `Read ${progress} emails so far. Bookings appear below as they're found.`
            : "Each ticket email takes a few seconds to read. A first scan of a busy inbox takes a few minutes."
          : result
            ? describe(result)
            : lastScan
              ? `Last checked ${lastScan}.`
              : "We only read emails that look like ticket orders, and never send anything."}{" "}
        {!busy && (
          <Link href="/scan-log" className="link">
            Scan log
          </Link>
        )}
      </p>
    </div>
  );
}

function describe(r: Summary) {
  if (r.reauth) return "Google access has expired. Sign out and back in to reconnect Gmail.";
  const parts = [
    r.newBookings && `${r.newBookings} new booking${r.newBookings > 1 ? "s" : ""}`,
    r.transfers && `${r.transfers} ticket transfer${r.transfers > 1 ? "s" : ""}`,
    r.resales && `${r.resales} resale update${r.resales > 1 ? "s" : ""}`,
    r.changes && `${r.changes} event change${r.changes > 1 ? "s" : ""}`,
    r.needsAttention && `${r.needsAttention} we couldn't place`,
    r.errors && `${r.errors} failed`,
  ].filter(Boolean);
  const done = r.scanned
    ? `Read ${r.scanned} email${r.scanned > 1 ? "s" : ""}: ${parts.length ? parts.join(", ") : "no tickets among them"}.`
    : "Nothing new since the last check.";
  if (r.error) return `${done} ${r.error}`;
  if (r.reauthOutlook) return `${done} Outlook access has expired: connect Outlook again below.`;
  return r.more ? `${done} Still more to read: press the button again to carry on.` : done;
}
