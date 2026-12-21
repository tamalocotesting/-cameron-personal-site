// Takes the design-review screenshots: every main screen at phone width
// (light and dark), plus desktop views. Run against a FRESH local database
// (it sets up the sample store itself, so it can photograph the setup screen):
//
//   npm run dev                                   # in one terminal
//   node design-review/capture.mjs after          # writes design-review/after/…
//
// The first argument is the folder name ("before" or "after").

import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const BASE = process.env.BASE ?? 'http://127.0.0.1:8787';
const STATE = process.argv[2] ?? 'after';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), STATE);
const PIN = '4826';
const CODE = 'TEST-CODE-123';
const problems = [];

// A phone at 390 × 844 (iPhone 13/14 width), photographed at 2× so text stays sharp
const phone = (colorScheme) => ({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent: devices['iPhone 13'].userAgent,
  colorScheme,
  baseURL: BASE,
});
const desktop = (colorScheme) => ({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1, colorScheme, baseURL: BASE });

const browser = await chromium.launch();

async function open(opts, tag) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`[${tag}] ${e.message}`));
  return { ctx, page };
}

async function snap(page, dir, name) {
  mkdirSync(join(ROOT, dir), { recursive: true });
  await page.waitForTimeout(450);
  await page.screenshot({ path: join(ROOT, dir, `${name}.png`) });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 2) problems.push(`[${dir}] ${name}: ${overflow}px wider than the screen`);
}

const go = (page, route) => page.evaluate((r) => (location.hash = r), route);
const saved = (page) => page.waitForFunction(() => /Saved/.test(document.querySelector('.sync-pill')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => {});

async function pinIn(page, pin) {
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForSelector('.shell', { timeout: 20000 });
  await saved(page);
}

// 1. First-time setup (only on a fresh database), photographed in both modes
{
  const status = await (await fetch(`${BASE}/api/status`)).json();
  if (status.setupNeeded) {
    for (const mode of ['light', 'dark']) {
      const { ctx, page } = await open(phone(mode), 'setup');
      await page.goto('/');
      await page.waitForSelector('.auth');
      await snap(page, `phone-${mode}`, '00-welcome');
      await page.getByText('Set up the store').click();
      await snap(page, `phone-${mode}`, '01-setup');
      if (mode === 'dark') {
        await page.getByLabel('Setup key').fill('local-setup-key');
        await page.getByLabel('Store name').fill('Test store');
        await page.getByLabel('Your name').fill('Test Manager');
        await page.getByLabel('PIN', { exact: true }).fill(PIN);
        await page.getByLabel('PIN again').fill(PIN);
        await page.getByLabel('Setup code').fill(CODE);
        await page.getByRole('button', { name: 'Set up store' }).click();
        await page.waitForSelector('.shell', { timeout: 30000 });
        await saved(page);
      }
      await ctx.close();
    }
  }
}

async function records(page) {
  return page.evaluate(async () => {
    const a = JSON.parse(localStorage.getItem('bsb.auth.v1'));
    const r = await fetch('/api/sync', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${a.sessionToken}`, 'x-device': a.deviceToken }, body: JSON.stringify({ mutations: [], cursor: 0, limit: 5000 }) }).then((x) => x.json());
    return r.records.filter((x) => !x.deleted);
  });
}

async function phonePass(mode) {
  const dir = `phone-${mode}`;
  const { ctx, page } = await open(phone(mode), dir);
  await page.goto('/');
  await page.waitForSelector('.auth');
  await snap(page, dir, '02-add-phone');
  await page.getByLabel('Setup code').fill(CODE);
  await page.getByRole('button', { name: 'Add phone' }).click();
  await page.getByRole('button', { name: /Test Manager/ }).waitFor();
  await snap(page, dir, '03-who-is-counting');
  await page.getByRole('button', { name: /Test Manager/ }).click();
  await page.getByRole('button', { name: '1', exact: true }).waitFor();
  await page.getByRole('button', { name: '4', exact: true }).click();
  await page.getByRole('button', { name: '8', exact: true }).click();
  await snap(page, dir, '04-pin');
  await page.getByRole('button', { name: '2', exact: true }).click();
  await page.getByRole('button', { name: '6', exact: true }).click();
  await page.waitForSelector('.shell', { timeout: 20000 });
  await saved(page);

  const recs = await records(page);
  const by = (t) => recs.filter((r) => r.type === t);
  const areas = by('area').sort((a, b) => a.sortOrder - b.sortOrder);
  const walkin = areas[0];
  const warehouse = areas.find((a) => /warehouse/i.test(a.name)) ?? areas[areas.length - 1];
  const draft = by('invoice').find((i) => i.status === 'draft') ?? by('invoice')[0];
  const item = by('item').find((i) => i.packs?.length) ?? by('item')[0];
  const closed = by('month').filter((m) => m.status === 'closed').map((m) => m.monthKey).sort().pop();

  const visit = async (route, name, after) => {
    await go(page, route);
    await page.waitForTimeout(350);
    if (after) await after();
    await snap(page, dir, name);
  };
  await visit('/', '05-home-manager');
  await visit('/count', '07-count-areas');
  await visit(`/count/${walkin.id}`, '08-count-area');
  await page.locator('.count-item').first().click();
  await page.locator('.keypad').waitFor();
  for (const d of '12') await page.locator('.keypad').getByRole('button', { name: d, exact: true }).click();
  await snap(page, dir, '09-count-keypad');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await visit(`/count/${warehouse.id}`, '10-count-warehouse');
  await page.locator('.count-item', { has: page.locator('.name', { hasText: 'Bagels, regular' }) }).first().click();
  await page.locator('.keypad').waitFor();
  await snap(page, dir, '11-count-bagels');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await visit('/invoices', '12-invoices');
  await visit(`/invoices/${draft.id}`, '13-invoice');
  await visit('/review', '14-review');
  await visit('/month', '15-month-end');
  await visit('/history', '16-history');
  await visit('/reports', '17-reports');
  await visit(`/reports/summary/${closed}`, '18-owner-summary');
  await visit('/catalog', '19-items');
  await visit(`/catalog/${item.id}`, '20-item');
  await visit('/catalog', '21-empty-search', async () => {
    await page.getByPlaceholder('Search items, vendors, item #').fill('zzz no such item');
  });
  await visit('/vendors', '22-vendors');
  await visit('/more', '23-more');
  await visit('/settings', '24-settings');
  await ctx.close();

  // A counter's view (what most staff see)
  const c = await open(phone(mode), `${dir}-counter`);
  await c.page.goto('/');
  await c.page.getByLabel('Setup code').fill(CODE);
  await c.page.getByRole('button', { name: 'Add phone' }).click();
  await c.page.getByRole('button', { name: /Alex \(sample\)/ }).click();
  await pinIn(c.page, '1111');
  await snap(c.page, dir, '06-home-counter');
  await c.ctx.close();
}

async function desktopPass(mode) {
  const dir = `desktop-${mode}`;
  const { ctx, page } = await open(desktop(mode), dir);
  await page.goto('/');
  await page.getByLabel('Setup code').fill(CODE);
  await page.getByRole('button', { name: 'Add phone' }).click();
  await page.getByRole('button', { name: /Test Manager/ }).click();
  await pinIn(page, PIN);
  const recs = await records(page);
  const walkin = recs.filter((r) => r.type === 'area').sort((a, b) => a.sortOrder - b.sortOrder)[0];
  await go(page, '/');
  await snap(page, dir, 'home');
  await go(page, `/count/${walkin.id}`);
  await snap(page, dir, 'count-area');
  await go(page, '/month');
  await snap(page, dir, 'month-end');
  await ctx.close();
}

for (const mode of ['light', 'dark']) await phonePass(mode);
for (const mode of ['light', 'dark']) await desktopPass(mode);
await browser.close();
if (problems.length) {
  console.log(problems.join('\n'));
  process.exit(1);
}
console.log(`Saved to ${ROOT}`);
