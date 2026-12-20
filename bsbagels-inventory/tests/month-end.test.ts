import { describe, expect, it } from 'vitest';
import { buildSnapshot, computeMonth, itemsInArea } from '../src/shared/compute';
import { closeReadiness, computeFlags } from '../src/shared/flags';
import type { MonthRecord } from '../src/shared/types';
import { area, count, dataset, invoice, item, line, month } from './helpers';

// A tiny shop you can check by hand:
//   Cream cheese: $96 per 30-lb case  → $3.20/lb   (food)
//   Cups:         $78 per 1000        → $0.078 each (paper)
//   Coffee:       $270 per 30-lb case → $9.00/lb   (beverage)
//   Sanitizer:    $48 per 4 jugs      → $12/jug     (cleaning)
const cc = item({ id: 'cc', name: 'Cream cheese', category: 'food', countUnit: 'lb', purchaseUnit: 'case', unitsPerPurchase: 30, costCents: 9600, areaIds: ['walkin', 'line'] });
const cups = item({ id: 'cups', name: 'Cups', category: 'paper', countUnit: 'each', purchaseUnit: 'case', unitsPerPurchase: 1000, costCents: 7800, packs: [{ name: 'sleeve', size: 50 }], areaIds: ['dry'] });
const coffee = item({ id: 'coffee', name: 'Coffee', category: 'beverage', countUnit: 'lb', purchaseUnit: 'case', unitsPerPurchase: 30, costCents: 27000, areaIds: ['dry'] });
const sani = item({ id: 'sani', name: 'Sanitizer', category: 'cleaning', countUnit: 'jug', purchaseUnit: 'case', unitsPerPurchase: 4, costCents: 4800, areaIds: ['dry'] });
const items = [cc, cups, coffee, sani];
const areas = [area('walkin', 'Walk-in'), area('dry', 'Dry storage'), area('line', 'Line')];

const novCounts = [
  count('2026-11', 'walkin', 'cc', [{ unit: 'lb', qty: 100, factor: 1 }]), // $320.00
  count('2026-11', 'line', 'cc', [{ unit: 'lb', qty: 20, factor: 1 }]), //    $64.00
  count('2026-11', 'dry', 'cups', [{ unit: 'sleeve', qty: 20, factor: 50 }]), // 1000 × $0.078 = $78.00
  count('2026-11', 'dry', 'coffee', [{ unit: 'lb', qty: 40, factor: 1 }]), // $360.00
  count('2026-11', 'dry', 'sani', [{ unit: 'jug', qty: 6, factor: 1 }]), //  $72.00
];
const decInvoices = [
  invoice({ id: 'd1', deliveryDate: '2026-12-04', lines: [line({ itemId: 'cc', qty: 10, unitPriceCents: 9600 }), line({ kind: 'fee', qty: 1, unitPriceCents: 495 })] }), // food 960 + 4.95
  invoice({ id: 'd2', deliveryDate: '2026-12-11', lines: [line({ itemId: 'coffee', qty: 2, unitPriceCents: 27000 })] }), // bev 540
  invoice({ id: 'd3', deliveryDate: '2026-12-17', lines: [line({ itemId: 'cups', qty: 2, unitPriceCents: 7800 }), line({ itemId: 'sani', qty: 1, unitPriceCents: 4800 }), line({ kind: 'tax', qty: 1, unitPriceCents: 336 })] }), // paper 156, clean 48, tax 3.36
  invoice({ id: 'cm', kind: 'credit', deliveryDate: '2026-12-18', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 9600 })] }), // food −96
  invoice({ id: 'draft', status: 'draft', deliveryDate: '2026-12-19', lines: [line({ itemId: 'cc', qty: 50, unitPriceCents: 9600 })] }), // NOT counted
  invoice({ id: 'nov', deliveryDate: '2026-11-28', monthKey: '2026-11', lines: [line({ itemId: 'cc', qty: 5, unitPriceCents: 9600 })] }), // other month
];
const decCounts = [
  count('2026-12', 'walkin', 'cc', [{ unit: 'case', qty: 3, factor: 30 }, { unit: 'lb', qty: 5, factor: 1 }]), // 95 lb = $304.00
  count('2026-12', 'line', 'cc', [{ unit: 'lb', qty: 12.5, factor: 1 }]), // $40.00
  count('2026-12', 'dry', 'cups', [{ unit: 'case', qty: 1, factor: 1000 }, { unit: 'sleeve', qty: 10, factor: 50 }]), // 1500 × 0.078 = $117.00
  count('2026-12', 'dry', 'coffee', [{ unit: 'lb', qty: 35, factor: 1 }]), // $315.00
  count('2026-12', 'dry', 'sani', [{ unit: 'jug', qty: 5, factor: 1 }]), // $60.00
];

function closedNovember(): MonthRecord {
  const ds = dataset({ items, areas, counts: novCounts, months: [month('2026-11', { openingInventory: { food: 30000, paper: 9000, beverage: 30000, cleaning: 6000 } })] });
  const snap = buildSnapshot(computeMonth(ds, '2026-11'));
  return month('2026-11', { status: 'closed', snapshot: snap });
}

describe('extended values and totals', () => {
  it('values each line and totals by category and by area', () => {
    const ds = dataset({ items, areas, counts: novCounts });
    const c = computeMonth(ds, '2026-11');
    expect(c.ending.byCategory).toEqual({ food: 38400, paper: 7800, beverage: 36000, cleaning: 7200 });
    expect(c.ending.byArea).toEqual({ walkin: 32000, line: 6400, dry: 51000 });
    expect(c.ending.total).toBe(89400);
    // Totals by area and by category are the same money, sliced two ways
    expect(Object.values(c.ending.byArea).reduce((a, b) => a + b, 0)).toBe(c.ending.total);
  });
});

describe('COGS, food cost %, paper cost %, prime cost', () => {
  const ds = () =>
    dataset({
      items,
      areas,
      counts: [...novCounts, ...decCounts],
      invoices: decInvoices,
      months: [closedNovember(), month('2026-12', { foodSalesCents: 300000, beverageSalesCents: 100000, totalSalesCents: 400000, laborCents: 120000 })],
    });

  it('purchases come straight from the invoice log: Entered/Checked only, by delivery month, credits subtracted', () => {
    const c = computeMonth(ds(), '2026-12');
    expect(c.purchases.byCategory).toEqual({ food: 96000 + 495 - 9600, paper: 15600, beverage: 54000, cleaning: 4800 });
    expect(c.purchases.notCogs).toBe(336);
    expect(c.purchases.invoiceIds.sort()).toEqual(['cm', 'd1', 'd2', 'd3']);
    expect(c.drafts.map((d) => d.id)).toEqual(['draft']);
  });

  it('COGS = beginning + purchases − ending, for each category', () => {
    const c = computeMonth(ds(), '2026-12');
    expect(c.beginning.source).toBe('previous-month');
    expect(c.beginning.byCategory).toEqual({ food: 38400, paper: 7800, beverage: 36000, cleaning: 7200 });
    expect(c.ending.byCategory).toEqual({ food: 34400, paper: 11700, beverage: 31500, cleaning: 6000 });
    // food:     384.00 + 868.95 − 344.00 = 908.95
    // paper:     78.00 + 156.00 − 117.00 = 117.00
    // beverage: 360.00 + 540.00 − 315.00 = 585.00
    // cleaning:  72.00 +  48.00 −  60.00 =  60.00
    expect(c.cogs.byCategory).toEqual({ food: 90895, paper: 11700, beverage: 58500, cleaning: 6000 });
    expect(c.cogs.primeCogs).toBe(90895 + 11700 + 58500);
  });

  it('food cost % = food COGS ÷ food sales; paper % = paper COGS ÷ total sales; prime includes labor, not cleaning', () => {
    const c = computeMonth(ds(), '2026-12');
    expect(c.pct.food).toBeCloseTo((90895 / 300000) * 100, 10); // 30.30%
    expect(c.pct.paper).toBeCloseTo((11700 / 400000) * 100, 10); // 2.93%
    expect(c.pct.beverage).toBeCloseTo((58500 / 100000) * 100, 10);
    expect(c.pct.prime).toBeCloseTo(((90895 + 58500 + 11700 + 120000) / 400000) * 100, 10); // 70.27%
  });

  it('shows the exact formula and numbers behind each total', () => {
    const c = computeMonth(ds(), '2026-12');
    const f = c.figures['cogs.food'];
    expect(f.formula).toBe('Beginning inventory + Purchases − Ending inventory');
    expect(f.parts.map((p) => [p.op, p.value])).toEqual([
      ['', 38400],
      ['+', 86895],
      ['−', 34400],
      ['=', 90895],
    ]);
    const pct = c.figures['pct.food'];
    expect(pct.parts.map((p) => p.value)).toEqual([90895, 300000, c.pct.food]);
    expect(c.figures['purchases.food'].rows?.map((r) => r.valueCents).sort((a, b) => a - b)).toEqual([-9600, 96495]);
    expect(c.figures['purchases.food'].note).toContain('1 Draft');
    expect(c.figures['ending.area.dry'].rows).toHaveLength(3);
  });

  it('without sales, percentages are blank (never divide by zero) and say what’s missing', () => {
    const d = ds();
    d.months.set('2026-12', month('2026-12'));
    const c = computeMonth(d, '2026-12');
    expect(c.pct.food).toBeNull();
    expect(c.pct.prime).toBeNull();
    expect(c.figures['pct.food'].note).toContain('food sales');
    expect(c.figures['pct.prime'].note).toContain('labor');
  });
});

describe('closing and rollover', () => {
  it('locked ending inventory becomes next month’s beginning inventory — to the cent', () => {
    const nov = closedNovember();
    const d = dataset({ items, areas, counts: [...novCounts, ...decCounts], months: [nov, month('2026-12')] });
    expect(computeMonth(d, '2026-12').beginning.byCategory).toEqual(nov.snapshot!.endingByCategory);
  });

  it('a closed month is frozen: later price or count changes don’t touch it', () => {
    const nov = closedNovember();
    const pricier = items.map((i) => ({ ...i, costCents: i.costCents * 2 }));
    const changedCounts = novCounts.map((c) => ({ ...c, entries: [{ unit: c.entries[0].unit, qty: 1, factor: c.entries[0].factor }] }));
    const d = dataset({ items: pricier, areas, counts: changedCounts, months: [nov] });
    const c = computeMonth(d, '2026-11');
    expect(c.closed).toBe(true);
    expect(c.ending.total).toBe(89400);
  });

  it('first month uses typed-in opening balances', () => {
    const d = dataset({ items, areas, counts: novCounts, months: [month('2026-11', { openingInventory: { food: 30000, paper: 9000 } })] });
    const c = computeMonth(d, '2026-11');
    expect(c.beginning.source).toBe('opening-balance');
    expect(c.beginning.byCategory).toEqual({ food: 30000, paper: 9000, beverage: 0, cleaning: 0 });
  });

  it('if last month isn’t closed, beginning inventory is marked provisional', () => {
    const d = dataset({ items, areas, counts: [...novCounts, ...decCounts], months: [month('2026-11'), month('2026-12')] });
    const c = computeMonth(d, '2026-12');
    expect(c.beginning.source).toBe('previous-month-open');
    expect(c.beginning.total).toBe(89400);
  });

  it('a delivery on count day after the count is in next month’s purchases, not this month’s', () => {
    const late = invoice({ id: 'late', deliveryDate: '2026-11-30', countTiming: 'after', monthKey: '2026-12', lines: [line({ itemId: 'cc', qty: 1, unitPriceCents: 9600 })] });
    const d = dataset({ items, areas, counts: novCounts, invoices: [late], months: [month('2026-11')] });
    expect(computeMonth(d, '2026-11').purchases.byCategory.food).toBe(0);
    expect(computeMonth(d, '2026-12').purchases.byCategory.food).toBe(9600);
  });

  it('close is blocked until flags are cleared and sales are entered', () => {
    expect(closeReadiness(month('2026-12'), []).blockers).toEqual(['Enter food sales from Toast.', 'Enter total sales from Toast.']);
    expect(closeReadiness(month('2026-12', { foodSalesCents: 1, totalSalesCents: 1 }), []).ready).toBe(true);
    expect(closeReadiness(month('2026-12', { status: 'closed' }), []).ready).toBe(false);
  });
});

describe('shelf order', () => {
  it('lists items in the saved shelf order, new items last', () => {
    const a = area('dry', 'Dry', ['sani', 'cups']);
    expect(itemsInArea(items, a).map((i) => i.id)).toEqual(['sani', 'cups', 'coffee']);
  });
});

describe('review flags on this data', () => {
  it('flags the Draft invoice and unfinished areas', () => {
    const d = dataset({ items, areas, counts: [...novCounts, ...decCounts], invoices: decInvoices, months: [closedNovember(), month('2026-12')] });
    const flags = computeFlags(d, '2026-12', { alerts: [], resolutions: new Map() });
    expect(flags.some((f) => f.type === 'draft-invoice' && f.refs.invoiceId === 'draft' && f.requiresNote)).toBe(true);
    expect(flags.filter((f) => f.type === 'area-unfinished')).toHaveLength(3);
  });
});
