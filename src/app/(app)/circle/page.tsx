import { redirect } from "next/navigation";

/**
 * Circle was its own tab until the nav went to four (2026-12-07). Who's in it, the invite link and the name are on
 * People; spare tickets from it are on Gigs, and so are gigs it shares with you. Old links land on People.
 */
export default function CirclePage() {
  redirect("/people");
}
