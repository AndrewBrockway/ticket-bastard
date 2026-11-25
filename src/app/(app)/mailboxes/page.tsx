import Link from "next/link";
import { requireUser } from "@/lib/session";
import { mailboxStatus } from "@/lib/mailboxes";
import { forwardingAddress } from "@/lib/inbound";
import { microsoftEnabled } from "@/lib/microsoft";
import { ScanButton } from "@/components/scan-button";
import { GmailConnection } from "@/components/gmail-connection";
import { OutlookConnection } from "@/components/outlook-connection";
import { ForwardingAddress } from "@/components/forwarding-address";
import { mailboxNotice } from "@/lib/mailbox-notices";

/** Where the app looks for tickets: connect, check and disconnect mailboxes, and the forwarding address. */
export default async function Mailboxes({ searchParams }: PageProps<"/mailboxes">) {
  const user = await requireUser();
  const notice = mailboxNotice(await searchParams);
  const { hasGmail, hasOutlook, connected, sources, lastScan } = mailboxStatus(user);
  const forwardTo = await forwardingAddress(user.id);

  return (
    <main className="mx-auto max-w-2xl space-y-6">
      <div>
        <Link href="/dashboard" className="link text-sm">
          Back to gigs
        </Link>
        <h1 className="mt-3 text-5xl sm:text-6xl">Mailboxes</h1>
        <p className="mt-2 text-muted">
          {connected
            ? "Where we look for your tickets. We check every morning, and you can check now."
            : "Connect the inbox your ticket emails arrive in and we'll find your gigs."}
        </p>
      </div>

      {notice && (
        <p role="status" className={`rounded-xl px-4 py-3 ${notice.ok ? "bg-paper" : "bg-warn-soft text-warn"}`}>
          {notice.text}
        </p>
      )}

      {connected && (
        <section className="panel" aria-label="Check for tickets">
          <ScanButton lastScan={lastScan} firstRun={!lastScan} sources={sources} />
        </section>
      )}

      <section className="panel" aria-label="Gmail">
        {/* Accounts connected before the mailbox address was recorded signed in with that Gmail address. */}
        <GmailConnection mailbox={hasGmail ? (user.googleEmail ?? user.email) : null} lead={!connected} />
      </section>

      {microsoftEnabled() && (
        <section className="panel" aria-label="Outlook">
          <OutlookConnection mailbox={hasOutlook ? (user.microsoftEmail ?? "your mailbox") : null} />
        </section>
      )}

      {forwardTo && (
        <section className="panel" aria-label="Forwarding address">
          <ForwardingAddress address={forwardTo} />
        </section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <span className="flex flex-wrap gap-4">
          <Link href="/scan-log" className="link">
            Scan log: every email we&apos;ve read
          </Link>
          <Link href="/privacy" className="link">
            Privacy policy
          </Link>
        </span>
        <form action="/api/auth/logout" method="post" className="flex items-center gap-3">
          <span className="text-muted">{user.email}</span>
          <button className="btn btn-ghost btn-small">Sign out</button>
        </form>
      </div>
    </main>
  );
}
