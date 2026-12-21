// Review-before-closing flags. Each flag points at something that might be a
// mistake. You either fix the underlying data (the flag disappears by itself)
// or confirm it's right with a note. A confirmation remembers the numbers it
// was about: if those numbers change later, the flag comes back.

import { alertsInMonth, type MissingAlert } from './alerts';
import { computeMonth, countLinesFor, itemTotals, itemsInArea, valuedLines, type Dataset, type ValuedLine } from './compute';
import { cutoffIssues } from './cutoff';
import { addMonths, fmtDate, fmtMonth, monthKeyOf, type MonthKey } from './dates';
import { invoiceIssues } from './invoices';
import { fmtMoney } from './money';
import { ids, type AlertResolution, type FlagResolution, type MonthRecord } from './types';
import { describeBase, describeEntries, unitCostCents } from './units';

export type FlagType =
  | 'beginning'
  | 'area-unfinished'
  | 'skipped'
  | 'typo-10x'
  | 'typo-swap'
  | 'jump'
  | 'drop'
  | 'double-count'
  | 'draft-invoice'
  | 'invoice-problem'
  | 'cutoff'
  | 'missing-invoice';

export const FLAG_GROUP_LABEL: Record<FlagType, string> = {
  beginning: 'Beginning inventory',
  'area-unfinished': 'Unfinished areas',
  skipped: 'Skipped items',
  'typo-10x': 'Looks like a typo',
  'typo-swap': 'Looks like a typo',
  jump: 'Big change vs last month',
  drop: 'Big change vs last month',
  'double-count': 'Counted twice',
  'draft-invoice': 'Invoices still in Draft',
  'invoice-problem': 'Invoice problems',
  cutoff: 'Month cutoff',
  'missing-invoice': 'Missing invoices',
};

const TYPE_ORDER: FlagType[] = [
  'beginning',
  'missing-invoice',
  'draft-invoice',
  'cutoff',
  'invoice-problem',
  'double-count',
  'typo-10x',
  'typo-swap',
  'jump',
  'drop',
  'skipped',
  'area-unfinished',
];

export interface Flag {
  id: string;
  type: FlagType;
  severity: 'high' | 'medium';
  title: string;
  detail: string;
  fingerprint: string;
  refs: { itemId?: string; areaId?: string; invoiceId?: string; vendorId?: string; weekStart?: string; alertId?: string };
  /** Can it be accepted as-is with a note? (Some must be fixed.) */
  confirmable: boolean;
  requiresNote: boolean;
  resolved: boolean;
  resolution?: FlagResolution | AlertResolution;
}

/** About 10× off in either direction — an extra or missing zero. */
export function isAboutTenX(now: number, before: number): boolean {
  if (!(now > 0 && before > 0)) return false;
  const r = now / before;
  return (r >= 8 && r <= 12.5) || (r <= 1 / 8 && r >= 1 / 12.5);
}

/** Same digits in a different order: 46 vs 64, 1.5 vs 5.1, 132 vs 123. */
export function isDigitSwap(now: number, before: number): boolean {
  if (!(now > 0 && before > 0) || now === before) return false;
  const a = String(Math.round(now * 10_000) / 10_000);
  const b = String(Math.round(before * 10_000) / 10_000);
  if (a.length !== b.length || a.replace('.', '').length < 2) return false;
  const sort = (s: string) => s.split('').sort().join('');
  return sort(a) === sort(b);
}

export function computeFlags(
  ds: Dataset,
  monthKey: MonthKey,
  opts: { alerts: MissingAlert[]; resolutions: Map<string, FlagResolution>; staffName?: (id: string) => string },
): Flag[] {
  const flags: Omit<Flag, 'resolved' | 'resolution'>[] = [];
  const month = ds.months.get(monthKey);
  const name = opts.staffName ?? ((id: string) => id);
  const loc = ds.location;
  const areaName = (id: string) => ds.areas.find((a) => a.id === id)?.name ?? 'Removed area';
  const itemName = (id: string) => ds.items.get(id)?.name ?? 'Removed item';
  const key = (areaId: string, itemId: string) => `${areaId}|${itemId}`;

  const lines = valuedLines(ds, monthKey);
  const lineMap = new Map(lines.map((l) => [key(l.areaId, l.itemId), l]));
  const prevKey = addMonths(monthKey, -1);
  const prevLines = valuedLines(ds, prevKey);
  const prevMap = new Map(prevLines.map((l) => [key(l.areaId, l.itemId), l]));
  const comp = computeMonth(ds, monthKey);

  // Beginning inventory
  if (comp.beginning.source === 'none') {
    flags.push({
      id: 'beginning',
      type: 'beginning',
      severity: 'high',
      title: 'No beginning inventory',
      detail: `There’s no closed ${fmtMonth(prevKey)} to start from. Enter opening balances on the Month-end screen (from your last spreadsheet).`,
      fingerprint: 'none',
      refs: {},
      confirmable: false,
      requiresNote: false,
    });
  } else if (comp.beginning.source === 'previous-month-open') {
    flags.push({
      id: 'beginning',
      type: 'beginning',
      severity: 'high',
      title: `${fmtMonth(prevKey)} isn’t closed yet`,
      detail: `Beginning inventory comes from ${fmtMonth(prevKey)}’s count, which isn’t locked. Close ${fmtMonth(prevKey)} first.`,
      fingerprint: 'open',
      refs: {},
      confirmable: false,
      requiresNote: false,
    });
  }

  // Areas and skipped items
  for (const area of ds.areas) {
    if (area.deleted) continue;
    const areaItems = itemsInArea(ds.items.values(), area);
    let counted = 0;
    for (const item of areaItems) {
      if (lineMap.has(key(area.id, item.id))) {
        counted++;
        continue;
      }
      const prev = prevMap.get(key(area.id, item.id));
      flags.push({
        id: `skipped:${area.id}:${item.id}`,
        type: 'skipped',
        severity: 'medium',
        title: `${item.name} — not counted`,
        detail: `${area.name}.${prev ? ` Last month: ${describeBase(prev.baseQty, item)}.` : ''} If there are none, mark it 0.`,
        fingerprint: 'uncounted',
        refs: { itemId: item.id, areaId: area.id },
        confirmable: true,
        requiresNote: false,
      });
    }
    if (!month?.areasDone?.includes(area.id)) {
      flags.push({
        id: `area:${area.id}`,
        type: 'area-unfinished',
        severity: 'medium',
        title: `${area.name} — not marked done`,
        detail: `${counted} of ${areaItems.length} items counted.`,
        fingerprint: `${counted}/${areaItems.length}`,
        refs: { areaId: area.id },
        confirmable: false,
        requiresNote: false,
      });
    }
  }

  // Typos, per line, against the same item in the same area last month
  const typoItems = new Set<string>();
  for (const l of lines) {
    const prev = prevMap.get(key(l.areaId, l.itemId));
    if (!prev) continue;
    const item = ds.items.get(l.itemId);
    const desc = (v: ValuedLine) => (v.entries ? describeEntries(v.entries) : describeBase(v.baseQty, v));
    if (isAboutTenX(l.baseQty, prev.baseQty)) {
      typoItems.add(l.itemId);
      flags.push({
        id: `typo10:${l.areaId}:${l.itemId}`,
        type: 'typo-10x',
        severity: 'high',
        title: `${l.name} — about 10× ${l.baseQty > prev.baseQty ? 'more' : 'less'} than last month`,
        detail: `${areaName(l.areaId)}: counted ${desc(l)} (${describeBase(l.baseQty, l)}). Last month: ${describeBase(prev.baseQty, prev)}. Extra or missing zero?`,
        fingerprint: `${l.baseQty}|${prev.baseQty}`,
        refs: { itemId: l.itemId, areaId: l.areaId },
        confirmable: true,
        requiresNote: false,
      });
      continue;
    }
    let swapped = isDigitSwap(l.baseQty, prev.baseQty);
    if (!swapped && l.entries && prev.entries) {
      swapped = l.entries.some((e) => {
        const p = prev.entries!.find((x) => x.unit.toLowerCase() === e.unit.toLowerCase());
        return !!p && isDigitSwap(e.qty, p.qty);
      });
    }
    if (swapped && item) {
      typoItems.add(l.itemId);
      flags.push({
        id: `swap:${l.areaId}:${l.itemId}`,
        type: 'typo-swap',
        severity: 'medium',
        title: `${l.name} — digits look swapped`,
        detail: `${areaName(l.areaId)}: counted ${desc(l)}; last month ${desc(prev)}.`,
        fingerprint: `${l.baseQty}|${prev.baseQty}`,
        refs: { itemId: l.itemId, areaId: l.areaId },
        confirmable: true,
        requiresNote: false,
      });
    }
  }

  // Big jumps and drops, per item across all areas
  const nowTotals = itemTotals(lines);
  const prevTotals = itemTotals(prevLines);
  for (const [itemId, prev] of prevTotals) {
    const now = nowTotals.get(itemId);
    if (!now || typoItems.has(itemId) || !(prev.baseQty > 0)) continue;
    const item = ds.items.get(itemId);
    if (!item) continue;
    const changePct = ((now.baseQty - prev.baseQty) / prev.baseQty) * 100;
    const valueDelta = Math.round((now.baseQty - prev.baseQty) * unitCostCents(item));
    if (Math.abs(changePct) >= loc.bigChangePct && Math.abs(valueDelta) >= loc.bigChangeMinCents) {
      const up = changePct > 0;
      flags.push({
        id: `${up ? 'jump' : 'drop'}:${itemId}`,
        type: up ? 'jump' : 'drop',
        severity: 'medium',
        title: `${item.name} — ${up ? 'up' : 'down'} ${Math.abs(changePct).toFixed(0)}% vs last month`,
        detail: `Now ${describeBase(now.baseQty, item)}, last month ${describeBase(prev.baseQty, item)} (${fmtMoney(valueDelta, { sign: true })}).`,
        fingerprint: `${now.baseQty}|${prev.baseQty}`,
        refs: { itemId },
        confirmable: true,
        requiresNote: false,
      });
    }
  }

  // Counted twice from two phones
  for (const c of countLinesFor(ds, monthKey)) {
    if (!c.conflict) continue;
    flags.push({
      id: `dup:${c.areaId}:${c.itemId}`,
      type: 'double-count',
      severity: 'high',
      title: `${itemName(c.itemId)} — counted twice`,
      detail: `${areaName(c.areaId)}: ${name(c.conflict.otherBy)} entered ${describeEntries(c.conflict.otherEntries) || '0'}, then ${name(c.countedBy)} entered ${describeEntries(c.entries) || '0'}. The later one is kept.`,
      fingerprint: c.conflict.at,
      refs: { itemId: c.itemId, areaId: c.areaId },
      confirmable: true,
      requiresNote: false,
    });
  }

  // Invoices
  const others = ds.invoices.filter((i) => !i.deleted);
  const monthLookup = (mk: MonthKey) => ds.months.get(mk) as MonthRecord | undefined;
  for (const inv of others) {
    if (inv.locationId !== loc.id) continue;
    const vendor = ds.vendors.get(inv.vendorId)?.name ?? 'Unknown vendor';
    const label = `${vendor} #${inv.invoiceNumber || '—'}`;
    const inMonth = inv.monthKey === monthKey;
    if (inMonth && inv.status === 'draft') {
      flags.push({
        id: `draft:${inv.id}`,
        type: 'draft-invoice',
        severity: 'high',
        title: `${label} is still a Draft`,
        detail: `Delivered ${fmtDate(inv.deliveryDate)}. Drafts don’t count toward purchases — approve it, or explain why it’s left out.`,
        fingerprint: 'draft',
        refs: { invoiceId: inv.id, vendorId: inv.vendorId },
        confirmable: true,
        requiresNote: true,
      });
    }
    if (inMonth && inv.status !== 'draft') {
      const issues = invoiceIssues(inv, {
        items: (id) => ds.items.get(id),
        others,
        priceChangePct: loc.priceChangePct,
        fmt: (c) => fmtMoney(c),
      }).filter((i) => i.code !== 'no-lines');
      if (issues.length) {
        flags.push({
          id: `inv:${inv.id}`,
          type: 'invoice-problem',
          severity: 'medium',
          title: `${label} needs a look`,
          detail: issues.map((i) => i.message).join(' '),
          fingerprint: issues.map((i) => i.message).join('|'),
          refs: { invoiceId: inv.id, vendorId: inv.vendorId },
          confirmable: true,
          requiresNote: false,
        });
      }
    }
    if (inMonth || monthKeyOf(inv.deliveryDate) === monthKey) {
      const ci = cutoffIssues(inv, loc, monthLookup);
      if (ci.length) {
        const blocking = ci.some((c) => c.blocking);
        flags.push({
          id: `cutoff:${inv.id}`,
          type: 'cutoff',
          severity: blocking ? 'high' : 'medium',
          title: `${label} — which month?`,
          detail: `Delivered ${fmtDate(inv.deliveryDate, { weekday: true })}, counting toward ${fmtMonth(inv.monthKey)}. ${ci.map((c) => c.message).join(' ')}`,
          fingerprint: `${inv.deliveryDate}|${inv.monthKey}|${inv.countTiming ?? ''}`,
          refs: { invoiceId: inv.id, vendorId: inv.vendorId },
          confirmable: !blocking,
          requiresNote: false,
        });
      }
    }
  }

  // Missing invoices
  const result: Flag[] = flags.map((f) => {
    const res = opts.resolutions.get(ids.flagres(loc.id, monthKey, f.id));
    const resolved = !!res && !res.deleted && res.fingerprint === f.fingerprint;
    return { ...f, resolved, resolution: resolved ? res : undefined };
  });
  for (const a of alertsInMonth(opts.alerts, monthKey)) {
    const vendor = ds.vendors.get(a.vendorId)?.name ?? 'A vendor';
    const resolved = !!a.resolution && !a.resolution.deleted;
    result.push({
      id: `missing:${a.vendorId}:${a.weekStart}`,
      type: 'missing-invoice',
      severity: 'high',
      title: `No invoice from ${vendor}`,
      detail: `Week of ${fmtDate(a.weekStart)}: expected a delivery ${a.expected.map((d) => fmtDate(d, { weekday: true })).join(' or ')}.`,
      fingerprint: a.weekStart,
      refs: { vendorId: a.vendorId, weekStart: a.weekStart, alertId: a.id },
      confirmable: true,
      requiresNote: false,
      resolved,
      resolution: resolved ? a.resolution : undefined,
    });
  }

  return result.sort(
    (a, b) =>
      Number(a.resolved) - Number(b.resolved) ||
      (a.severity === b.severity ? 0 : a.severity === 'high' ? -1 : 1) ||
      TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) ||
      a.title.localeCompare(b.title),
  );
}

export interface CloseReadiness {
  ready: boolean;
  blockers: string[];
  openFlags: number;
}

export function closeReadiness(month: Pick<MonthRecord, 'status' | 'foodSalesCents' | 'totalSalesCents'> | undefined, flags: Flag[]): CloseReadiness {
  const blockers: string[] = [];
  const open = flags.filter((f) => !f.resolved);
  if (month?.status === 'closed') return { ready: false, blockers: ['This month is already closed.'], openFlags: 0 };
  if (open.length) blockers.push(`${open.length} review flag${open.length === 1 ? '' : 's'} still open.`);
  if (month?.foodSalesCents == null) blockers.push('Enter food sales from Toast.');
  if (month?.totalSalesCents == null) blockers.push('Enter total sales from Toast.');
  return { ready: blockers.length === 0, blockers, openFlags: open.length };
}
