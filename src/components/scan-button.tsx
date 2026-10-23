"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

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
  more?: boolean;
  error?: string;
};

export function ScanButton({ lastScan, firstRun }: { lastScan: string | null; firstRun: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();
  const [result, setResult] = useState<Summary | null>(null);

  async function scan(full = false) {
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch(`/api/scan${full ? "?full=1" : ""}`, { method: "POST" });
      const json = (await res.json()) as Summary;
      setResult(json);
      startTransition(() => router.refresh());
    } catch {
      setResult({ error: "Couldn't reach the server. Try again." } as Summary);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <button className={firstRun ? "btn btn-pink" : "btn btn-primary"} onClick={() => scan(false)} disabled={busy}>
        {busy ? "Reading your inbox..." : firstRun ? "Find my tickets in Gmail" : "Check Gmail for new tickets"}
      </button>
      {!firstRun && !busy && (
        <button className="btn btn-ghost btn-small" onClick={() => scan(true)}>
          Rescan the past year
        </button>
      )}
      <p className="text-sm text-muted" role="status">
        {busy
          ? "Each ticket email takes a few seconds to read. The first scan can take a couple of minutes."
          : result
            ? describe(result)
            : lastScan
              ? `Last checked ${lastScan}`
              : "We only read emails that look like ticket orders, and never send anything."}
      </p>
    </div>
  );
}

function describe(r: Summary) {
  if (r.error) return r.error;
  if (r.reauth) return "Google access has expired. Sign out and back in to reconnect Gmail.";
  if (!r.scanned) return "Nothing new since the last check.";
  const parts = [
    r.newBookings && `${r.newBookings} new booking${r.newBookings > 1 ? "s" : ""}`,
    r.transfers && `${r.transfers} ticket transfer${r.transfers > 1 ? "s" : ""}`,
    r.resales && `${r.resales} resale update${r.resales > 1 ? "s" : ""}`,
    r.changes && `${r.changes} event change${r.changes > 1 ? "s" : ""}`,
    r.needsAttention && `${r.needsAttention} we couldn't place`,
    r.errors && `${r.errors} failed`,
  ].filter(Boolean);
  const done = `Read ${r.scanned} email${r.scanned > 1 ? "s" : ""}: ${parts.length ? parts.join(", ") : "no tickets among them"}.`;
  return r.more ? `${done} More to go: press the button again to carry on.` : done;
}
