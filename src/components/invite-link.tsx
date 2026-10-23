"use client";

import { useState } from "react";
import type { ActionResult } from "@/app/actions";

export function InviteLink({ make }: { make: () => Promise<ActionResult> }) {
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  async function go() {
    setBusy(true);
    const r = await make();
    if (r.link) setUrl(`${window.location.origin}${r.link}`);
    setBusy(false);
  }

  if (!url) {
    return (
      <button className="btn btn-pink" onClick={go} disabled={busy}>
        {busy ? "Making a link..." : "Make an invite link"}
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <input className="field font-medium" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" />
      <button
        className="btn btn-primary shrink-0"
        onClick={async () => {
          await navigator.clipboard.writeText(url);
          setCopied(true);
        }}
      >
        {copied ? "Copied" : "Copy link"}
      </button>
    </div>
  );
}
