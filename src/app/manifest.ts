import type { MetadataRoute } from "next";
import { BRAND } from "@/lib/brand";

/** Lets phones install the app to the home screen, where it opens without browser toolbars. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND,
    short_name: BRAND,
    description: "Every gig you've booked, who's going, and who still owes you.",
    start_url: "/",
    display: "standalone",
    background_color: "#111216",
    theme_color: "#111216",
    // Rendered from src/app/icon1.svg by scripts/make-icons.mts.
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
