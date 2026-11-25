"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { firstScanDone } from "@/app/actions";

type Round = { scanned: number; newBookings: number; transfers: number; more?: boolean; reauth?: boolean; error?: string };

/**
 * Each round reads up to SCAN_MAX_MESSAGES candidate emails. The first run stops after a few rounds
 * so it can't run up a big Claude bill or keep someone waiting; the daily scan works through the rest.
 */
const FIRST_RUN_ROUNDS = 3;

/** Reads the new mailbox straight away on the welcome screen, then hands over to the Gigs home. */
export function FirstScan({ sources }: { sources: string }) {
  const started = useRef(false);
  const [scanned, setScanned] = useState(0);
  const [found, setFound] = useState(0);
  const [state, setState] = useState<"reading" | "done" | "more" | "reauth" | "failed">("reading");

  useEffect(() => {
    // Effects run twice in development; one scan is enough.
    if (started.current) return;
    started.current = true;
    (async () => {
      let outcome: typeof state = "done";
      try {
        for (let round = 0; round < FIRST_RUN_ROUNDS; round++) {
          const res = await fetch("/api/scan", { method: "POST" });
          const r = (await res.json()) as Round;
          if (r.reauth) {
            outcome = "reauth";
            break;
          }
          if (r.error) {
            outcome = "failed";
            break;
          }
          setScanned((n) => n + r.scanned);
          setFound((n) => n + r.newBookings + r.transfers);
          if (!r.more) break;
          if (round === FIRST_RUN_ROUNDS - 1) outcome = "more";
        }
      } catch {
        outcome = "failed";
      }
      // Whatever happened, setup is over: the daily scan and the Mailboxes page take it from here.
      await firstScanDone().catch(() => {});
      setState(outcome);
    })();
  }, []);

  if (state === "reading") {
    return (
      <div role="status">
        <p className="kicker text-muted">Finding your tickets</p>
        <h1 className="mt-2 text-5xl sm:text-6xl">Reading {sources}</h1>
        <p className="mt-4 text-lg">
          {scanned
            ? `Read ${scanned} email${scanned === 1 ? "" : "s"} so far${found ? `, found ${found} gig${found === 1 ? "" : "s"}` : ""}.`
            : "Looking for ticket emails from the past year."}
        </p>
        <p className="mt-2 text-muted">
          Each ticket email takes a few seconds to read. You can close this: we&apos;ll keep looking every morning.
        </p>
        <div aria-hidden className="mt-6 h-2 overflow-hidden rounded-full bg-paper">
          <div className="h-full w-1/3 animate-pulse rounded-full bg-pink" />
        </div>
      </div>
    );
  }

  if (state === "reauth" || state === "failed") {
    return (
      <div role="status">
        <h1 className="text-5xl sm:text-6xl">That didn&apos;t work</h1>
        <p className="mt-4 text-lg">
          {state === "reauth"
            ? `We couldn't get into ${sources}. Connect it again from Mailboxes.`
            : `Something went wrong reading ${sources}. We'll try again tomorrow morning, or you can check now from Mailboxes.`}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/mailboxes" className="btn btn-pink">
            Go to Mailboxes
          </Link>
          <Link href="/dashboard" className="btn btn-ghost">
            Go to my gigs
          </Link>
        </div>
      </div>
    );
  }

  if (!found) {
    return (
      <div role="status">
        <h1 className="text-5xl sm:text-6xl">No tickets yet</h1>
        <p className="mt-4 text-lg">
          {state === "more"
            ? `Nothing so far in ${sources}, but there's more to read. We'll carry on every morning.`
            : `We didn't find any ticket emails in ${sources} from the past year.`}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/bookings/new" className="btn btn-pink">
            Add a gig
          </Link>
          <Link href="/mailboxes" className="btn btn-ghost">
            Try another mailbox
          </Link>
          <Link href="/dashboard" className="btn btn-ghost">
            Go to my gigs
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div role="status">
      <h1 className="text-5xl sm:text-6xl">
        Found {found} gig{found === 1 ? "" : "s"}
      </h1>
      <p className="mt-4 text-lg">
        {state === "more" ? "There's more to read. We'll carry on every morning and add anything else we find." : "We'll check for new tickets every morning."}
      </p>
      <Link href="/dashboard" className="btn btn-pink mt-6">
        See my gigs
      </Link>
    </div>
  );
}
