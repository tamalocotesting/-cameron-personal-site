// Invoice math and error checks: line totals, credits/shorts/returns, which
// category each dollar belongs to, duplicate invoice numbers, price changes.

import { roundCents, sum, type Cents } from './money';
import {
  BUCKETS,
  CATEGORIES,
  emptyByBucket,
  type Bucket,
  type Category,
  type Invoice,
  type InvoiceLine,
  type Item,
  type Vendor,
} from './types';

type ItemLookup = (id: string) => (Pick<Item, 'category' | 'costCents' | 'name'> & Partial<Pick<Item, 'costSource'>>) | undefined;

/** What the lines add up to, as billed (before shorts/returns). */
export function linesBilledCents(inv: Pick<Invoice, 'entryMode' | 'lines' | 'categoryAmounts'>): Cents {
  if (inv.entryMode === 'categories') {
    return sum(BUCKETS.map((b) => inv.categoryAmounts?.[b] ?? 0));
  }
  return sum(inv.lines.map((l) => l.extendedCents || 0));
}

/** qty × unit price, the way the vendor should have multiplied it. */
export function expectedExtended(line: Pick<InvoiceLine, 'qty' | 'unitPriceCents'>): Cents {
  return roundCents((line.qty || 0) * (line.unitPriceCents || 0));
}

/** Value of what was billed but shorted or returned on this line. */
export function lineAdjustmentCents(line: Pick<InvoiceLine, 'qty' | 'shortQty' | 'returnedQty' | 'unitPriceCents'>): Cents {
  const missing = Math.min(Math.max(0, (line.shortQty || 0) + (line.returnedQty || 0)), Math.max(0, line.qty || 0));
  return roundCents(missing * (line.unitPriceCents || 0));
}

export function adjustmentsCents(inv: Pick<Invoice, 'entryMode' | 'lines'>): Cents {
  if (inv.entryMode !== 'lines') return 0;
  return sum(inv.lines.map(lineAdjustmentCents));
}

/** The difference between the lines and the printed total (0 means it adds up). */
export function totalDifferenceCents(inv: Pick<Invoice, 'entryMode' | 'lines' | 'categoryAmounts' | 'totalCents'>): Cents {
  return linesBilledCents(inv) - (inv.totalCents || 0);
}

/** The category an invoice is "mostly" — used for delivery fees. */
export function mainCategory(
  inv: Pick<Invoice, 'lines' | 'entryMode' | 'categoryAmounts'>,
  items: ItemLookup,
  vendor?: Pick<Vendor, 'mainCategory'>,
): Category {
  const totals: Record<Category, number> = { food: 0, paper: 0, beverage: 0, cleaning: 0 };
  if (inv.entryMode === 'categories') {
    for (const c of CATEGORIES) totals[c] = inv.categoryAmounts?.[c] ?? 0;
  } else {
    for (const l of inv.lines) {
      if (l.kind !== 'item') continue;
      const cat = (l.itemId && items(l.itemId)?.category) || l.category;
      if (cat) totals[cat] += l.extendedCents || 0;
    }
  }
  let best: Category | null = null;
  for (const c of CATEGORIES) if (totals[c] > 0 && (best === null || totals[c] > totals[best])) best = c;
  return best ?? vendor?.mainCategory ?? 'food';
}

export function lineBucket(line: InvoiceLine, items: ItemLookup, main: Category, vendor?: Pick<Vendor, 'mainCategory'>): Bucket {
  switch (line.kind) {
    case 'item': {
      const item = line.itemId ? items(line.itemId) : undefined;
      return item?.category ?? line.category ?? vendor?.mainCategory ?? main;
    }
    case 'fee':
      return main;
    default:
      return 'notCogs';
  }
}

/**
 * How much this invoice adds to (or, for a credit memo, takes away from)
 * purchases in each bucket, after shorts and returns.
 */
export function invoiceBuckets(
  inv: Pick<Invoice, 'kind' | 'entryMode' | 'lines' | 'categoryAmounts' | 'creditAlreadyRecorded'>,
  items: ItemLookup,
  vendor?: Pick<Vendor, 'mainCategory'>,
): Record<Bucket, Cents> {
  const out = emptyByBucket();
  const sign = inv.kind === 'credit' ? -1 : 1;
  if (inv.kind === 'credit' && inv.creditAlreadyRecorded) return out;
  if (inv.entryMode === 'categories') {
    for (const b of BUCKETS) out[b] = sign * (inv.categoryAmounts?.[b] ?? 0);
    return out;
  }
  const main = mainCategory(inv, items, vendor);
  for (const l of inv.lines) {
    const net = (l.extendedCents || 0) - lineAdjustmentCents(l);
    out[lineBucket(l, items, main, vendor)] += sign * net;
  }
  return out;
}

export function invoiceNetCents(
  inv: Parameters<typeof invoiceBuckets>[0],
  items: ItemLookup,
  vendor?: Pick<Vendor, 'mainCategory'>,
): Cents {
  return sum(Object.values(invoiceBuckets(inv, items, vendor)));
}

export function normalizeInvoiceNumber(n: string): string {
  return (n || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+(?=.)/, '');
}

/** Another live invoice from the same vendor with the same number (and same kind). */
export function findDuplicate<T extends Pick<Invoice, 'id' | 'vendorId' | 'invoiceNumber' | 'kind' | 'deleted'>>(
  inv: Pick<Invoice, 'id' | 'vendorId' | 'invoiceNumber' | 'kind'>,
  all: Iterable<T>,
): T | undefined {
  const key = normalizeInvoiceNumber(inv.invoiceNumber);
  if (!key || !inv.vendorId) return undefined;
  for (const other of all) {
    if (other.id === inv.id || other.deleted) continue;
    if (other.vendorId === inv.vendorId && other.kind === inv.kind && normalizeInvoiceNumber(other.invoiceNumber) === key) {
      return other;
    }
  }
  return undefined;
}

export interface PriceChange {
  lineId: string;
  itemId: string;
  itemName: string;
  oldCents: Cents;
  newCents: Cents;
  pct: number;
  confirmed: boolean;
}

/** New cost of one purchase unit implied by this line. */
export function linePurchaseUnitCost(line: Pick<InvoiceLine, 'unitPriceCents' | 'unitsPerInvoiceUnit'>): Cents {
  const per = line.unitsPerInvoiceUnit && line.unitsPerInvoiceUnit > 0 ? line.unitsPerInvoiceUnit : 1;
  return roundCents((line.unitPriceCents || 0) / per);
}

/**
 * The price an item had just before this invoice: the latest approved invoice
 * line for it delivered earlier, or a price typed in by hand since then. So an
 * old invoice is compared with the price at the time, not with today's price —
 * reopening last month doesn't flag every invoice because prices moved since.
 */
export function priorCostCents(
  itemId: string,
  inv: Partial<Pick<Invoice, 'id' | 'deliveryDate'>>,
  others: readonly Invoice[],
  item: Pick<Item, 'costCents'> & Partial<Pick<Item, 'costSource'>>,
): Cents | null {
  const src = item.costSource;
  const date = inv.deliveryDate;
  let best: { date: string; cost: Cents } | null = null;
  if (date) {
    for (const o of others) {
      if (o.id === inv.id || o.deleted || o.status === 'draft' || o.kind !== 'invoice' || o.entryMode !== 'lines' || !(o.deliveryDate < date)) continue;
      if (best && o.deliveryDate <= best.date) continue;
      for (const l of o.lines) {
        if (l.kind !== 'item' || l.itemId !== itemId) continue;
        const c = linePurchaseUnitCost(l);
        if (c > 0) best = { date: o.deliveryDate, cost: c };
      }
    }
  }
  const handTyped = !!src?.manual && !!src.date && (!date || src.date <= date);
  if (best && !(handTyped && src!.date! >= best.date)) return best.cost;
  if (!(item.costCents > 0)) return null;
  // No earlier invoice: use the catalog price, unless it came from this invoice or a later one
  if (!src || (!src.invoiceId && (!src.date || !date || src.date <= date))) return item.costCents;
  if (src.invoiceId && src.invoiceId !== inv.id && (!src.date || !date || src.date <= date)) return item.costCents;
  return null;
}

/**
 * Lines whose price moved more than `thresholdPct` from the price before this
 * invoice. Without the invoice history, compares with the item's current cost.
 */
export function priceChanges(
  inv: Pick<Invoice, 'lines' | 'entryMode'> & Partial<Pick<Invoice, 'id' | 'deliveryDate'>>,
  items: ItemLookup,
  thresholdPct: number,
  history?: readonly Invoice[],
): PriceChange[] {
  if (inv.entryMode !== 'lines') return [];
  const out: PriceChange[] = [];
  for (const l of inv.lines) {
    if (l.kind !== 'item' || !l.itemId) continue;
    const item = items(l.itemId);
    if (!item) continue;
    const old = history ? priorCostCents(l.itemId, inv, history, item) : item.costCents;
    if (old == null || !(old > 0)) continue;
    const next = linePurchaseUnitCost(l);
    if (!(next > 0)) continue;
    const pct = ((next - old) / old) * 100;
    if (Math.abs(pct) > thresholdPct + 1e-9) {
      out.push({
        lineId: l.id,
        itemId: l.itemId,
        itemName: item.name,
        oldCents: old,
        newCents: next,
        pct,
        confirmed: !!l.priceConfirmed,
      });
    }
  }
  return out;
}

export function unmatchedLines(inv: Pick<Invoice, 'lines' | 'entryMode'>): InvoiceLine[] {
  if (inv.entryMode !== 'lines') return [];
  return inv.lines.filter((l) => l.kind === 'item' && !l.itemId);
}

export function arithmeticErrors(inv: Pick<Invoice, 'lines' | 'entryMode'>): InvoiceLine[] {
  if (inv.entryMode !== 'lines') return [];
  return inv.lines.filter((l) => l.qty && l.unitPriceCents && Math.abs(expectedExtended(l) - l.extendedCents) > 1);
}

export interface InvoiceIssue {
  code:
    | 'missing-vendor'
    | 'missing-number'
    | 'missing-date'
    | 'duplicate'
    | 'total-mismatch'
    | 'unmatched'
    | 'price-change'
    | 'line-math'
    | 'no-lines';
  level: 'error' | 'warn';
  message: string;
}

/**
 * Everything that's wrong or worth a second look. Errors block approving
 * (moving out of Draft); warnings must be looked at but can be accepted.
 */
export function invoiceIssues(
  inv: Invoice,
  ctx: { items: ItemLookup; others: Iterable<Invoice>; priceChangePct: number; fmt: (c: Cents) => string },
): InvoiceIssue[] {
  const out: InvoiceIssue[] = [];
  const others = [...ctx.others];
  if (!inv.vendorId) out.push({ code: 'missing-vendor', level: 'error', message: 'Pick a vendor.' });
  if (!inv.invoiceNumber.trim()) out.push({ code: 'missing-number', level: 'error', message: 'Enter the invoice number.' });
  if (!inv.deliveryDate) out.push({ code: 'missing-date', level: 'error', message: 'Enter the delivery date.' });
  const dup = findDuplicate(inv, others);
  if (dup && !inv.duplicateConfirmed) {
    out.push({
      code: 'duplicate',
      level: 'error',
      message: `This vendor already has ${inv.kind === 'credit' ? 'credit memo' : 'invoice'} #${dup.invoiceNumber} in the log. Entering it twice would double-count it.`,
    });
  }
  const billed = linesBilledCents(inv);
  if (inv.entryMode === 'lines' && inv.lines.length === 0) {
    out.push({ code: 'no-lines', level: 'warn', message: 'No line items yet.' });
  }
  const diff = billed - (inv.totalCents || 0);
  if (diff !== 0 && (inv.lines.length > 0 || inv.entryMode === 'categories')) {
    out.push({
      code: 'total-mismatch',
      level: 'warn',
      message: `${inv.entryMode === 'categories' ? 'Category amounts' : 'Line items'} add up to ${ctx.fmt(billed)}, but the invoice total is ${ctx.fmt(inv.totalCents)} (off by ${ctx.fmt(Math.abs(diff))}).`,
    });
  }
  for (const l of arithmeticErrors(inv)) {
    out.push({
      code: 'line-math',
      level: 'warn',
      message: `"${l.description || 'Line'}": ${l.qty} × ${ctx.fmt(l.unitPriceCents)} = ${ctx.fmt(expectedExtended(l))}, but the line says ${ctx.fmt(l.extendedCents)}.`,
    });
  }
  const unmatched = unmatchedLines(inv);
  if (unmatched.length) {
    out.push({
      code: 'unmatched',
      level: 'warn',
      message: `${unmatched.length} line${unmatched.length === 1 ? ' isn’t' : 's aren’t'} matched to a catalog item.`,
    });
  }
  for (const pc of priceChanges(inv, ctx.items, ctx.priceChangePct, others)) {
    if (pc.confirmed) continue;
    out.push({
      code: 'price-change',
      level: 'warn',
      message: `${pc.itemName}: ${ctx.fmt(pc.oldCents)} → ${ctx.fmt(pc.newCents)} (${pc.pct > 0 ? '+' : ''}${pc.pct.toFixed(1)}%).`,
    });
  }
  return out;
}

/**
 * After an invoice is approved, each matched item's cost follows its latest
 * invoice price — but only if this invoice is at least as new as the price we
 * already have, so entering an old invoice late can't roll a price backwards.
 */
export function costUpdatesFromInvoice(
  inv: Pick<Invoice, 'id' | 'kind' | 'entryMode' | 'lines' | 'deliveryDate' | 'invoiceDate' | 'status'>,
  getItem: (id: string) => Item | undefined,
): Item[] {
  if (inv.kind !== 'invoice' || inv.entryMode !== 'lines' || inv.status === 'draft') return [];
  const date = inv.deliveryDate || inv.invoiceDate;
  const updated = new Map<string, Item>();
  for (const l of inv.lines) {
    if (l.kind !== 'item' || !l.itemId) continue;
    const item = updated.get(l.itemId) ?? getItem(l.itemId);
    if (!item) continue;
    const prev = item.costSource?.date;
    if (prev && date < prev) continue;
    const cost = linePurchaseUnitCost(l);
    if (!(cost > 0)) continue;
    if (item.costCents === cost && item.costSource?.invoiceId === inv.id) continue;
    updated.set(l.itemId, { ...item, costCents: cost, costSource: { invoiceId: inv.id, date } });
  }
  return [...updated.values()];
}
