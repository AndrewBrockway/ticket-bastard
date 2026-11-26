"use client";

import { useRef, useState } from "react";
import { BRAND } from "@/lib/brand";

/**
 * Shortens a long, random-looking name before the "+" so the address fits a phone
 * (a1b2c3d4e5f6…+k3x9ab2q@… becomes a1b2c3d4…+k3x9ab2q@…). Short names are left alone.
 */
function shorten(address: string): string {
  const plus = address.indexOf("+");
  return plus > 12 ? `${address.slice(0, 8)}…${address.slice(plus)}` : address;
}

/** Line breaks only after "+", before "@" and before a dot in the domain, never in the middle of a word. */
function Breakable({ text }: { text: string }) {
  const [name, domain = ""] = text.split("@");
  const [box, alias] = name.split("+");
  return (
    <>
      {box}
      {alias !== undefined && (
        <>
          +<wbr />
          {alias}
        </>
      )}
      <wbr />@
      {domain.split(".").map((part, i) => (
        <span key={i}>
          {i > 0 && (
            <>
              <wbr />.
            </>
          )}
          {part}
        </span>
      ))}
    </>
  );
}

/**
 * The user's personal forwarding address on a ticket stub, with Copy on the tear-off.
 * `from` is the address we accept forwards from, said up front so a forward from another address isn't a surprise.
 */
export function ForwardingAddress({ address, from }: { address: string; from: string }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "manual">("idle");
  const [full, setFull] = useState(false);
  const addressRef = useRef<HTMLParagraphElement>(null);
  const short = shorten(address);
  const copied = copy === "copied";

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(address);
      setCopy("copied");
      setTimeout(() => setCopy("idle"), 2500);
    } catch {
      // Some browsers refuse the clipboard: show the whole address and select it, ready to copy by hand.
      setFull(true);
      setCopy("manual");
      requestAnimationFrame(() => {
        if (addressRef.current) window.getSelection()?.selectAllChildren(addressRef.current);
      });
    }
  }
  const contact = `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${BRAND} tickets\r\nEMAIL:${address}\r\nEND:VCARD\r\n`;

  return (
    <div>
      <div className="stub" style={{ background: "#f6e04a", color: "#111216" }}>
        <div className="min-w-0 px-4 py-3.5">
          <p className="kicker opacity-70">Your forwarding address</p>
          <p ref={addressRef} className="mt-1 font-mono text-sm font-bold leading-snug [overflow-wrap:break-word]" aria-label={address}>
            <Breakable text={full ? address : short} />
          </p>
          {short !== address && (
            <button type="button" className="mt-1 text-xs underline underline-offset-2 opacity-75" onClick={() => setFull(!full)}>
              {full ? "Show less" : "Show full address"}
            </button>
          )}
          <p className="mt-1.5 text-xs opacity-80">
            We accept forwards from <strong className="break-words">{from}</strong>.
          </p>
        </div>
        <div className="stub-tear grid place-items-center px-2" style={{ borderColor: "rgb(17 18 22 / 0.45)" }}>
          <button
            type="button"
            aria-label={copied ? "Copied" : "Copy address"}
            className="h-full min-h-16 w-full rounded-lg font-display text-lg uppercase leading-tight hover:bg-black/10"
            onClick={copyAddress}
          >
            {copied ? (
              "Copied"
            ) : (
              <>
                Copy
                <br />
                address
              </>
            )}
          </button>
        </div>
      </div>
      <p className={copy === "manual" ? "mt-2 text-sm text-muted" : "sr-only"} aria-live="polite">
        {copied ? "Address copied" : copy === "manual" ? "Your browser wouldn't let us copy it. The address is selected: copy it from there." : ""}
      </p>
      <a
        href={`data:text/vcard;charset=utf-8,${encodeURIComponent(contact)}`}
        download={`${BRAND}.vcf`}
        className="btn btn-ghost btn-small mt-3 min-h-11"
      >
        Save as a contact
      </a>
    </div>
  );
}
