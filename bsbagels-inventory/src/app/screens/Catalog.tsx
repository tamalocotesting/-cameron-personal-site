// The item catalog (shared by every store): list, edit, and bulk import.

import { FileUp, Package, Plus, Trash2, Upload } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { SyncPill } from '../App';
import { ask, Badge, Banner, Empty, Group, MoneyField, NumberField, PageTitle, Row, Search, Segmented, SelectField, TextAreaField, TextField, ToggleRow, TopBar, useDebounced } from '../components/ui';
import { fmtDate } from '../../shared/dates';
import { toCsv } from '../../shared/exports';
import { buildImport, guessMapping, IMPORT_FIELD_LABEL, looksLikeHeader, parseDelimited, type ImportField, type ImportRow } from '../../shared/importer';
import { linePurchaseUnitCost } from '../../shared/invoices';
import { fmtMoney } from '../../shared/money';
import { CATEGORIES, CATEGORY_LABEL, newId, type AnyRecord, type Category, type Item, type PackUnit, type Vendor } from '../../shared/types';
import { fmtQty, plural, unitCostCents, unitOptions } from '../../shared/units';
import { getAuth } from '../lib/api';
import { useData, type AppData } from '../lib/data';
import { download, pluralize } from '../lib/logic';
import { go } from '../lib/router';
import { save, toast } from '../lib/store';

type CatFilter = 'all' | Category;

function unitSummary(i: Item) {
  return i.unitsPerPurchase === 1 && i.purchaseUnit.toLowerCase() === i.countUnit.toLowerCase()
    ? `Counted by the ${i.countUnit}`
    : `${i.purchaseUnit} of ${fmtQty(i.unitsPerPurchase)} ${plural(i.countUnit, i.unitsPerPurchase)}`;
}

export function CatalogScreen() {
  const data = useData();
  const isMgr = getAuth().staff?.role === 'manager';
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<CatFilter>('all');
  const [showInactive, setShowInactive] = useState(false);
  const dq = useDebounced(q, 120).trim().toLowerCase();
  const locAreas = new Set(data.areas.map((a) => a.id));

  const list = data.items.filter(
    (i) =>
      (showInactive || i.active) &&
      (cat === 'all' || i.category === cat) &&
      (!dq || i.name.toLowerCase().includes(dq) || (i.vendorCode ?? '').toLowerCase().includes(dq) || (data.ds.vendors.get(i.vendorId ?? '')?.name ?? '').toLowerCase().includes(dq)),
  );
  const noArea = data.items.filter((i) => i.active && !i.areaIds.some((a) => locAreas.has(a))).length;

  const add = async () => {
    const r = await ask({ title: 'Add an item', input: { label: 'Item name', required: true, placeholder: 'As you’d like to see it when counting' }, confirm: 'Add' });
    if (!r.ok) return;
    const name = r.text.trim();
    if (data.items.some((i) => i.name.toLowerCase() === name.toLowerCase())) return toast(`There’s already an item called “${name}”.`, 'error');
    const item: Item = {
      id: newId('item'),
      type: 'item',
      locationId: null,
      name,
      category: cat === 'all' ? 'food' : cat,
      countUnit: 'each',
      purchaseUnit: 'case',
      unitsPerPurchase: 1,
      costCents: 0,
      vendorId: null,
      packs: [],
      areaIds: [],
      active: true,
    };
    await save(item, `Added item ${name}`);
    go(`/catalog/${item.id}`);
  };

  return (
    <>
      <TopBar title="Items" right={<SyncPill />} />
      <div className="page">
        <PageTitle sub="Shared by every store. Costs update automatically from approved invoices.">Items</PageTitle>
        {isMgr ? (
          <div className="btn-row" style={{ marginBottom: 14 }}>
            <button className="btn primary" onClick={() => void add()}>
              <Plus size={18} /> Add item
            </button>
            <button className="btn" onClick={() => go('/catalog/import')}>
              <Upload size={18} /> Import a list
            </button>
          </div>
        ) : null}
        {noArea ? (
          <Banner tone="orange">
            {pluralize(noArea, 'item')} {noArea === 1 ? 'isn’t' : 'aren’t'} in any storage area at {data.location.name}, so {noArea === 1 ? 'it won’t' : 'they won’t'} show up when counting. They’re marked “No area” below.
          </Banner>
        ) : null}
        <Search value={q} onChange={setQ} placeholder="Search items, vendors, item #" />
        <div style={{ margin: '10px 0 14px', overflowX: 'auto' }}>
          <Segmented<CatFilter> label="Category" value={cat} onChange={setCat} options={[{ value: 'all', label: 'All' }, ...CATEGORIES.map((c) => ({ value: c, label: c === 'paper' ? 'Paper' : CATEGORY_LABEL[c] }))]} />
        </div>
        <Group title={pluralize(list.length, 'item')}>
          {list.length ? (
            list.map((i) => {
              const inArea = i.areaIds.some((a) => locAreas.has(a));
              return (
                <Row
                  key={i.id}
                  title={
                    <>
                      {i.name} {i.sample ? <Badge tone="sample">Sample</Badge> : null} {!i.active ? <Badge>Inactive</Badge> : null} {i.active && !inArea ? <Badge tone="orange">No area</Badge> : null}
                    </>
                  }
                  sub={`${CATEGORY_LABEL[i.category]} · ${unitSummary(i)}${i.vendorId ? ` · ${data.ds.vendors.get(i.vendorId)?.name ?? ''}` : ''}`}
                  value={i.costCents ? fmtMoney(i.costCents) : <span className="muted">No cost</span>}
                  href={`/catalog/${encodeURIComponent(i.id)}`}
                />
              );
            })
          ) : (
            <Empty title={data.items.length ? 'No matching items' : 'No items yet'} icon={<Package size={36} />}>
              {data.items.length ? <p>Try fewer letters, or check the spelling.</p> : <p>Add items one at a time, or import your order guide as a spreadsheet.</p>}
            </Empty>
          )}
        </Group>
        {data.items.some((i) => !i.active) ? (
          <button className="btn plain small" onClick={() => setShowInactive((s) => !s)}>
            {showInactive ? 'Hide inactive items' : 'Show inactive items'}
          </button>
        ) : null}
      </div>
    </>
  );
}

// ---------- one item ----------

function priceHistory(data: AppData, itemId: string) {
  const out: { invoiceId: string; date: string; vendor: string; number: string; costCents: number; status: string }[] = [];
  for (const inv of data.invoices) {
    if (inv.kind !== 'invoice' || inv.entryMode !== 'lines') continue;
    for (const l of inv.lines) {
      if (l.kind === 'item' && l.itemId === itemId && l.unitPriceCents > 0) {
        out.push({ invoiceId: inv.id, date: inv.deliveryDate, vendor: data.ds.vendors.get(inv.vendorId)?.name ?? '', number: inv.invoiceNumber, costCents: linePurchaseUnitCost(l), status: inv.status });
      }
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);
}

export function ItemScreen({ id }: { id: string }) {
  const data = useData();
  const readOnly = getAuth().staff?.role !== 'manager';
  const item = data.ds.items.get(id);
  if (!item)
    return (
      <>
        <TopBar backTo="/catalog" backLabel="Items" />
        <div className="page">
          <Empty title="Item not found" />
        </div>
      </>
    );
  const set = (patch: Partial<Item>, summary: string) => void save({ ...item, ...patch }, summary);
  const vendor = item.vendorId ? data.ds.vendors.get(item.vendorId) : undefined;
  const history = priceHistory(data, item.id);
  const ladder = unitOptions(item);
  const perUnit = unitCostCents(item);
  const otherStoreAreas = item.areaIds.filter((a) => !data.areas.some((x) => x.id === a));
  const costInvoice = item.costSource?.invoiceId ? data.invoices.find((i) => i.id === item.costSource!.invoiceId) : undefined;

  const remove = async () => {
    const used = data.counts.some((c) => c.itemId === item.id) || data.invoices.some((inv) => inv.lines.some((l) => l.itemId === item.id));
    if (used) {
      const r = await ask({
        title: `Deactivate ${item.name}?`,
        message: 'This item is on past counts or invoices, so it can’t be deleted without changing history. Deactivating hides it from counting and invoice matching but keeps the history.',
        confirm: 'Deactivate',
      });
      if (r.ok) set({ active: false }, `Deactivated ${item.name}`);
      return;
    }
    const r = await ask({ title: `Delete ${item.name}?`, message: 'It hasn’t been counted or invoiced yet, so nothing else changes.', confirm: 'Delete', danger: true });
    if (!r.ok) return;
    await save({ ...item, deleted: true }, `Deleted item ${item.name}`);
    go('/catalog', { replace: true });
  };

  const setPack = (idx: number, patch: Partial<PackUnit>) => set({ packs: item.packs.map((p, i) => (i === idx ? { ...p, ...patch } : p)) }, `${item.name}: counting units`);

  if (readOnly) {
    return (
      <>
        <TopBar title={item.name} backTo="/catalog" backLabel="Items" right={<SyncPill />} />
        <div className="page">
          <PageTitle>{item.name}</PageTitle>
          <Group>
            <Row title="Category" value={CATEGORY_LABEL[item.category]} />
            <Row title="Vendor" value={vendor?.name ?? '—'} />
            <Row title="Counted in" value={ladder.map((u) => u.name).join(' · ')} />
            <Row title={`Cost per ${item.purchaseUnit}`} value={fmtMoney(item.costCents)} />
            <Row title={`Cost per ${item.countUnit}`} value={fmtMoney(perUnit)} />
            <Row title="Par" value={item.par != null ? `${fmtQty(item.par)} ${plural(item.countUnit, item.par)}` : '—'} />
          </Group>
        </div>
      </>
    );
  }

  return (
    <>
      <TopBar title={item.name} backTo="/catalog" backLabel="Items" right={<SyncPill />} />
      <div className="page">
        <PageTitle>
          {item.name} {item.sample ? <Badge tone="sample">Sample</Badge> : null} {!item.active ? <Badge>Inactive</Badge> : null}
        </PageTitle>

        <Group title="Item">
          <TextField label="Name" value={item.name} onChange={(v) => v.trim() && set({ name: v }, `Renamed item to ${v}`)} />
          <SelectField label="Category" value={item.category} onChange={(c: Category) => set({ category: c }, `${item.name}: category ${CATEGORY_LABEL[c]}`)} options={CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))} />
          <SelectField
            label="Vendor"
            value={item.vendorId ?? ''}
            onChange={(v) => set({ vendorId: v || null }, `${item.name}: vendor`)}
            options={[{ value: '', label: 'None' }, ...data.vendors.filter((v) => v.active || v.id === item.vendorId).map((v) => ({ value: v.id, label: v.name }))]}
          />
          <TextField label="Vendor item #" value={item.vendorCode ?? ''} onChange={(v) => set({ vendorCode: v }, `${item.name}: vendor item #`)} placeholder="Optional — helps match invoice lines" />
        </Group>

        <Group
          title="Units"
          foot={
            <>
              You can count in any of these: {ladder.map((u) => `${u.name}${u.factor !== 1 ? ` (${fmtQty(u.factor)} ${plural(item.countUnit, u.factor)})` : ''}`).join(' · ')}. Changing sizes re-values counts in months that aren’t closed yet.
            </>
          }
        >
          <TextField label="Count unit" value={item.countUnit} onChange={(v) => v.trim() && set({ countUnit: v }, `${item.name}: count unit`)} hint="The smallest thing you count: each, lb, bagel, sleeve…" />
          <TextField label="Purchase unit" value={item.purchaseUnit} onChange={(v) => v.trim() && set({ purchaseUnit: v }, `${item.name}: purchase unit`)} hint="How the vendor sells it: case, box, bag…" />
          <NumberField label={`${plural(item.countUnit, 2)} per ${item.purchaseUnit}`} value={item.unitsPerPurchase} onChange={(v) => v != null && v > 0 && set({ unitsPerPurchase: v }, `${item.name}: units per ${item.purchaseUnit}`)} />
          {item.packs.map((p, i) => (
            <PackRow
              key={i}
              pack={p}
              countUnit={item.countUnit}
              onChange={(patch) => setPack(i, patch)}
              onRemove={() => set({ packs: item.packs.filter((_, j) => j !== i) }, `${item.name}: counting units`)}
            />
          ))}
          <Row title={<span className="accent">+ Add another counting unit</span>} onClick={() => set({ packs: [...item.packs, { name: '', size: 0 }] }, `${item.name}: counting units`)} chevron={false} />
        </Group>

        <Group
          title="Cost"
          foot={
            item.costSource?.invoiceId ? (
              <>
                Last set from {costInvoice ? <a href={`#/invoices/${encodeURIComponent(costInvoice.id)}`}>invoice #{costInvoice.invoiceNumber}</a> : 'an invoice'} delivered {fmtDate(item.costSource.date, { year: true })}. Approving a newer invoice updates it again.
              </>
            ) : item.costSource?.manual ? (
              'Typed in by hand. The next approved invoice for this item will update it.'
            ) : (
              'Set automatically when an invoice with this item is approved.'
            )
          }
        >
          <MoneyField label={`Cost per ${item.purchaseUnit}`} cents={item.costCents} onChange={(c) => c != null && set({ costCents: c, costSource: { invoiceId: null, date: data.today, manual: true } }, `${item.name}: cost ${fmtMoney(c)}`)} />
          <Row title={`Cost per ${item.countUnit}`} value={fmtMoney(perUnit)} sub="Used to value the count" />
        </Group>

        <Group title={`Storage areas at ${data.location.name}`} foot={otherStoreAreas.length ? `Also stored in ${pluralize(otherStoreAreas.length, 'area')} at another store.` : 'Turn on every area where this item is kept. It shows up in count mode for each one.'}>
          {data.areas.map((a) => (
            <ToggleRow
              key={a.id}
              title={a.name}
              checked={item.areaIds.includes(a.id)}
              onChange={(on) => set({ areaIds: on ? [...item.areaIds, a.id] : item.areaIds.filter((x) => x !== a.id) }, `${item.name}: ${on ? 'added to' : 'removed from'} ${a.name}`)}
            />
          ))}
        </Group>

        <Group title="Par and notes">
          <NumberField label={`Par (${plural(item.countUnit, 2)})`} value={item.par ?? null} placeholder="Optional" onChange={(v) => set({ par: v }, `${item.name}: par`)} />
          <TextAreaField label="Notes" value={item.notes ?? ''} onChange={(v) => set({ notes: v }, `${item.name}: notes`)} placeholder="Where exactly it lives, how to count it…" />
        </Group>

        {history.length ? (
          <Group title="Recent prices" foot={`Per ${item.purchaseUnit}, from invoices.`}>
            {history.map((h, i) => (
              <Row key={`${h.invoiceId}-${i}`} title={`${fmtDate(h.date, { year: true })} · #${h.number || '—'}`} sub={`${h.vendor}${h.status === 'draft' ? ' · Draft' : ''}`} value={fmtMoney(h.costCents)} href={`/invoices/${encodeURIComponent(h.invoiceId)}`} />
            ))}
          </Group>
        ) : null}

        <Group>
          <ToggleRow title="Active" sub="Inactive items are hidden from counting and invoice matching." checked={item.active} onChange={(v) => set({ active: v }, `${item.name} ${v ? 'activated' : 'deactivated'}`)} />
          <Row title={<span className="red">Delete item…</span>} onClick={() => void remove()} chevron={false} />
        </Group>
      </div>
    </>
  );
}

/** An extra counting unit, like "pallet = 2,880 bagels". */
function PackRow({ pack, countUnit, onChange, onRemove }: { pack: PackUnit; countUnit: string; onChange: (p: Partial<PackUnit>) => void; onRemove: () => void }) {
  const [size, setSize] = useState<string | null>(null);
  return (
    <div className="field">
      <input aria-label="Unit name" value={pack.name} placeholder="Unit name (pallet, sleeve…)" style={{ flex: 1, minWidth: 0, textAlign: 'left' }} onChange={(e) => onChange({ name: e.target.value })} />
      <span className="muted small">=</span>
      <input
        aria-label={`${plural(countUnit, 2)} in one ${pack.name || 'unit'}`}
        inputMode="decimal"
        placeholder="0"
        value={size ?? (pack.size ? String(pack.size) : '')}
        style={{ width: 80, flex: '0 0 auto', textAlign: 'right' }}
        onChange={(e) => {
          setSize(e.target.value);
          const n = Number(e.target.value.replace(/,/g, ''));
          if (n > 0) onChange({ size: n });
        }}
        onBlur={() => setSize(null)}
      />
      <span className="muted small" style={{ whiteSpace: 'nowrap' }}>
        {plural(countUnit, pack.size || 2)}
      </span>
      <button className="icon-btn" aria-label={`Remove ${pack.name || 'unit'}`} onClick={onRemove}>
        <Trash2 size={18} />
      </button>
    </div>
  );
}

// ---------- bulk import ----------

const FIELDS = Object.keys(IMPORT_FIELD_LABEL) as ImportField[];

const TEMPLATE = [
  ['Item name', 'Category', 'Storage area', 'Count unit', 'Purchase unit', 'Units per purchase unit', 'Cost per purchase unit', 'Vendor', 'Par', 'Vendor item #'],
  ['Example item (delete this row)', 'Food', 'Walk-in', 'lb', 'case', '30', '0.00', 'Your vendor name', '', ''],
];

export function ImportScreen() {
  const data = useData();
  const [text, setText] = useState('');
  const [hasHeader, setHasHeader] = useState<boolean | null>(null);
  const [mapping, setMapping] = useState<ImportField[] | null>(null);
  const [defaultArea, setDefaultArea] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const rows = useMemo(() => (text.trim() ? parseDelimited(text) : []), [text]);
  const header = hasHeader ?? (rows.length > 0 && looksLikeHeader(rows[0]));
  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const map: ImportField[] = useMemo(() => {
    if (mapping && mapping.length === width) return mapping;
    if (header && rows[0]) return [...guessMapping(rows[0]), ...Array(Math.max(0, width - rows[0].length)).fill('ignore')].slice(0, width) as ImportField[];
    return Array.from({ length: width }, (_, i) => (i === 0 ? 'name' : 'ignore')) as ImportField[];
  }, [mapping, header, rows, width]);
  const body = header ? rows.slice(1) : rows;
  const preview: ImportRow[] = useMemo(
    () => (body.length && map.includes('name') ? buildImport(body, map, { areas: data.areas, vendors: data.vendors, items: data.items, defaultAreaId: defaultArea || null }) : []),
    [body, map, data, defaultArea],
  );
  const good = preview.filter((r) => !r.problems.length);
  const newCount = good.filter((r) => !r.existingId).length;
  const updCount = good.length - newCount;

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (/\.xlsx?$/i.test(f.name)) return toast('Save the spreadsheet as CSV first (File → Save As → CSV), or copy the cells and paste them here.', 'error');
    setText(await f.text());
    setMapping(null);
    setHasHeader(null);
  };

  const doImport = async () => {
    if (!good.length) return;
    const r = await ask({
      title: `Import ${pluralize(good.length, 'item')}?`,
      message: `${newCount} new, ${updCount} updated.${preview.length - good.length ? ` ${pluralize(preview.length - good.length, 'row')} with problems will be skipped.` : ''}`,
      confirm: 'Import',
    });
    if (!r.ok) return;
    setSaving(true);
    try {
      const records: AnyRecord[] = [];
      const newVendors = new Map<string, Vendor>();
      const locAreas = new Set(data.areas.map((a) => a.id));
      for (const row of good) {
        let item = row.item;
        if (row.newVendorName) {
          const key = row.newVendorName.trim().toLowerCase();
          let v = newVendors.get(key);
          if (!v) {
            v = { id: newId('vendor'), type: 'vendor', locationId: null, name: row.newVendorName.trim(), mainCategory: item.category, active: true };
            newVendors.set(key, v);
          }
          item = { ...item, vendorId: v.id };
        }
        const existing = row.existingId ? data.ds.items.get(row.existingId) : undefined;
        if (existing) {
          // Keep the item's areas at other stores, and its sample marker
          const keep = existing.areaIds.filter((a) => !locAreas.has(a));
          item = { ...existing, ...item, areaIds: [...new Set([...keep, ...item.areaIds])], sample: existing.sample };
        }
        records.push(item);
      }
      await save([...newVendors.values(), ...records], `Imported ${pluralize(good.length, 'item')}`);
      toast(`Imported ${pluralize(good.length, 'item')}${newVendors.size ? ` and added ${pluralize(newVendors.size, 'vendor')}` : ''}.`);
      go('/catalog', { replace: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <TopBar title="Import items" backTo="/catalog" backLabel="Items" />
      <div className="page wide">
        <PageTitle sub="Paste from a spreadsheet or your vendor’s order guide, or upload a CSV file. Nothing is saved until you press Import.">Import items</PageTitle>

        <Group title="1. Your list">
          <div style={{ padding: 12 }}>
            <textarea
              className="input"
              rows={7}
              style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 }}
              placeholder={'Paste cells from Excel / Google Sheets, a CSV, or one item name per line'}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setMapping(null);
                setHasHeader(null);
              }}
              aria-label="Item list"
            />
            <div className="btn-row" style={{ marginTop: 10 }}>
              <button className="btn" onClick={() => fileRef.current?.click()}>
                <FileUp size={17} /> Choose CSV file
              </button>
              <button className="btn plain" onClick={() => download('item-import-template.csv', toCsv(TEMPLATE))}>
                Download a blank template
              </button>
              <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
            </div>
          </div>
        </Group>

        {rows.length ? (
          <>
            <Group title="2. Match the columns" foot="Tell the app what each column is. Columns set to “ignore” are skipped. Only the item name is required.">
              <ToggleRow title="First row is column headings" checked={header} onChange={(v) => setHasHeader(v)} />
              {map.map((f, i) => (
                <SelectField
                  key={i}
                  label={header ? rows[0][i] || `Column ${i + 1}` : `Column ${i + 1} (e.g. “${(body[0]?.[i] ?? '').slice(0, 24)}”)`}
                  value={f}
                  onChange={(v: ImportField) => setMapping(map.map((x, j) => (j === i ? v : x === v && v !== 'ignore' ? 'ignore' : x)))}
                  options={FIELDS.map((k) => ({ value: k, label: IMPORT_FIELD_LABEL[k] }))}
                />
              ))}
              {!map.includes('area') ? (
                <SelectField label="Put items in" value={defaultArea} onChange={setDefaultArea} options={[{ value: '', label: 'No area (assign later)' }, ...data.areas.map((a) => ({ value: a.id, label: a.name }))]} />
              ) : null}
            </Group>

            {!map.includes('name') ? (
              <Banner tone="orange">Choose which column has the item name.</Banner>
            ) : (
              <Group title={`3. Check — ${newCount} new, ${updCount} updated${preview.length - good.length ? `, ${preview.length - good.length} skipped` : ''}`}>
                {preview.slice(0, 300).map((r) => (
                  <div key={r.rowNumber} className="row" style={{ alignItems: 'flex-start' }}>
                    <span className="row-main">
                      <span className="row-title" style={{ display: 'block' }}>
                        {r.item.name || <i className="muted">(no name)</i>} {r.problems.length ? <Badge tone="red">Skipped</Badge> : r.existingId ? <Badge tone="blue">Update</Badge> : <Badge tone="green">New</Badge>}
                      </span>
                      <span className="row-sub" style={{ display: 'block' }}>
                        {CATEGORY_LABEL[r.item.category]} · {unitSummary(r.item)} · {fmtMoney(r.item.costCents)}
                        {r.item.areaIds.length ? ` · ${r.item.areaIds.map((a) => data.areas.find((x) => x.id === a)?.name).filter(Boolean).join(', ')}` : ''}
                      </span>
                      {r.problems.map((p, i) => (
                        <span key={`p${i}`} className="small red" style={{ display: 'block' }}>
                          {p}
                        </span>
                      ))}
                      {r.warnings.map((w, i) => (
                        <span key={`w${i}`} className="small muted" style={{ display: 'block' }}>
                          {w}
                        </span>
                      ))}
                    </span>
                    <span className="small muted">Row {r.rowNumber + (header ? 1 : 0)}</span>
                  </div>
                ))}
                {preview.length > 300 ? <Row title={`…and ${preview.length - 300} more rows`} /> : null}
              </Group>
            )}

            <button className="btn primary block" disabled={!good.length || saving} onClick={() => void doImport()}>
              {saving ? 'Importing…' : `Import ${pluralize(good.length, 'item')}`}
            </button>
          </>
        ) : null}
        <div style={{ height: 24 }} />
      </div>
    </>
  );
}
