import { describe, expect, it } from 'vitest';
import { expectedDates, missingInvoiceAlerts } from '../src/shared/alerts';
import { computeFlags, isAboutTenX, isDigitSwap } from '../src/shared/flags';
import { ids, type AlertResolution, type FlagResolution, type Schedule } from '../src/shared/types';
import { area, count, dataset, invoice, item, loc, month } from './helpers';

describe('typo detection', () => {
  it('about 10× off — an extra or missing zero', () => {
    expect(isAboutTenX(120, 12)).toBe(true);
    expect(isAboutTenX(12, 120)).toBe(true);
    expect(isAboutTenX(100, 12)).toBe(true); // 8.3×
    expect(isAboutTenX(60, 12)).toBe(false); // 5× is a big jump, not a typo
    expect(isAboutTenX(160, 12)).toBe(false); // 13×
    expect(isAboutTenX(0, 12)).toBe(false);
  });

  it('swapped digits', () => {
    expect(isDigitSwap(46, 64)).toBe(true);
    expect(isDigitSwap(132, 123)).toBe(true);
    expect(isDigitSwap(1.5, 5.1)).toBe(true);
    expect(isDigitSwap(46, 46)).toBe(false);
    expect(isDigitSwap(46, 47)).toBe(false);
    expect(isDigitSwap(4, 4)).toBe(false);
    expect(isDigitSwap(46, 4.6)).toBe(false);
  });
});

const cc = item({ id: 'cc', name: 'Cream cheese', countUnit: 'lb', unitsPerPurchase: 30, costCents: 9600, areaIds: ['walkin'] });
const eggs = item({ id: 'eggs', name: 'Eggs', countUnit: 'each', unitsPerPurchase: 180, costCents: 5400, areaIds: ['walkin'] });
const lox = item({ id: 'lox', name: 'Lox', countUnit: 'lb', unitsPerPurchase: 10, costCents: 16000, areaIds: ['walkin'] });
const ham = item({ id: 'ham', name: 'Ham', countUnit: 'lb', unitsPerPurchase: 12, costCents: 6000, areaIds: ['walkin'] });
const lb = (q: number) => [{ unit: 'lb', qty: q, factor: 1 }];

function build(decCounts: ReturnType<typeof count>[], extra: Parameters<typeof dataset>[0] = {}) {
  return dataset({
    items: [cc, eggs, lox, ham],
    areas: [area('walkin', 'Walk-in')],
    counts: [count('2026-11', 'walkin', 'cc', lb(120)), count('2026-11', 'walkin', 'eggs', 312), count('2026-11', 'walkin', 'lox', lb(14)), count('2026-11', 'walkin', 'ham', lb(20)), ...decCounts],
    months: [month('2026-11'), month('2026-12', { areasDone: ['walkin'] })],
    ...extra,
  });
}

describe('review flags', () => {
  it('flags an extra zero, swapped digits, a big drop and a skipped item', () => {
    const ds = build([
      count('2026-12', 'walkin', 'cc', lb(1200)), // 10×
      count('2026-12', 'walkin', 'eggs', 132), // swapped
      count('2026-12', 'walkin', 'lox', lb(4)), // −71%, −$160
    ]);
    const flags = computeFlags(ds, '2026-12', { alerts: [], resolutions: new Map() });
    const types = flags.map((f) => `${f.type}:${f.refs.itemId ?? ''}`);
    expect(types).toContain('typo-10x:cc');
    expect(types).toContain('typo-swap:eggs');
    expect(types).toContain('drop:lox');
    expect(types).toContain('skipped:ham');
    // A typo isn't also reported as a jump
    expect(types).not.toContain('jump:cc');
  });

  it('small changes in dollars aren’t flagged even if the percent is big', () => {
    const cheap = item({ id: 'salt', name: 'Salt', countUnit: 'lb', unitsPerPurchase: 25, costCents: 500, areaIds: ['walkin'] });
    const ds = dataset({
      items: [cheap],
      areas: [area('walkin')],
      counts: [count('2026-11', 'walkin', 'salt', lb(10)), count('2026-12', 'walkin', 'salt', lb(3))],
      months: [month('2026-12', { areasDone: ['walkin'] })],
    });
    expect(computeFlags(ds, '2026-12', { alerts: [], resolutions: new Map() }).filter((f) => f.type === 'drop')).toHaveLength(0);
  });

  it('a confirmation sticks — until the number it was about changes', () => {
    const ds = build([count('2026-12', 'walkin', 'lox', lb(4))]);
    const first = computeFlags(ds, '2026-12', { alerts: [], resolutions: new Map() }).find((f) => f.type === 'drop')!;
    const res: FlagResolution = {
      id: ids.flagres('loc1', '2026-12', first.id),
      type: 'flagres',
      locationId: 'loc1',
      monthKey: '2026-12',
      flagId: first.id,
      fingerprint: first.fingerprint,
      resolution: 'confirmed',
      note: 'Menu change, using less lox',
      by: 'staff1',
      at: 'now',
    };
    const resolutions = new Map([[res.id, res]]);
    expect(computeFlags(ds, '2026-12', { alerts: [], resolutions }).find((f) => f.id === first.id)?.resolved).toBe(true);

    const changed = build([count('2026-12', 'walkin', 'lox', lb(3))]);
    expect(computeFlags(changed, '2026-12', { alerts: [], resolutions }).find((f) => f.id === first.id)?.resolved).toBe(false);
  });

  it('flags a line two people counted from different phones', () => {
    const ds = build([count('2026-12', 'walkin', 'cc', lb(120), { conflict: { otherBy: 'staff2', otherEntries: lb(118), at: 't1' } })]);
    expect(computeFlags(ds, '2026-12', { alerts: [], resolutions: new Map() }).some((f) => f.type === 'double-count')).toBe(true);
  });

  it('flags an invoice on count day until someone says before or after the count', () => {
    const inv = invoice({ id: 'i', deliveryDate: '2026-12-31', monthKey: '2026-12', cutoffConfirmed: true });
    const ds = build([], { invoices: [inv] });
    const f = computeFlags(ds, '2026-12', { alerts: [], resolutions: new Map() }).find((x) => x.type === 'cutoff');
    expect(f?.severity).toBe('high');
    expect(f?.confirmable).toBe(false);
    const ds2 = build([], { invoices: [{ ...inv, countTiming: 'before' }] });
    expect(computeFlags(ds2, '2026-12', { alerts: [], resolutions: new Map() }).some((x) => x.type === 'cutoff')).toBe(false);
  });

  it('flags entered invoices whose lines don’t add up', () => {
    const inv = invoice({ id: 'i', totalCents: 999, lines: [{ id: 'l', description: 'x', kind: 'item', itemId: 'cc', qty: 1, unitPriceCents: 9600, extendedCents: 9600 }], cutoffConfirmed: true });
    const flags = computeFlags(build([], { invoices: [inv] }), '2026-12', { alerts: [], resolutions: new Map() });
    expect(flags.find((f) => f.type === 'invoice-problem')?.detail).toContain('add up');
  });
});

describe('missing-invoice alerts', () => {
  const weekly: Schedule = {
    id: 's1',
    type: 'schedule',
    locationId: 'loc1',
    vendorId: 'v1',
    weekdays: [2], // Tuesdays
    frequency: 'weekly',
    startDate: '2026-11-30',
    active: true,
  };
  const inv = (d: string) => invoice({ id: d, deliveryDate: d });

  it('warns when a scheduled week passes with no invoice', () => {
    // Tuesdays: Dec 1, 8, 15. Today Thursday Dec 17.
    const alerts = missingInvoiceAlerts({ schedules: [weekly], invoices: [inv('2026-12-01'), inv('2026-12-15')], resolutions: new Map(), today: '2026-12-17', graceDays: 1 });
    expect(alerts.map((a) => a.weekStart)).toEqual(['2026-12-07']);
    expect(alerts[0].expected).toEqual(['2026-12-08']);
  });

  it('waits one grace day before warning', () => {
    const at = (today: string) => missingInvoiceAlerts({ schedules: [weekly], invoices: [inv('2026-12-01'), inv('2026-12-08')], resolutions: new Map(), today, graceDays: 1 }).length;
    expect(at('2026-12-16')).toBe(0); // Tue 15 + 1 grace = Wed 16: not yet
    expect(at('2026-12-17')).toBe(1);
  });

  it('a late invoice delivered any day that week clears it; credit memos don’t', () => {
    const credit = { ...inv('2026-12-09'), kind: 'credit' as const };
    expect(missingInvoiceAlerts({ schedules: [weekly], invoices: [inv('2026-12-01'), credit, inv('2026-12-15')], resolutions: new Map(), today: '2026-12-17', graceDays: 1 })).toHaveLength(1);
    expect(missingInvoiceAlerts({ schedules: [weekly], invoices: [inv('2026-12-01'), inv('2026-12-11'), inv('2026-12-15')], resolutions: new Map(), today: '2026-12-17', graceDays: 1 })).toHaveLength(0);
  });

  it('every-other-week schedules only expect deliveries on their weeks', () => {
    const bi: Schedule = { ...weekly, frequency: 'biweekly' };
    expect(expectedDates(bi, '2026-11-30')).toEqual(['2026-12-01']);
    expect(expectedDates(bi, '2026-12-07')).toEqual([]);
    expect(expectedDates(bi, '2026-12-14')).toEqual(['2026-12-15']);
    const alerts = missingInvoiceAlerts({ schedules: [bi], invoices: [inv('2026-12-01')], resolutions: new Map(), today: '2026-12-17', graceDays: 1 });
    expect(alerts.map((a) => a.weekStart)).toEqual(['2026-12-14']);
  });

  it('“no delivery that week” resolves it and keeps the note', () => {
    const id = ids.alertres('loc1', 'v1', '2026-12-07');
    const res: AlertResolution = { id, type: 'alertres', locationId: 'loc1', vendorId: 'v1', weekStart: '2026-12-07', resolution: 'no-delivery', note: 'Holiday', by: 's', at: 't' };
    const [a] = missingInvoiceAlerts({ schedules: [weekly], invoices: [inv('2026-12-01'), inv('2026-12-15')], resolutions: new Map([[id, res]]), today: '2026-12-17', graceDays: 1 });
    expect(a.resolution?.note).toBe('Holiday');
    const ds = dataset({ items: [], areas: [], months: [month('2026-12')] });
    const flag = computeFlags(ds, '2026-12', { alerts: [a], resolutions: new Map() }).find((f) => f.type === 'missing-invoice');
    expect(flag?.resolved).toBe(true);
  });

  it('nothing before the schedule started', () => {
    expect(missingInvoiceAlerts({ schedules: [{ ...weekly, startDate: '2026-12-16' }], invoices: [], resolutions: new Map(), today: '2026-12-17', graceDays: 1 })).toHaveLength(0);
    void loc;
  });
});
