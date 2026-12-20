import type { Dataset } from '../src/shared/compute';
import {
  DEFAULT_LOCATION_SETTINGS,
  ids,
  type Area,
  type CountEntry,
  type CountLine,
  type Invoice,
  type InvoiceLine,
  type Item,
  type Location,
  type MonthRecord,
  type Vendor,
} from '../src/shared/types';

export const loc: Location = {
  id: 'loc1',
  type: 'location',
  locationId: 'loc1',
  name: 'Test store',
  ...DEFAULT_LOCATION_SETTINGS,
};

export function item(p: Partial<Item> & { id: string }): Item {
  return {
    type: 'item',
    locationId: null,
    name: p.id,
    category: 'food',
    countUnit: 'each',
    purchaseUnit: 'case',
    unitsPerPurchase: 1,
    costCents: 100,
    vendorId: 'v1',
    packs: [],
    areaIds: ['walkin'],
    active: true,
    ...p,
  };
}

export function area(id: string, name = id, itemOrder: string[] = []): Area {
  return { id, type: 'area', locationId: 'loc1', name, sortOrder: 0, itemOrder };
}

export const vendor = (id = 'v1', mainCategory: Vendor['mainCategory'] = 'food'): Vendor => ({
  id,
  type: 'vendor',
  locationId: null,
  name: `Vendor ${id}`,
  mainCategory,
  active: true,
});

export function line(p: Partial<InvoiceLine>): InvoiceLine {
  const qty = p.qty ?? 1;
  const price = p.unitPriceCents ?? 0;
  return {
    id: `ln_${Math.random().toString(36).slice(2)}`,
    description: 'line',
    kind: 'item',
    qty,
    unitPriceCents: price,
    extendedCents: p.extendedCents ?? qty * price,
    itemId: null,
    ...p,
  };
}

export function invoice(p: Partial<Invoice> & { id: string }): Invoice {
  const lines = p.lines ?? [];
  return {
    type: 'invoice',
    locationId: 'loc1',
    vendorId: 'v1',
    invoiceNumber: p.id,
    kind: 'invoice',
    invoiceDate: p.deliveryDate ?? '2026-12-10',
    deliveryDate: '2026-12-10',
    totalCents: lines.reduce((t, l) => t + l.extendedCents, 0),
    status: 'entered',
    entryMode: 'lines',
    lines,
    categoryAmounts: {},
    monthKey: (p.deliveryDate ?? '2026-12-10').slice(0, 7),
    attachments: [],
    ...p,
  };
}

export function count(monthKey: string, areaId: string, itemId: string, entries: CountEntry[] | number, p: Partial<CountLine> = {}): CountLine {
  const e = typeof entries === 'number' ? [{ unit: 'each', qty: entries, factor: 1 }] : entries;
  return {
    id: ids.count('loc1', monthKey, areaId, itemId),
    type: 'count',
    locationId: 'loc1',
    monthKey,
    areaId,
    itemId,
    entries: e,
    countedBy: 'staff1',
    countedAt: `${monthKey}-28T21:00:00`,
    ...p,
  };
}

export function month(monthKey: string, p: Partial<MonthRecord> = {}): MonthRecord {
  return {
    id: ids.month('loc1', monthKey),
    type: 'month',
    locationId: 'loc1',
    monthKey,
    status: 'open',
    areasDone: [],
    ...p,
  };
}

export function dataset(p: Partial<Omit<Dataset, 'items' | 'vendors' | 'months'>> & { items?: Item[]; vendors?: Vendor[]; months?: MonthRecord[] }): Dataset {
  return {
    location: p.location ?? loc,
    items: new Map((p.items ?? []).map((i) => [i.id, i])),
    areas: p.areas ?? [area('walkin', 'Walk-in')],
    vendors: new Map((p.vendors ?? [vendor()]).map((v) => [v.id, v])),
    invoices: p.invoices ?? [],
    counts: p.counts ?? [],
    months: new Map((p.months ?? []).map((m) => [m.monthKey, m])),
  };
}
