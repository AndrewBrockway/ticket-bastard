"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * Four places, by what people come to do (goal.md, decided 2026-12-07). Been and To do live inside Gigs,
 * Circle inside People. `under` lists the other paths that light a tab up.
 */
const ITEMS = [
  { href: "/dashboard", label: "Gigs", under: ["/bookings", "/been", "/todo"] },
  { href: "/whats-on", label: "What's on", under: ["/whats-on/"] },
  { href: "/money", label: "Money", under: [] },
  { href: "/people", label: "People", under: ["/circle"] },
] as const;

const PLACEMENT = {
  /** From `sm` up: plain links in the header. Hidden on phones, which get the tab bar instead. */
  header: {
    nav: "hidden sm:flex sm:gap-7",
    link: "border-b-[3px] py-1",
  },
  /**
   * Phones. In the browser it's a strip pinned under the header, because Safari's own toolbar owns the bottom
   * of the screen and floats over anything fixed there. Opened from the home screen there's no toolbar,
   * so it becomes a bottom tab bar, padded clear of the home indicator.
   */
  bar: {
    nav:
      "sticky top-0 z-20 -mx-4 mb-6 grid grid-cols-4 border-b border-line bg-concrete/95 px-2 backdrop-blur sm:hidden " +
      "standalone:fixed standalone:inset-x-0 standalone:top-auto standalone:bottom-0 standalone:mx-0 standalone:mb-0 " +
      "standalone:border-t standalone:border-b-0 standalone:bg-paper standalone:pb-[env(safe-area-inset-bottom)]",
    link: "border-b-[3px] py-2.5 text-center standalone:border-t-[3px] standalone:border-b-0 standalone:py-3",
  },
} as const;

/** The main tabs. Rendered twice by the app layout, once per placement; only one is ever displayed. */
export function Nav({ todoCount = 0, placement }: { todoCount?: number; placement: keyof typeof PLACEMENT }) {
  const path = usePathname();
  const p = PLACEMENT[placement];
  return (
    <nav aria-label="Main" className={p.nav}>
      {ITEMS.map(({ href, label, under }) => {
        const active = path === href || under.some((u) => path.startsWith(u));
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`${p.link} text-sm font-bold ${active ? "border-pink text-ink" : "border-transparent text-muted hover:text-ink"}`}
          >
            {label}
            {href === "/dashboard" && todoCount > 0 && (
              <span className="ml-1 inline-block min-w-5 rounded-full bg-pink px-1 text-xs text-concrete">
                {todoCount}
                <span className="sr-only"> need you</span>
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
