"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  ["/dashboard", "Gigs"],
  ["/money", "Money"],
  ["/people", "People"],
  ["/circle", "Circle"],
] as const;

/** A tab bar fixed to the bottom of the screen on phones, plain links in the header from `sm` up. */
export function Nav() {
  const path = usePathname();
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-line bg-paper px-2 pb-[env(safe-area-inset-bottom)] sm:static sm:flex sm:gap-7 sm:border-0 sm:bg-transparent sm:p-0"
    >
      {ITEMS.map(([href, label]) => {
        const active = path === href || (href === "/dashboard" && path.startsWith("/bookings"));
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`border-t-[3px] py-3 text-center text-sm font-bold sm:border-t-0 sm:border-b-[3px] sm:py-1 ${
              active ? "border-pink text-ink" : "border-transparent text-muted hover:text-ink"
            }`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
