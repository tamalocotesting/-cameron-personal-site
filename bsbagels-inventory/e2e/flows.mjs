// Interactive end-to-end checks against a local server that already has the
// sample store (run e2e/run.mjs first). Two counters on two phones at once,
// counting offline, a double count, mixed units, approving an invoice,
// reading an invoice photo, confirming a review flag, reopening and closing a
// month, import, backup/restore, and view-only roles.
//
// These checks change the data (they approve the sample draft, for example),
// so run them on a fresh local database: stop `wrangler dev`, delete
// .wrangler/state, run `npm run db:migrate:local`, start `npm run dev` again,
// then `npm run e2e` (sets up the sample store) and `npm run e2e:flows`.

import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const BASE = process.env.BASE ?? 'http://127.0.0.1:8787';
const OUT = join(dirname(fileURLToPath(import.meta.url)), 'screens');
mkdirSync(OUT, { recursive: true });

const failures = [];
let step = 0;
async function check(name, fn) {
  step++;
  try {
    await fn();
    console.log(`  ✓ ${step}. ${name}`);
  } catch (e) {
    failures.push(`${step}. ${name}: ${e.message.split('\n')[0]}`);
    console.log(`  ✗ ${step}. ${name}\n      ${e.message.split('\n').slice(0, 3).join('\n      ')}`);
  }
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

const browser = await chromium.launch();

async function phone(person, pin, opts = devices['iPhone 13']) {
  const ctx = await browser.newContext({ ...opts, baseURL: BASE });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => failures.push(`[${person}] page error: ${e.message}`));
  await page.goto(BASE);
  await page.getByText('Add this phone').waitFor();
  await page.getByLabel('Setup code').fill('test-code-123');
  await page.getByRole('button', { name: 'Add phone' }).click();
  await page.getByRole('button', { name: new RegExp(person.replace(/[()]/g, '\\$&')) }).click();
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.waitForSelector('.shell', { timeout: 20000 });
  await saved(page);
  return { ctx, page };
}

async function saved(page, timeout = 30000) {
  await page.waitForFunction(() => /^Saved$/.test(document.querySelector('.sync-pill')?.textContent?.trim() ?? ''), null, { timeout });
  await page.waitForTimeout(100);
}

async function syncNow(page) {
  await page.locator('.sync-pill:visible').first().click();
  await page.getByRole('button', { name: 'Sync now' }).click();
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await saved(page);
}

const pill = (page) => page.locator('.sync-pill:visible').first().innerText();

async function openArea(page, name) {
  await page.evaluate(() => (location.hash = '/count'));
  await page.getByRole('link', { name: new RegExp(name) }).first().click();
  await page.waitForSelector('.count-item');
}

const item = (page, name) => page.locator('.count-item', { has: page.locator('.name', { hasText: name }) }).first();

async function count(page, name, digits) {
  await item(page, name).click();
  for (const d of digits) await page.locator('.keypad').getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForSelector('.sheet', { state: 'detached' });
}

console.log('\nTwo counters at once');
const A = await phone('Alex (sample)', '1111');
const B = await phone('Jordan (sample)', '2222');
await openArea(A.page, 'Dry storage');
await openArea(B.page, 'Dry storage');
const names = await A.page.locator('.count-item .name').allInnerTexts();
const [i0, i1, i2, i3] = names.map((n) => n.trim());
console.log(`  (using ${i0}, ${i1}, ${i2}, ${i3})`);

await check('Counter A counts an item; it shows as counted right away', async () => {
  await count(A.page, i0, '12');
  const label = await item(A.page, i0).getAttribute('aria-label');
  expect(/counted 12/.test(label), `label was "${label}"`);
});
await check('Counter B counts a different item at the same time', async () => {
  await count(B.page, i1, '5');
  expect(/counted 5/.test(await item(B.page, i1).getAttribute('aria-label')), 'B count missing');
});
await check('After syncing, each phone sees the other’s count', async () => {
  await syncNow(A.page);
  await syncNow(B.page);
  await syncNow(A.page);
  expect(/counted 5/.test(await item(A.page, i1).getAttribute('aria-label')), 'A does not see B');
  expect(/counted 12/.test(await item(B.page, i0).getAttribute('aria-label')), 'B does not see A');
});

console.log('\nCounting with no signal');
await check('Offline: the count saves on the phone and the pill says it’s waiting', async () => {
  await A.ctx.setOffline(true);
  await A.page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await count(A.page, i2, '7');
  expect(/counted 7/.test(await item(A.page, i2).getAttribute('aria-label')), 'offline count not shown');
  const p = await pill(A.page);
  expect(/Offline/.test(p) && /1 to sync/.test(p), `pill said "${p}"`);
});
await check('Back online: it syncs by itself and the other phone gets it', async () => {
  await A.ctx.setOffline(false);
  await A.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await saved(A.page);
  await syncNow(B.page);
  expect(/counted 7/.test(await item(B.page, i2).getAttribute('aria-label')), 'B did not get offline count');
});

console.log('\nTwo people count the same item');
await check('Both offline, different numbers → flagged “Counted twice” on both phones', async () => {
  await A.ctx.setOffline(true);
  await B.ctx.setOffline(true);
  await A.page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await B.page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await count(A.page, i3, '3');
  await count(B.page, i3, '4');
  await A.ctx.setOffline(false);
  await A.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await saved(A.page);
  await B.ctx.setOffline(false);
  await B.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await saved(B.page);
  await syncNow(A.page);
  expect((await item(B.page, i3).innerText()).includes('Counted twice'), 'B shows no double-count badge');
  expect((await item(A.page, i3).innerText()).includes('Counted twice'), 'A shows no double-count badge');
});
await check('Picking the right number clears the flag everywhere', async () => {
  await item(A.page, i3).click();
  await A.page.screenshot({ path: join(OUT, 'flow-double-count.png') });
  await A.page.locator('.banner').getByRole('button').nth(1).click(); // the other person's number
  await A.page.waitForSelector('.sheet', { state: 'detached' });
  await saved(A.page);
  await syncNow(B.page);
  const t = await item(B.page, i3).innerText();
  expect(!t.includes('Counted twice'), 'still flagged on B');
});

console.log('\nMixed units (bagels)');
await check('1 pallet + 5 boxes + 10 bagels = 3,250 bagels', async () => {
  await openArea(A.page, 'Off-site bagel warehouse');
  await item(A.page, 'Bagels, regular').click();
  const lines = A.page.locator('.entry-line');
  const n = await lines.count();
  const typeIn = async (i, digits) => {
    await lines.nth(i).click();
    for (const d of digits) await A.page.locator('.keypad').getByRole('button', { name: d, exact: true }).click();
  };
  expect(n === 3, `expected 3 units, got ${n}`);
  await typeIn(0, '1');
  await typeIn(1, '5');
  await typeIn(2, '10');
  const total = await A.page.locator('.count-total').innerText();
  await A.page.screenshot({ path: join(OUT, 'flow-mixed-units.png') });
  expect(total.includes('3,250'), `total said "${total}"`);
  await A.page.getByRole('button', { name: 'Save', exact: true }).click();
  await A.page.waitForSelector('.sheet', { state: 'detached' });
});
await check('Counters don’t see invoices or month-end', async () => {
  const tabs = await A.page.locator('.tabbar').innerText();
  expect(!/Invoices|Month-end/.test(tabs), `tabs: ${tabs}`);
});
await A.ctx.close();
await B.ctx.close();

console.log('\nManager on a desktop');
const M = await phone('Test Manager', '4826', { viewport: { width: 1366, height: 900 } });
const recs = await M.page.evaluate(async () => {
  const a = JSON.parse(localStorage.getItem('bsb.auth.v1'));
  const r = await fetch('/api/sync', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${a.sessionToken}`, 'x-device': a.deviceToken }, body: JSON.stringify({ mutations: [], cursor: 0, limit: 5000 }) }).then((x) => x.json());
  return r.records;
});
const draft = recs.find((r) => r.type === 'invoice' && r.status === 'draft' && !r.deleted);

await check('Approve the sample draft invoice → Entered, and purchases go up', async () => {
  expect(draft, 'no draft invoice in sample');
  await M.page.evaluate(() => (location.hash = '/month'));
  const before = await M.page.locator('.cogs-row, table.data tfoot').first().innerText();
  await M.page.evaluate((id) => (location.hash = `/invoices/${id}`), draft.id);
  await M.page.getByRole('button', { name: /Approve/ }).first().click();
  // A warning about the unmatched line may ask for confirmation
  const sheet = M.page.locator('.sheet');
  if (await sheet.count()) await sheet.getByRole('button').first().click();
  await M.page.waitForFunction(() => document.body.innerText.includes('Entered'), null, { timeout: 10000 });
  await saved(M.page);
  await M.page.screenshot({ path: join(OUT, 'flow-approved.png') });
  await M.page.evaluate(() => (location.hash = '/month'));
  await M.page.waitForTimeout(400);
  const after = await M.page.locator('table.data tfoot').first().innerText();
  expect(before !== after, 'month totals did not change after approving');
});

await check('Upload an invoice photo → it’s read into a Draft with the photo kept', async () => {
  // Uses the server's practice reader (INVOICE_READER=mock), so no API key or cost
  await M.page.evaluate(() => (location.hash = '/invoices'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await M.page.locator('input[type=file][multiple]').first().setInputFiles({ name: 'invoice.png', mimeType: 'image/png', buffer: png });
  await M.page.waitForFunction(() => location.hash.startsWith('#/invoices/') && !location.hash.includes('/new'), null, { timeout: 10000 });
  await M.page.getByText('Read automatically').waitFor({ timeout: 20000 });
  await saved(M.page);
  const t = await M.page.locator('.page').innerText();
  await M.page.screenshot({ path: join(OUT, 'flow-read-invoice.png') });
  expect(/Draft/.test(t), 'not a draft');
  expect(/CRM CHS PLN|Cream cheese/i.test(t) && t.includes('573.60'), 'lines or total not filled in');
  expect(await M.page.locator('.page img').count(), 'photo not shown');
});

await check('Confirm a review flag with a note → it moves to “confirmed”', async () => {
  await M.page.evaluate(() => (location.hash = '/review'));
  await M.page.waitForTimeout(400);
  const head = await M.page.locator('.segmented').first().innerText();
  const n0 = Number(/To look at \((\d+)\)/.exec(head)?.[1]);
  await M.page.getByRole('button', { name: /It’s right/ }).first().click();
  await M.page.locator('#ask-input').fill('Checked the shelf — e2e test note');
  await M.page.locator('.sheet').getByRole('button').first().click();
  await M.page.waitForTimeout(500);
  const head2 = await M.page.locator('.segmented').first().innerText();
  const n1 = Number(/To look at \((\d+)\)/.exec(head2)?.[1]);
  expect(n1 === n0 - 1, `went from ${n0} to ${n1}`);
});

await check('Reopen November with a reason, look over its flags, then close it again', async () => {
  await M.page.evaluate(() => (location.hash = '/month/2026-11'));
  await M.page.waitForTimeout(500);
  if (await M.page.getByRole('button', { name: /Reopen/ }).count()) {
    await M.page.getByRole('button', { name: /Reopen/ }).click();
    await M.page.locator('#ask-input').fill('e2e test: reopen');
    await M.page.locator('.sheet').getByRole('button', { name: 'Reopen' }).click();
    await M.page.waitForFunction(() => document.querySelector('.large-title')?.textContent?.includes('Open'));
    await saved(M.page);
  }
  // Reopening shouldn't flag old invoices against today's prices
  await M.page.evaluate(() => (location.hash = '/review/2026-11'));
  await M.page.waitForTimeout(500);
  const reviewText = await M.page.locator('.page').innerText();
  expect(!/Cream cheese, plain: \$116\.01/.test(reviewText), 'old invoices compared with today’s price');
  for (let i = 0; i < 30; i++) {
    const btn = M.page.getByRole('button', { name: /It’s right/ }).first();
    if (!(await btn.count())) break;
    await btn.click();
    await M.page.locator('#ask-input').fill('e2e: looked at it');
    await M.page.locator('.sheet').getByRole('button').first().click();
    await M.page.waitForTimeout(250);
  }
  await saved(M.page);
  await M.page.evaluate(() => (location.hash = '/month/2026-11'));
  await M.page.waitForTimeout(500);
  await M.page.getByRole('button', { name: /Close November 2026/ }).click({ timeout: 5000 });
  const sheet = M.page.locator('.sheet');
  await sheet.waitFor({ timeout: 10000 }).catch(() => {});
  const toast = await M.page.locator('.toast').allInnerTexts();
  expect(await sheet.count(), `close was blocked: ${toast.join(' / ')}`);
  await sheet.getByRole('button', { name: 'Close month' }).click();
  await M.page.waitForFunction(() => document.querySelector('.large-title')?.textContent?.includes('Closed'), null, { timeout: 15000 });
});

await check('Change log shows the reopen with its reason and who did it', async () => {
  await M.page.evaluate(() => (location.hash = '/settings/audit'));
  await M.page.waitForTimeout(800);
  const t = await M.page.locator('.page').innerText();
  expect(t.includes('Reopened November 2026: e2e test: reopen') && t.includes('Test Manager'), 'reopen not in change log');
});

await check('Closed month: invoices are locked', async () => {
  const nov = recs.find((r) => r.type === 'invoice' && r.monthKey === '2026-11' && !r.deleted);
  await M.page.evaluate((id) => (location.hash = `/invoices/${id}`), nov.id);
  await M.page.waitForTimeout(400);
  const t = await M.page.locator('.page').innerText();
  expect(/is closed, so this can’t be changed/.test(t), 'no closed-month notice');
});

await check('Owner summary prints on one page', async () => {
  await M.page.evaluate(() => (location.hash = '/reports/summary/2026-11'));
  await M.page.waitForTimeout(500);
  const pdf = await M.page.pdf({ format: 'Letter', printBackground: true, margin: { top: '0.4in', bottom: '0.4in', left: '0.4in', right: '0.4in' } });
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  await M.page.emulateMedia({ media: 'print' });
  await M.page.screenshot({ path: join(OUT, 'flow-owner-summary-print.png'), fullPage: true });
  await M.page.emulateMedia({ media: 'screen' });
  expect(pages === 1, `${pages} pages`);
});
await check('Import items from a pasted spreadsheet: preview, then save', async () => {
  await M.page.evaluate(() => (location.hash = '/catalog/import'));
  await M.page.getByLabel('Item list').fill('Item name\tCategory\tStorage area\tCount unit\tPurchase unit\tUnits per purchase unit\tCost per purchase unit\nImported test item (placeholder)\tFood\tWalk-in\tlb\tcase\t10\t25.00\n\tFood\t\t\t\t\t');
  await M.page.waitForTimeout(300);
  const preview = await M.page.locator('.page').innerText();
  expect(/1 new, 0 updated, 1 skipped/i.test(preview), 'preview counts wrong');
  await M.page.getByRole('button', { name: 'Import 1 item' }).click();
  await M.page.locator('.sheet').getByRole('button', { name: 'Import' }).click();
  await M.page.waitForFunction(() => location.hash === '#/catalog');
  await M.page.getByPlaceholder('Search items, vendors, item #').fill('Imported test');
  await M.page.waitForTimeout(300);
  const list = await M.page.locator('.page').innerText();
  expect(list.includes('Imported test item (placeholder)') && list.includes('$25.00'), 'imported item missing');
});

await check('Download a full backup, then restore it', async () => {
  await saved(M.page);
  await M.page.evaluate(() => (location.hash = '/settings/backup'));
  const [dl] = await Promise.all([M.page.waitForEvent('download'), M.page.getByText('Download a full backup').click()]);
  const file = join(OUT, 'backup-test.json');
  await dl.saveAs(file);
  const { readFileSync } = await import('node:fs');
  const b = JSON.parse(readFileSync(file, 'utf8'));
  expect(b.app === 'bsbagels-inventory' && b.tables.records.length > 500, 'backup file looks wrong');
  await M.page.locator('input[type=file]').setInputFiles(file);
  await M.page.locator('#ask-input').fill('RESTORE');
  await M.page.locator('.sheet').getByRole('button', { name: 'Restore' }).click();
  await M.page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Restored')), null, { timeout: 30000 });
  await saved(M.page);
  await M.page.evaluate(() => (location.hash = '/catalog'));
  await M.page.getByPlaceholder('Search items, vendors, item #').fill('Imported test');
  await M.page.waitForTimeout(400);
  expect((await M.page.locator('.page').innerText()).includes('Imported test item (placeholder)'), 'data missing after restore');
});
await M.ctx.close();

console.log('\nOwner (view only)');
const O = await phone('Sam (sample owner)', '3333');
await check('Owner sees numbers but no edit buttons', async () => {
  await O.page.evaluate(() => (location.hash = '/invoices'));
  await O.page.waitForTimeout(400);
  expect(!(await O.page.getByRole('button', { name: /Snap invoice/ }).count()), 'owner can add invoices');
  await O.page.evaluate(() => (location.hash = '/month'));
  await O.page.waitForTimeout(400);
  expect(!(await O.page.getByRole('button', { name: /Close / }).count()), 'owner can close month');
  expect(!(await O.page.locator('input').count()), 'owner sees input fields on month-end');
});
await O.ctx.close();
await browser.close();

if (failures.length) {
  console.log(`\n${failures.length} failure(s):`);
  failures.forEach((f) => console.log(' - ' + f));
  process.exit(1);
}
console.log('\nAll flows passed.');
