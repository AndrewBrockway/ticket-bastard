import { redirect } from "next/navigation";

/**
 * Circle was its own tab until the nav went to four (2026-12-07). Who's in it, the invite link and the name are on
 * People; spare tickets from it are on Gigs; its shared gigs were always on Gigs too. Old links land on People.
 */
export default function CirclePage() {
  redirect("/people");
}
