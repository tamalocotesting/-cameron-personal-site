// CSV exports that open cleanly in Excel and Google Sheets (UTF-8 with a BOM
// so Excel shows "’" and "—" correctly; amounts as plain numbers so they sum).

import type { Dataset, MonthComputation } from './compute';
import { fmtMonth } from './dates';
import { adjustmentsCents, invoiceBuckets, linesBilledCents } from './invoices';
import { CATEGORIES, CATEGORY_LABEL, LINE_KIND_LABEL, STATUS_LABEL, type Invoice } from './types';
import { describeEntries, fmtQty } from './units';

type Cell = string | number | null | undefined;

export function toCsv(rows: Cell[][]): string {
  const esc = (v: Cell) => {
    if (v == null) return '';
    const s = typeof v === 'number' ? String(v) : v;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
}

const dollars = (cents: number | null | undefined) => (cents == null ? '' : (cents / 100).toFixed(2));

export function countExportRows(ds: Dataset, comp: MonthComputation, staffName: (id: string) => string): Cell[][] {
  const areaOrder = new Map(ds.areas.map((a, i) => [a.id, i]));
  const area = (id: string) => ds.areas.find((a) => a.id === id)?.name ?? 'Removed area';
  const rows: Cell[][] = [
    [`${ds.location.name} — ending inventory, ${fmtMonth(comp.monthKey)}${comp.closed ? ' (closed)' : ' (open — may still change)'}`],
    [],
    ['Storage area', 'Item', 'Category', 'Counted as', 'Quantity', 'Count unit', 'Cost per unit', 'Extended value', 'Counted by', 'Counted at'],
  ];
  const lines = [...comp.lines].sort(
    (a, b) => (areaOrder.get(a.areaId) ?? 99) - (areaOrder.get(b.areaId) ?? 99) || a.name.localeCompare(b.name),
  );
  for (const l of lines) {
    rows.push([
      area(l.areaId),
      l.name,
      CATEGORY_LABEL[l.category],
      l.entries ? describeEntries(l.entries) : '',
      fmtQty(l.baseQty, 4).replace(/,/g, ''),
      l.countUnit,
      (l.unitCostCents / 100).toFixed(4),
      dollars(l.valueCents),
      l.countedBy ? staffName(l.countedBy) : '',
      l.countedAt ?? '',
    ]);
  }
  rows.push([]);
  rows.push(['Totals by category']);
  for (const c of CATEGORIES) rows.push(['', CATEGORY_LABEL[c], '', '', '', '', '', dollars(comp.ending.byCategory[c])]);
  rows.push(['', 'Total', '', '', '', '', '', dollars(comp.ending.total)]);
  rows.push([]);
  rows.push(['Totals by storage area']);
  for (const a of ds.areas) rows.push(['', a.name, '', '', '', '', '', dollars(comp.ending.byArea[a.id] ?? 0)]);
  return rows;
}

export function invoiceLogRows(ds: Dataset, invoices: Invoice[], staffName: (id: string) => string): Cell[][] {
  const rows: Cell[][] = [
    [
      'Vendor',
      'Invoice #',
      'Type',
      'Invoice date',
      'Delivery date',
      'Counts toward month',
      'Status',
      'Printed total',
      'Lines add up to',
      'Shorts / returns',
      ...CATEGORIES.map((c) => `${CATEGORY_LABEL[c]} (net)`),
      'Not in COGS (net)',
      'Entered by',
      'Checked by',
      'Notes',
    ],
  ];
  const sorted = [...invoices].filter((i) => !i.deleted).sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate));
  for (const inv of sorted) {
    const b = invoiceBuckets(inv, (id) => ds.items.get(id), ds.vendors.get(inv.vendorId));
    rows.push([
      ds.vendors.get(inv.vendorId)?.name ?? '',
      inv.invoiceNumber,
      inv.kind === 'credit' ? 'Credit memo' : 'Invoice',
      inv.invoiceDate,
      inv.deliveryDate,
      inv.monthKey,
      STATUS_LABEL[inv.status],
      dollars(inv.kind === 'credit' ? -inv.totalCents : inv.totalCents),
      dollars(linesBilledCents(inv)),
      dollars(adjustmentsCents(inv)),
      ...CATEGORIES.map((c) => dollars(b[c])),
      dollars(b.notCogs),
      inv.enteredBy ? staffName(inv.enteredBy) : '',
      inv.checkedBy ? staffName(inv.checkedBy) : '',
      inv.notes ?? '',
    ]);
  }
  return rows;
}

export function invoiceLineRows(ds: Dataset, invoices: Invoice[]): Cell[][] {
  const rows: Cell[][] = [
    ['Vendor', 'Invoice #', 'Delivery date', 'Status', 'Line', 'Vendor item #', 'Matched catalog item', 'Kind', 'Qty', 'Unit', 'Unit price', 'Extended', 'Short qty', 'Returned qty'],
  ];
  for (const inv of [...invoices].filter((i) => !i.deleted).sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate))) {
    for (const l of inv.lines) {
      rows.push([
        ds.vendors.get(inv.vendorId)?.name ?? '',
        inv.invoiceNumber,
        inv.deliveryDate,
        STATUS_LABEL[inv.status],
        l.description,
        l.vendorCode ?? '',
        l.itemId ? ds.items.get(l.itemId)?.name ?? '' : '',
        LINE_KIND_LABEL[l.kind],
        l.qty,
        l.unit ?? '',
        dollars(l.unitPriceCents),
        dollars(l.extendedCents),
        l.shortQty ?? '',
        l.returnedQty ?? '',
      ]);
    }
  }
  return rows;
}
