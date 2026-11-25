/**
 * Renders the app icon (src/app/icon1.svg, the "flyer stack") to the PNG sizes browsers and phones need.
 * Run after changing the SVG: node scripts/make-icons.mts
 */
import sharp from "sharp";
import { readFile } from "node:fs/promises";

const svg = await readFile("src/app/icon1.svg");
const out: [string, number][] = [
  ["src/app/icon2.png", 32], // favicon for browsers without SVG favicons
  ["src/app/apple-icon.png", 180], // iPhone home screen; iOS rounds the corners itself
  ["public/icon-192.png", 192], // web app manifest
  ["public/icon-512.png", 512],
  ["public/brand/logo-120.png", 120], // upload to Google Cloud's OAuth consent screen
];
for (const [file, size] of out) {
  await sharp(svg, { density: Math.ceil((72 * size) / 120) * 2 }).resize(size, size).png().toFile(file);
  console.log(`${file} ${size}x${size}`);
}
