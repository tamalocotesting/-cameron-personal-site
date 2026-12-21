// Month-end math, with receipts.
//
// Every number here is built as a "Figure": its value, the plain-English
// formula, the exact numbers that went into it and (for totals) the items or
// invoices that make it up. The app shows these when you tap a total, so the
// owner can check any number by hand.
//
//   COGS (per category) = Beginning inventory + Purchases − Ending inventory
//   Food cost %   = Food COGS ÷ Food sales
//   Paper cost %  = Paper COGS ÷ Total sales
//   Beverage %    = Beverage COGS ÷ Beverage sales
//   Prime cost %  = (Food + Beverage + Paper COGS + Labor) ÷ Total sales
//   (Cleaning is counted and shown, but kept out of food and prime cost.)

import { addMonths, fmtMonth, type MonthKey } from './dates';
import { invoiceBuckets } from './invoices';
import { pctOf, sum, type Cents } from './money';
import {
  CATEGORIES,
  CATEGORY_LABEL,
  emptyByCategory,
  type Area,
  type Category,
  type CountEntry,
  type CountLine,
  type Invoice,
  type Item,
  type Location,
  type MonthRecord,
  type MonthSnapshot,
  type Vendor,
} from './types';
import { describeBase, extendedValueCents, toBaseQty, unitCostCents } from './units';

export interface Dataset {
  location: Location;
  items: Map<string, Item>;
  areas: Area[];
  vendors: Map<string, Vendor>;
  invoices: Invoice[];
  counts: CountLine[];
  months: Map<MonthKey, MonthRecord>;
}

export interface ValuedLine {
  itemId: string;
  areaId: string;
  name: string;
  category: Category;
  countUnit: string;
  baseQty: number;
  unitCostCents: number;
  valueCents: Cents;
  entries?: CountEntry[];
  countedBy?: string;
  countedAt?: string;
}

export type FigureKind = 'money' | 'pct';

export interface FigurePart {
  label: string;
  value: number | null;
  kind: FigureKind;
  op?: '+' | '−' | '÷' | '=' | '';
  sub?: string;
}

export interface FigureRow {
  label: string;
  sub?: string;
  valueCents: Cents;
  link?: { kind: 'invoice' | 'item'; id: string };
}

export interface Figure {
  key: string;
  label: string;
  value: number | null;
  kind: FigureKind;
  formula: string;
  parts: FigurePart[];
  rows?: FigureRow[];
  rowsTitle?: string;
  note?: string;
}

export type BeginningSource = MonthSnapshot['beginningSource'];

export interface MonthComputation {
  monthKey: MonthKey;
  closed: boolean;
  lines: ValuedLine[];
  ending: { byCategory: Record<Category, Cents>; byArea: Record<string, Cents>; total: Cents };
  beginning: { byCategory: Record<Category, Cents>; total: Cents; source: BeginningSource; sourceMonth: MonthKey };
  purchases: {
    byCategory: Record<Category, Cents>;
    byVendor: Record<string, Cents>;
    notCogs: Cents;
    total: Cents;
    invoiceIds: string[];
    perInvoice: { id: string; buckets: ReturnType<typeof invoiceBuckets> }[];
  };
  drafts: Invoice[];
  cogs: { byCategory: Record<Category, Cents>; primeCogs: Cents };
  sales: { food: Cents | null; beverage: Cents | null; total: Cents | null };
  labor: Cents | null;
  pct: { food: number | null; paper: number | null; beverage: number | null; prime: number | null };
  figures: Record<string, Figure>;
}

export function countLinesFor(ds: Pick<Dataset, 'counts' | 'location'>, monthKey: MonthKey): CountLine[] {
  return ds.counts.filter((c) => !c.deleted && c.monthKey === monthKey && c.locationId === ds.location.id);
}

/** Every counted item × area for the month, with quantity and value. Closed months come from the frozen snapshot. */
export function valuedLines(ds: Dataset, monthKey: MonthKey): ValuedLine[] {
  const month = ds.months.get(monthKey);
  if (month?.status === 'closed' && month.snapshot) {
    return month.snapshot.lines.map((l) => ({ ...l }));
  }
  const out: ValuedLine[] = [];
  for (const c of countLinesFor(ds, monthKey)) {
    const item = ds.items.get(c.itemId);
    if (!item) continue;
    const baseQty = toBaseQty(c.entries, item);
    const uc = unitCostCents(item);
    out.push({
      itemId: item.id,
      areaId: c.areaId,
      name: item.name,
      category: item.category,
      countUnit: item.countUnit,
      baseQty,
      unitCostCents: uc,
      valueCents: extendedValueCents(baseQty, uc),
      entries: c.entries,
      countedBy: c.countedBy,
      countedAt: c.countedAt,
    });
  }
  return out;
}

function endingFrom(lines: ValuedLine[]) {
  const byCategory = emptyByCategory();
  const byArea: Record<string, Cents> = {};
  for (const l of lines) {
    byCategory[l.category] += l.valueCents;
    byArea[l.areaId] = (byArea[l.areaId] ?? 0) + l.valueCents;
  }
  return { byCategory, byArea, total: sum(Object.values(byCategory)) };
}

export function purchasesFor(ds: Dataset, monthKey: MonthKey) {
  const byCategory = emptyByCategory();
  const byVendor: Record<string, Cents> = {};
  let notCogs = 0;
  const perInvoice: MonthComputation['purchases']['perInvoice'] = [];
  const drafts: Invoice[] = [];
  const itemLookup = (id: string) => ds.items.get(id);
  for (const inv of ds.invoices) {
    if (inv.deleted || inv.monthKey !== monthKey || inv.locationId !== ds.location.id) continue;
    if (inv.status === 'draft') {
      drafts.push(inv);
      continue;
    }
    const buckets = invoiceBuckets(inv, itemLookup, ds.vendors.get(inv.vendorId));
    perInvoice.push({ id: inv.id, buckets });
    for (const c of CATEGORIES) byCategory[c] += buckets[c];
    notCogs += buckets.notCogs;
    const cogsPart = sum(CATEGORIES.map((c) => buckets[c]));
    byVendor[inv.vendorId] = (byVendor[inv.vendorId] ?? 0) + cogsPart;
  }
  return {
    byCategory,
    byVendor,
    notCogs,
    total: sum(Object.values(byCategory)),
    invoiceIds: perInvoice.map((p) => p.id),
    perInvoice,
    drafts,
  };
}

/** Beginning inventory = last month's locked ending inventory. */
export function beginningFor(ds: Dataset, monthKey: MonthKey): MonthComputation['beginning'] {
  const prevKey = addMonths(monthKey, -1);
  const prev = ds.months.get(prevKey);
  const month = ds.months.get(monthKey);
  if (prev?.status === 'closed' && prev.snapshot) {
    const byCategory = { ...emptyByCategory(), ...prev.snapshot.endingByCategory };
    return { byCategory, total: sum(Object.values(byCategory)), source: 'previous-month', sourceMonth: prevKey };
  }
  if (month?.openingInventory) {
    const byCategory = emptyByCategory();
    for (const c of CATEGORIES) byCategory[c] = month.openingInventory[c] ?? 0;
    return { byCategory, total: sum(Object.values(byCategory)), source: 'opening-balance', sourceMonth: prevKey };
  }
  const prevLines = valuedLines(ds, prevKey);
  if (prevLines.length) {
    const e = endingFrom(prevLines);
    return { byCategory: e.byCategory, total: e.total, source: 'previous-month-open', sourceMonth: prevKey };
  }
  return { byCategory: emptyByCategory(), total: 0, source: 'none', sourceMonth: prevKey };
}

const money = (label: string, value: number | null, op: FigurePart['op'] = '', sub?: string): FigurePart => ({
  label,
  value,
  kind: 'money',
  op,
  sub,
});

export function computeMonth(ds: Dataset, monthKey: MonthKey): MonthComputation {
  const month = ds.months.get(monthKey);
  const closed = month?.status === 'closed' && !!month.snapshot;
  const snap = closed ? month!.snapshot! : null;

  const lines = valuedLines(ds, monthKey);
  const ending = endingFrom(lines);
  const beginning = snap
    ? {
        byCategory: { ...emptyByCategory(), ...snap.beginningByCategory },
        total: sum(Object.values(snap.beginningByCategory)),
        source: snap.beginningSource,
        sourceMonth: addMonths(monthKey, -1),
      }
    : beginningFor(ds, monthKey);
  const livePurchases = purchasesFor(ds, monthKey);
  const purchases = snap
    ? {
        byCategory: { ...emptyByCategory(), ...snap.purchasesByCategory },
        byVendor: { ...snap.purchasesByVendor },
        notCogs: snap.notCogsCents,
        total: sum(Object.values(snap.purchasesByCategory)),
        invoiceIds: snap.invoiceIds,
        perInvoice: livePurchases.perInvoice.filter((p) => snap.invoiceIds.includes(p.id)),
      }
    : livePurchases;

  const cogsByCategory = emptyByCategory();
  for (const c of CATEGORIES) cogsByCategory[c] = beginning.byCategory[c] + purchases.byCategory[c] - ending.byCategory[c];
  const primeCogs = cogsByCategory.food + cogsByCategory.beverage + cogsByCategory.paper;

  const sales = {
    food: snap ? snap.foodSalesCents : month?.foodSalesCents ?? null,
    beverage: snap ? snap.beverageSalesCents : month?.beverageSalesCents ?? null,
    total: snap ? snap.totalSalesCents : month?.totalSalesCents ?? null,
  };
  const labor = snap ? snap.laborCents : month?.laborCents ?? null;
  const pct = {
    food: pctOf(cogsByCategory.food, sales.food),
    paper: pctOf(cogsByCategory.paper, sales.total),
    beverage: pctOf(cogsByCategory.beverage, sales.beverage),
    prime: labor == null ? null : pctOf(primeCogs + labor, sales.total),
  };

  // ── Receipts ────────────────────────────────────────────────────────────
  const figures: Record<string, Figure> = {};
  const areaName = (id: string) => ds.areas.find((a) => a.id === id)?.name ?? 'Removed area';
  const prevName = fmtMonth(beginning.sourceMonth);
  const beginningSub: Record<BeginningSource, string> = {
    'previous-month': `${prevName} closing count (locked)`,
    'opening-balance': 'Opening balance typed in by hand',
    'previous-month-open': `${prevName} count — NOT closed yet, may still change`,
    none: 'No beginning inventory yet',
  };
  const lineRow = (l: ValuedLine): FigureRow => ({
    label: l.name,
    sub: `${areaName(l.areaId)} · ${describeBase(l.baseQty, { countUnit: l.countUnit })} × $${(l.unitCostCents / 100).toFixed(4).replace(/0{1,2}$/, '')}`,
    valueCents: l.valueCents,
    link: { kind: 'item', id: l.itemId },
  });
  const invRow = (id: string, cents: Cents): FigureRow => {
    const inv = ds.invoices.find((i) => i.id === id);
    const vendor = inv ? ds.vendors.get(inv.vendorId)?.name ?? 'Vendor' : 'Invoice';
    return {
      label: `${vendor} #${inv?.invoiceNumber ?? '?'}${inv?.kind === 'credit' ? ' (credit)' : ''}`,
      sub: inv ? `Delivered ${inv.deliveryDate} · ${inv.status}` : undefined,
      valueCents: cents,
      link: { kind: 'invoice', id },
    };
  };
  const byValue = (a: { valueCents: number }, b: { valueCents: number }) => Math.abs(b.valueCents) - Math.abs(a.valueCents);

  for (const c of CATEGORIES) {
    const L = CATEGORY_LABEL[c];
    const catLines = lines.filter((l) => l.category === c);
    figures[`ending.${c}`] = {
      key: `ending.${c}`,
      label: `${L} — ending inventory`,
      value: ending.byCategory[c],
      kind: 'money',
      formula: 'Sum of (quantity counted × cost per unit) for every item',
      parts: [money(`${catLines.length} counted lines`, ending.byCategory[c], '=')],
      rows: catLines.map(lineRow).sort(byValue),
      rowsTitle: 'Every counted line',
    };
    figures[`beginning.${c}`] = {
      key: `beginning.${c}`,
      label: `${L} — beginning inventory`,
      value: beginning.byCategory[c],
      kind: 'money',
      formula: 'Last month’s locked ending inventory',
      parts: [money(beginningSub[beginning.source], beginning.byCategory[c], '=')],
      note: beginning.source === 'previous-month-open' ? 'Close last month to lock this number.' : undefined,
    };
    const invRows = purchases.perInvoice
      .filter((p) => p.buckets[c] !== 0)
      .map((p) => invRow(p.id, p.buckets[c]))
      .sort(byValue);
    figures[`purchases.${c}`] = {
      key: `purchases.${c}`,
      label: `${L} — purchases`,
      value: purchases.byCategory[c],
      kind: 'money',
      formula: 'Sum of Entered and Checked invoices delivered this month, minus credits, shorts and returns',
      parts: [money(`${invRows.length} invoices`, purchases.byCategory[c], '=')],
      rows: invRows,
      rowsTitle: 'From the invoice log',
      note: livePurchases.drafts.length && !closed ? `${livePurchases.drafts.length} Draft invoice(s) are NOT included until approved.` : undefined,
    };
    figures[`cogs.${c}`] = {
      key: `cogs.${c}`,
      label: `${L} — cost of goods sold`,
      value: cogsByCategory[c],
      kind: 'money',
      formula: 'Beginning inventory + Purchases − Ending inventory',
      parts: [
        money('Beginning inventory', beginning.byCategory[c], '', beginningSub[beginning.source]),
        money('Purchases', purchases.byCategory[c], '+', `${invRows.length} invoices`),
        money('Ending inventory', ending.byCategory[c], '−', `${catLines.length} counted lines`),
        money(`${L} COGS`, cogsByCategory[c], '='),
      ],
    };
  }

  figures['ending.total'] = {
    key: 'ending.total',
    label: 'Total ending inventory',
    value: ending.total,
    kind: 'money',
    formula: 'Food + Paper + Beverage + Cleaning ending inventory',
    parts: [
      ...CATEGORIES.map((c, i) => money(CATEGORY_LABEL[c], ending.byCategory[c], i === 0 ? '' : '+')),
      money('Total', ending.total, '='),
    ],
    rows: lines.map(lineRow).sort(byValue),
    rowsTitle: 'Every counted line',
  };
  for (const a of ds.areas) {
    const aLines = lines.filter((l) => l.areaId === a.id);
    figures[`ending.area.${a.id}`] = {
      key: `ending.area.${a.id}`,
      label: `${a.name} — ending inventory`,
      value: ending.byArea[a.id] ?? 0,
      kind: 'money',
      formula: 'Sum of (quantity × cost per unit) for every item counted in this area',
      parts: [money(`${aLines.length} counted lines`, ending.byArea[a.id] ?? 0, '=')],
      rows: aLines.map(lineRow).sort(byValue),
      rowsTitle: 'Every counted line',
    };
  }
  figures['purchases.total'] = {
    key: 'purchases.total',
    label: 'Total purchases (cost of goods)',
    value: purchases.total,
    kind: 'money',
    formula: 'Food + Paper + Beverage + Cleaning purchases',
    parts: [
      ...CATEGORIES.map((c, i) => money(CATEGORY_LABEL[c], purchases.byCategory[c], i === 0 ? '' : '+')),
      money('Total', purchases.total, '='),
    ],
    rows: purchases.perInvoice
      .map((p) => invRow(p.id, sum(CATEGORIES.map((c) => p.buckets[c]))))
      .sort(byValue),
    rowsTitle: 'From the invoice log',
    note: purchases.notCogs ? `Also on these invoices but kept out of COGS (tax, deposits, non-inventory): $${(purchases.notCogs / 100).toFixed(2)}` : undefined,
  };
  for (const [vendorId, cents] of Object.entries(purchases.byVendor)) {
    const v = ds.vendors.get(vendorId);
    figures[`purchases.vendor.${vendorId}`] = {
      key: `purchases.vendor.${vendorId}`,
      label: `${v?.name ?? 'Vendor'} — purchases`,
      value: cents,
      kind: 'money',
      formula: 'Sum of this vendor’s Entered and Checked invoices this month, minus credits',
      parts: [money('Total', cents, '=')],
      rows: purchases.perInvoice
        .filter((p) => ds.invoices.find((i) => i.id === p.id)?.vendorId === vendorId)
        .map((p) => invRow(p.id, sum(CATEGORIES.map((c) => p.buckets[c])))),
      rowsTitle: 'Invoices',
    };
  }
  figures['beginning.total'] = {
    key: 'beginning.total',
    label: 'Total beginning inventory',
    value: beginning.total,
    kind: 'money',
    formula: 'Last month’s locked ending inventory, all categories',
    parts: [
      ...CATEGORIES.map((c, i) => money(CATEGORY_LABEL[c], beginning.byCategory[c], i === 0 ? '' : '+')),
      money('Total', beginning.total, '='),
    ],
  };
  figures['cogs.prime'] = {
    key: 'cogs.prime',
    label: 'Cost of goods (food + beverage + paper)',
    value: primeCogs,
    kind: 'money',
    formula: 'Food COGS + Beverage COGS + Paper COGS',
    parts: [
      money('Food COGS', cogsByCategory.food),
      money('Beverage COGS', cogsByCategory.beverage, '+'),
      money('Paper COGS', cogsByCategory.paper, '+'),
      money('Total', primeCogs, '='),
    ],
    note: 'Cleaning supplies are tracked separately and are not part of food or prime cost.',
  };
  const pctFig = (key: string, label: string, formula: string, num: FigurePart[], denom: FigurePart, value: number | null, missing: string): Figure => ({
    key,
    label,
    value,
    kind: 'pct',
    formula,
    parts: [...num, { ...denom, op: '÷' }, { label, value, kind: 'pct', op: '=' }],
    note: value == null ? missing : undefined,
  });
  figures['pct.food'] = pctFig(
    'pct.food',
    'Food cost %',
    'Food COGS ÷ Food sales',
    [money('Food COGS', cogsByCategory.food)],
    money('Food sales (Toast)', sales.food),
    pct.food,
    'Enter food sales from Toast to see food cost %.',
  );
  figures['pct.paper'] = pctFig(
    'pct.paper',
    'Paper cost %',
    'Paper COGS ÷ Total sales',
    [money('Paper COGS', cogsByCategory.paper)],
    money('Total sales (Toast)', sales.total),
    pct.paper,
    'Enter total sales from Toast to see paper cost %.',
  );
  figures['pct.beverage'] = pctFig(
    'pct.beverage',
    'Beverage cost %',
    'Beverage COGS ÷ Beverage sales',
    [money('Beverage COGS', cogsByCategory.beverage)],
    money('Beverage sales (Toast)', sales.beverage),
    pct.beverage,
    'Enter beverage sales from Toast to see beverage cost % (optional).',
  );
  figures['pct.prime'] = pctFig(
    'pct.prime',
    'Prime cost %',
    '(Food COGS + Beverage COGS + Paper COGS + Labor) ÷ Total sales',
    [
      money('Food COGS', cogsByCategory.food),
      money('Beverage COGS', cogsByCategory.beverage, '+'),
      money('Paper COGS', cogsByCategory.paper, '+'),
      money('Labor', labor, '+'),
    ],
    money('Total sales (Toast)', sales.total),
    pct.prime,
    labor == null ? 'Enter labor $ to see prime cost (optional).' : 'Enter total sales from Toast to see prime cost.',
  );

  return {
    monthKey,
    closed,
    lines,
    ending,
    beginning,
    purchases,
    drafts: livePurchases.drafts,
    cogs: { byCategory: cogsByCategory, primeCogs },
    sales,
    labor,
    pct,
    figures,
  };
}

/** Freeze a month: these numbers never change again unless a manager reopens it. */
export function buildSnapshot(comp: MonthComputation): MonthSnapshot {
  return {
    lines: comp.lines.map(({ entries: _e, countedBy: _b, countedAt: _a, ...l }) => l),
    endingByCategory: { ...comp.ending.byCategory },
    endingByArea: { ...comp.ending.byArea },
    endingTotal: comp.ending.total,
    beginningByCategory: { ...comp.beginning.byCategory },
    beginningSource: comp.beginning.source,
    purchasesByCategory: { ...comp.purchases.byCategory },
    purchasesByVendor: { ...comp.purchases.byVendor },
    notCogsCents: comp.purchases.notCogs,
    cogsByCategory: { ...comp.cogs.byCategory },
    foodSalesCents: comp.sales.food,
    beverageSalesCents: comp.sales.beverage,
    totalSalesCents: comp.sales.total,
    laborCents: comp.labor,
    foodCostPct: comp.pct.food,
    paperCostPct: comp.pct.paper,
    beverageCostPct: comp.pct.beverage,
    primeCostPct: comp.pct.prime,
    invoiceIds: [...comp.purchases.invoiceIds],
  };
}

/** Items stored in an area, in shelf order (new items go to the end, alphabetically). */
export function itemsInArea(items: Iterable<Item>, area: Pick<Area, 'id' | 'itemOrder'>): Item[] {
  const order = new Map(area.itemOrder.map((id, i) => [id, i]));
  return [...items]
    .filter((i) => !i.deleted && i.active && i.areaIds.includes(area.id))
    .sort((a, b) => {
      const ia = order.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const ib = order.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      return ia - ib || a.name.localeCompare(b.name);
    });
}

/** Item totals across all areas for a month (used for "big change vs last month"). */
export function itemTotals(lines: ValuedLine[]): Map<string, { baseQty: number; valueCents: Cents; unitCostCents: number }> {
  const out = new Map<string, { baseQty: number; valueCents: Cents; unitCostCents: number }>();
  for (const l of lines) {
    const t = out.get(l.itemId) ?? { baseQty: 0, valueCents: 0, unitCostCents: l.unitCostCents };
    t.baseQty = Math.round((t.baseQty + l.baseQty) * 10_000) / 10_000;
    t.valueCents += l.valueCents;
    out.set(l.itemId, t);
  }
  return out;
}
