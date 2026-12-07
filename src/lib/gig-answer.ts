/**
 * The public gig page's one sentence: who's going, and how do I get in? Pure, so every state can be tested.
 * UK English, first names only, and nothing a signed-out visitor shouldn't see.
 */

export type GigAnswerInput = {
  signedIn: boolean;
  past: boolean;
  status: "scheduled" | "cancelled" | "postponed";
  soldOut: boolean;
  /** Already formatted, e.g. "Wed 16 Dec". */
  movedFrom: string | null;
  unconfirmed: boolean;
  /** The user holds a ticket in a booking they can see. */
  holding: boolean;
  /** The user holds a ticket marked going, or pressed "I'm going" / "I was there". */
  you: boolean;
  /** Friends' first names, the user excluded. Empty when signed out. */
  names: string[];
  /** Fans who pressed "I'm going" or "I was there", the user included. */
  count: number;
  /** Whose listings it came from, for "Not confirmed". */
  source: string | null;
};

export type Part = { text: string; tone?: "ok" | "warn" };
export type GigAnswer = { say: Part[] | null; note: string | null; count: string | null };

const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);

export function gigAnswer(a: GigAnswerInput): GigAnswer {
  const names = a.signedIn ? a.names : [];
  const plural = names.length > 1;
  const count = a.count > 0 ? `${a.count} ${a.count === 1 ? "person says they" : "people say they"}${a.past ? " were there" : "'re going"}.` : null;

  if (a.status === "cancelled") {
    return { say: [{ text: "Cancelled." }, ...(a.holding ? [{ text: " You had tickets.", tone: "warn" as const }] : [])], note: null, count: null };
  }

  if (a.past) {
    const parts: Part[] = [];
    if (a.you) parts.push({ text: "You were there", tone: "ok" });
    if (names.length) parts.push({ text: `${parts.length ? ", and " : ""}${list(names)} ${plural ? "were" : "was"} there` });
    return { say: parts.length ? [...parts, { text: "." }] : a.signedIn ? [{ text: "Were you there?" }] : null, note: null, count };
  }

  const friends = names.length ? `${list(names)} ${plural ? "are" : "is"} going.` : null;
  const lead = (text: string): Part[] => [{ text }, ...(friends ? [{ text: ` ${friends}` }] : [])];

  if (a.holding) return { say: [{ text: "You're going", tone: "ok" }, { text: names.length ? `, with ${list(names)}.` : "." }], note: null, count };
  if (a.status === "postponed") return { say: lead("Postponed."), note: null, count };
  if (a.unconfirmed) {
    return {
      say: lead("Not confirmed."),
      note: a.source ? `It's no longer on ${a.source}'s listings. Check with the venue before you go.` : "Check with the venue before you go.",
      count,
    };
  }
  if (a.movedFrom) return { say: lead(`Moved from ${a.movedFrom}.`), note: null, count };
  if (a.soldOut) return { say: lead("Sold out."), note: null, count };
  if (!a.signedIn) return { say: null, note: null, count };
  if (a.you) return { say: [{ text: "You're going", tone: "ok" }, { text: names.length ? `, with ${list(names)}.` : "." }], note: null, count };
  return { say: [{ text: friends ? `${friends} You haven't got a ticket.` : "Nobody you know has a ticket yet." }], note: null, count };
}

/** "today", "yesterday", "3 days ago": when a venue's listings were last read, in London. */
export function readWhen(at: Date, now = new Date()): string {
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(d);
  const days = Math.round((Date.parse(day(now)) - Date.parse(day(at))) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}
