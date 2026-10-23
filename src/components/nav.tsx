"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  ["/dashboard", "Gigs"],
  ["/money", "Money"],
  ["/people", "People"],
  ["/circle", "Circle"],
] as const;

export function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="order-last flex w-full gap-1 rounded-full bg-paper p-1 sm:order-none sm:w-auto">
      {ITEMS.map(([href, label]) => {
        const active = path === href || (href === "/dashboard" && path.startsWith("/bookings"));
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`flex-1 rounded-full px-4 py-1.5 text-center text-sm font-semibold sm:flex-none ${
              active ? "bg-ink text-white" : "text-muted hover:text-ink"
            }`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
