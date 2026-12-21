// All money is stored as whole cents (integers). Floating-point dollars drift;
// cents don't. Rounding happens once, at the line level, and totals are plain
// sums of those rounded lines — the same way an invoice is added up.

export type Cents = number;

/** Round half away from zero, so −$0.005 and +$0.005 behave the same way. */
export function roundCents(x: number): Cents {
  if (!Number.isFinite(x)) return 0;
  const r = Math.round(Math.abs(x) + 1e-9);
  return x < 0 ? -r : r;
}

export function fmtMoney(cents: number | null | undefined, opts: { sign?: boolean; whole?: boolean } = {}): string {
  if (cents == null || !Number.isFinite(cents)) return '—';
  const neg = cents < 0;
  const abs = Math.abs(cents) / 100;
  const s = abs.toLocaleString('en-US', {
    minimumFractionDigits: opts.whole ? 0 : 2,
    maximumFractionDigits: opts.whole ? 0 : 2,
  });
  if (neg) return `−$${s}`;
  return opts.sign && cents > 0 ? `+$${s}` : `$${s}`;
}

/** "$1,234.56", "1234.5", "(12.00)" and "-12" all parse. Returns null if it isn't money. */
export function parseMoney(input: string | number | null | undefined): Cents | null {
  if (input == null) return null;
  if (typeof input === 'number') return Number.isFinite(input) ? roundCents(input * 100) : null;
  let s = input.trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[$,\s]/g, '');
  if (s.startsWith('-') || s.startsWith('−')) {
    neg = !neg;
    s = s.slice(1);
  }
  if (!/^\d*\.?\d+$|^\d+\.$/.test(s)) return null;
  const v = roundCents(parseFloat(s) * 100);
  return neg ? -v : v;
}

/** n ÷ d as a percentage, or null when there's nothing to divide by. */
export function pctOf(n: number, d: number | null | undefined): number | null {
  if (d == null || !Number.isFinite(d) || d <= 0) return null;
  return (n / d) * 100;
}

export function fmtPct(p: number | null | undefined, digits = 1): string {
  if (p == null || !Number.isFinite(p)) return '—';
  return `${p.toFixed(digits)}%`;
}

export function sum(values: Iterable<number>): number {
  let t = 0;
  for (const v of values) t += v;
  return t;
}
