/** The words on What's on, as pure functions so they can be tested. UK English. */

const at = (iso: string) => new Date(`${iso}T12:00:00Z`);
const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => at(iso).toLocaleDateString("en-GB", { timeZone: "UTC", ...o });

/** "Tonight", "Tomorrow", "Sat 13 Dec", and "Fri 8 Jan 2027" once it's another year. */
export function dayLabel(iso: string, today: string): string {
  const days = Math.round((at(iso).getTime() - at(today).getTime()) / 86_400_000);
  if (days === 0) return "Tonight";
  if (days === 1) return "Tomorrow";
  const s = fmt(iso, { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
  return iso.slice(0, 4) === today.slice(0, 4) ? s : `${s} ${iso.slice(0, 4)}`;
}

/** "Fri 5 Dec", for "Moved from". */
export const shortDate = (iso: string) => fmt(iso, { weekday: "short", day: "numeric", month: "short" }).replace(",", "");

/** "19:00" as "7pm", "19:30" as "7:30". */
export function timeLabel(hhmm: string | null): string {
  if (!hhmm) return "";
  const [h, m] = hhmm.split(":").map(Number);
  const h12 = h % 12 || 12;
  return m ? `${h12}:${String(m).padStart(2, "0")}` : `${h12}${h >= 12 ? "pm" : "am"}`;
}

const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);

/** "You're going", "You and Sam are going", "Sam and Jo are going", "Sam, Jo, Priya and 2 others are going". */
export function goingLine(g: { you: boolean; names: string[] } | undefined): string | null {
  if (!g || (!g.you && !g.names.length)) return null;
  if (g.you && !g.names.length) return "You're going";
  const all = g.you ? ["You", ...g.names] : g.names;
  const shown = all.length > 3 ? [...all.slice(0, 3), `${all.length - 3} other${all.length - 3 === 1 ? "" : "s"}`] : all;
  return `${list(shown)} ${all.length === 1 ? "is" : "are"} going`;
}

/** "Clwb Ifor Bach's"; "Porter's" stays as it is; "The Fleece Rooms'" */
const possessive = (v: string) => (/['’]s$/i.test(v) ? v : v.endsWith("s") ? `${v}'` : `${v}'s`);

/** "Listings from 8 venues." or "Listings from 7 of 8 venues. Clwb Ifor Bach's are out of date." */
export function coverageLine(c: { venues: number; stale: string[] }): { text: string; stale: string | null } {
  const ok = c.venues - c.stale.length;
  if (!c.stale.length) return { text: `Listings from ${c.venues} venue${c.venues === 1 ? "" : "s"}.`, stale: null };
  return {
    text: `Listings from ${ok} of ${c.venues} venues.`,
    stale: `${list(c.stale.map(possessive))} are out of date.`,
  };
}

/** "the next four weeks", "the next eight weeks". */
export function weeksWords(weeks: number): string {
  const words = ["", "", "", "", "four", "", "", "", "eight", "", "", "", "twelve", "", "", "", "sixteen", "", "", "", "twenty", "", "", "", "twenty-four"];
  return `the next ${words[weeks] || weeks} weeks`;
}
