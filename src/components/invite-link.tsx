"use client";

import { useState } from "react";
import type { ActionResult } from "@/app/actions";

type Props = {
  make: () => Promise<ActionResult>;
  /** Button text before a link exists. */
  label?: string;
  /** What goes with the link into the share sheet, e.g. "Here's your ticket link". */
  shareText?: string;
  className?: string;
};

/** Makes an invite link, then hands it to the phone's share sheet where there is one, or shows it to copy. */
export function InviteLink({ make, label = "Make an invite link", shareText, className = "btn btn-pink" }: Props) {
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function go() {
    setBusy(true);
    setProblem(null);
    const r = await make();
    setBusy(false);
    if (!r.link) return setProblem(r.message ?? "Couldn't make a link. Try again.");
    const made = `${window.location.origin}${r.link}`;
    setUrl(made);
    if (shareText && typeof navigator.share === "function") {
      // Dismissing the share sheet rejects; the link stays on screen to copy either way.
      await navigator.share({ text: shareText, url: made }).catch(() => {});
    }
  }

  if (!url) {
    return (
      <>
        <button type="button" className={className} onClick={go} disabled={busy}>
          {busy ? "Making a link..." : label}
        </button>
        {problem && (
          <span role="status" className="ml-2 text-sm text-warn">
            {problem}
          </span>
        )}
      </>
    );
  }
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <input className="field font-medium" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" />
      <button
        type="button"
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
