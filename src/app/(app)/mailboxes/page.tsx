import Link from "next/link";
import { requireUser } from "@/lib/session";
import { mailboxStatus } from "@/lib/mailboxes";
import { forwardingAddress } from "@/lib/inbound";
import { microsoftEnabled } from "@/lib/microsoft";
import { ScanButton } from "@/components/scan-button";
import { GmailConnection } from "@/components/gmail-connection";
import { OutlookConnection } from "@/components/outlook-connection";
import { ForwardingAddress } from "@/components/forwarding-address";

const NOTICES: Record<string, { ok: boolean; text: string }> = {
  "connected=gmail": { ok: true, text: "Gmail connected. Press the button to find your tickets there." },
  "error=gmail_denied": { ok: false, text: "You cancelled connecting Gmail." },
  "error=gmail_scope": { ok: false, text: "Ticket Bastard needs read access to Gmail to find your tickets. Tick the Gmail box when Google asks." },
  "error=gmail_failed": { ok: false, text: "Connecting Gmail didn't work. Try again." },
  "error=gmail_off": { ok: false, text: "Connecting Gmail isn't set up on this server." },
  "connected=outlook": { ok: true, text: "Outlook connected. Press the button to find your tickets there." },
  "error=outlook_denied": { ok: false, text: "You cancelled connecting Outlook." },
  "error=outlook_scope": { ok: false, text: "Ticket Bastard needs read access to your mail to find tickets. Allow it when Microsoft asks." },
  "error=outlook_failed": { ok: false, text: "Connecting Outlook didn't work. Try again." },
  "error=outlook_off": { ok: false, text: "Connecting Outlook isn't switched on yet." },
  "error=state": { ok: false, text: "That took too long. Try connecting your mailbox again." },
};

/** Where the app looks for tickets: connect, check and disconnect mailboxes, and the forwarding address. */
export default async function Mailboxes({ searchParams }: PageProps<"/mailboxes">) {
  const user = await requireUser();
  const params = await searchParams;
  const notice = Object.entries(params)
    .map(([k, v]) => NOTICES[`${k}=${typeof v === "string" ? v : ""}`])
    .find(Boolean);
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
        <Link href="/scan-log" className="link">
          Scan log: every email we&apos;ve read
        </Link>
        <form action="/api/auth/logout" method="post" className="flex items-center gap-3">
          <span className="text-muted">{user.email}</span>
          <button className="btn btn-ghost btn-small">Sign out</button>
        </form>
      </div>
    </main>
  );
}
