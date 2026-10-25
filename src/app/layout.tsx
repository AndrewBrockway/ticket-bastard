import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ticket Bastard",
  description: "Every gig you've booked, who's going, and who still owes you.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-GB">
      <body className="min-h-dvh">
        {children}
        <Analytics />
      </body>
    </html>
  );
}
