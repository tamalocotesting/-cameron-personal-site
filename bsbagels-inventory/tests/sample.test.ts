import { describe, expect, it } from 'vitest';
import { missingInvoiceAlerts } from '../src/shared/alerts';
import { computeMonth, type Dataset } from '../src/shared/compute';
import { addMonths } from '../src/shared/dates';
import { computeFlags } from '../src/shared/flags';
import { findDuplicate, invoiceIssues } from '../src/shared/invoices';
import { fmtMoney } from '../src/shared/money';
import { DEFAULT_AREAS, generateSample, type AreaKey } from '../src/shared/sample';
import { CATEGORIES, type AlertResolution, type Area, type CountLine, type FlagResolution, type Invoice, type Item, type MonthRecord, type Schedule, type Vendor } from '../src/shared/types';
import { loc } from './helpers';

function makeSample(today = '2026-12-20') {
  const areaKeys = {} as Record<AreaKey, string>;
  const areas: Area[] = DEFAULT_AREAS.map((a, i) => {
    areaKeys[a.key] = `area_${a.key}`;
    return { id: `area_${a.key}`, type: 'area', locationId: 'loc1', name: a.name, sortOrder: i, itemOrder: [], offsite: a.offsite };
  });
  const out = generateSample({ location: loc, areas, areaKeys, managerId: 'mgr', counterIds: ['c1', 'c2'], today });
  const of = <T,>(t: string) => out.records.filter((r) => r.type === t) as unknown as T[];
  const ds: Dataset = {
    location: loc,
    items: new Map(of<Item>('item').map((i) => [i.id, i])),
    areas: out.areas,
    vendors: new Map(of<Vendor>('vendor').map((v) => [v.id, v])),
    invoices: of<Invoice>('invoice'),
    counts: of<CountLine>('count'),
    months: new Map(of<MonthRecord>('month').map((m) => [m.monthKey, m])),
  };
  return { out, ds, of };
}

describe('sample data', () => {
  const { out, ds, of } = makeSample();

  it('is all clearly marked as sample', () => {
    expect(out.records.length).toBeGreaterThan(300);
    expect(out.records.every((r) => r.sample === true)).toBe(true);
    expect(of<Vendor>('vendor').every((v) => v.name.includes('(sample)'))).toBe(true);
  });

  it('has five closed months whose numbers check out, then the current month open', () => {
    const months = [...ds.months.values()].sort((a, b) => a.monthKey.localeCompare(b.monthKey));
    expect(months.map((m) => m.status)).toEqual(['closed', 'closed', 'closed', 'closed', 'closed', 'open']);
    for (const m of months.filter((x) => x.status === 'closed')) {
      const s = m.snapshot!;
      for (const c of CATEGORIES) expect(s.cogsByCategory[c]).toBe(s.beginningByCategory[c] + s.purchasesByCategory[c] - s.endingByCategory[c]);
      expect(s.foodCostPct).toBeGreaterThan(20);
      expect(s.foodCostPct).toBeLessThan(40);
      // Rollover: next month's beginning = this month's ending
      const next = ds.months.get(addMonths(m.monthKey, 1))!;
      if (next.status === 'closed') expect(next.snapshot!.beginningByCategory).toEqual(s.endingByCategory);
      else expect(computeMonth(ds, next.monthKey).beginning.byCategory).toEqual(s.endingByCategory);
    }
  });

  it('closed months have no open review flags (the app won’t close a month with any)', () => {
    const res = new Map(of<FlagResolution>('flagres').map((r) => [r.id, r]));
    const alertRes = new Map(of<AlertResolution>('alertres').map((r) => [r.id, r]));
    const alerts = missingInvoiceAlerts({ schedules: of<Schedule>('schedule'), invoices: ds.invoices, resolutions: alertRes, today: '2026-12-20', graceDays: loc.missingGraceDays });
    for (const m of [...ds.months.values()].filter((x) => x.status === 'closed')) {
      const open = computeFlags(ds, m.monthKey, { alerts, resolutions: res }).filter((f) => !f.resolved);
      expect(open.map((f) => f.title)).toEqual([]);
    }
  });

  it('has the demo cases: one Draft with a price jump and a new item, a credit, a short, a handwritten ticket', () => {
    const cur = ds.invoices.filter((i) => i.monthKey === '2026-12');
    const draft = cur.find((i) => i.status === 'draft')!;
    expect(draft.id).toBe(out.draftInvoiceId);
    const issues = invoiceIssues(draft, { items: (id) => ds.items.get(id), others: ds.invoices, priceChangePct: 10, fmt: (c) => fmtMoney(c) });
    expect(issues.map((i) => i.code)).toEqual(expect.arrayContaining(['price-change', 'unmatched']));
    expect(issues.some((i) => i.code === 'total-mismatch')).toBe(false);
    expect(cur.some((i) => i.kind === 'credit')).toBe(true);
    expect(cur.some((i) => i.lines.some((l) => l.shortQty))).toBe(true);
    expect(cur.some((i) => i.entryMode === 'categories')).toBe(true);
    expect(cur.every((i) => i.deliveryDate <= '2026-12-20')).toBe(true);
  });

  it('has no accidental duplicate invoice numbers', () => {
    for (const inv of ds.invoices) expect(findDuplicate(inv, ds.invoices)).toBeUndefined();
  });

  it('has one open missing-invoice alert this month and one resolved last month', () => {
    const res = new Map(of<AlertResolution>('alertres').map((r) => [r.id, r]));
    const alerts = missingInvoiceAlerts({ schedules: of<Schedule>('schedule'), invoices: ds.invoices, resolutions: res, today: '2026-12-20', graceDays: 1 });
    expect(alerts.filter((a) => !a.resolution)).toHaveLength(1);
    expect(alerts.filter((a) => a.resolution)).toHaveLength(1);
  });

  it('the half-done December count shows a 10× typo and swapped digits in Review', () => {
    const res = new Map(of<AlertResolution>('alertres').map((r) => [r.id, r]));
    const alerts = missingInvoiceAlerts({ schedules: of<Schedule>('schedule'), invoices: ds.invoices, resolutions: res, today: '2026-12-20', graceDays: 1 });
    const flags = computeFlags(ds, '2026-12', { alerts, resolutions: new Map() });
    const types = new Set(flags.map((f) => f.type));
    for (const t of ['typo-10x', 'typo-swap', 'draft-invoice', 'missing-invoice', 'skipped', 'area-unfinished', 'cutoff'] as const) {
      expect(types, t).toContain(t);
    }
  });

  it('works whatever day it’s loaded', () => {
    const { ds: other } = makeSample('2027-03-02');
    expect([...other.months.keys()].sort()).toEqual(['2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03']);
  });
});
