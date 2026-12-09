/**
 * The gig page's model and its answer. The page exists to answer one question: who's going, and am I sorted?
 * `gigAnswer` writes that answer as a sentence or two and picks the one thing to do about it, if there is one.
 *
 * Pure and safe to import on the client: the page applies changes to this model at once, before the server replies.
 */

export type GigTicket = {
  id: string;
  /** A seat or ticket name from the seller, when there is one. */
  label: string | null;
  status: "held" | "spare" | "listed" | "sold";
  holder: { personId: string; name: string; isMe: boolean; isBuyer: boolean } | null;
  going: "going" | "undecided" | "not_going" | null;
  ledger: { id: string; amountPence: number; paid: boolean } | null;
};

export type GigModel = {
  bookingId: string;
  eventId: string;
  title: string;
  /** "In 12 days", "Tonight", "Last night". */
  when: string;
  weekday: string;
  day: string;
  month: string;
  doors: string | null;
  venue: { name: string; city: string | null; address: string | null } | null;
  flyer: string;
  stage: "before" | "tonight" | "after";
  /** The viewer bought these (or was sent them): they can change who has what. */
  mine: boolean;
  /** First name of whoever bought them, for a friend looking at someone else's gig. */
  buyer: string;
  /** Set when the tickets were sent to the viewer by someone else, who may be owed for them. */
  sender: string | null;
  owedToSenderPence: number;
  state: "confirmed" | "postponed" | "cancelled" | "refunded";
  stateNote: string | null;
  /** Things the email didn't make clear, in words: "the date", "the price". Empty when we were sure. */
  unsure: string[];
  /** What one ticket costs its holder. Null when we don't know: never shown as £0.00. */
  pricePence: number | null;
  totalPence: number | null;
  /** Who sold them. Null when we don't know: never shown as "Other". */
  provider: string | null;
  orderRef: string | null;
  manageUrl: string | null;
  emailUrl: string | null;
  files: { id: string; name: string }[];
  /** The viewer is in the buyer's circle, so can take a spare. */
  canClaim: boolean;
  /** The viewer has Google Calendar connected, so invites can actually be sent. */
  canCalendar: boolean;
  calendarSent: boolean;
  /** Counts towards the public gig page: the gig only, never who booked it. */
  shared: boolean;
  /** The buyer let their whole circle see this booking. Off by default: otherwise only the buyer and ticket holders see it. */
  sharedWithCircle: boolean;
  weather: string | null;
  tickets: GigTicket[];
};

export type GigAction =
  | { kind: "give"; label: string; ticketId: string }
  | { kind: "claim"; label: string; ticketId: string }
  | { kind: "imIn"; label: string; ticketId: string }
  | { kind: "pay"; label: string; entryIds: string[]; who: string }
  | { kind: "calendar"; label: string }
  | { kind: "fix"; label: string }
  | { kind: "tickets"; label: string }
  | { kind: "link"; label: string; href: string };

export type GigAnswer = { say: string; tone?: "warn"; action?: GigAction };

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const count = (n: number) => WORDS[n] ?? String(n);

export const firstName = (name: string) => name.trim().split(/\s+/)[0];
export const listOf = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? ""));
export const pounds = (pence: number) => `£${(pence / 100).toFixed(2)}`;

/** A ticket nobody is using: not given to anyone, or given to someone who can't go. One word for it everywhere. */
export const isSpare = (t: GigTicket) => t.status !== "sold" && (!t.holder || t.going === "not_going");
const unpaid = (t: GigTicket) => t.status !== "sold" && t.ledger !== null && !t.ledger.paid;
const total = (ts: GigTicket[]) => ts.reduce((n, t) => n + (t.ledger?.amountPence ?? 0), 0);
/** "Doors 19:00" reads like a timetable; "Doors at 7" is how you'd say it. */
export const doorsWords = (doors: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(doors);
  if (!m) return doors;
  const h = Number(m[1]) % 12 || 12;
  return m[2] === "00" ? String(h) : `${h}.${m[2]}`;
};

export function gigAnswer(g: GigModel): GigAnswer {
  const live = g.tickets.filter((t) => t.status !== "sold");
  const going = live.filter((t) => t.holder && t.going === "going");
  const maybes = live.filter((t) => t.holder && t.going === "undecided");
  const spares = live.filter(isSpare);
  const seller = g.provider ?? "the seller";

  // The gig itself has changed. Nothing else matters until that's dealt with.
  if (g.state !== "confirmed") {
    const head = g.state === "postponed" ? "Postponed." : g.state === "cancelled" ? "Cancelled." : "Refunded.";
    const say = `${head} ${g.stateNote ?? (g.state === "postponed" ? "No new date yet." : "")}`.trim();
    return { tone: "warn", say, action: g.manageUrl ? { kind: "link", label: `See what ${seller} says`, href: g.manageUrl } : undefined };
  }
  if (g.mine && g.unsure.length) {
    return { tone: "warn", say: `We weren't sure about ${listOf(g.unsure)}.`, action: { kind: "fix", label: "Check the details" } };
  }

  // Someone else's gig: am I in, and what do I owe?
  if (!g.mine) {
    const mine = live.filter((t) => t.holder?.isMe);
    if (!mine.length) {
      const free = live.find((t) => t.status === "spare" && !t.holder);
      if (free && g.canClaim) {
        const price = g.pricePence ? ` for ${pounds(g.pricePence)}` : "";
        return { say: `${g.buyer} has a spare ticket.`, action: { kind: "claim", label: `I'll take it${price}`, ticketId: free.id } };
      }
      const names = going.map((t) => firstName(t.holder!.name));
      return { say: names.length ? `${listOf(names)} ${names.length > 1 ? "are" : "is"} going.` : "" };
    }
    const asked = mine.find((t) => t.going === "undecided");
    if (asked) return { say: `${g.buyer} got you a ticket. Are you in?`, action: { kind: "imIn", label: "I'm in", ticketId: asked.id } };
    if (mine.every((t) => t.going === "not_going")) return { say: `You've told ${g.buyer} you can't go.` };
    const owe = mine.filter(unpaid);
    if (owe.length) {
      return {
        say: `You're in. You owe ${g.buyer} ${pounds(total(owe))}.`,
        action: { kind: "pay", label: `I've paid ${g.buyer}`, entryIds: owe.map((t) => t.ledger!.id), who: g.buyer },
      };
    }
    return { say: "You're in, and all square." };
  }

  const debts = live.filter((t) => unpaid(t) && !t.holder?.isMe);
  const debtors = [...new Set(debts.map((t) => firstName(t.holder?.name ?? "Someone")))];
  const owed = debts.length ? `${listOf(debtors)} ${debtors.length > 1 ? "owe" : "owes"} you ${pounds(total(debts))}.` : "";

  if (g.stage === "tonight") {
    const say = [g.doors ? `Doors at ${doorsWords(g.doors)}.` : "It's tonight.", g.weather ? `${g.weather}.` : ""].filter(Boolean).join(" ");
    if (g.files.length === 1) return { say, action: { kind: "link", label: "Open your tickets", href: `/api/files/${g.files[0].id}` } };
    if (g.files.length > 1) return { say, action: { kind: "tickets", label: "Open your tickets" } };
    return { say, action: g.manageUrl && g.provider ? { kind: "link", label: `Open ${g.provider}`, href: g.manageUrl } : undefined };
  }

  if (g.stage === "after") {
    if (debts.length) {
      return {
        tone: "warn",
        say: owed.replace(/ (owes?) you /, " still $1 you "),
        action: { kind: "pay", label: debtors.length > 1 ? "Mark them all as paid" : `Mark ${debtors[0]} as paid`, entryIds: debts.map((t) => t.ledger!.id), who: listOf(debtors) },
      };
    }
    return { say: live.length > 1 ? "All square." : "" };
  }

  if (spares.length) {
    const dropped = spares.length === 1 ? spares[0].holder : null;
    const head = dropped
      ? `${dropped.isMe ? "You" : firstName(dropped.name)} can't go, so one ticket's spare.`
      : `${count(spares.length)} ticket${spares.length > 1 ? "s are" : "'s"} spare.`;
    const label = dropped && !dropped.isMe ? `Give ${firstName(dropped.name)}'s ticket to someone` : spares.length > 1 ? "Give one to someone" : "Give it to someone";
    return { say: `${head} ${owed}`.trim(), action: { kind: "give", label, ticketId: spares[0].id } };
  }

  if (g.sender) {
    const n = live.length;
    return { say: `${g.sender} sent you ${n === 1 ? "this one" : "these"}.${g.owedToSenderPence ? ` You owe them ${pounds(g.owedToSenderPence)}.` : ""}` };
  }

  const others = going.some((t) => !t.holder!.isMe) || maybes.length > 0;
  let say: string;
  if (!others) say = "Just you for this one.";
  else if (maybes.length) {
    const who = listOf(maybes.map((t) => (t.holder!.isMe ? "you" : firstName(t.holder!.name))));
    say = `${count(going.length)} of you ${going.length === 1 ? "is" : "are"} in. ${who.charAt(0).toUpperCase() + who.slice(1)} ${maybes.length > 1 || maybes[0].holder!.isMe ? "are" : "is"} ${maybes.length > 1 ? "maybes" : "a maybe"}.`;
  } else {
    const all = going.length === 2 ? "Both" : `All ${count(going.length).toLowerCase()}`;
    say = owed ? `${all} of you are in. ${owed}` : `${all} of you are in, and all square.`;
  }
  if (g.calendarSent || !g.canCalendar) return { say };
  return { say, action: { kind: "calendar", label: others ? "Send calendar invites" : "Add it to my calendar" } };
}

/** What sits under a person's name: whether they're going, and where the money stands. Amber is for the page to add, once it's due. */
export function ticketLine(g: GigModel, t: GigTicket): { text: string; money?: "owes" | "paid" } {
  const seat = t.label ? `${t.label} · ` : "";
  if (t.status === "sold") return { text: `${seat}Sold on` };
  if (!t.holder) {
    if (t.status === "listed") return { text: `${seat}Listed for resale` };
    if (t.status === "spare") return { text: `${seat}${g.mine ? "Your circle can take it" : "Spare"}${g.pricePence ? ` for ${pounds(g.pricePence)}` : ""}` };
    return { text: `${seat}${g.stage === "after" ? "Nobody used it" : "Nobody has it yet"}` };
  }
  const state = t.going === "going" ? "Going" : t.going === "not_going" ? "Can't go" : "Maybe";
  if (t.going === "not_going") return { text: `${seat}${state}` };
  if (t.ledger?.paid) return { text: `${seat}${state} · Paid`, money: "paid" };
  if (t.ledger) return { text: `${seat}${state} · Owes ${t.holder.isMe && !g.mine ? `${g.buyer} ` : ""}${pounds(t.ledger.amountPence)}`, money: "owes" };
  if (t.holder.isBuyer && !g.sender) return { text: `${seat}${state} · Bought the tickets` };
  return { text: `${seat}${state}` };
}

/** "19:00" as it would be printed on a ticket: "7pm", "7.30pm". Anything that isn't a clock time is left alone. */
export const doorsClock = (doors: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(doors);
  if (!m) return doors;
  const h = Number(m[1]);
  return `${h % 12 || 12}${m[2] === "00" ? "" : `.${m[2]}`}${h < 12 ? "am" : "pm"}`;
};
