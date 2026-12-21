import { describe, expect, it } from 'vitest';
import { addDays, addMonths, daysInMonth, diffDays, fmtDate, fmtMonth, isValidDate, lastDay, todayIn, weekStart, weekday } from '../src/shared/dates';
import { fmtMoney, fmtPct, parseMoney, pctOf, roundCents } from '../src/shared/money';
import { breakdown, describeEntries, extendedValueCents, plural, toBaseQty, unitCostCents, unitOptions } from '../src/shared/units';
import { item } from './helpers';

const bagel = item({ id: 'bagel', countUnit: 'each', purchaseUnit: 'box', unitsPerPurchase: 72, packs: [{ name: 'pallet', size: 2880 }], costCents: 2520 });
const flour = item({ id: 'flour', countUnit: 'lb', purchaseUnit: 'case', unitsPerPurchase: 50, packs: [{ name: 'bag', size: 25 }], costCents: 3000 });
const cups = item({ id: 'cups', countUnit: 'each', purchaseUnit: 'case', unitsPerPurchase: 1000, packs: [{ name: 'sleeve', size: 50 }], costCents: 7800 });

describe('unit conversions', () => {
  it('lists units biggest first', () => {
    expect(unitOptions(bagel).map((u) => u.name)).toEqual(['pallet', 'box', 'each']);
    expect(unitOptions(bagel).map((u) => u.factor)).toEqual([2880, 72, 1]);
  });

  it('bagels: pallets + boxes + loose (40 boxes × 72 per pallet)', () => {
    // 3 pallets + 7 boxes + 12 loose = 3×2880 + 7×72 + 12 = 9,156 bagels
    expect(toBaseQty([{ unit: 'pallet', qty: 3, factor: 2880 }, { unit: 'box', qty: 7, factor: 72 }, { unit: 'each', qty: 12, factor: 1 }], bagel)).toBe(9156);
    expect(2880).toBe(40 * 72);
  });

  it('cases + each', () => {
    const it = item({ id: 'x', countUnit: 'each', purchaseUnit: 'case', unitsPerPurchase: 24 });
    expect(toBaseQty([{ unit: 'case', qty: 3, factor: 24 }, { unit: 'each', qty: 7, factor: 1 }], it)).toBe(79);
  });

  it('bags + a partial in lbs, with decimals', () => {
    expect(toBaseQty([{ unit: 'bag', qty: 2, factor: 25 }, { unit: 'lb', qty: 3.5, factor: 1 }], flour)).toBe(53.5);
    expect(toBaseQty([{ unit: 'lb', qty: 0.1, factor: 1 }, { unit: 'lb', qty: 0.2, factor: 1 }], flour)).toBe(0.3);
  });

  it('uses today’s unit size, and falls back to the stored size if a unit was renamed', () => {
    const changed = { ...cups, packs: [{ name: 'sleeve', size: 25 }] };
    expect(toBaseQty([{ unit: 'sleeve', qty: 2, factor: 50 }], changed)).toBe(50);
    expect(toBaseQty([{ unit: 'tube', qty: 2, factor: 50 }], changed)).toBe(100);
  });

  it('cost per count unit and extended value', () => {
    expect(unitCostCents(bagel)).toBeCloseTo(35, 10); // $25.20 / 72
    expect(extendedValueCents(9156, unitCostCents(bagel))).toBe(320460); // $3,204.60
    expect(unitCostCents(flour)).toBe(60); // $30 / 50 lb
    expect(extendedValueCents(53.5, 60)).toBe(3210);
    // 1/3 of a cent per unit rounds once at the line, not per unit
    expect(extendedValueCents(10, 100 / 3)).toBe(333);
  });

  it('never divides by zero', () => {
    expect(unitCostCents({ costCents: 500, unitsPerPurchase: 0 })).toBe(0);
  });

  it('breaks a total back into big units', () => {
    expect(breakdown(9156, bagel)).toEqual([
      { unit: 'pallet', qty: 3, factor: 2880 },
      { unit: 'box', qty: 7, factor: 72 },
      { unit: 'each', qty: 12, factor: 1 },
    ]);
    expect(breakdown(53.5, flour)).toEqual([
      { unit: 'case', qty: 1, factor: 50 },
      { unit: 'lb', qty: 3.5, factor: 1 },
    ]);
  });

  it('describes counts in plain words', () => {
    expect(describeEntries([{ unit: 'box', qty: 7, factor: 72 }, { unit: 'each', qty: 12, factor: 1 }])).toBe('7 boxes + 12 each');
    expect(describeEntries([{ unit: 'case', qty: 0, factor: 1 }])).toBe('0');
    expect(plural('case', 2)).toBe('cases');
    expect(plural('lb', 3)).toBe('lb');
    expect(plural('box', 1)).toBe('box');
  });
});

describe('money', () => {
  it('parses what people type', () => {
    expect(parseMoney('$1,234.56')).toBe(123456);
    expect(parseMoney('12')).toBe(1200);
    expect(parseMoney('12.5')).toBe(1250);
    expect(parseMoney('.99')).toBe(99);
    expect(parseMoney('(12.00)')).toBe(-1200);
    expect(parseMoney('-3.10')).toBe(-310);
    expect(parseMoney('abc')).toBeNull();
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('1.2.3')).toBeNull();
  });

  it('rounds half away from zero, without float drift', () => {
    expect(roundCents(0.5)).toBe(1);
    expect(roundCents(-0.5)).toBe(-1);
    expect(roundCents(1.005 * 100)).toBe(101); // 100.49999… in floating point
    expect(roundCents(2.675 * 100)).toBe(268);
  });

  it('formats', () => {
    expect(fmtMoney(123456)).toBe('$1,234.56');
    expect(fmtMoney(-500)).toBe('−$5.00');
    expect(fmtMoney(500, { sign: true })).toBe('+$5.00');
    expect(fmtMoney(null)).toBe('—');
    expect(fmtPct(28.456)).toBe('28.5%');
  });

  it('percent of: nothing to divide by gives null, not Infinity', () => {
    expect(pctOf(250, 1000)).toBe(25);
    expect(pctOf(250, 0)).toBeNull();
    expect(pctOf(250, null)).toBeNull();
  });
});

describe('dates', () => {
  it('handles month ends and leap years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(daysInMonth('2027-02')).toBe(28);
    expect(daysInMonth('2028-02')).toBe(29);
    expect(lastDay('2026-11')).toBe('2026-11-30');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-01', -1)).toBe('2026-12');
    expect(diffDays('2027-01-02', '2026-12-30')).toBe(3);
  });

  it('weeks start on Monday', () => {
    expect(weekday('2026-12-20')).toBe(0); // a Sunday
    expect(weekStart('2026-12-20')).toBe('2026-12-14');
    expect(weekStart('2026-12-14')).toBe('2026-12-14');
  });

  it('“today” is the store’s local date, not UTC', () => {
    // 2:30 am UTC on Jan 1 is still Dec 31 in Westfield, Indiana
    expect(todayIn('America/Indiana/Indianapolis', new Date('2027-01-01T02:30:00Z'))).toBe('2026-12-31');
    expect(todayIn('America/Indiana/Indianapolis', new Date('2027-01-01T06:00:00Z'))).toBe('2027-01-01');
  });

  it('validates and formats', () => {
    expect(isValidDate('2026-02-30')).toBe(false);
    expect(isValidDate('2026-12-31')).toBe(true);
    expect(fmtMonth('2026-12')).toBe('December 2026');
    expect(fmtDate('2026-12-20', { weekday: true })).toBe('Sun, Dec 20');
  });
});
