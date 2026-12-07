"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { requireUser } from "@/lib/session";
import { addVenueGig, changeVenueGig, setVenueGigCancelled, type VenueGigInput } from "@/lib/venue-gigs";
import { WHATS_ON_TAG } from "@/lib/whats-on-cache";

export type GigFormResult = { ok: boolean; message: string; undo?: { eventId: string; cancelled: boolean } } | null;

const input = (f: FormData): VenueGigInput => ({
  headliner: String(f.get("headliner") ?? ""),
  support: String(f.get("support") ?? ""),
  date: String(f.get("date") ?? ""),
  doors: String(f.get("doors") ?? ""),
  ticketUrl: String(f.get("ticketUrl") ?? ""),
});

/** After a manager's change, What's on, the venue page and the gig page show it on the next request, not an hour later. */
function refresh(venueId: string, eventId?: string) {
  revalidateTag(WHATS_ON_TAG, { expire: 0 });
  revalidatePath(`/venues/${venueId}`);
  if (eventId) revalidatePath(`/gigs/${eventId}`);
}

export async function addGigAction(_prev: GigFormResult, f: FormData): Promise<GigFormResult> {
  const user = await requireUser();
  const venueId = String(f.get("venueId") ?? "");
  const r = await addVenueGig(user.id, venueId, input(f));
  if (r.ok) refresh(venueId, r.eventId);
  return { ok: r.ok, message: r.message };
}

export async function changeGigAction(_prev: GigFormResult, f: FormData): Promise<GigFormResult> {
  const user = await requireUser();
  const venueId = String(f.get("venueId") ?? "");
  const r = await changeVenueGig(user.id, String(f.get("eventId") ?? ""), input(f));
  if (r.ok) refresh(venueId, r.eventId);
  return { ok: r.ok, message: r.message };
}

export async function cancelGigAction(_prev: GigFormResult, f: FormData): Promise<GigFormResult> {
  const user = await requireUser();
  const venueId = String(f.get("venueId") ?? "");
  const eventId = String(f.get("eventId") ?? "");
  const cancelled = f.get("on") === "1";
  const r = await setVenueGigCancelled(user.id, eventId, cancelled);
  if (r.ok) refresh(venueId, eventId);
  // Undo puts it back the way it was.
  return { ok: r.ok, message: r.message, undo: r.ok ? { eventId, cancelled: !cancelled } : undefined };
}
