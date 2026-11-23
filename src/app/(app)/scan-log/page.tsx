import Link from "next/link";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireUser } from "@/lib/session";
import { ActionForm, Submit } from "@/components/action-form";
import { reReadEmail } from "@/app/actions";
import { myBookingOptions } from "@/lib/queries";
import { UnplacedActions } from "@/components/unplaced-actions";

const GROUPS = {
  all: { label: "All", outcomes: null },
  found: { label: "Bookings and updates", outcomes: ["booking", "transfer", "resale", "change", "duplicate", "attached", "manual"] },
  ignored: { label: "Ignored", outcomes: ["ignored", "dismissed"] },
  problems: { label: "Couldn't place", outcomes: ["unmatched", "unreadable", "error"] },
} as const;

const BADGE: Record<string, { text: string; cls: string }> = {
  booking: { text: "New booking", cls: "bg-ok-soft text-ok" },
  transfer: { text: "Sent to you", cls: "bg-ok-soft text-ok" },
  resale: { text: "Resale", cls: "bg-cobalt-soft text-cobalt" },
  change: { text: "Event change", cls: "bg-cobalt-soft text-cobalt" },
  duplicate: { text: "Already had it", cls: "bg-concrete text-muted" },
  ignored: { text: "Ignored", cls: "bg-concrete text-muted" },
  unmatched: { text: "No matching booking", cls: "bg-warn-soft text-warn" },
  unreadable: { text: "No date found", cls: "bg-warn-soft text-warn" },
  error: { text: "Failed", cls: "bg-pink-soft text-pink" },
  attached: { text: "Attached by you", cls: "bg-ok-soft text-ok" },
  manual: { text: "Gig added by you", cls: "bg-ok-soft text-ok" },
  dismissed: { text: "Dismissed", cls: "bg-concrete text-muted" },
};

const FIXABLE = new Set(["unmatched", "unreadable", "error"]);

export default async function ScanLogPage({ searchParams }: PageProps<"/scan-log">) {
  const user = await requireUser();
  const { show } = await searchParams;
  const key = (typeof show === "string" && show in GROUPS ? show : "all") as keyof typeof GROUPS;
  const group = GROUPS[key];

  const db = await getDb();
  const where = group.outcomes
    ? and(eq(schema.processedMessages.userId, user.id), inArray(schema.processedMessages.outcome, [...group.outcomes]))
    : eq(schema.processedMessages.userId, user.id);
  const rows = await db
    .select()
    .from(schema.processedMessages)
    .where(where)
    .orderBy(desc(schema.processedMessages.processedAt))
    .limit(400);
  const options = rows.some((r) => FIXABLE.has(r.outcome)) ? await myBookingOptions(user.id) : [];

  return (
    <main className="space-y-6">
      <div>
        <h1 className="text-4xl font-extrabold">Scan log</h1>
        <p className="mt-2 max-w-2xl text-muted">
          Every email the app has read and what it decided. If a gig is missing, find its email here and press{" "}
          <span className="font-semibold text-ink">Read again</span>. If it isn&apos;t listed at all, Gmail search didn&apos;t pick it up:
          tell us the sender so it can be added.
        </p>
      </div>

      <nav aria-label="Filter" className="flex flex-wrap gap-2">
        {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((k) => (
          <Link
            key={k}
            href={k === "all" ? "/scan-log" : `/scan-log?show=${k}`}
            aria-current={k === key ? "page" : undefined}
            className={`rounded-full px-3 py-1 text-sm font-semibold ${k === key ? "bg-ink text-concrete" : "bg-paper text-muted hover:text-ink"}`}
          >
            {GROUPS[k].label}
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <div className="panel">
          <p className="font-semibold">Nothing here yet.</p>
          <p className="mt-1 text-muted">Run a scan from the Gigs page.</p>
        </div>
      ) : (
        <ul className="divide-y divide-line rounded-[14px] bg-paper">
          {rows.map((r) => {
            const b = BADGE[r.outcome] ?? { text: r.outcome, cls: "bg-concrete text-muted" };
            return (
              <li key={r.messageId} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3">
                <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${b.cls}`}>{b.text}</span>
                <div className="min-w-0 flex-1">
                  {r.messageId.startsWith("in_") ? (
                    <p className="truncate font-semibold" title="Forwarded to your Ticket Bastard address">
                      {r.subject || "(no subject)"}
                    </p>
                  ) : (
                    <a
                      className="block truncate font-semibold hover:underline"
                      href={`https://mail.google.com/mail/u/0/#all/${r.messageId}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {r.subject || "(no subject)"}
                    </a>
                  )}
                  {r.detail && <p className="text-sm text-muted">{r.detail}</p>}
                  <p className="text-xs text-muted">
                    Read {r.processedAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}
                  </p>
                  {FIXABLE.has(r.outcome) && <UnplacedActions messageId={r.messageId} bookings={options} />}
                </div>
                <ActionForm action={reReadEmail} className="shrink-0 sm:max-w-xs sm:text-right">
                  <input type="hidden" name="messageId" value={r.messageId} />
                  <Submit className="btn btn-ghost btn-small" pendingText="Reading...">
                    Read again
                  </Submit>
                </ActionForm>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
