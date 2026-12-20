// Month cutoff: which month does an invoice belong to?
//
// The rule is "by delivery date", with one important refinement: goods that
// arrive on count day AFTER the count aren't on the shelf when you count, so
// they belong to next month. Otherwise they'd be in this month's purchases but
// missing from this month's ending inventory, and COGS would be overstated.

import { addMonths, daysInMonth, firstDay, lastDay, monthKeyOf, type LocalDate, type MonthKey } from './dates';
import type { Invoice, Location, MonthRecord } from './types';

type CountTimingSetting = Pick<Location, 'countTiming'>;
type MonthLookup = (mk: MonthKey) => Pick<MonthRecord, 'countDate'> | undefined;

/** The date the ending count for this month is taken. */
export function countDateFor(monthKey: MonthKey, location: CountTimingSetting, monthRec?: Pick<MonthRecord, 'countDate'>): LocalDate {
  if (monthRec?.countDate) return monthRec.countDate;
  return location.countTiming === 'before-open-first-day' ? firstDay(addMonths(monthKey, 1)) : lastDay(monthKey);
}

export interface DeliveryMonth {
  monthKey: MonthKey;
  /** The delivery landed on the count day of this month; we need to know before/after. */
  countDayOf: MonthKey | null;
  /** True when we moved it because it arrived after an early count (custom count date). */
  afterEarlyCount: boolean;
}

export function monthForDelivery(
  deliveryDate: LocalDate,
  location: CountTimingSetting,
  timing: 'before' | 'after' | null | undefined,
  months: MonthLookup = () => undefined,
): DeliveryMonth {
  const M = monthKeyOf(deliveryDate);
  const P = addMonths(M, -1);
  const cdP = countDateFor(P, location, months(P));
  if (deliveryDate === cdP) {
    return { monthKey: timing === 'before' ? P : M, countDayOf: P, afterEarlyCount: false };
  }
  if (deliveryDate < cdP) {
    // Last month's count happens in this month (e.g. counted on the 1st or 2nd) and this arrived first.
    return { monthKey: P, countDayOf: null, afterEarlyCount: false };
  }
  const cdM = countDateFor(M, location, months(M));
  if (deliveryDate === cdM) {
    return { monthKey: timing === 'after' ? addMonths(M, 1) : M, countDayOf: M, afterEarlyCount: false };
  }
  if (deliveryDate > cdM) {
    // This month was counted early (say the 30th); a delivery on the 31st is next month's.
    return { monthKey: addMonths(M, 1), countDayOf: null, afterEarlyCount: true };
  }
  return { monthKey: M, countDayOf: null, afterEarlyCount: false };
}

/** The month an invoice counts toward: a manager's deliberate choice wins, otherwise the delivery rule. */
export function effectiveMonth(
  inv: Pick<Invoice, 'deliveryDate' | 'countTiming' | 'monthOverride'>,
  location: CountTimingSetting,
  months?: MonthLookup,
): MonthKey {
  if (inv.monthOverride) return inv.monthOverride;
  return monthForDelivery(inv.deliveryDate, location, inv.countTiming, months).monthKey;
}

/** Delivered within `window` days of a month boundary (either side). */
export function isNearCutoff(deliveryDate: LocalDate, window: number): boolean {
  if (window <= 0) return false;
  const mk = monthKeyOf(deliveryDate);
  const dom = Number(deliveryDate.slice(8, 10));
  return dom > daysInMonth(mk) - window || dom <= window;
}

export interface CutoffIssue {
  code: 'count-day' | 'near-cutoff' | 'dated-other-month' | 'after-early-count';
  message: string;
  blocking: boolean;
}

export function cutoffIssues(
  inv: Pick<Invoice, 'deliveryDate' | 'invoiceDate' | 'countTiming' | 'monthOverride' | 'cutoffConfirmed'>,
  location: CountTimingSetting & Pick<Location, 'cutoffWindowDays'>,
  months?: MonthLookup,
): CutoffIssue[] {
  const out: CutoffIssue[] = [];
  const dm = monthForDelivery(inv.deliveryDate, location, inv.countTiming, months);
  if (dm.countDayOf && !inv.countTiming && !inv.monthOverride) {
    out.push({
      code: 'count-day',
      message: 'Delivered on count day. Did it arrive before or after the count?',
      blocking: true,
    });
  }
  if (dm.afterEarlyCount && !inv.cutoffConfirmed && !inv.monthOverride) {
    out.push({
      code: 'after-early-count',
      message: 'Arrived after this month was counted, so it counts toward next month.',
      blocking: false,
    });
  }
  if (isNearCutoff(inv.deliveryDate, location.cutoffWindowDays) && !inv.cutoffConfirmed) {
    out.push({
      code: 'near-cutoff',
      message: 'Delivered close to month-end. Confirm which month it belongs to.',
      blocking: false,
    });
  }
  if (inv.invoiceDate && monthKeyOf(inv.invoiceDate) !== monthKeyOf(inv.deliveryDate) && !inv.cutoffConfirmed) {
    out.push({
      code: 'dated-other-month',
      message: 'Invoice is dated in a different month than it was delivered. It counts by delivery date.',
      blocking: false,
    });
  }
  return out;
}
