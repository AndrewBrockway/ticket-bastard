import type { Metadata, Viewport } from "next";
import { Anton, Figtree } from "next/font/google";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { Analytics } from "@vercel/analytics/next";
import { BRAND } from "@/lib/brand";
import "./globals.css";

// next/font downloads these at build time and serves them from our own domain,
// so no visitor's browser ever talks to Google for a font.
const anton = Anton({ weight: "400", subsets: ["latin"], variable: "--font-anton" });
const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree" });

export const metadata: Metadata = {
  title: BRAND,
  description: "Every gig you've booked, who's going, and who still owes you.",
  // Lets "Add to Home Screen" on iPhone open without Safari's toolbars.
  appleWebApp: { capable: true, title: BRAND },
};

// "cover" lets the page reach the screen edges, so env(safe-area-inset-*) has real values to pad with.
export const viewport: Viewport = { themeColor: "#111216", viewportFit: "cover" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-GB" className={`${anton.variable} ${figtree.variable}`}>
      <body className="min-h-dvh">
        {children}
        <SpeedInsights />
        <Analytics />
      </body>
    </html>
  );
}
