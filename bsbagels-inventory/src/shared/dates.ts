// Dates are stored as plain local calendar dates ("2026-12-31") in the store's
// own time zone, never as UTC timestamps. An 8 pm delivery on the 31st is the
// 31st, full stop — it can't slip into next month because of time zones.

export type LocalDate = string; // 'YYYY-MM-DD'
export type MonthKey = string; // 'YYYY-MM'

const pad = (n: number) => String(n).padStart(2, '0');

export function isValidDate(d: unknown): d is LocalDate {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const [y, m, day] = d.split('-').map(Number);
  if (m < 1 || m > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function isValidMonthKey(m: unknown): m is MonthKey {
  return typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
}

function toUTC(d: LocalDate): number {
  const [y, m, day] = d.split('-').map(Number);
  return Date.UTC(y, m - 1, day);
}

function fromUTC(ms: number): LocalDate {
  const dt = new Date(ms);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function addDays(d: LocalDate, n: number): LocalDate {
  return fromUTC(toUTC(d) + n * 86_400_000);
}

/** Whole days from b to a (a − b). */
export function diffDays(a: LocalDate, b: LocalDate): number {
  return Math.round((toUTC(a) - toUTC(b)) / 86_400_000);
}

export function monthKeyOf(d: LocalDate): MonthKey {
  return d.slice(0, 7);
}

export function daysInMonth(mk: MonthKey): number {
  const [y, m] = mk.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function firstDay(mk: MonthKey): LocalDate {
  return `${mk}-01`;
}

export function lastDay(mk: MonthKey): LocalDate {
  return `${mk}-${pad(daysInMonth(mk))}`;
}

export function addMonths(mk: MonthKey, n: number): MonthKey {
  const [y, m] = mk.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`;
}

/** 0 = Sunday … 6 = Saturday */
export function weekday(d: LocalDate): number {
  return new Date(toUTC(d)).getUTCDay();
}

/** The Monday that starts the week containing d. */
export function weekStart(d: LocalDate): LocalDate {
  const wd = weekday(d);
  return addDays(d, wd === 0 ? -6 : 1 - wd);
}

/** Today's date in the given IANA time zone, e.g. America/Indiana/Indianapolis. */
export function todayIn(timeZone: string, now: Date = new Date()): LocalDate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function monthsBetween(from: MonthKey, to: MonthKey): MonthKey[] {
  const out: MonthKey[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function fmtMonth(mk: MonthKey, short = false): string {
  const [y, m] = mk.split('-').map(Number);
  const name = MONTHS[m - 1];
  return `${short ? name.slice(0, 3) : name} ${y}`;
}

export function fmtDate(d: LocalDate | null | undefined, opts: { weekday?: boolean; year?: boolean } = {}): string {
  if (!d || !isValidDate(d)) return '—';
  const [y, m, day] = d.split('-').map(Number);
  const base = `${MONTHS[m - 1].slice(0, 3)} ${day}`;
  const withDay = opts.weekday ? `${DAYS[weekday(d)]}, ${base}` : base;
  return opts.year ? `${withDay}, ${y}` : withDay;
}
