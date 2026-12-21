// Mixed-unit counting. Every item has a small "unit ladder":
//   purchase unit  →  optional in-between packs  →  count unit
// e.g. pallet (2,880) → box (72) → each (1) for bagels, or
//      case (50 lb) → bag (5 lb) → lb for flour.
// Whatever mix someone types ("3 pallets + 7 boxes + 12"), it's converted to
// count units, and the value is quantity × cost per count unit.

import type { CountEntry, Item } from './types';
import { roundCents, type Cents } from './money';

export interface UnitOption {
  name: string;
  /** Count units per one of this unit. */
  factor: number;
}

/** The units someone can count this item in, biggest first. */
export function unitOptions(item: Pick<Item, 'countUnit' | 'purchaseUnit' | 'unitsPerPurchase' | 'packs'>): UnitOption[] {
  const opts: UnitOption[] = [];
  const add = (name: string, factor: number) => {
    const n = name.trim();
    if (!n || !(factor > 0)) return;
    if (opts.some((o) => o.name.toLowerCase() === n.toLowerCase())) return;
    opts.push({ name: n, factor });
  };
  add(item.purchaseUnit, item.unitsPerPurchase);
  for (const p of item.packs ?? []) add(p.name, p.size);
  add(item.countUnit, 1);
  return opts.sort((a, b) => b.factor - a.factor);
}

/** Avoid floating-point fuzz like 0.30000000000000004 lb. */
export function cleanQty(x: number): number {
  return Math.round(x * 10_000) / 10_000;
}

/** Convert a mixed count to count units. Uses today's unit sizes when the unit still exists. */
export function toBaseQty(entries: CountEntry[] | undefined, item?: Pick<Item, 'countUnit' | 'purchaseUnit' | 'unitsPerPurchase' | 'packs'>): number {
  if (!entries || entries.length === 0) return 0;
  const opts = item ? unitOptions(item) : [];
  let total = 0;
  for (const e of entries) {
    if (!Number.isFinite(e.qty)) continue;
    const opt = opts.find((o) => o.name.toLowerCase() === e.unit.toLowerCase());
    total += e.qty * (opt ? opt.factor : e.factor);
  }
  return cleanQty(total);
}

/** Cost of one count unit, in (fractional) cents. */
export function unitCostCents(item: Pick<Item, 'costCents' | 'unitsPerPurchase'>): number {
  if (!(item.unitsPerPurchase > 0)) return 0;
  return item.costCents / item.unitsPerPurchase;
}

/** Extended value = quantity × unit cost, rounded to the cent once. */
export function extendedValueCents(baseQty: number, unitCost: number): Cents {
  return roundCents(baseQty * unitCost);
}

const NO_PLURAL = new Set([
  'each', 'ea', 'lb', 'lbs', 'oz', 'kg', 'g', 'gal', 'qt', 'pt', 'ct', 'dz', 'l', 'ml', 'fl oz', 'pcs', 'pc', '#',
]);

export function plural(unit: string, qty: number): string {
  const u = unit.trim();
  if (qty === 1 || NO_PLURAL.has(u.toLowerCase()) || /s$/i.test(u)) return u;
  if (/(x|ch|sh)$/i.test(u)) return `${u}es`;
  if (/[^aeiou]y$/i.test(u)) return `${u.slice(0, -1)}ies`;
  return `${u}s`;
}

export function fmtQty(qty: number, maxDigits = 2): string {
  return cleanQty(qty).toLocaleString('en-US', { maximumFractionDigits: maxDigits });
}

/** "3 pallets + 7 boxes + 12 each" — only the units actually used. */
export function describeEntries(entries: CountEntry[] | undefined): string {
  const used = (entries ?? []).filter((e) => e.qty);
  if (used.length === 0) return entries && entries.length ? '0' : '';
  return used.map((e) => `${fmtQty(e.qty)} ${plural(e.unit, e.qty)}`).join(' + ');
}

/** Break a count-unit total back into the biggest units, e.g. 9,156 → 3 pallets, 7 boxes, 12 each. */
export function breakdown(baseQty: number, item: Pick<Item, 'countUnit' | 'purchaseUnit' | 'unitsPerPurchase' | 'packs'>): CountEntry[] {
  const opts = unitOptions(item);
  let rest = cleanQty(baseQty);
  const out: CountEntry[] = [];
  opts.forEach((o, i) => {
    const last = i === opts.length - 1;
    const n = last ? cleanQty(rest / o.factor) : Math.floor(cleanQty(rest / o.factor));
    if (n) out.push({ unit: o.name, qty: n, factor: o.factor });
    rest = cleanQty(rest - n * o.factor);
  });
  return out;
}

export function describeBase(baseQty: number, item: Pick<Item, 'countUnit'>): string {
  return `${fmtQty(baseQty)} ${plural(item.countUnit, baseQty)}`;
}
