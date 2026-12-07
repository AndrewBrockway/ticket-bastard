import { redirect } from "next/navigation";
import { cachedAreas } from "@/lib/whats-on-cache";

/** /whats-on goes to the area with the most listed venues. Cardiff is the first, so it's also the fallback. */
export default async function WhatsOnIndex() {
  const [first] = await cachedAreas();
  redirect(`/whats-on/${first?.slug ?? "cardiff"}`);
}
