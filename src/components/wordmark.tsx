import { BRAND } from "@/lib/brand";

/** The product name as a logotype: first word in ink, the rest in pink. */
export function Wordmark({ className = "text-2xl" }: { className?: string }) {
  const [first, ...rest] = BRAND.split(" ");
  return (
    <span className={`font-display ${className}`}>
      {first}
      {rest.length > 0 && <span className="text-pink"> {rest.join(" ")}</span>}
    </span>
  );
}
