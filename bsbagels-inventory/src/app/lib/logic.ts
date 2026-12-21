// Small pieces of app logic used by several screens.

import { itemsInArea } from '../../shared/compute';
import { cutoffIssues, effectiveMonth } from '../../shared/cutoff';
import { fmtMonth, type MonthKey } from '../../shared/dates';
import { costUpdatesFromInvoice, invoiceIssues } from '../../shared/invoices';
import { rulesFromLines } from '../../shared/matching';
import { fmtMoney } from '../../shared/money';
import { ids, type AnyRecord, type Area, type CountLine, type Invoice, type Item, type MonthRecord } from '../../shared/types';
import type { AppData } from './data';
import { save } from './store';

export interface AreaProgress {
  area: Area;
  items: Item[];
  counted: number;
  total: number;
  done: boolean;
  lines: Map<string, CountLine>;
}

export function countLinesByArea(data: AppData, mk: MonthKey) {
  const map = new Map<string, Map<string, CountLine>>();
  for (const c of data.counts) {
    if (c.monthKey !== mk || c.deleted) continue;
    let m = map.get(c.areaId);
    if (!m) map.set(c.areaId, (m = new Map()));
    m.set(c.itemId, c);
  }
  return map;
}

export function areaProgress(data: AppData, mk: MonthKey): AreaProgress[] {
  const byArea = countLinesByArea(data, mk);
  const month = data.months.get(mk);
  return data.areas.map((area) => {
    const items = itemsInArea(data.items, area);
    const lines = byArea.get(area.id) ?? new Map();
    const counted = items.filter((i) => lines.has(i.id)).length;
    return { area, items, counted, total: items.length, done: !!month?.areasDone.includes(area.id), lines };
  });
}

export function monthRecord(data: AppData, mk: MonthKey): MonthRecord {
  return data.months.get(mk) ?? { id: ids.month(data.locationId, mk), type: 'month', locationId: data.locationId, monthKey: mk, status: 'open', areasDone: [] };
}

export const isClosed = (data: AppData, mk: MonthKey) => data.months.get(mk)?.status === 'closed';

/** Keep the invoice's month in step with its delivery date (and count-day answer). */
export function withMonth(inv: Invoice, data: AppData): Invoice {
  return { ...inv, monthKey: effectiveMonth(inv, data.location, (mk) => data.months.get(mk)) };
}

export function issuesFor(inv: Invoice, data: AppData) {
  const issues = invoiceIssues(inv, {
    items: (id) => data.ds.items.get(id),
    others: data.invoices,
    priceChangePct: data.location.priceChangePct,
    fmt: (c) => fmtMoney(c),
  });
  const cut = cutoffIssues(inv, data.location, (mk) => data.months.get(mk));
  return { issues, cut, errors: issues.filter((i) => i.level === 'error'), blockingCut: cut.filter((c) => c.blocking) };
}

/**
 * Save an invoice. Once it's out of Draft, its prices update the catalog and
 * its line matches are remembered for next time.
 */
export async function saveInvoice(inv: Invoice, data: AppData, summary: string) {
  const next = withMonth(inv, data);
  const records: AnyRecord[] = [next];
  if (next.status !== 'draft' && !next.deleted) {
    const items = new Map(data.items.map((i) => [i.id, i]));
    records.push(...costUpdatesFromInvoice(next, (id) => items.get(id)));
  }
  if (next.entryMode === 'lines' && next.vendorId && !next.deleted) records.push(...rulesFromLines(next.lines, next.vendorId, (id) => data.matches.get(id)));
  await save(records, summary);
  return next;
}

export function closedMonthMessage(mk: MonthKey) {
  return `${fmtMonth(mk)} is closed, so this can’t be changed. A manager can reopen the month on the Month-end screen.`;
}

/** Download text as a file. */
export function download(name: string, text: string | Blob, type = 'text/csv;charset=utf-8') {
  const blob = typeof text === 'string' ? new Blob([text], { type }) : text;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Shrink a phone photo before upload: sharp enough to read, small enough for bad signal. */
export async function preparePhoto(file: File): Promise<{ blob: Blob; type: string; name: string }> {
  if (file.type === 'application/pdf') return { blob: file, type: 'application/pdf', name: file.name };
  try {
    const bmp = await createImageBitmap(file);
    const max = 2200;
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale);
    const h = Math.round(bmp.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
    if (blob) return { blob, type: 'image/jpeg', name: file.name.replace(/\.[^.]+$/, '') + '.jpg' };
  } catch {
    /* fall through: upload as-is */
  }
  return { blob: file, type: file.type || 'image/jpeg', name: file.name };
}

export function fileKey(locationId: string, name: string) {
  const safe = name.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '').slice(-40) || 'file';
  const rnd = crypto.getRandomValues(new Uint32Array(2)).join('').slice(0, 12);
  return `files/${locationId}/${new Date().toISOString().slice(0, 7)}/${rnd}-${safe}`;
}

export const pluralize = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
