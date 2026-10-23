import "server-only";
import { googleFetch } from "./google";
import { env } from "./env";
import type { BookingView } from "./queries";

const API = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

type GEvent = { id: string; htmlLink: string };

function addHours(time: string, h: number) {
  const [hh, mm] = time.split(":").map(Number);
  const total = hh * 60 + mm + h * 60;
  return { day: Math.floor(total / 1440), time: `${String(Math.floor((total % 1440) / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}` };
}

function plusDays(iso: string, d: number) {
  const dt = new Date(`${iso}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + d);
  return dt.toISOString().slice(0, 10);
}

/**
 * Puts the gig in the buyer's Google Calendar and invites everyone going.
 * Reminders: email at T-14 (still going?), email at T-7 (get ready), popup the day before.
 */
export async function upsertCalendarEvent(userId: string, v: BookingView, attendeeEmails: string[]) {
  const start = v.event.doorsTime ?? v.event.startTime ?? "19:00";
  const end = addHours(start, 4);
  const where = v.venue ? [v.venue.name, v.venue.address, v.venue.city, v.venue.postcode].filter(Boolean).join(", ") : undefined;
  const body = {
    summary: `${v.event.title}${v.venue ? ` at ${v.venue.name}` : ""}`,
    location: where,
    description: [
      `Tickets: ${v.booking.quantity} from ${v.booking.provider}${v.booking.orderRef ? `, order ${v.booking.orderRef}` : ""}`,
      v.event.doorsTime ? `Doors ${v.event.doorsTime}` : null,
      `Who's going and who owes what: ${env.appUrl()}/bookings/${v.booking.id}`,
      "Added by Ticket Bastard",
    ]
      .filter(Boolean)
      .join("\n"),
    start: { dateTime: `${v.event.eventDate}T${start}:00`, timeZone: "Europe/London" },
    end: { dateTime: `${plusDays(v.event.eventDate, end.day)}T${end.time}:00`, timeZone: "Europe/London" },
    attendees: [...new Set(attendeeEmails.map((e) => e.toLowerCase()))].map((email) => ({ email })),
    guestsCanSeeOtherGuests: true,
    reminders: {
      useDefault: false,
      overrides: [
        { method: "email", minutes: 14 * 24 * 60 },
        { method: "email", minutes: 7 * 24 * 60 },
        { method: "popup", minutes: 24 * 60 },
      ],
    },
    source: { title: "Ticket Bastard", url: `${env.appUrl()}/bookings/${v.booking.id}` },
  };

  if (v.booking.calendarEventId) {
    try {
      return await googleFetch<GEvent>(userId, `${API}/${v.booking.calendarEventId}?sendUpdates=all`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
    } catch {
      // Deleted in Google Calendar; fall through and create a fresh one.
    }
  }
  return googleFetch<GEvent>(userId, `${API}?sendUpdates=all`, { method: "POST", body: JSON.stringify(body) });
}
