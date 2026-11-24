import "server-only";
import { cache } from "react";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { todosFor, visibleBookingsOnce, type BookingView, type Todo, type TodoKind } from "./queries";

/** Where on the gig's page each kind of to-do is dealt with, and what its button says. */
const WHERE: Record<TodoKind, { anchor: string; label: string }> = {
  review: { anchor: "details", label: "Check" },
  assign: { anchor: "who", label: "Assign" },
  confirm: { anchor: "who", label: "Open" },
  sell: { anchor: "sell", label: "Sell" },
  unpaid: { anchor: "plan", label: "Settle" },
  journey: { anchor: "there", label: "Open" },
  postponed: { anchor: "details", label: "Check" },
};

export type Chore = { key: string; text: string; tone: "act" | "info"; href: string; label: string };
/** Money one person still owes the user for this gig, settled in place with one button. */
export type Debt = { personName: string; amountPence: number; entryIds: string[] };
export type GigChores = { v: BookingView; chores: Chore[]; debts: Debt[] };

/** What each person still owes the booking's owner, one line per person however many tickets they hold. */
export function debtsFor(v: BookingView): Debt[] {
  if (!v.isOwner) return [];
  const byPerson = new Map<string, Debt>();
  for (const t of v.tickets) {
    if (!t.ledger || t.ledger.paidAt || !t.allocation) continue;
    const d = byPerson.get(t.allocation.personId) ?? { personName: t.allocation.personName, amountPence: 0, entryIds: [] };
    d.amountPence += t.ledger.amountPence;
    d.entryIds.push(t.ledger.id);
    byPerson.set(t.allocation.personId, d);
  }
  return [...byPerson.values()];
}

/**
 * To-dos grouped by gig, soonest first. Each person's debt gets its own line, so the
 * summary "N unpaid before the night" is dropped wherever those lines say the same thing.
 */
export function groupByGig(views: BookingView[], todos: Todo[]): GigChores[] {
  return views
    .filter((v) => v.stage !== "done" && v.booking.status !== "cancelled")
    .map((v) => {
      const debts = debtsFor(v);
      const chores = todos
        .filter((t) => t.bookingId === v.booking.id && !(t.kind === "unpaid" && debts.length))
        .map((t) => ({
          key: t.kind,
          text: t.text,
          tone: t.tone,
          href: `/bookings/${v.booking.id}#${WHERE[t.kind].anchor}`,
          label: WHERE[t.kind].label,
        }));
      return { v, chores, debts };
    })
    .filter((g) => g.chores.length || g.debts.length);
}

/** Emails the scan read but couldn't turn into a gig, newest first. */
export async function unplacedEmails(userId: string) {
  const db = await getDb();
  return db
    .select()
    .from(schema.processedMessages)
    .where(
      and(eq(schema.processedMessages.userId, userId), inArray(schema.processedMessages.outcome, ["unreadable", "unmatched", "error"])),
    )
    .orderBy(desc(schema.processedMessages.processedAt))
    .limit(20);
}

/**
 * Everything the To do page shows, and the count for the tab's badge. The badge counts what
 * needs the user (emails to place and "act" to-dos), not reminders or money owed on far-off gigs.
 */
export const todoFor = cache(async (userId: string) => {
  const views = (await visibleBookingsOnce(userId)).filter((v) => v.stage !== "done");
  const todos = todosFor(views);
  const unplaced = await unplacedEmails(userId);
  return {
    todos,
    unplaced,
    gigs: groupByGig(views, todos),
    count: unplaced.length + todos.filter((t) => t.tone === "act").length,
  };
});
