import { describe, expect, it } from 'vitest';
import { toCsv } from '../src/shared/exports';
import { buildImport, guessCategory, guessMapping, looksLikeHeader, parseDelimited } from '../src/shared/importer';
import { applyMatchRules, matchKey, rulesFromLines, suggestItems } from '../src/shared/matching';
import { ids, type MatchRule } from '../src/shared/types';
import { area, item, line, vendor } from './helpers';

describe('line matching memory', () => {
  const cc = item({ id: 'cc', name: 'Cream cheese, plain', vendorId: 'v1' });
  const ccw = item({ id: 'ccw', name: 'Cream cheese, whipped', vendorId: 'v1' });
  const bacon = item({ id: 'bacon', name: 'Bacon, sliced', vendorId: 'v2', vendorCode: '118204' });

  it('keys on the vendor item code when there is one, otherwise the cleaned description', () => {
    expect(matchKey({ vendorCode: ' 40112 ', description: 'x' })).toBe('code:40112');
    expect(matchKey({ description: 'CRM CHS PLN 3/10#' })).toBe('desc:crm chs pln 3 10');
  });

  it('remembers a match and applies it next time', () => {
    const matched = [line({ description: 'CRM CHS PLN 3/10#', vendorCode: '40112', itemId: 'cc' }), line({ description: 'SMALLWARES - TONGS', kind: 'other' })];
    const rules = rulesFromLines(matched, 'v1', () => undefined);
    expect(rules).toHaveLength(2);
    const byId = new Map<string, MatchRule>(rules.map((r) => [r.id, r]));
    const next = applyMatchRules([line({ description: 'CREAM CHEESE PLAIN (new wording)', vendorCode: '40112' }), line({ description: 'Smallwares - tongs' }), line({ description: 'NEW THING' })], 'v1', (id) => byId.get(id));
    expect(next[0].itemId).toBe('cc');
    expect(next[1].kind).toBe('other');
    expect(next[2].itemId).toBeNull();
  });

  it('doesn’t re-save an unchanged rule', () => {
    const l = line({ description: 'X', vendorCode: '1', itemId: 'cc' });
    const [r] = rulesFromLines([l], 'v1', () => undefined);
    expect(rulesFromLines([l], 'v1', (id) => (id === r.id ? r : undefined))).toHaveLength(0);
    expect(r.id).toBe(ids.match('v1', 'code:1'));
  });

  it('suggests likely catalog items for a new line', () => {
    const s = suggestItems({ description: 'CREAM CHEESE WHIPPED 4/5#' }, [cc, ccw, bacon], 'v1');
    expect(s[0].item.id).toBe('ccw');
    expect(suggestItems({ description: 'anything', vendorCode: '118204' }, [cc, ccw, bacon])[0].item.id).toBe('bacon');
  });
});

describe('catalog import', () => {
  it('parses CSV with quotes, commas inside quotes and Windows line endings', () => {
    const rows = parseDelimited('\uFEFFItem,Cost\r\n"Cheese, cheddar","$58.00"\r\n"Say ""hi""",1\r\n');
    expect(rows).toEqual([['Item', 'Cost'], ['Cheese, cheddar', '$58.00'], ['Say "hi"', '1']]);
  });

  it('parses a paste from a spreadsheet (tabs) and a plain list', () => {
    expect(parseDelimited('Item\tUnit\nEggs\tcase')).toEqual([['Item', 'Unit'], ['Eggs', 'case']]);
    expect(parseDelimited('Eggs\n\nButter \n')).toEqual([['Eggs'], ['Butter']]);
  });

  it('recognises common column names', () => {
    expect(guessMapping(['Item Description', 'Pack Size', 'Case Price', 'Vendor', 'Storage Area', 'Count Unit', 'Purchase Unit', 'Category', 'Par', 'Item #'])).toEqual([
      'name', 'unitsPerPurchase', 'cost', 'vendor', 'area', 'countUnit', 'purchaseUnit', 'category', 'par', 'vendorCode',
    ]);
    expect(looksLikeHeader(['Item', 'Cost'])).toBe(true);
    expect(looksLikeHeader(['Eggs, large', '54.00'])).toBe(false);
  });

  it('guesses categories', () => {
    expect(guessCategory('Paper & packaging')).toBe('paper');
    expect(guessCategory('Chemicals')).toBe('cleaning');
    expect(guessCategory('Bev')).toBe('beverage');
    expect(guessCategory('Dairy')).toBe('food');
    expect(guessCategory('')).toBeNull();
  });

  it('builds items, flags problems, updates existing items by name', () => {
    const areas = [area('walkin', 'Walk-in'), area('dry', 'Dry storage')];
    const existing = item({ id: 'old', name: 'Eggs, large', costCents: 5000, areaIds: ['walkin'] });
    const rows = buildImport(
      [
        ['Eggs, large', 'food', 'walk-in', 'each', 'case', '180', '$54.00', 'Vendor v1'],
        ['Cups 12oz', 'paper', 'dry; walk-in', 'each', 'case', '1000', '78', 'New Paper Co'],
        ['', 'food', '', '', '', '', '', ''],
        ['Mystery', 'stuff', 'garage', '', '', 'twelve', 'free', ''],
      ],
      ['name', 'category', 'area', 'countUnit', 'purchaseUnit', 'unitsPerPurchase', 'cost', 'vendor'],
      { areas, vendors: [vendor('v1')], items: [existing] },
    );
    expect(rows[0].existingId).toBe('old');
    expect(rows[0].item.costCents).toBe(5400);
    expect(rows[0].item.vendorId).toBe('v1');
    expect(rows[1].item.areaIds).toEqual(['dry', 'walkin']);
    expect(rows[1].newVendorName).toBe('New Paper Co');
    expect(rows[2].problems).toContain('No item name.');
    expect(rows[3].problems.length).toBe(2);
    expect(rows[3].warnings.join(' ')).toContain('garage');
  });
});

describe('CSV export', () => {
  it('is Excel-friendly: BOM, quoted commas/quotes, CRLF', () => {
    expect(toCsv([['a,b', 'say "x"', 3, null]])).toBe('\uFEFF"a,b","say ""x""",3,\r\n');
  });
});
