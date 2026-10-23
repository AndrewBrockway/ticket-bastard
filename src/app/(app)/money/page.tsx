import Link from "next/link";
import { requireUser } from "@/lib/session";
import { balancesFor, type Balance } from "@/lib/ledger";
import { formatEventDate, formatPence } from "@/lib/text";
import { ActionForm, Submit } from "@/components/action-form";
import { settle } from "@/app/actions";

export default async function MoneyPage() {
  const user = await requireUser();
  const balances = await balancesFor(user.id);
  const owedToMe = balances.filter((b) => b.netPence > 0).reduce((n, b) => n + b.netPence, 0);
  const iOwe = balances.filter((b) => b.netPence < 0).reduce((n, b) => n - b.netPence, 0);

  // A household settles as one: John can clear Gemma's share in the same payment.
  const groups = new Map<string, { name: string; members: Balance[] }>();
  for (const b of balances) {
    const key = b.party.householdName ? `h:${b.party.householdName}` : b.party.key;
    const g = groups.get(key) ?? { name: b.party.householdName ?? b.party.name, members: [] };
    g.members.push(b);
    groups.set(key, g);
  }

  return (
    <main className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-4xl font-extrabold">Money</h1>
        <p className="text-lg">
          <span className="font-semibold text-ok">{formatPence(owedToMe)}</span> owed to you.{" "}
          <span className="font-semibold text-pink">{formatPence(iOwe)}</span> you owe.
        </p>
      </div>

      {balances.length === 0 && (
        <div className="panel">
          <p className="text-lg font-semibold">Nothing to settle.</p>
          <p className="mt-1 text-muted">Assign a ticket to someone and what they owe shows up here.</p>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {[...groups.entries()].map(([key, g]) => {
          const net = g.members.reduce((n, b) => n + b.netPence, 0);
          const entries = g.members.flatMap((b) => b.entries.map((e) => ({ ...e, who: b.party.name })));
          const open = entries.filter((e) => !e.paidAt);
          const firstName = g.members.length > 1 ? g.name : g.name.split(" ")[0];
          return (
            <section key={key} className="panel" aria-labelledby={`g-${key}`}>
              <div className="flex items-baseline justify-between gap-3">
                <h2 id={`g-${key}`} className="text-2xl font-extrabold">
                  {g.name}
                </h2>
                <p className={`font-semibold ${net > 0 ? "text-ok" : net < 0 ? "text-pink" : "text-muted"}`}>
                  {net > 0 ? `Owe you ${formatPence(net)}` : net < 0 ? `You owe ${formatPence(-net)}` : "Square"}
                </p>
              </div>
              {g.members.length > 1 && (
                <p className="text-sm text-muted">
                  {g.members.map((m) => `${m.party.name} ${m.netPence >= 0 ? formatPence(m.netPence) : `-${formatPence(-m.netPence)}`}`).join(", ")}
                </p>
              )}
              <ul className="mt-3 divide-y divide-line text-sm">
                {entries
                  .sort((x, y) => y.eventDate.localeCompare(x.eventDate))
                  .map((e) => (
                    <li key={e.id} className={`flex items-center justify-between gap-3 py-2 ${e.paidAt ? "text-muted" : ""}`}>
                      <Link href={`/bookings/${e.bookingId}`} className="min-w-0 hover:underline">
                        <span className="block truncate font-semibold">{e.eventTitle}</span>
                        <span className="text-muted">
                          {formatEventDate(e.eventDate)}
                          {g.members.length > 1 ? `. ${e.who}` : ""}
                          {e.note ? `. ${e.note}` : ""}
                        </span>
                      </Link>
                      <span className="shrink-0 text-right">
                        {e.direction === "owed_to_me" ? "+" : "-"}
                        {formatPence(e.amountPence)}
                        {e.paidAt && <span className="block text-xs">paid</span>}
                      </span>
                    </li>
                  ))}
              </ul>
              {open.length > 0 && (
                <ActionForm action={settle} className="mt-3">
                  <input type="hidden" name="entryIds" value={open.map((e) => e.id).join(",")} />
                  <Submit className="btn btn-primary btn-small" pendingText="Settling...">
                    Settle up with {firstName}
                  </Submit>
                </ActionForm>
              )}
            </section>
          );
        })}
      </div>
    </main>
  );
}
