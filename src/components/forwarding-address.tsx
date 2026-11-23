"use client";

import { useState } from "react";

/** The user's personal forwarding address with a copy button. */
export function ForwardingAddress({ address, primary }: { address: string; primary: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <h2 className={primary ? "text-2xl font-extrabold" : "font-bold"}>
        {primary ? "Forward your ticket emails here" : "Tickets in another inbox? Forward them here"}
      </h2>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="rounded-lg bg-concrete px-3 py-2 text-sm break-all">{address}</code>
        <button
          type="button"
          className="btn btn-ghost btn-small"
          onClick={async () => {
            await navigator.clipboard.writeText(address);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <p className="mt-2 text-sm text-muted">
        Forward booking confirmations and ticket emails from your own address, attachments and all. They turn up as gigs within a minute.
        {primary && " Or set a rule in your mail app to forward emails from ticket sites automatically."}
      </p>
    </div>
  );
}
