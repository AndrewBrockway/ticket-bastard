import Link from "next/link";
import { requireUser } from "@/lib/session";
import { deletionImpact, GRACE_DAYS } from "@/lib/account-deletion";
import { formatPence } from "@/lib/text";
import { deleteMyAccount } from "@/app/actions";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The one confirmation screen before an account is deleted: what goes, what friends keep, and what is still unsettled. */
export default async function DeleteAccount({ searchParams }: PageProps<"/account/delete">) {
  const user = await requireUser();
  const { error } = await searchParams;
  const impact = await deletionImpact(user.id);
  const owedToMe = impact.balances.filter((b) => b.netPence > 0);
  const iOwe = impact.balances.filter((b) => b.netPence < 0);

  return (
    <main className="mx-auto max-w-2xl space-y-6">
      <div>
        <Link href="/account" className="link text-sm">
          Back to account
        </Link>
        <h1 className="mt-2 text-5xl sm:text-6xl">Delete your account?</h1>
        <p className="mt-3 text-muted">
          We sign you out everywhere and disconnect your mailboxes straight away, then delete everything after {GRACE_DAYS} days. Sign in before
          then to change your mind.
        </p>
      </div>

      <section aria-labelledby="goes" className="panel">
        <h2 id="goes" className="text-2xl">
          What goes
        </h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5">
          <li>Your bookings, tickets and gig history.</li>
          <li>
            Your mailbox connections and your forwarding address{impact.mailboxes > 0 && ` (${plural(impact.mailboxes, "mailbox", "mailboxes")} connected now)`}
            .
          </li>
          <li>Your &ldquo;I was there&rdquo; marks, and any venue or artist page you manage.</li>
          <li>Your list of people, and the guests in it who don&apos;t have their own account.</li>
          <li>Your sign-in on every device.</li>
        </ul>
        <p className="mt-3 text-sm text-muted">
          Mailboxes and &ldquo;I was there&rdquo; marks go today, and don&apos;t come back if you change your mind. Gigs we added to your Google
          Calendar stay in your calendar.
        </p>
      </section>

      <section aria-labelledby="stays" className="panel">
        <h2 id="stays" className="text-2xl">
          What your friends keep
        </h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5">
          {impact.ticketsHeld > 0 ? (
            <li>
              {plural(impact.friendsHolding, "friend")} {impact.friendsHolding === 1 ? "holds" : "hold"} {plural(impact.ticketsHeld, "ticket")} in
              your bookings. They keep them, with what they owed or paid you, as tickets you sent them.
            </li>
          ) : (
            <li>Nobody else holds tickets in your bookings.</li>
          )}
          <li>Their own bookings, including any tickets you hold in them. You stay in their list as a name, without your email address.</li>
          {impact.circles.map((c) => (
            <li key={c.name}>{c.heir ? `${c.name} passes to ${c.heir}.` : `${c.name} has no other members, so it goes with you.`}</li>
          ))}
        </ul>
        {impact.ticketsHeld > 0 && (
          <p className="mt-3 text-sm text-muted">
            Ticket files that live in your email stop opening for them today. Send friends their tickets before you delete.
          </p>
        )}
      </section>

      {(owedToMe.length > 0 || iOwe.length > 0) && (
        <section aria-labelledby="money" className="rounded-xl bg-warn-soft px-4 py-3 text-warn">
          <p id="money" className="font-bold">
            Not settled yet
          </p>
          <ul className="mt-1 space-y-0.5">
            {owedToMe.map((b) => (
              <li key={`o-${b.name}`}>
                {b.name} owes you {formatPence(b.netPence)}.
              </li>
            ))}
            {iOwe.map((b) => (
              <li key={`i-${b.name}`}>
                You owe {b.name} {formatPence(-b.netPence)}.
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm">
            What a friend owes for a ticket they hold carries over to them, and so does anything on their own bookings. Everything else
            you&apos;ve noted here, such as what you owe for tickets someone sent you, is deleted with your account.
          </p>
          <p className="mt-2">
            <Link href="/money" className="underline underline-offset-2">
              Settle up first
            </Link>
          </p>
        </section>
      )}

      <form action={deleteMyAccount} className="panel">
        {error !== undefined && (
          <p role="alert" className="mb-4 rounded-xl bg-warn-soft px-4 py-3 text-warn">
            That isn&apos;t the email address on this account. Nothing has been deleted.
          </p>
        )}
        <label>
          <span className="block text-sm text-muted">
            Type <span className="wrap-anywhere text-ink">{user.email}</span> to confirm
          </span>
          <input name="email" type="email" required autoComplete="off" autoCapitalize="none" spellCheck={false} className="field mt-1 min-h-12 w-full" />
        </label>
        <div className="mt-4 flex flex-wrap gap-3">
          <button className="btn btn-danger min-h-12 px-6">Delete my account</button>
          <Link href="/account" className="btn btn-ghost min-h-12 px-6">
            Keep my account
          </Link>
        </div>
      </form>
    </main>
  );
}
