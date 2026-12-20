// Missing-invoice alerts. For each vendor you've told us delivers on a
// schedule, every week that should have had a delivery is checked. If the
// expected delivery day (plus a grace day) has passed and there's no invoice
// from that vendor delivered that week, you get an alert until an invoice is
// entered or a manager marks "no delivery that week".

import { addDays, diffDays, weekStart, type LocalDate } from './dates';
import { ids, type AlertResolution, type Invoice, type Schedule } from './types';

export interface MissingAlert {
  id: string;
  vendorId: string;
  scheduleId: string;
  locationId: string;
  weekStart: LocalDate;
  weekEnd: LocalDate;
  expected: LocalDate[];
  resolution?: AlertResolution;
}

/** The dates in the week starting `monday` that this schedule expects a delivery. */
export function expectedDates(schedule: Pick<Schedule, 'weekdays' | 'frequency' | 'startDate'>, monday: LocalDate): LocalDate[] {
  if (schedule.frequency === 'biweekly') {
    const weeks = Math.round(diffDays(monday, weekStart(schedule.startDate)) / 7);
    if (weeks % 2 !== 0) return [];
  }
  return [...schedule.weekdays]
    .map((wd) => addDays(monday, (wd + 6) % 7))
    .filter((d) => d >= schedule.startDate)
    .sort();
}

export function missingInvoiceAlerts(args: {
  schedules: Schedule[];
  invoices: Pick<Invoice, 'vendorId' | 'deliveryDate' | 'kind' | 'deleted' | 'locationId'>[];
  resolutions: Map<string, AlertResolution>;
  today: LocalDate;
  graceDays: number;
}): MissingAlert[] {
  const out: MissingAlert[] = [];
  for (const s of args.schedules) {
    if (!s.active || s.deleted || !s.weekdays.length) continue;
    const lastWeek = weekStart(args.today);
    for (let w = weekStart(s.startDate); w <= lastWeek; w = addDays(w, 7)) {
      const expected = expectedDates(s, w);
      if (!expected.length) continue;
      const due = addDays(expected[0], args.graceDays) < args.today;
      if (!due) continue;
      const weekEnd = addDays(w, 6);
      const received = args.invoices.some(
        (i) =>
          !i.deleted &&
          i.kind === 'invoice' &&
          i.vendorId === s.vendorId &&
          i.locationId === s.locationId &&
          i.deliveryDate >= w &&
          i.deliveryDate <= weekEnd,
      );
      if (received) continue;
      const id = ids.alertres(s.locationId, s.vendorId, w);
      out.push({
        id,
        vendorId: s.vendorId,
        scheduleId: s.id,
        locationId: s.locationId,
        weekStart: w,
        weekEnd,
        expected,
        resolution: args.resolutions.get(id),
      });
    }
  }
  return out.sort((a, b) => (a.weekStart < b.weekStart ? 1 : -1));
}

/** Alerts whose week touches this month. */
export function alertsInMonth(alerts: MissingAlert[], monthKey: string): MissingAlert[] {
  return alerts.filter((a) => a.weekStart.slice(0, 7) === monthKey || a.weekEnd.slice(0, 7) === monthKey);
}
