// Builds contact sheets from the screenshots that capture.mjs took.
//
//   node design-review/contact-sheet.mjs after phone-light            # every screen side by side
//   node design-review/contact-sheet.mjs compare phone-light          # before above after, per screen
//
// Output: design-review/contact-sheet-<state>-<mode>.png
//      or design-review/contact-sheet-before-after-<mode>.png

import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const HERE = dirname(fileURLToPath(import.meta.url));
const [what = 'after', mode = 'phone-light'] = process.argv.slice(2);
const compare = what === 'compare';

const names = readdirSync(join(HERE, compare ? 'after' : what, mode))
  .filter((f) => f.endsWith('.png'))
  .sort();
const label = (f) => f.replace(/^\d+-/, '').replace('.png', '').replace(/-/g, ' ');
const src = (state, f) => pathToFileURL(join(HERE, state, mode, f)).href;
const cols = compare ? 7 : 7;
const dark = mode.includes('dark');

const cell = (f) =>
  compare
    ? `<figure><div class="pair">${existsSync(join(HERE, 'before', mode, f)) ? `<img src="${src('before', f)}">` : '<div class="none">new screen</div>'}<img src="${src('after', f)}"></div>
       <figcaption><span>before</span><b>${label(f)}</b><span>after</span></figcaption></figure>`
    : `<figure><img src="${src(what, f)}"><figcaption><b>${label(f)}</b></figcaption></figure>`;

const html = `<!doctype html><html><head><style>
  body { margin:0; padding:36px; background:${dark ? '#2a2a28' : '#e4e2de'}; color:${dark ? '#f4f4f2' : '#171717'}; font:15px/1.3 system-ui, sans-serif; }
  h1 { margin:0 0 24px; font-size:26px; font-weight:600; letter-spacing:-0.02em; }
  .grid { display:grid; grid-template-columns:repeat(${compare ? 4 : cols}, ${compare ? 420 : 210}px); gap:28px 22px; }
  figure { margin:0; }
  img { width:${compare ? 200 : 210}px; display:block; border-radius:14px; box-shadow:0 0 0 1px rgba(0,0,0,.08), 0 2px 6px rgba(0,0,0,.12); }
  .pair { display:flex; gap:12px; }
  .none { width:200px; height:433px; border:2px dashed #8a847c; border-radius:14px; display:grid; place-items:center; }
  figcaption { margin-top:8px; display:flex; justify-content:space-between; gap:8px; font-size:14px; }
  figcaption span { opacity:.7; }
  figcaption b { flex:1; text-align:center; font-weight:600; }
  figcaption b::first-letter { text-transform:uppercase; }
</style></head><body>
<h1>B’s Bagels Kitchen Inventory — ${compare ? `before → after (${mode})` : `${what} (${mode})`}</h1>
<div class="grid">${names.map(cell).join('')}</div></body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const tmp = join(tmpdir(), `contact-${process.pid}.html`);
writeFileSync(tmp, html);
await page.goto(pathToFileURL(tmp).href, { waitUntil: 'load' });
await page.waitForTimeout(300);
const width = await page.evaluate(() => document.querySelector('.grid').scrollWidth + 72);
await page.setViewportSize({ width, height: 900 });
const out = join(HERE, compare ? `contact-sheet-before-after-${mode}.png` : `contact-sheet-${what}-${mode}.png`);
await page.screenshot({ path: out, fullPage: true });
await browser.close();
rmSync(tmp);
console.log(out);
