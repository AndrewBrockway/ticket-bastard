import type { ReactNode } from "react";

export type Provider = "gmail" | "microsoft" | "icloud" | "yahoo" | "other";

/** Our own marks, not the providers' logos: Apple doesn't allow its logos in other apps, and one style reads better than a mix. */
const MARKS: Record<Provider, string> = { gmail: "G", microsoft: "O", icloud: "i", yahoo: "Y", other: "@" };

/** Which provider's row to open first, guessed from the domain of the sign-in address. */
export function providerFor(email: string): Provider {
  const domain = email.slice(email.lastIndexOf("@") + 1).toLowerCase();
  if (domain === "gmail.com" || domain === "googlemail.com") return "gmail";
  if (/^(outlook|hotmail|live|msn)\.[a-z.]+$/.test(domain)) return "microsoft";
  if (domain === "icloud.com" || domain === "me.com" || domain === "mac.com") return "icloud";
  if (/^(yahoo|ymail|rocketmail)\.[a-z.]+$/.test(domain)) return "yahoo";
  return "other";
}

/** One mail provider as a row that opens in place. */
export function MailboxRow({
  provider,
  title,
  detail,
  connected = false,
  open = false,
  children,
}: {
  provider: Provider;
  title: string;
  detail: ReactNode;
  connected?: boolean;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="mailbox-row rounded-[14px] bg-paper" open={open}>
      <summary className="flex min-h-17 cursor-pointer list-none items-center gap-3.5 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden
          className="grid size-10 flex-none place-items-center rounded-[10px] bg-concrete font-display text-xl shadow-[inset_0_0_0_1.5px_var(--color-line)]"
        >
          {MARKS[provider]}
        </span>
        <span className="min-w-0">
          <strong className="block leading-tight">{title}</strong>
          <span className="block truncate text-sm text-muted">{detail}</span>
        </span>
        {connected && (
          <span className="ml-auto whitespace-nowrap rounded-full bg-ok-soft px-2 py-0.5 text-xs font-extrabold text-ok">Connected</span>
        )}
        <span aria-hidden className={`mailbox-row-go text-xl text-muted ${connected ? "ml-1" : "ml-auto"}`}>
          ›
        </span>
      </summary>
      <div className="px-4 pb-4">{children}</div>
    </details>
  );
}

const Path = ({ children }: { children: ReactNode }) => <span className="font-bold">{children}</span>;

/** How to forward from each provider, checked against how each one works today. */
export function ForwardSteps({ provider, from }: { provider: Provider; from: string }) {
  const steps: Record<Provider, ReactNode[]> = {
    icloud: [
      <>
        Forward one now: open a ticket email, tap the reply arrow, then <Path>Forward</Path>, and paste your address.
      </>,
      <>
        Or make it automatic: on icloud.com open <Path>Mail › Settings › Rules</Path>.
      </>,
      <>Add a rule: if a message is from a ticket site such as dice.fm, forward it to your address. One rule per ticket site.</>,
    ],
    microsoft: [
      <>
        First, check who your emails come from: <Path>Settings › Mail › Sync email</Path>, and set the default From address to{" "}
        <strong className="break-words">{from}</strong>.
      </>,
      <>
        Forward one now: open a ticket email, choose <Path>Forward</Path> and paste your address.
      </>,
      <>
        Or make it automatic: <Path>Settings › Mail › Rules › Add new rule</Path>. If it&apos;s from a ticket site, forward it to your
        address.
      </>,
    ],
    yahoo: [
      <>
        Open a ticket email and tap <Path>Forward</Path>.
      </>,
      <>Paste your address and send.</>,
    ],
    other: [
      <>
        Open a ticket email and choose <Path>Forward</Path>.
      </>,
      <>Paste your address and send. It turns up as a gig within a minute.</>,
      <>If your mail app has rules, forward emails from ticket sites automatically.</>,
    ],
    gmail: [],
  };
  return (
    <>
      <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm marker:font-extrabold marker:text-pink">
        {steps[provider].map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ol>
      {provider === "yahoo" && (
        <p className="mt-3 text-sm text-muted">Yahoo only forwards automatically on its paid plans, so free accounts forward one email at a time.</p>
      )}
    </>
  );
}
