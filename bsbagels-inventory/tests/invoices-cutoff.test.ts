import { describe, expect, it } from 'vitest';
import { countDateFor, cutoffIssues, effectiveMonth, isNearCutoff, monthForDelivery } from '../src/shared/cutoff';
import {
  adjustmentsCents,
  costUpdatesFromInvoice,
  findDuplicate,
  invoiceBuckets,
  invoiceIssues,
  invoiceNetCents,
  lineAdjustmentCents,
  linesBilledCents,
  mainCategory,
  normalizeInvoiceNumber,
  priceChanges,
  priorCostCents,
  totalDifferenceCents,
} from '../src/shared/invoices';
import { fmtMoney } from '../src/shared/money';
import type { Item, Location } from '../src/shared/types';
import { invoice, item, line, loc, vendor } from './helpers';

const cc = item({ id: 'cc', category: 'food', costCents: 9600 });
const cups = item({ id: 'cups', category: 'paper', costCents: 7800 });
const soap = item({ id: 'soap', category: 'cleaning', costCents: 5200 });
const items = new Map<string, Item>([cc, cups, soap].map((i) => [i.id, i]));
const lookup = (id: string) => items.get(id);

describe('invoice totals', () => {
  it('adds up lines and finds the difference from the printed total', () => {
    const inv = invoice({ id: 'i1', lines: [line({ qty: 2, unitPriceCents: 9600, itemId: 'cc' }), line({ qty: 1, unitPriceCents: 495, kind: 'fee' })], totalCents: 19695 });
    expect(linesBilledCents(inv)).toBe(19695);
    expect(totalDifferenceCents(inv)).toBe(0);
    expect(totalDifferenceCents({ ...inv, totalCents: 19700 })).toBe(-5);
  });

  it('warns when lines don’t add up to the invoice total', () => {
    const inv = invoice({ id: 'i1', lines: [line({ qty: 2, unitPriceCents: 9600, itemId: 'cc' })], totalCents: 20000 });
    const issues = invoiceIssues(inv, { items: lookup, others: [], priceChangePct: 10, fmt: (c) => fmtMoney(c) });
    const mismatch = issues.find((i) => i.code === 'total-mismatch');
    expect(mismatch?.message).toContain('$192.00');
    expect(mismatch?.message).toContain('$200.00');
    expect(mismatch?.message).toContain('off by $8.00');
  });

  it('catches qty × price that doesn’t match the extended amount', () => {
    const inv = invoice({ id: 'i1', lines: [line({ qty: 3, unitPriceCents: 1000, extendedCents: 3300, itemId: 'cc' })] });
    const issues = invoiceIssues(inv, { items: lookup, others: [], priceChangePct: 10, fmt: (c) => fmtMoney(c) });
    expect(issues.some((i) => i.code === 'line-math')).toBe(true);
  });

  it('category-mode invoices add up their category amounts', () => {
    const inv = invoice({ id: 'i2', entryMode: 'categories', categoryAmounts: { food: 30000, paper: 5000 }, totalCents: 35000 });
    expect(linesBilledCents(inv)).toBe(35000);
    expect(invoiceBuckets(inv, lookup)).toEqual({ food: 30000, paper: 5000, beverage: 0, cleaning: 0, notCogs: 0 });
  });
});

describe('credits, returns and shorts', () => {
  it('shorted and returned quantities reduce that line', () => {
    const l = line({ qty: 4, unitPriceCents: 9600, itemId: 'cc', shortQty: 1, returnedQty: 1 });
    expect(lineAdjustmentCents(l)).toBe(19200);
    const inv = invoice({ id: 'i1', lines: [l] });
    expect(adjustmentsCents(inv)).toBe(19200);
    expect(invoiceBuckets(inv, lookup).food).toBe(38400 - 19200);
  });

  it('can’t short more than was billed', () => {
    expect(lineAdjustmentCents(line({ qty: 2, unitPriceCents: 100, shortQty: 5 }))).toBe(200);
    expect(lineAdjustmentCents(line({ qty: 2, unitPriceCents: 100, shortQty: -3 }))).toBe(0);
  });

  it('a credit memo reduces purchases in the right category', () => {
    const credit = invoice({ id: 'cm1', kind: 'credit', lines: [line({ qty: 1, unitPriceCents: 9600, itemId: 'cc' })], totalCents: 9600 });
    expect(invoiceBuckets(credit, lookup).food).toBe(-9600);
    expect(invoiceNetCents(credit, lookup)).toBe(-9600);
  });

  it('a credit memo for a short already recorded on the invoice is not counted twice', () => {
    const credit = invoice({ id: 'cm1', kind: 'credit', creditAlreadyRecorded: true, lines: [line({ qty: 1, unitPriceCents: 9600, itemId: 'cc' })] });
    expect(invoiceNetCents(credit, lookup)).toBe(0);
  });
});

describe('which category each dollar goes to', () => {
  it('items go to their catalog category; fees follow the invoice’s main category; tax/deposits/non-inventory stay out of COGS', () => {
    const inv = invoice({
      id: 'i1',
      vendorId: 'v1',
      lines: [
        line({ qty: 1, unitPriceCents: 7800, itemId: 'cups' }),
        line({ qty: 2, unitPriceCents: 5200, itemId: 'soap' }),
        line({ qty: 1, unitPriceCents: 495, kind: 'fee' }),
        line({ qty: 1, unitPriceCents: 728, kind: 'tax' }),
        line({ qty: 1, unitPriceCents: 1500, kind: 'deposit' }),
        line({ qty: 1, unitPriceCents: 2500, kind: 'other' }),
      ],
    });
    // main category: cleaning ($104) beats paper ($78)
    expect(mainCategory(inv, lookup)).toBe('cleaning');
    expect(invoiceBuckets(inv, lookup, vendor('v1', 'paper'))).toEqual({
      food: 0,
      paper: 7800,
      beverage: 0,
      cleaning: 10400 + 495,
      notCogs: 728 + 1500 + 2500,
    });
  });

  it('unmatched lines use the category picked for them, else the vendor’s main category', () => {
    const inv = invoice({ id: 'i1', lines: [line({ qty: 1, unitPriceCents: 1000, category: 'beverage' }), line({ qty: 1, unitPriceCents: 500 })] });
    const b = invoiceBuckets(inv, lookup, vendor('v1', 'paper'));
    expect(b.beverage).toBe(1000);
    expect(b.paper).toBe(500);
  });

  it('every dollar lands in exactly one bucket (net = printed total − adjustments)', () => {
    const inv = invoice({
      id: 'i1',
      lines: [line({ qty: 3, unitPriceCents: 9600, itemId: 'cc', shortQty: 1 }), line({ qty: 1, unitPriceCents: 495, kind: 'fee' }), line({ qty: 1, unitPriceCents: 300, kind: 'tax' })],
    });
    expect(invoiceNetCents(inv, lookup)).toBe(inv.totalCents - adjustmentsCents(inv));
  });
});

describe('duplicate invoice numbers', () => {
  it('normalizes invoice numbers', () => {
    expect(normalizeInvoiceNumber(' 00123-a ')).toBe('123A');
    expect(normalizeInvoiceNumber('INV 0042')).toBe('INV0042');
  });

  it('finds same vendor + same number, ignoring formatting and deleted ones', () => {
    const a = invoice({ id: 'a', invoiceNumber: '104-820' });
    const b = invoice({ id: 'b', invoiceNumber: '104820' });
    const c = invoice({ id: 'c', invoiceNumber: '104820', vendorId: 'v2' });
    const d = invoice({ id: 'd', invoiceNumber: '104820', deleted: true });
    expect(findDuplicate(b, [a, c, d])?.id).toBe('a');
    expect(findDuplicate(c, [a, b, d])).toBeUndefined();
    expect(findDuplicate(b, [c, d])).toBeUndefined();
  });

  it('a credit memo may share a number with an invoice', () => {
    const a = invoice({ id: 'a', invoiceNumber: '555' });
    const cm = invoice({ id: 'cm', invoiceNumber: '555', kind: 'credit' });
    expect(findDuplicate(cm, [a])).toBeUndefined();
  });

  it('a duplicate blocks approval until confirmed', () => {
    const a = invoice({ id: 'a', invoiceNumber: '555' });
    const b = invoice({ id: 'b', invoiceNumber: '555' });
    const ctx = { items: lookup, others: [a], priceChangePct: 10, fmt: (c: number) => fmtMoney(c) };
    expect(invoiceIssues(b, ctx).find((i) => i.code === 'duplicate')?.level).toBe('error');
    expect(invoiceIssues({ ...b, duplicateConfirmed: true }, ctx).some((i) => i.code === 'duplicate')).toBe(false);
  });
});

describe('price changes', () => {
  it('flags changes over 10%, not exactly 10%', () => {
    const at10 = invoice({ id: 'x', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 10560 })] }); // +10.0%
    const over = invoice({ id: 'y', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 10570 })] }); // +10.1%
    const down = invoice({ id: 'z', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 8600 })] }); // −10.4%
    expect(priceChanges(at10, lookup, 10)).toHaveLength(0);
    expect(priceChanges(over, lookup, 10)[0].pct).toBeCloseTo(10.104, 2);
    expect(priceChanges(down, lookup, 10)[0].pct).toBeLessThan(-10);
  });

  it('compares an old invoice with the price at the time, not today’s price', () => {
    // Nov 5 $96 → Nov 19 $97 (fine) → Dec 17 $116 raised the catalog price
    const nov5 = invoice({ id: 'a', deliveryDate: '2026-11-05', status: 'entered', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 9600 })] });
    const nov19 = invoice({ id: 'b', deliveryDate: '2026-11-19', status: 'checked', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 9700 })] });
    const dec17 = invoice({ id: 'c', deliveryDate: '2026-12-17', status: 'entered', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 11601 })] });
    const history = [nov5, nov19, dec17];
    const now = { ...cc, costCents: 11601, costSource: { invoiceId: 'c', date: '2026-12-17' } };
    const look = () => now;
    expect(priorCostCents('cc', nov19, history, now)).toBe(9600);
    expect(priceChanges(nov19, look, 10, history)).toHaveLength(0);
    // The December invoice itself is still a +19.6% jump from November's price
    expect(priceChanges(dec17, look, 10, history)[0].oldCents).toBe(9700);
    // The first invoice ever, after a later invoice set the price: nothing to compare with
    expect(priorCostCents('cc', nov5, history, now)).toBeNull();
    // Drafts and deleted invoices never count as "the price at the time"
    const draft = invoice({ id: 'd', deliveryDate: '2026-11-10', status: 'draft', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 1 })] });
    expect(priorCostCents('cc', nov19, [...history, draft], now)).toBe(9600);
  });

  it('uses a price typed in by hand when it’s newer than the last invoice', () => {
    const nov5 = invoice({ id: 'a', deliveryDate: '2026-11-05', status: 'entered', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 9600 })] });
    const typed = { ...cc, costCents: 12000, costSource: { invoiceId: null, date: '2026-11-10', manual: true } };
    const nov20 = invoice({ id: 'b', deliveryDate: '2026-11-20', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 12100 })] });
    expect(priorCostCents('cc', nov20, [nov5], typed)).toBe(12000);
    expect(priceChanges(nov20, () => typed, 10, [nov5])).toHaveLength(0);
    // …but not for an invoice delivered before it was typed in
    const nov8 = invoice({ id: 'e', deliveryDate: '2026-11-08', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 9650 })] });
    expect(priorCostCents('cc', nov8, [nov5], typed)).toBe(9600);
  });

  it('converts invoice units to purchase units before comparing', () => {
    // Billed per half-case at $48 → $96 per case: no change
    const inv = invoice({ id: 'h', lines: [line({ itemId: 'cc', qty: 2, unitPriceCents: 4800, unitsPerInvoiceUnit: 0.5 })] });
    expect(priceChanges(inv, lookup, 10)).toHaveLength(0);
  });

  it('updates item cost from the latest approved invoice, never from an older one', () => {
    const newer = invoice({ id: 'n', deliveryDate: '2026-12-15', status: 'entered', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 9900 })] });
    const [u] = costUpdatesFromInvoice(newer, lookup);
    expect(u.costCents).toBe(9900);
    expect(u.costSource).toEqual({ invoiceId: 'n', date: '2026-12-15' });

    const withNewer = { ...cc, costCents: 9900, costSource: { invoiceId: 'n', date: '2026-12-15' } };
    const older = invoice({ id: 'o', deliveryDate: '2026-12-01', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 9000 })] });
    expect(costUpdatesFromInvoice(older, () => withNewer)).toHaveLength(0);
  });

  it('drafts and credit memos never change costs', () => {
    const draft = invoice({ id: 'd', status: 'draft', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 1 })] });
    const credit = invoice({ id: 'c', kind: 'credit', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 1 })] });
    expect(costUpdatesFromInvoice(draft, lookup)).toHaveLength(0);
    expect(costUpdatesFromInvoice(credit, lookup)).toHaveLength(0);
  });
});

describe('month cutoff', () => {
  const lastDayCount: Location = { ...loc, countTiming: 'after-close-last-day' };
  const firstDayCount: Location = { ...loc, countTiming: 'before-open-first-day' };

  it('normally goes by delivery date', () => {
    expect(monthForDelivery('2026-12-15', lastDayCount, null).monthKey).toBe('2026-12');
    expect(monthForDelivery('2027-01-01', lastDayCount, null).monthKey).toBe('2027-01');
  });

  it('count date defaults to the last day (or the 1st, if you count before opening)', () => {
    expect(countDateFor('2026-12', lastDayCount)).toBe('2026-12-31');
    expect(countDateFor('2026-12', firstDayCount)).toBe('2027-01-01');
    expect(countDateFor('2026-12', lastDayCount, { countDate: '2026-12-30' })).toBe('2026-12-30');
  });

  it('count day: before the count → this month; after the count → next month', () => {
    expect(monthForDelivery('2026-12-31', lastDayCount, 'before').monthKey).toBe('2026-12');
    expect(monthForDelivery('2026-12-31', lastDayCount, 'after').monthKey).toBe('2027-01');
    expect(monthForDelivery('2026-12-31', lastDayCount, null)).toEqual({ monthKey: '2026-12', countDayOf: '2026-12', afterEarlyCount: false });
  });

  it('counting before opening on the 1st: a delivery that morning before the count belongs to the month being closed', () => {
    expect(monthForDelivery('2027-01-01', firstDayCount, 'before').monthKey).toBe('2026-12');
    expect(monthForDelivery('2027-01-01', firstDayCount, 'after').monthKey).toBe('2027-01');
    expect(monthForDelivery('2026-12-31', firstDayCount, null).monthKey).toBe('2026-12');
  });

  it('early count (Dec 30): a delivery on Dec 31 belongs to January', () => {
    const months = (mk: string) => (mk === '2026-12' ? { countDate: '2026-12-30' } : undefined);
    expect(monthForDelivery('2026-12-31', lastDayCount, null, months)).toEqual({ monthKey: '2027-01', countDayOf: null, afterEarlyCount: true });
  });

  it('late count (Jan 2): a delivery on Jan 1 is still December', () => {
    const months = (mk: string) => (mk === '2026-12' ? { countDate: '2027-01-02' } : undefined);
    expect(monthForDelivery('2027-01-01', lastDayCount, null, months).monthKey).toBe('2026-12');
    expect(monthForDelivery('2027-01-03', lastDayCount, null, months).monthKey).toBe('2027-01');
  });

  it('a manager’s deliberate choice wins', () => {
    expect(effectiveMonth({ deliveryDate: '2026-12-02', countTiming: null, monthOverride: '2026-11' }, lastDayCount)).toBe('2026-11');
  });

  it('flags deliveries within 3 days of month-end, on either side', () => {
    expect(isNearCutoff('2026-12-28', 3)).toBe(false);
    expect(isNearCutoff('2026-12-29', 3)).toBe(true);
    expect(isNearCutoff('2026-12-31', 3)).toBe(true);
    expect(isNearCutoff('2027-01-03', 3)).toBe(true);
    expect(isNearCutoff('2027-01-04', 3)).toBe(false);
    expect(isNearCutoff('2027-02-26', 3)).toBe(true); // February has 28 days
    expect(isNearCutoff('2027-02-25', 3)).toBe(false);
  });

  it('asks before/after on count day, and stops asking once answered or confirmed', () => {
    const base = { deliveryDate: '2026-12-31', invoiceDate: '2026-12-31', countTiming: null, monthOverride: null, cutoffConfirmed: false };
    const issues = cutoffIssues(base, lastDayCount);
    expect(issues.find((i) => i.code === 'count-day')?.blocking).toBe(true);
    expect(issues.some((i) => i.code === 'near-cutoff')).toBe(true);
    const answered = cutoffIssues({ ...base, countTiming: 'after' as const, cutoffConfirmed: true }, lastDayCount);
    expect(answered).toHaveLength(0);
  });

  it('notices an invoice dated in a different month than delivered', () => {
    const i = cutoffIssues({ deliveryDate: '2026-12-01', invoiceDate: '2026-11-30', countTiming: null, monthOverride: null, cutoffConfirmed: false }, lastDayCount);
    expect(i.some((x) => x.code === 'dated-other-month')).toBe(true);
  });
});
