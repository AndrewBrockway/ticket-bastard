import { notFound } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireUser } from "@/lib/session";
import { bookingFor, circleMateIds, myPeople } from "@/lib/queries";
import { ensureGeocoded, forecastFor, mapsLinks, resaleRoutes } from "@/lib/place";
import { flyerColour } from "@/lib/text";
import { shareOfOrder } from "@/lib/ledger";
import { VENUE_TBC } from "@/lib/catalogue";
import { PRAISE } from "@/lib/been";
import { firstName, pounds, type GigModel } from "@/lib/gig";
import { GigPage, type GigExtras } from "@/components/gig/gig-page";

/**
 * The gig page. Its question: who's going, and am I sorted?
 * This file gathers what the page needs to know; the answer is worked out in src/lib/gig.ts and drawn by GigPage.
 */

const part = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { ...o, timeZone: "Europe/London" });

/** How far off the gig is, the way you'd say it. */
function whenWords(days: number, iso: string) {
  if (days > 1) return days < 14 ? `In ${days} days` : days < 60 ? `In ${Math.round(days / 7)} weeks` : part(iso, { month: "long", year: "numeric" });
  if (days === 1) return "Tomorrow";
  if (days === 0) return "Tonight";
  if (days === -1) return "Last night";
  return -days < 14 ? `${-days} days ago` : part(iso, { month: "long", year: "numeric" });
}

/** The email reader's field names (src/lib/extract.ts), as a fan would say them. Never our own words. */
const FIELD_WORDS: [RegExp, string][] = [
  [/^(title|artists)$/, "who's playing"],
  [/^venue_/, "the venue"],
  [/^date$/, "the date"],
  [/^(doors|start)_time$/, "the time"],
  [/^quantity$/, "how many tickets"],
  [/_pence$/, "the price"],
  [/^(ticket_type|seats)$/, "the seats"],
  [/^order_ref$/, "the order number"],
  [/^provider$/, "who sold them"],
  [/^transfer_from_name$/, "who sent them"],
];

/** "total_pence,event.date" from the email reader, as words a person would use. Anything unrecognised is "the details". */
function unsureWords(fields: string | null): string[] {
  const words = (fields ?? "")
    .split(",")
    .map((f) => f.trim().split(".").at(-1)!)
    .filter(Boolean)
    .map((f) => FIELD_WORDS.find(([re]) => re.test(f))?.[1] ?? "the details");
  return words.length ? [...new Set(words)] : ["the details"];
}

const money = (pence: number | null) => (pence == null ? "" : (pence / 100).toFixed(2));

export default async function BookingPage({ params, searchParams }: PageProps<"/bookings/[id]">) {
  const { id } = await params;
  const { claimed, added, existed } = await searchParams;
  const user = await requireUser();
  const v = await bookingFor(user.id, id);
  if (!v) notFound();
  const db = await getDb();

  const share = shareOfOrder(v.booking);
  const pricePence = share > 0 ? share : null;
  const upcoming = v.days >= 0;
  const namedVenue = v.venue && v.venue.name !== VENUE_TBC ? v.venue : null;
  const venue = namedVenue && upcoming ? await ensureGeocoded(namedVenue) : namedVenue;
  const forecast = venue?.lat != null && venue.lng != null && upcoming && v.days <= 10 ? await forecastFor(venue.lat, venue.lng, v.event.eventDate) : null;
  const provider = v.booking.provider && v.booking.provider !== "Other" ? v.booking.provider : null;
  const sender = v.isOwner && v.booking.kind === "transfer_in" ? firstName(v.booking.transferFromName ?? "Someone") : null;
  const buyer = firstName(v.ownerName.includes("@") ? v.ownerName.split("@")[0] : v.ownerName);
  const iHold = v.myTicketIds.length > 0;
  // Gmail's own link only makes sense for a message that came from Gmail.
  const fromGmail = v.booking.sourceMessageId && !/^(ms_|in_)/.test(v.booking.sourceMessageId);

  const owedToSender = sender
    ? (await db.select().from(schema.ledgerEntries).where(and(eq(schema.ledgerEntries.bookingId, v.booking.id), isNull(schema.ledgerEntries.ticketId))))
        .filter((e) => !e.paidAt)
        .reduce((n, e) => n + e.amountPence, 0)
    : 0;

  const model: GigModel = {
    bookingId: v.booking.id,
    eventId: v.event.id,
    title: v.event.title,
    when: whenWords(v.days, v.event.eventDate),
    weekday: part(v.event.eventDate, { weekday: "short" }),
    day: part(v.event.eventDate, { day: "numeric" }),
    month: part(v.event.eventDate, { month: "short" }),
    doors: v.event.doorsTime,
    venue: venue ? { name: venue.name, city: venue.city, address: [venue.address, venue.city, venue.postcode].filter(Boolean).join(", ") || null } : null,
    flyer: flyerColour(v.event.title),
    stage: v.days < 0 ? "after" : v.days === 0 ? "tonight" : "before",
    mine: v.isOwner,
    buyer,
    sender,
    owedToSenderPence: owedToSender,
    state: (["postponed", "cancelled", "refunded"] as const).find((s) => s === v.booking.status) ?? "confirmed",
    stateNote: v.booking.statusNote,
    unsure: v.isOwner && v.booking.needsReview ? unsureWords(v.booking.uncertainFields) : [],
    pricePence,
    totalPence: v.booking.totalPence,
    provider,
    orderRef: v.booking.orderRef,
    manageUrl: v.isOwner ? v.booking.manageUrl : null,
    emailUrl: v.isOwner && fromGmail ? `https://mail.google.com/mail/u/0/#all/${v.booking.sourceMessageId}` : null,
    files: v.isOwner || iHold ? v.files.map((f) => ({ id: f.id, name: f.fileName })) : [],
    canClaim: !v.isOwner && (await circleMateIds(user.id)).includes(v.booking.ownerId),
    canCalendar: Boolean(user.googleRefreshTokenEnc),
    calendarSent: Boolean(v.booking.calendarEventId),
    shared: v.booking.shared,
    sharedWithCircle: v.booking.sharedWithCircle,
    weather: forecast ? `${forecast.summary}, ${Math.round(forecast.maxC)}°` : null,
    tickets: v.tickets.map((t) => ({
      id: t.id,
      label: t.label,
      status: (["spare", "listed", "sold"] as const).find((s) => s === t.status) ?? "held",
      holder: t.allocation
        ? { personId: t.allocation.personId, name: t.allocation.personName, isMe: t.allocation.isMe, isBuyer: t.allocation.linkedUserId === v.booking.ownerId }
        : null,
      going: t.allocation ? ((["going", "not_going"] as const).find((s) => s === t.allocation!.status) ?? "undecided") : null,
      ledger: t.ledger ? { id: t.ledger.id, amountPence: t.ledger.amountPence, paid: Boolean(t.ledger.paidAt) } : null,
    })),
  };

  const went = v.days < 0 && v.tickets.some((t) => t.allocation?.isMe && t.allocation.status === "going" && t.status !== "sold");
  const extras: GigExtras = {
    contacts: v.isOwner
      ? (await myPeople(user.id)).map(({ person }) => ({ id: person.id, name: person.name, isSelf: person.isSelf })).sort((a, b) => Number(b.isSelf) - Number(a.isSelf))
      : [],
    maps: venue && upcoming ? mapsLinks(venue) : null,
    resale: resaleRoutes(v.booking.provider),
    details: {
      title: v.event.title,
      date: v.event.eventDate,
      doors: v.event.doorsTime ?? "",
      venue: namedVenue?.name ?? "",
      city: namedVenue?.city ?? "",
      quantity: v.booking.quantity,
      perTicket: money(v.booking.pricePerTicketPence),
      total: money(v.booking.totalPence),
      provider: provider ?? "",
      orderRef: v.booking.orderRef ?? "",
    },
    after: went
      ? {
          tags: PRAISE.map(([tag, label]) => [tag, label]),
          liked: (await db.select().from(schema.gigPraise).where(and(eq(schema.gigPraise.userId, user.id), eq(schema.gigPraise.eventId, v.event.id)))).map((p) => p.tag),
          wasThere: (await db.select().from(schema.attendances).where(and(eq(schema.attendances.userId, user.id), eq(schema.attendances.eventId, v.event.id)))).length > 0,
          listed: v.booking.shared,
        }
      : null,
  };

  const notice = claimed
    ? `The ticket is yours.${pricePence ? ` You owe ${buyer} ${pounds(pricePence)}.` : ""}`
    : existed
      ? "You already had this one, so here it is."
      : added
        ? "Gig added."
        : undefined;

  // The key resets what the page is holding (an open sheet, the turned ticket) when it's a different gig.
  return <GigPage key={v.booking.id} model={model} extras={extras} notice={notice} />;
}
