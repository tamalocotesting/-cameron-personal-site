// Bulk import of the item catalog from a CSV file, a spreadsheet copy-paste,
// or a plain list (one item per line). Column names are recognised
// generously ("Item", "Product", "Description"…), and every row is shown in a
// preview with its problems before anything is saved.

import { parseMoney } from './money';
import { CATEGORIES, newId, type Area, type Category, type Item, type Vendor } from './types';

/** Parse CSV or tab-separated text, handling quotes, "" escapes and Windows line endings. */
export function parseDelimited(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = firstLine.includes('\t') ? '\t' : firstLine.includes(',') ? ',' : firstLine.includes(';') ? ';' : null;
  if (!delim) {
    return src
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => [l]);
  }
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') quoted = true;
    else if (ch === delim) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows.map((r) => r.map((f) => f.trim()));
}

export type ImportField =
  | 'name'
  | 'category'
  | 'area'
  | 'countUnit'
  | 'purchaseUnit'
  | 'unitsPerPurchase'
  | 'cost'
  | 'vendor'
  | 'par'
  | 'vendorCode'
  | 'ignore';

export const IMPORT_FIELD_LABEL: Record<ImportField, string> = {
  name: 'Item name',
  category: 'Category',
  area: 'Storage area',
  countUnit: 'Count unit',
  purchaseUnit: 'Purchase unit',
  unitsPerPurchase: 'Units per purchase unit',
  cost: 'Cost per purchase unit',
  vendor: 'Vendor',
  par: 'Par',
  vendorCode: 'Vendor item #',
  ignore: '(ignore this column)',
};

const SYNONYMS: [ImportField, RegExp][] = [
  ['vendorCode', /^(vendor\s*)?(item|product|sku|code)\s*(#|no\.?|number|code)$|^sku$|^item\s*code$|^upc$/i],
  ['unitsPerPurchase', /(units?|qty|count|each)\s*(per|\/)\s*(case|pack|purchase|unit)|pack\s*size|case\s*(qty|size|count)|^per\s*case$|^pack$/i],
  ['cost', /cost|price|\$/i],
  ['countUnit', /count\s*(unit|uom)|counting\s*unit|inventory\s*unit/i],
  ['purchaseUnit', /purchase\s*(unit|uom)|order\s*(unit|uom)|^uom$|^unit$|buy\s*unit/i],
  ['category', /categor|^type$|^group$|class/i],
  ['area', /area|storage|location|shelf/i],
  ['vendor', /vendor|supplier|distributor/i],
  ['par', /^par/i],
  ['name', /item|product|description|name/i],
];

export function guessMapping(headers: string[]): ImportField[] {
  const used = new Set<ImportField>();
  return headers.map((h) => {
    for (const [field, re] of SYNONYMS) {
      if (!used.has(field) && re.test(h.trim())) {
        used.add(field);
        return field;
      }
    }
    return 'ignore';
  });
}

/** Does the first row look like column headings rather than an item? */
export function looksLikeHeader(row: string[]): boolean {
  return guessMapping(row).filter((f) => f !== 'ignore').length >= 2 || /^(item|name|product)s?$/i.test(row[0] ?? '');
}

export function guessCategory(value: string): Category | null {
  const v = value.toLowerCase();
  if (!v) return null;
  if (/clean|chem|janit|sanit|soap|detergent/.test(v)) return 'cleaning';
  if (/paper|pack|dispos|cup|lid|napkin|bag|box|container|wrap|foil|glove/.test(v)) return 'paper';
  if (/bev|drink|coffee|tea|juice|soda|water|syrup|milk alt/.test(v)) return 'beverage';
  if (/food|grocer|dairy|produce|meat|protein|frozen|dry|bak|bread|cheese/.test(v)) return 'food';
  return (CATEGORIES as string[]).includes(v) ? (v as Category) : null;
}

export interface ImportRow {
  rowNumber: number;
  item: Item;
  /** Existing item with the same name — the import will update it. */
  existingId: string | null;
  newVendorName: string | null;
  problems: string[];
  warnings: string[];
}

export function buildImport(
  rows: string[][],
  mapping: ImportField[],
  ctx: { areas: Area[]; vendors: Vendor[]; items: Item[]; defaultAreaId?: string | null },
): ImportRow[] {
  const col = (r: string[], f: ImportField) => {
    const i = mapping.indexOf(f);
    return i >= 0 ? (r[i] ?? '').trim() : '';
  };
  const byName = new Map(ctx.items.filter((i) => !i.deleted).map((i) => [i.name.trim().toLowerCase(), i]));
  const seen = new Set<string>();
  return rows.map((r, idx) => {
    const problems: string[] = [];
    const warnings: string[] = [];
    const name = col(r, 'name') || (mapping.length === 1 ? r[0] ?? '' : '');
    if (!name) problems.push('No item name.');
    const lower = name.toLowerCase();
    if (name && seen.has(lower)) problems.push('Same name appears twice in this file.');
    seen.add(lower);
    const existing = byName.get(lower) ?? null;

    const catRaw = col(r, 'category');
    let category = guessCategory(catRaw);
    if (!category) {
      category = existing?.category ?? guessCategory(name) ?? 'food';
      warnings.push(catRaw ? `Didn’t recognise category “${catRaw}” — set to ${category}.` : `No category — guessed ${category}.`);
    }

    const areaRaw = col(r, 'area');
    const areaIds: string[] = [];
    for (const part of areaRaw.split(/[;,/|]/).map((s) => s.trim()).filter(Boolean)) {
      const p = part.toLowerCase();
      const a =
        ctx.areas.find((x) => x.name.toLowerCase() === p) ??
        ctx.areas.find((x) => x.name.toLowerCase().includes(p) || p.includes(x.name.toLowerCase().split(/[\s/]/)[0]));
      if (a) areaIds.push(a.id);
      else warnings.push(`No storage area called “${part}”.`);
    }
    if (!areaIds.length) {
      if (existing?.areaIds.length) areaIds.push(...existing.areaIds);
      else if (ctx.defaultAreaId) {
        areaIds.push(ctx.defaultAreaId);
        if (!areaRaw) warnings.push('No storage area — put in the default area.');
      } else warnings.push('No storage area — it won’t show up in count mode until you give it one.');
    }

    const upRaw = col(r, 'unitsPerPurchase');
    let unitsPerPurchase = upRaw ? Number(upRaw.replace(/[^0-9.]/g, '')) : existing?.unitsPerPurchase ?? 1;
    if (!(unitsPerPurchase > 0)) {
      problems.push(`“${upRaw}” isn’t a number of units per purchase unit.`);
      unitsPerPurchase = 1;
    }
    const costRaw = col(r, 'cost');
    let costCents = existing?.costCents ?? 0;
    if (costRaw) {
      const c = parseMoney(costRaw);
      if (c == null || c < 0) problems.push(`“${costRaw}” isn’t a price.`);
      else costCents = c;
    } else if (!existing) warnings.push('No cost — it will be $0 until an invoice sets it.');

    const parRaw = col(r, 'par');
    const par = parRaw ? Number(parRaw.replace(/[^0-9.]/g, '')) : existing?.par ?? null;

    const vendorRaw = col(r, 'vendor');
    const vendor = vendorRaw ? ctx.vendors.find((v) => !v.deleted && v.name.toLowerCase() === vendorRaw.toLowerCase()) : undefined;
    const newVendorName = vendorRaw && !vendor ? vendorRaw : null;
    if (newVendorName) warnings.push(`New vendor “${vendorRaw}” will be added.`);

    const item: Item = {
      id: existing?.id ?? newId('item'),
      type: 'item',
      locationId: null,
      name,
      category,
      countUnit: col(r, 'countUnit') || existing?.countUnit || 'each',
      purchaseUnit: col(r, 'purchaseUnit') || existing?.purchaseUnit || 'case',
      unitsPerPurchase,
      costCents,
      costSource: costRaw ? { invoiceId: null, date: null, manual: true } : existing?.costSource,
      vendorId: vendor?.id ?? existing?.vendorId ?? null,
      vendorCode: col(r, 'vendorCode') || existing?.vendorCode,
      par: Number.isFinite(par as number) ? par : null,
      packs: existing?.packs ?? [],
      areaIds: [...new Set(areaIds)],
      active: true,
      notes: existing?.notes,
    };
    return { rowNumber: idx + 1, item, existingId: existing?.id ?? null, newVendorName, problems, warnings };
  });
}
