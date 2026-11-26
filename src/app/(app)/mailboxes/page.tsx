import Link from "next/link";
import { requireUser } from "@/lib/session";
import { mailboxStatus } from "@/lib/mailboxes";
import { forwardingAddress } from "@/lib/inbound";
import { microsoftEnabled } from "@/lib/microsoft";
import { ScanButton } from "@/components/scan-button";
import { GmailConnection } from "@/components/gmail-connection";
import { OutlookConnection } from "@/components/outlook-connection";
import { ForwardingAddress } from "@/components/forwarding-address";
import { MailboxRow, ForwardSteps, providerFor, type Provider } from "@/components/mailbox-row";
import { mailboxNotice } from "@/lib/mailbox-notices";

const FORWARD = "Forward your tickets to us";

/**
 * Where the app looks for tickets: one row per mail provider, opening in place. Connected mailboxes sit at the top;
 * the rest are under "Add another inbox", with the row that matches the sign-in address open to start with.
 */
export default async function Mailboxes({ searchParams }: PageProps<"/mailboxes">) {
  const user = await requireUser();
  const notice = mailboxNotice(await searchParams);
  const { hasGmail, hasOutlook, connected, sources, lastScan } = mailboxStatus(user);
  const forwardTo = await forwardingAddress(user.id);
  const msConnect = microsoftEnabled();
  const guess = providerFor(user.email);
  // Accounts connected before the mailbox address was recorded signed in with that Gmail address.
  const gmailAddress = user.googleEmail ?? user.email;

  const forwardRow = (provider: Provider, title: string) =>
    forwardTo && (
      <MailboxRow key={provider} provider={provider} title={title} detail={FORWARD} open={guess === provider}>
        <ForwardingAddress address={forwardTo} from={user.email} />
        <ForwardSteps provider={provider} from={user.email} />
      </MailboxRow>
    );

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
            : "Tell us where your ticket emails land and we'll turn them into gigs."}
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

      {connected && (
        <section aria-label="Connected inboxes" className="space-y-2.5">
          {hasGmail && (
            <MailboxRow provider="gmail" title="Gmail" detail={gmailAddress} connected>
              <GmailConnection connected />
            </MailboxRow>
          )}
          {hasOutlook && (
            <MailboxRow provider="microsoft" title="Outlook" detail={user.microsoftEmail ?? "Your mailbox"} connected>
              <OutlookConnection connected />
            </MailboxRow>
          )}
        </section>
      )}

      <section aria-labelledby="add-inbox" className="space-y-2.5">
        <h2 id="add-inbox" className={connected ? "text-2xl" : "sr-only"}>
          {connected ? "Add another inbox" : "Inboxes"}
        </h2>
        {!hasGmail && (
          <MailboxRow provider="gmail" title="Gmail" detail="Connect it and we find your tickets" open={guess === "gmail" || !forwardTo}>
            <GmailConnection connected={false} lead={!connected} />
          </MailboxRow>
        )}
        {!hasOutlook &&
          (msConnect ? (
            <MailboxRow provider="microsoft" title="Outlook, Hotmail or Live" detail="Connect it and we find your tickets" open={guess === "microsoft"}>
              <OutlookConnection connected={false} />
            </MailboxRow>
          ) : (
            forwardRow("microsoft", "Outlook, Hotmail or Live")
          ))}
        {forwardRow("icloud", "iCloud")}
        {forwardRow("yahoo", "Yahoo")}
        {forwardRow("other", "Something else")}
      </section>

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
