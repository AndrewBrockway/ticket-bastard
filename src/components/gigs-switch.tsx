import Link from "next/link";

/** Gigs' two views, the ones coming up and the ones you've been to. Real links, so each view has its own address. */
export function GigsSwitch({ current }: { current: "upcoming" | "been" }) {
  const tab = (href: string, label: string, on: boolean) => (
    <Link
      href={href}
      aria-current={on ? "page" : undefined}
      className={`grid min-h-11 place-items-center rounded-lg font-semibold ${on ? "bg-ink text-concrete" : "text-muted hover:text-ink"}`}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Which gigs" className="mt-4 grid grid-cols-2 rounded-xl bg-paper p-1 sm:max-w-sm">
      {tab("/dashboard", "Coming up", current === "upcoming")}
      {tab("/been", "Been", current === "been")}
    </nav>
  );
}
