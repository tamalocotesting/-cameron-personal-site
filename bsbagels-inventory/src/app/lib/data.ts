// Everything the screens read, built from the phone's copy of the data for the
// store you're signed in to. Rebuilt only when the data changes.

import { useMemo } from 'react';
import { missingInvoiceAlerts, type MissingAlert } from '../../shared/alerts';
import { computeMonth, type Dataset, type MonthComputation } from '../../shared/compute';
import { addMonths, monthKeyOf, todayIn, type MonthKey } from '../../shared/dates';
import { computeFlags, type Flag } from '../../shared/flags';
import {
  DEFAULT_LOCATION_SETTINGS,
  type AlertResolution,
  type Area,
  type CountLine,
  type FlagResolution,
  type Invoice,
  type Item,
  type Location,
  type MatchRule,
  type MonthRecord,
  type Schedule,
  type Staff,
  type Vendor,
} from '../../shared/types';
import { getAuth } from './api';
import { allRecords, storeVersion, useStoreVersion } from './store';

export interface AppData {
  version: number;
  locationId: string;
  location: Location;
  locations: Location[];
  staff: Staff[];
  staffById: Map<string, Staff>;
  vendors: Vendor[];
  items: Item[];
  areas: Area[];
  schedules: Schedule[];
  invoices: Invoice[];
  counts: CountLine[];
  months: Map<MonthKey, MonthRecord>;
  flagRes: Map<string, FlagResolution>;
  alertRes: Map<string, AlertResolution>;
  matches: Map<string, MatchRule>;
  ds: Dataset;
  today: string;
  currentMonth: MonthKey;
  /** The month being counted / worked on: the oldest month that isn't closed yet (but not in the future). */
  workingMonth: MonthKey;
  alerts: MissingAlert[];
  hasSample: boolean;
  staffName: (id: string | null | undefined) => string;
}

let cache: { key: string; data: AppData } | null = null;

const fallbackLocation = (id: string): Location => ({ id, type: 'location', locationId: id, name: 'Your store', ...DEFAULT_LOCATION_SETTINGS });

function build(locationId: string): AppData {
  const locations: Location[] = [];
  const staff: Staff[] = [];
  const vendors: Vendor[] = [];
  const items: Item[] = [];
  const areas: Area[] = [];
  const schedules: Schedule[] = [];
  const invoices: Invoice[] = [];
  const counts: CountLine[] = [];
  const months = new Map<MonthKey, MonthRecord>();
  const flagRes = new Map<string, FlagResolution>();
  const alertRes = new Map<string, AlertResolution>();
  const matches = new Map<string, MatchRule>();
  let hasSample = false;
  for (const r of allRecords()) {
    if (r.deleted) continue;
    if (r.sample) hasSample = true;
    switch (r.type) {
      case 'location':
        locations.push(r);
        break;
      case 'staff':
        staff.push(r);
        break;
      case 'vendor':
        vendors.push(r);
        break;
      case 'item':
        items.push(r);
        break;
      case 'match':
        matches.set(r.id, r);
        break;
      default:
        if (r.locationId !== locationId) break;
        if (r.type === 'area') areas.push(r);
        else if (r.type === 'schedule') schedules.push(r);
        else if (r.type === 'invoice') invoices.push(r);
        else if (r.type === 'count') counts.push(r);
        else if (r.type === 'month') months.set(r.monthKey, r);
        else if (r.type === 'flagres') flagRes.set(r.id, r);
        else if (r.type === 'alertres') alertRes.set(r.id, r);
    }
  }
  const location = locations.find((l) => l.id === locationId) ?? fallbackLocation(locationId);
  locations.sort((a, b) => a.name.localeCompare(b.name));
  staff.sort((a, b) => a.name.localeCompare(b.name));
  vendors.sort((a, b) => a.name.localeCompare(b.name));
  items.sort((a, b) => a.name.localeCompare(b.name));
  areas.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  invoices.sort((a, b) => (a.deliveryDate < b.deliveryDate ? 1 : a.deliveryDate > b.deliveryDate ? -1 : b.invoiceNumber.localeCompare(a.invoiceNumber)));
  const staffById = new Map(staff.map((s) => [s.id, s]));
  const ds: Dataset = {
    location,
    items: new Map(items.map((i) => [i.id, i])),
    areas,
    vendors: new Map(vendors.map((v) => [v.id, v])),
    invoices,
    counts,
    months,
  };
  const today = todayIn(location.timezone);
  const currentMonth = monthKeyOf(today);
  // Working month: last month while its count is still being finished in the
  // first half of this month (it's open, has counts, and was never closed);
  // otherwise this month. A month reopened to fix something doesn't take over
  // count mode — it can still be picked on the Count screen.
  let workingMonth = currentMonth;
  const prev = addMonths(currentMonth, -1);
  const prevRec = months.get(prev);
  const neverClosed = !prevRec?.history?.some((h) => h.action === 'closed');
  if (prevRec && prevRec.status === 'open' && neverClosed && Number(today.slice(8, 10)) <= 15 && (counts.some((c) => c.monthKey === prev) || prevRec.areasDone.length)) workingMonth = prev;
  const alerts = missingInvoiceAlerts({ schedules, invoices, resolutions: alertRes, today, graceDays: location.missingGraceDays });
  return {
    version: storeVersion(),
    locationId,
    location,
    locations,
    staff,
    staffById,
    vendors,
    items,
    areas,
    schedules,
    invoices,
    counts,
    months,
    flagRes,
    alertRes,
    matches,
    ds,
    today,
    currentMonth,
    workingMonth,
    alerts,
    hasSample,
    staffName: (id) => (id ? staffById.get(id)?.name ?? 'Someone' : '—'),
  };
}

/** The latest data, outside of a screen (e.g. right after a sync). */
export function getData(): AppData {
  const loc = getAuth().locationId ?? '';
  const key = `${storeVersion()}|${loc}`;
  if (!cache || cache.key !== key) cache = { key, data: build(loc) };
  return cache.data;
}

export function useData(): AppData {
  useStoreVersion();
  return getData();
}

const compCache = new Map<string, MonthComputation>();
export function useMonth(data: AppData, mk: MonthKey): MonthComputation {
  return useMemo(() => {
    const key = `${data.version}|${data.locationId}|${mk}`;
    let c = compCache.get(key);
    if (!c) {
      if (compCache.size > 40) compCache.clear();
      c = computeMonth(data.ds, mk);
      compCache.set(key, c);
    }
    return c;
  }, [data, mk]);
}

const flagCache = new Map<string, Flag[]>();
export function flagsFor(data: AppData, mk: MonthKey): Flag[] {
  const key = `${data.version}|${data.locationId}|${mk}`;
  let f = flagCache.get(key);
  if (!f) {
    if (flagCache.size > 20) flagCache.clear();
    f = computeFlags(data.ds, mk, { alerts: data.alerts, resolutions: data.flagRes, staffName: (id) => data.staffName(id) });
    flagCache.set(key, f);
  }
  return f;
}

export function useFlags(data: AppData, mk: MonthKey): Flag[] {
  return useMemo(() => flagsFor(data, mk), [data, mk]);
}

export function role(): Staff['role'] | null {
  return getAuth().staff?.role ?? null;
}
export const isManager = () => role() === 'manager';
export const canCount = () => role() === 'manager' || role() === 'counter';
