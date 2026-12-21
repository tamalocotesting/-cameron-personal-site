// End-to-end click-through against a local server (npm run dev).
// Sets up a store with sample data if needed, visits every screen at phone
// and desktop sizes in light and dark mode, saves screenshots to e2e/screens/,
// and fails on any page error or console error.
//
//   node e2e/run.mjs                 # all passes
//   ONLY=phone-light node e2e/run.mjs

import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Uses whichever Playwright is installed (globally or in this project)
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.env.BASE ?? 'http://127.0.0.1:8787';
const SETUP_KEY = process.env.SETUP_KEY ?? 'local-setup-key';
const SETUP_CODE = 'TEST-CODE-123';
const PIN = '4826';
const OUT = join(dirname(fileURLToPath(import.meta.url)), 'screens');
mkdirSync(OUT, { recursive: true });

const problems = [];
const log = (...a) => console.log(...a);

function watch(page, tag) {
  page.on('pageerror', (e) => problems.push(`[${tag}] page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of 40[134]/.test(m.text())) problems.push(`[${tag}] console: ${m.text()}`);
  });
}

async function setupOrSignIn(page) {
  await page.goto(BASE);
  await page.waitForSelector('.auth, .shell', { timeout: 15000 });
  if (await page.locator('.shell').count()) return;
  const status = await (await page.request.get(`${BASE}/api/status`)).json();
  if (status.setupNeeded) {
    await page.getByText('Set up the store').click();
    await page.getByLabel('Setup key').fill(SETUP_KEY);
    await page.getByLabel('Store name').fill('Test store');
    await page.getByLabel('Your name').fill('Test Manager');
    await page.getByLabel('PIN', { exact: true }).fill(PIN);
    await page.getByLabel('PIN again').fill(PIN);
    await page.getByLabel('Setup code').fill(SETUP_CODE);
    await page.getByRole('button', { name: 'Set up store' }).click();
  } else {
    if (await page.getByText('Add this phone').count()) {
      await page.getByLabel('Setup code').fill(SETUP_CODE.toLowerCase());
      await page.getByRole('button', { name: 'Add phone' }).click();
    }
    await page.getByRole('button', { name: /Test Manager/ }).click();
    for (const d of PIN) await page.getByRole('button', { name: d, exact: true }).click();
  }
  await page.waitForSelector('.shell', { timeout: 20000 });
  // Let the first sync finish
  await page.waitForFunction(() => document.querySelector('.sync-pill')?.textContent?.includes('Saved'), null, { timeout: 30000 });
}

async function records(page) {
  return page.evaluate(async () => {
    const a = JSON.parse(localStorage.getItem('bsb.auth.v1'));
    const out = [];
    let cursor = 0;
    for (let i = 0; i < 20; i++) {
      const r = await fetch('/api/sync', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${a.sessionToken}`, 'x-device': a.deviceToken }, body: JSON.stringify({ mutations: [], cursor }) }).then((x) => x.json());
      out.push(...r.records);
      cursor = r.cursor;
      if (!r.more) break;
    }
    return out;
  });
}

async function shot(page, name) {
  await page.waitForTimeout(250);
  // Full-page screenshots repeat fixed bars mid-page; put them back in the flow just for the picture
  // The visible screen, as a person sees it (with the header and tab bar)…
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  // …and the whole page, with the fixed bars out of the way so they don't repeat mid-page
  const style = await page.addStyleTag({ content: '.topbar{position:static!important} .tabbar{display:none!important}' });
  await page.screenshot({ path: join(OUT, `${name}-full.png`), fullPage: true });
  await style.evaluate((n) => n.remove());
}

async function visit(page, tag, route, name) {
  await page.evaluate((r) => (location.hash = r), route);
  await page.waitForTimeout(400);
  // Compare with the real screen width: a phone browser zooms out (and widens innerWidth) when a page is too wide
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - (matchMedia('(pointer: coarse)').matches ? screen.width : window.innerWidth));
  if (overflow > 2) problems.push(`[${tag}] ${route}: page is ${overflow}px wider than the screen`);
  await shot(page, `${tag}-${name}`);
}

async function pass(browser, tag, contextOpts) {
  log(`\n== ${tag}`);
  const ctx = await browser.newContext({ ...contextOpts, baseURL: BASE });
  const page = await ctx.newPage();
  watch(page, tag);
  await setupOrSignIn(page);
  const recs = await records(page);
  const by = (t) => recs.filter((r) => r.type === t && !r.deleted);
  const area = by('area').sort((a, b) => a.sortOrder - b.sortOrder)[0];
  const draft = by('invoice').find((i) => i.status === 'draft');
  const entered = by('invoice').find((i) => i.status !== 'draft' && i.entryMode === 'lines');
  const item = by('item').find((i) => i.packs?.length) ?? by('item')[0];
  const vendor = by('vendor')[0];
  const months = by('month').map((m) => m.monthKey).sort();
  const closed = by('month').filter((m) => m.status === 'closed').map((m) => m.monthKey).sort().pop();
  log(`records: ${recs.length}, months ${months.join(' ')}`);

  const routes = [
    ['/', 'home'],
    ['/count', 'count'],
    [`/count/${area.id}`, 'count-area'],
    ['/invoices', 'invoices'],
    [`/invoices/${draft?.id ?? entered.id}`, 'invoice-draft'],
    [`/invoices/${entered.id}`, 'invoice-entered'],
    ['/invoices/new', 'invoice-new'],
    ['/review', 'review'],
    ['/month', 'month'],
    [`/month/${closed}`, 'month-closed'],
    ['/history', 'history'],
    ['/reports', 'reports'],
    ['/catalog', 'catalog'],
    [`/catalog/${item.id}`, 'item'],
    ['/catalog/import', 'import'],
    ['/vendors', 'vendors'],
    [`/vendors/${vendor.id}`, 'vendor'],
    ['/settings', 'settings'],
    ['/settings/store', 'settings-store'],
    ['/settings/staff', 'settings-staff'],
    ['/settings/areas', 'settings-areas'],
    ['/settings/stores', 'settings-stores'],
    ['/settings/phones', 'settings-phones'],
    ['/settings/backup', 'settings-backup'],
    ['/settings/audit', 'settings-audit'],
    ['/settings/data', 'settings-data'],
    ['/settings/pin', 'settings-pin'],
    ['/more', 'more'],
    [`/reports/summary/${closed}`, 'owner-summary'],
  ];
  for (const [route, name] of routes) await visit(page, tag, route, name);
  await ctx.close();
}

const browser = await chromium.launch();
const passes = {
  'phone-light': { ...devices['iPhone 13'], colorScheme: 'light' },
  'phone-dark': { ...devices['iPhone 13'], colorScheme: 'dark' },
  'desktop-light': { viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1, colorScheme: 'light' },
  'desktop-dark': { viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark' },
};
for (const [tag, opts] of Object.entries(passes)) {
  if (process.env.ONLY && !process.env.ONLY.split(',').includes(tag)) continue;
  await pass(browser, tag, opts);
}
await browser.close();

if (problems.length) {
  console.log(`\n${problems.length} problem(s):`);
  for (const p of problems) console.log(' - ' + p);
  process.exit(1);
}
console.log('\nAll screens loaded with no errors.');
