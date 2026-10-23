import "server-only";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { env } from "./env";

type Venue = typeof schema.venues.$inferSelect;

/** Geocode a venue once with OpenStreetMap Nominatim and cache the result on the venue. */
export async function ensureGeocoded(venue: Venue): Promise<Venue> {
  if (venue.lat != null || venue.geocodedAt) return venue;
  const q = [venue.name, venue.address, venue.city, venue.postcode, "UK"].filter(Boolean).join(", ");
  let lat: number | null = null;
  let lng: number | null = null;
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q, format: "json", limit: "1", countrycodes: "gb,ie" })}`,
      { headers: { "user-agent": `TicketBastard/0.1 (${env.contactEmail()})` }, cache: "no-store" },
    );
    if (res.ok) {
      const [hit] = (await res.json()) as { lat: string; lon: string }[];
      if (hit) {
        lat = Number(hit.lat);
        lng = Number(hit.lon);
      }
    }
  } catch {
    // Network trouble: try again next time.
    return venue;
  }
  const db = await getDb();
  const [updated] = await db
    .update(schema.venues)
    .set({ lat, lng, geocodedAt: new Date() })
    .where(eq(schema.venues.id, venue.id))
    .returning();
  return updated;
}

export function mapsLinks(venue: Venue) {
  const dest =
    venue.lat != null && venue.lng != null
      ? `${venue.lat},${venue.lng}`
      : [venue.name, venue.address, venue.city, venue.postcode].filter(Boolean).join(", ");
  const d = encodeURIComponent(dest);
  const label = encodeURIComponent([venue.name, venue.city].filter(Boolean).join(", "));
  return {
    venue: `https://www.google.com/maps/search/?api=1&query=${label}`,
    drive: `https://www.google.com/maps/dir/?api=1&destination=${d}&travelmode=driving`,
    transit: `https://www.google.com/maps/dir/?api=1&destination=${d}&travelmode=transit`,
    walk: `https://www.google.com/maps/dir/?api=1&destination=${d}&travelmode=walking`,
    parking: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`parking near ${[venue.name, venue.city].filter(Boolean).join(", ")}`)}`,
  };
}

export type Forecast = { maxC: number; minC: number; rainChance: number; summary: string; windKph: number };

const WMO: [number[], string][] = [
  [[0], "Clear"],
  [[1, 2], "Partly cloudy"],
  [[3], "Overcast"],
  [[45, 48], "Fog"],
  [[51, 53, 55, 56, 57], "Drizzle"],
  [[61, 63, 65, 66, 67, 80, 81, 82], "Rain"],
  [[71, 73, 75, 77, 85, 86], "Snow"],
  [[95, 96, 99], "Thunderstorms"],
];

/** Open-Meteo daily forecast at the venue. Only meaningful within about ten days. */
export async function forecastFor(lat: number, lng: number, date: string): Promise<Forecast | null> {
  try {
    const p = new URLSearchParams({
      latitude: String(lat),
      longitude: String(lng),
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max",
      timezone: "Europe/London",
      start_date: date,
      end_date: date,
    });
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${p}`, { next: { revalidate: 3600 } });
    if (!res.ok) return null;
    const j = (await res.json()) as {
      daily?: {
        weather_code: number[];
        temperature_2m_max: number[];
        temperature_2m_min: number[];
        precipitation_probability_max: (number | null)[];
        wind_speed_10m_max: number[];
      };
    };
    const d = j.daily;
    if (!d?.weather_code?.length) return null;
    const code = d.weather_code[0];
    return {
      maxC: Math.round(d.temperature_2m_max[0]),
      minC: Math.round(d.temperature_2m_min[0]),
      rainChance: d.precipitation_probability_max[0] ?? 0,
      windKph: Math.round(d.wind_speed_10m_max[0]),
      summary: WMO.find(([codes]) => codes.includes(code))?.[1] ?? "Mixed",
    };
  } catch {
    return null;
  }
}

/** Where to sell a spare, given who sold it. Face-value routes first. */
export function resaleRoutes(provider: string): { name: string; url: string; note: string }[] {
  const routes: Record<string, { name: string; url: string; note: string }> = {
    Ticketmaster: { name: "Ticketmaster resale", url: "https://www.ticketmaster.co.uk/my-account", note: "Face value, inside your Ticketmaster account" },
    "See Tickets": { name: "See Tickets fan-to-fan", url: "https://www.seetickets.com/content/fan-to-fan", note: "Face value, if the event allows it" },
    Gigantic: { name: "Tixel", url: "https://tixel.com/uk", note: "Gigantic's official resale partner" },
    DICE: { name: "DICE waiting list", url: "https://dice.fm", note: "Return the ticket in the DICE app; it goes to the waiting list" },
    AXS: { name: "AXS Official Resale", url: "https://www.axs.com/uk", note: "Inside your AXS account" },
  };
  const out = routes[provider] ? [routes[provider]] : [];
  out.push({ name: "Twickets", url: "https://www.twickets.live/en/uk/sell-tickets", note: "Face value or less, works for most e-tickets" });
  return out;
}
