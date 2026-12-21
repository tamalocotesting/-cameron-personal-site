// Matching invoice lines to catalog items, and remembering the match so the
// next invoice from that vendor matches itself.

import { ids, newId, type InvoiceLine, type Item, type MatchRule } from './types';

export function normalizeDesc(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Vendor item code if we have one (most reliable), otherwise the cleaned-up description. */
export function matchKey(line: Pick<InvoiceLine, 'vendorCode' | 'description'>): string {
  const code = (line.vendorCode || '').trim().toLowerCase().replace(/\s+/g, '');
  return code ? `code:${code}` : `desc:${normalizeDesc(line.description)}`;
}

/** Fill in remembered matches for lines that don't have one yet. */
export function applyMatchRules(lines: InvoiceLine[], vendorId: string, rules: (id: string) => MatchRule | undefined): InvoiceLine[] {
  return lines.map((l) => {
    if (l.kind !== 'item' || l.itemId) return l;
    const byCode = l.vendorCode ? rules(ids.match(vendorId, matchKey(l))) : undefined;
    const rule = byCode ?? rules(ids.match(vendorId, matchKey({ description: l.description })));
    if (!rule || rule.deleted) return l;
    if (rule.kind === 'other') return { ...l, kind: 'other', itemId: null };
    return { ...l, itemId: rule.itemId, unitsPerInvoiceUnit: rule.unitsPerInvoiceUnit || 1 };
  });
}

/** The rules to save after a manager matched lines by hand. */
export function rulesFromLines(lines: InvoiceLine[], vendorId: string, existing: (id: string) => MatchRule | undefined): MatchRule[] {
  const out: MatchRule[] = [];
  for (const l of lines) {
    const isOther = l.kind === 'other';
    if (!(l.kind === 'item' && l.itemId) && !isOther) continue;
    if (!l.description && !l.vendorCode) continue;
    const key = matchKey(l);
    const id = ids.match(vendorId, key);
    const prev = existing(id);
    const next: MatchRule = {
      id,
      type: 'match',
      locationId: null,
      vendorId,
      key,
      itemId: isOther ? null : l.itemId ?? null,
      kind: isOther ? 'other' : 'item',
      unitsPerInvoiceUnit: l.unitsPerInvoiceUnit || 1,
    };
    if (prev && !prev.deleted && prev.itemId === next.itemId && prev.kind === next.kind && prev.unitsPerInvoiceUnit === next.unitsPerInvoiceUnit) {
      continue;
    }
    out.push(next);
  }
  return out;
}

const STOP = new Set(['the', 'and', 'of', 'a', 'with', 'per', 'cs', 'case', 'lb', 'lbs', 'oz', 'ct', 'pk', 'ea', 'each', 'bag', 'box']);

function tokens(s: string): string[] {
  return normalizeDesc(s)
    .split(' ')
    .map((t) => t.replace(/(es|s)$/, ''))
    .filter((t) => t.length > 1 && !STOP.has(t) && !/^\d+$/.test(t));
}

/** Best catalog guesses for an unmatched line, highest score first. */
export function suggestItems(
  line: Pick<InvoiceLine, 'description' | 'vendorCode'>,
  items: Iterable<Item>,
  vendorId?: string,
  limit = 5,
): { item: Item; score: number }[] {
  const lt = new Set(tokens(line.description));
  const code = (line.vendorCode || '').trim().toLowerCase();
  const scored: { item: Item; score: number }[] = [];
  for (const item of items) {
    if (item.deleted || !item.active) continue;
    if (code && item.vendorCode && item.vendorCode.trim().toLowerCase() === code) {
      scored.push({ item, score: 100 });
      continue;
    }
    const it = new Set(tokens(item.name));
    if (!lt.size || !it.size) continue;
    let common = 0;
    for (const t of lt) if (it.has(t)) common++;
    if (!common) continue;
    let score = (common / Math.max(lt.size, it.size)) * 10;
    if (vendorId && item.vendorId === vendorId) score += 2;
    scored.push({ item, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

export function blankLine(partial: Partial<InvoiceLine> = {}): InvoiceLine {
  return {
    id: newId('ln'),
    description: '',
    kind: 'item',
    qty: 1,
    unitPriceCents: 0,
    extendedCents: 0,
    itemId: null,
    ...partial,
  };
}
