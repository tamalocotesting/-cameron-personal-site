// Makes the phone home-screen icons and the browser-tab icon from the logo
// file, without changing the logo itself: each icon is the logo, scaled to
// fit, centered on a plain square of the logo's own white background.
//
//   node scripts/make-icons.mjs                       # uses public/brand/logo.jpg
//   node scripts/make-icons.mjs public/brand/logo.png # after swapping in a new file
//
// Needs Playwright's Chromium (already on the build machine used for this app;
// elsewhere: npx playwright install chromium). For the sharpest icons, use a
// logo file at least 1024 px wide.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = process.argv[2] ?? join(ROOT, 'public/brand/logo.jpg');
const type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' }[extname(src).toLowerCase()];
if (!type) throw new Error(`Unknown logo file type: ${src}`);
const dataUrl = `data:${type};base64,${readFileSync(src).toString('base64')}`;
const BG = '#ffffff'; // the logo file's own background

// [file, size in px, share of the square the logo fills]
const ICONS = [
  ['public/icon-192.png', 192, 0.94],
  ['public/icon-512.png', 512, 0.94],
  ['public/apple-touch-icon.png', 180, 0.9],
  // Android may crop "maskable" icons to a circle: keep the logo inside the safe zone
  ['public/icon-maskable-512.png', 512, 0.74],
  ['public/favicon-32.png', 32, 1],
];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const [file, size, share] of ICONS) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;width:${size}px;height:${size}px;display:grid;place-items:center;background:${BG}">
       <img src="${dataUrl}" style="width:${Math.round(size * share)}px;height:${Math.round(size * share)}px;object-fit:contain;image-rendering:auto">
     </body></html>`,
    { waitUntil: 'load' },
  );
  await page.screenshot({ path: join(ROOT, file), omitBackground: false });
  console.log(`${file}  ${size}×${size}`);
}
await browser.close();
