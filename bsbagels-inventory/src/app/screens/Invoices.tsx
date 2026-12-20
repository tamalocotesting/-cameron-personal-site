// Weekly invoices: snap or type them in as they arrive, match lines to the
// catalog, catch mistakes, and approve. Only Entered or Checked invoices count.

import { AlertTriangle, Camera, Check, FilePlus2, FileText, Image as ImageIcon, Link2, Lock, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SyncPill } from '../App';
import { ask, Badge, Banner, Empty, Group, MoneyField, NumberField, PageTitle, Row, Search, Segmented, SelectField, Sheet, TextAreaField, TextField, ToggleRow, TopBar } from '../components/ui';
import { addMonths, fmtDate, fmtMonth, isValidDate, monthKeyOf, type MonthKey } from '../../shared/dates';
import { adjustmentsCents, expectedExtended, invoiceNetCents, lineAdjustmentCents, linesBilledCents, priceChanges } from '../../shared/invoices';
import { applyMatchRules, blankLine, normalizeDesc, suggestItems } from '../../shared/matching';
import { fmtMoney, roundCents } from '../../shared/money';
import { BUCKET_LABEL, BUCKETS, CATEGORIES, CATEGORY_LABEL, LINE_KIND_LABEL, STATUS_LABEL, newId, type Attachment, type Category, type Invoice, type InvoiceLine, type InvoiceStatus, type Item, type LineKind, type Vendor } from '../../shared/types';
import { api, getAuth } from '../lib/api';
import { useData, type AppData } from '../lib/data';
import { closedMonthMessage, fileKey, isClosed, issuesFor, pluralize, preparePhoto, saveInvoice, withMonth } from '../lib/logic';
import { go, useRoute } from '../lib/router';
import { fileUrl, getRecord, queueFile, save, toast, uploadNow, useSyncStatus } from '../lib/store';

const readerOn = () => localStorage.getItem('bsb.reader') === '1';

function statusTone(s: InvoiceStatus) {
  return s === 'draft' ? 'orange' : s === 'checked' ? 'green' : 'blue';
}

function emptyInvoice(data: AppData, over: Partial<Invoice> = {}): Invoice {
  const inv: Invoice = {
    id: newId('inv'),
    type: 'invoice',
    locationId: data.locationId,
    vendorId: '',
    invoiceNumber: '',
    kind: 'invoice',
    invoiceDate: data.today,
    deliveryDate: data.today,
    totalCents: 0,
    status: 'draft',
    entryMode: 'lines',
    lines: [],
    categoryAmounts: {},
    monthKey: monthKeyOf(data.today),
    attachments: [],
    enteredBy: null,
    ...over,
  };
  return withMonth(inv, data);
}

/** Start an invoice from photos/PDFs: saved as a Draft right away, so nothing is lost. */
async function startFromFiles(data: AppData, files: FileList | File[]) {
  const attachments: Attachment[] = [];
  for (const f of Array.from(files)) {
    const p = await preparePhoto(f);
    const key = fileKey(data.locationId, p.name);
    await queueFile(key, p.blob, p.type);
    attachments.push({ key, name: p.name, contentType: p.type, size: p.blob.size, uploaded: false });
  }
  if (!attachments.length) return;
  const inv = emptyInvoice(data, { attachments });
  await save(inv, 'Started an invoice from a photo');
  go(`/invoices/${inv.id}?read=1`);
}

export function CaptureButtons({ data, compact }: { data: AppData; compact?: boolean }) {
  const camRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const onFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) void startFromFiles(data, e.target.files);
    e.target.value = '';
  };
  return (
    <div className="btn-row" style={{ marginBottom: compact ? 0 : 18 }}>
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={onFiles} />
      <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple hidden onChange={onFiles} />
      <button className="btn primary" onClick={() => camRef.current?.click()}>
        <Camera size={20} /> Snap invoice
      </button>
      <button className="btn" onClick={() => fileRef.current?.click()}>
        <Upload size={20} /> Photo / PDF
      </button>
      <button className="btn" onClick={() => go('/invoices/new')}>
        <FilePlus2 size={20} /> Type in
      </button>
    </div>
  );
}

export function InvoicesScreen() {
  const data = useData();
  const route = useRoute();
  const role = getAuth().staff?.role;
  const [mk, setMk] = useState<MonthKey | 'all'>(data.currentMonth);
  const [status, setStatus] = useState<InvoiceStatus | 'all'>((route.query.get('status') as InvoiceStatus) || 'all');
  const [vendor, setVendor] = useState('all');
  const [q, setQ] = useState('');
  const months = useMemo(() => [...new Set([data.currentMonth, ...data.invoices.map((i) => i.monthKey)])].sort().reverse(), [data]);
  const items = (id: string) => data.ds.items.get(id);

  const list = data.invoices.filter((i) => {
    if (status === 'draft' ? i.status !== 'draft' : status !== 'all' && i.status !== status) return false;
    if (status !== 'draft' && mk !== 'all' && i.monthKey !== mk) return false;
    if (vendor !== 'all' && i.vendorId !== vendor) return false;
    if (q) {
      const s = q.toLowerCase();
      const v = data.ds.vendors.get(i.vendorId)?.name.toLowerCase() ?? '';
      if (!i.invoiceNumber.toLowerCase().includes(s) && !v.includes(s)) return false;
    }
    return true;
  });
  const approvedTotal = list.filter((i) => i.status !== 'draft').reduce((t, i) => t + invoiceNetCents(i, items, data.ds.vendors.get(i.vendorId)), 0);

  return (
    <>
      <TopBar title="Invoices" right={<SyncPill />} />
      <div className="page">
        <PageTitle sub={status === 'draft' ? 'All drafts, any month' : mk === 'all' ? 'All months' : `Delivered in ${fmtMonth(mk)} (by delivery date)`}>Invoices</PageTitle>
        {role === 'manager' ? <CaptureButtons data={data} /> : null}
        <Segmented
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'all', label: 'All' },
            { value: 'draft', label: `Draft${data.invoices.some((i) => i.status === 'draft') ? ` ${data.invoices.filter((i) => i.status === 'draft').length}` : ''}` },
            { value: 'entered', label: 'Entered' },
            { value: 'checked', label: 'Checked' },
          ]}
        />
        <div className="card" style={{ marginBottom: 14 }}>
          {status !== 'draft' ? (
            <SelectField label="Month" value={mk} onChange={(v) => setMk(v)} options={[...months.map((m) => ({ value: m, label: fmtMonth(m) })), { value: 'all', label: 'All months' }]} />
          ) : null}
          <SelectField label="Vendor" value={vendor} onChange={setVendor} options={[{ value: 'all', label: 'All vendors' }, ...data.vendors.map((v) => ({ value: v.id, label: v.name }))]} />
        </div>
        <Search value={q} onChange={setQ} placeholder="Search invoice # or vendor" />
        {list.length ? (
          <Group title={`${pluralize(list.length, 'invoice')}`} action={status !== 'draft' ? <span className="num">Approved: {fmtMoney(approvedTotal)}</span> : undefined}>
            {list.map((inv) => (
              <InvoiceRow key={inv.id} inv={inv} data={data} />
            ))}
          </Group>
        ) : (
          <Empty title="No invoices" icon={<FileText size={40} />}>
            <p>{role === 'manager' ? 'Snap a photo of an invoice when it arrives, or type it in.' : 'Nothing matches these filters.'}</p>
          </Empty>
        )}
      </div>
    </>
  );
}

function InvoiceRow({ inv, data }: { inv: Invoice; data: AppData }) {
  const vendor = data.ds.vendors.get(inv.vendorId);
  const { errors, issues, blockingCut, cut } = issuesFor(inv, data);
  const problems = errors.length + blockingCut.length;
  const warnings = issues.length - errors.length + cut.length - blockingCut.length;
  const net = invoiceNetCents(inv, (id) => data.ds.items.get(id), vendor);
  return (
    <a className="row" href={`#/invoices/${encodeURIComponent(inv.id)}`}>
      <span className="row-main">
        <span className="row-title" style={{ display: 'block' }}>
          {vendor?.name ?? <span className="orange">No vendor yet</span>}
          {inv.kind === 'credit' ? (
            <Badge tone="accent">
              Credit
            </Badge>
          ) : null}
        </span>
        <span className="row-sub gap-row" style={{ display: 'flex', gap: 6 }}>
          <span>
            {inv.invoiceNumber ? `#${inv.invoiceNumber}` : 'No number'} · {fmtDate(inv.deliveryDate)}
          </span>
          <Badge tone={statusTone(inv.status)}>{STATUS_LABEL[inv.status]}</Badge>
          {problems ? (
            <Badge tone="red">
              <AlertTriangle size={11} /> Fix
            </Badge>
          ) : warnings && inv.status === 'draft' ? (
            <Badge tone="orange">Check</Badge>
          ) : null}
          {inv.attachments.length ? <ImageIcon size={14} aria-label="Has photo" /> : null}
          {inv.sample ? <Badge tone="sample">Sample</Badge> : null}
        </span>
      </span>
      <span className="row-value strong">{fmtMoney(net)}</span>
    </a>
  );
}

// ---------------------------------------------------------------- editor

export function InvoiceScreen({ id }: { id: string }) {
  const data = useData();
  const route = useRoute();
  const isNew = id === 'new';
  const stored = isNew ? undefined : getRecord<Invoice>(id);
  const [draftNew] = useState(() =>
    isNew
      ? emptyInvoice(data, {
          vendorId: route.query.get('vendor') ?? '',
          deliveryDate: isValidDate(route.query.get('date')) ? route.query.get('date')! : data.today,
          invoiceDate: isValidDate(route.query.get('date')) ? route.query.get('date')! : data.today,
        })
      : null,
  );
  const base = stored ?? draftNew;
  if (!base)
    return (
      <>
        <TopBar backTo="/invoices" backLabel="Invoices" />
        <div className="page">
          <Empty title="Invoice not found">
            <p>It may have been deleted, or it hasn’t synced to this phone yet.</p>
          </Empty>
        </div>
      </>
    );
  return <InvoiceEditor key={base.id} initial={base} isNew={isNew && !stored} autoRead={route.query.get('read') === '1'} />;
}

function InvoiceEditor({ initial, isNew, autoRead }: { initial: Invoice; isNew: boolean; autoRead: boolean }) {
  const data = useData();
  const role = getAuth().staff?.role;
  const [inv, setInv] = useState<Invoice>(initial);
  const [dirty, setDirty] = useState(false);
  const [savedOnce, setSavedOnce] = useState(!isNew);
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState('');
  const [readVendorName, setReadVendorName] = useState('');
  const [matchLine, setMatchLine] = useState<string | null>(null);
  const [viewer, setViewer] = useState<Attachment | null>(null);
  const sync = useSyncStatus();
  const closed = isClosed(data, inv.monthKey) || isClosed(data, initial.monthKey);
  const readOnly = role !== 'manager' || closed;
  const vendor = data.ds.vendors.get(inv.vendorId);
  const items = useCallback((id: string) => data.ds.items.get(id), [data]);

  // Follow changes from other phones while not editing
  const stored = getRecord<Invoice>(initial.id);
  useEffect(() => {
    if (stored && !dirty && stored.updatedAt !== inv.updatedAt) setInv(stored);
  }, [stored, dirty, inv.updatedAt]);

  const update = (patch: Partial<Invoice> | ((i: Invoice) => Partial<Invoice>)) => {
    if (readOnly) return;
    setInv((cur) => withMonth({ ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) }, data));
    setDirty(true);
  };

  // Autosave a moment after typing stops
  const latest = useRef(inv);
  latest.current = inv;
  const persist = useCallback(
    async (summary?: string) => {
      const cur = latest.current;
      const v = data.ds.vendors.get(cur.vendorId)?.name ?? 'invoice';
      await saveInvoice(cur, data, summary ?? `Edited ${v} #${cur.invoiceNumber || '(no number)'}`);
      setDirty(false);
      if (!savedOnce) {
        setSavedOnce(true);
        go(`/invoices/${cur.id}`, { replace: true });
      }
    },
    [data, savedOnce],
  );
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => void persist(), 900);
    return () => clearTimeout(t);
  }, [inv, dirty, persist]);
  useEffect(
    () => () => {
      // Save on leaving the screen
      if (latest.current && dirtyRef.current) void saveInvoice(latest.current, data, 'Edited invoice');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const { issues, cut, errors, blockingCut } = issuesFor(inv, data);
  const changes = priceChanges(inv, items, data.location.priceChangePct, data.invoices);

  // ----- reading the photo
  const read = useCallback(async () => {
    if (!inv.attachments.length) return;
    setReading(true);
    setReadNote('');
    try {
      for (const a of inv.attachments) if (!a.uploaded) await uploadNow(a.key);
      const { result } = await api<{ result: ReadResultLite }>('/invoices/read', { body: { keys: inv.attachments.map((a) => a.key) } });
      const vendorMatch = matchVendor(result.vendor_name, data.vendors);
      setReadVendorName(vendorMatch ? '' : result.vendor_name);
      const vid = vendorMatch?.id ?? inv.vendorId;
      let lines: InvoiceLine[] = result.lines.map((l) =>
        blankLine({
          description: l.description,
          vendorCode: l.item_code || undefined,
          kind: l.kind,
          qty: l.quantity,
          unit: l.unit || undefined,
          unitPriceCents: roundCents(l.unit_price * 100),
          extendedCents: roundCents(l.extended * 100),
        }),
      );
      if (vid) lines = applyMatchRules(lines, vid, (rid) => data.matches.get(rid));
      lines = lines.map((l) => {
        if (l.kind !== 'item' || l.itemId) return l;
        const best = suggestItems(l, data.items, vid)[0];
        return best && best.score >= 100 ? { ...l, itemId: best.item.id } : l;
      });
      const delivery = isValidDate(result.delivery_date) ? result.delivery_date : isValidDate(result.invoice_date) ? result.invoice_date : inv.deliveryDate;
      update({
        vendorId: vid,
        invoiceNumber: result.invoice_number || inv.invoiceNumber,
        invoiceDate: isValidDate(result.invoice_date) ? result.invoice_date : delivery,
        deliveryDate: delivery,
        kind: result.document_type === 'credit_memo' ? 'credit' : 'invoice',
        totalCents: roundCents(result.total * 100),
        entryMode: 'lines',
        lines,
        readByAi: true,
      });
      setReadNote(result.unreadable);
      toast('Invoice read. Check it against the photo, then approve.');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setReading(false);
    }
  }, [inv, data]); // eslint-disable-line react-hooks/exhaustive-deps

  const autoTried = useRef(false);
  useEffect(() => {
    if (autoRead && !autoTried.current && readerOn() && sync.online && !inv.readByAi && inv.attachments.length && role === 'manager') {
      autoTried.current = true;
      void read();
    }
  }, [autoRead, read, sync.online, inv, role]);

  const setStatus = async (status: InvoiceStatus) => {
    if (status !== 'draft') {
      if (errors.length || blockingCut.length) {
        toast('Fix the items marked in red first.', 'error');
        return;
      }
      const warns = issues.filter((i) => i.level === 'warn').length + cut.filter((c) => !c.blocking).length;
      if (warns && inv.status === 'draft') {
        const r = await ask({ title: 'Approve with warnings?', message: `${pluralize(warns, 'thing')} to double-check (in orange). Approve anyway?`, confirm: 'Approve' });
        if (!r.ok) return;
      }
    }
    const me = getAuth().staff!.id;
    const now = new Date().toISOString();
    const next: Invoice = {
      ...latest.current,
      status,
      ...(status === 'entered' && inv.status === 'draft' ? { enteredBy: me, enteredAt: now } : {}),
      ...(status === 'checked' ? { checkedBy: me, checkedAt: now } : {}),
      ...(status !== 'checked' ? { checkedBy: null, checkedAt: null } : {}),
      // An approved invoice near the cutoff has, by definition, been looked at
      ...(status !== 'draft' && cut.some((c) => c.code !== 'count-day') ? { cutoffConfirmed: true } : {}),
    };
    setInv(withMonth(next, data));
    latest.current = withMonth(next, data);
    const v = vendor?.name ?? 'invoice';
    await persist(`${status === 'draft' ? 'Moved back to Draft' : status === 'entered' ? 'Approved' : 'Checked'}: ${v} #${next.invoiceNumber}`);
    toast(status === 'draft' ? 'Back to Draft — not counted until approved.' : status === 'entered' ? 'Approved. Counted in purchases.' : 'Marked as checked.');
  };

  const remove = async () => {
    const r = await ask({ title: 'Delete this invoice?', message: 'It will be removed from purchases. The change log keeps a copy.', confirm: 'Delete', danger: true });
    if (!r.ok) return;
    await saveInvoice({ ...latest.current, deleted: true }, data, `Deleted ${vendor?.name ?? 'invoice'} #${inv.invoiceNumber}`);
    setDirty(false);
    go('/invoices', { replace: true });
  };

  const addPhotos = async (files: FileList) => {
    const atts: Attachment[] = [];
    for (const f of Array.from(files)) {
      const p = await preparePhoto(f);
      const key = fileKey(data.locationId, p.name);
      await queueFile(key, p.blob, p.type);
      atts.push({ key, name: p.name, contentType: p.type, size: p.blob.size, uploaded: false });
    }
    update((cur) => ({ attachments: [...cur.attachments, ...atts] }));
  };

  const billed = linesBilledCents(inv);
  const adjustments = adjustmentsCents(inv);
  const diff = billed - inv.totalCents;
  const net = invoiceNetCents(inv, items, vendor);
  const otherInvoices = data.invoices.filter((o) => o.vendorId === inv.vendorId && o.kind === 'invoice' && o.id !== inv.id);
  const photoInput = useRef<HTMLInputElement>(null);

  return (
    <>
      <TopBar
        title={vendor?.name ?? 'Invoice'}
        backTo="/invoices"
        backLabel="Invoices"
        right={
          <span className="small muted" style={{ paddingRight: 8 }}>
            {dirty ? 'Saving…' : savedOnce ? 'Saved' : ''}
          </span>
        }
      />
      <div className="page wide">
        <PageTitle sub={inv.invoiceNumber ? `${inv.kind === 'credit' ? 'Credit memo' : 'Invoice'} #${inv.invoiceNumber}` : isNew ? 'New invoice' : undefined}>
          {vendor?.name ?? (inv.kind === 'credit' ? 'Credit memo' : 'Invoice')} {inv.sample ? <Badge tone="sample">Sample</Badge> : null}
        </PageTitle>

        {closed ? (
          <Banner tone="orange" icon={<Lock size={20} />}>
            {closedMonthMessage(isClosed(data, initial.monthKey) ? initial.monthKey : inv.monthKey)}
          </Banner>
        ) : null}

        {/* Status */}
        <div className="card pad" style={{ marginBottom: 18, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 180 }}>
            <div className="gap-row">
              <Badge tone={statusTone(inv.status)}>{STATUS_LABEL[inv.status]}</Badge>
              <span className="strong num">{fmtMoney(net)}</span>
              <span className="small muted">counts toward {fmtMonth(inv.monthKey)}</span>
            </div>
            <div className="small muted" style={{ marginTop: 4 }}>
              {inv.status === 'draft'
                ? 'Draft — not counted in purchases yet.'
                : `Approved by ${data.staffName(inv.enteredBy)}${inv.enteredAt ? ` · ${new Date(inv.enteredAt).toLocaleDateString()}` : ''}${inv.status === 'checked' ? ` · checked by ${data.staffName(inv.checkedBy)}` : ''}`}
            </div>
          </div>
          {!readOnly ? (
            <div className="btn-row">
              {inv.status === 'draft' ? (
                <button className="btn primary" onClick={() => void setStatus('entered')} disabled={errors.length + blockingCut.length > 0}>
                  <Check size={20} /> Approve
                </button>
              ) : null}
              {inv.status === 'entered' ? (
                <>
                  <button className="btn green" onClick={() => void setStatus('checked')}>
                    <Check size={20} /> Mark checked
                  </button>
                  <button className="btn" onClick={() => void setStatus('draft')}>
                    Back to Draft
                  </button>
                </>
              ) : null}
              {inv.status === 'checked' ? (
                <button className="btn" onClick={() => void setStatus('entered')}>
                  Un-check
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="split invoice">
          {/* Photos */}
          <div className="sticky-photo">
            <Group
              title="Invoice photo"
              action={
                !readOnly ? (
                  <button className="btn plain small" onClick={() => photoInput.current?.click()}>
                    <Plus size={16} /> Add page
                  </button>
                ) : undefined
              }
            >
              <input ref={photoInput} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => e.target.files?.length && void addPhotos(e.target.files)} />
              <div style={{ padding: 12 }}>
                {inv.attachments.length ? (
                  <>
                    <BigPhoto att={inv.attachments[0]} onOpen={() => setViewer(inv.attachments[0])} />
                    {inv.attachments.length > 1 ? (
                      <div className="photo-strip" style={{ marginTop: 10 }}>
                        {inv.attachments.slice(1).map((a) => (
                          <Thumb key={a.key} att={a} onOpen={() => setViewer(a)} />
                        ))}
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="small muted" style={{ margin: 0 }}>
                    No photo attached. {readOnly ? '' : 'Attach one so anyone can check the numbers later.'}
                  </p>
                )}
              </div>
              {!readOnly && inv.attachments.length ? (
                readerOn() ? (
                  <div style={{ padding: '0 12px 12px' }}>
                    <button className="btn block" onClick={() => void read()} disabled={reading || !sync.online}>
                      <Sparkles size={18} className={reading ? 'spin' : ''} /> {reading ? 'Reading the invoice…' : inv.readByAi ? 'Read it again' : 'Read this invoice for me'}
                    </button>
                    {!sync.online ? <p className="tiny muted center">Needs a connection. The photo is saved; read it when you’re back online.</p> : null}
                  </div>
                ) : (
                  <p className="tiny muted" style={{ padding: '0 16px 12px', margin: 0 }}>
                    Automatic reading is off (no Claude API key on the server). Type the invoice in below.
                  </p>
                )
              ) : null}
            </Group>
            {inv.readByAi ? (
              <Banner tone="blue" icon={<Sparkles size={20} />}>
                Read automatically — <b>check every number against the photo</b> before approving.
                {readNote ? (
                  <div style={{ marginTop: 4 }}>
                    <b>Unsure about:</b> {readNote}
                  </div>
                ) : null}
              </Banner>
            ) : null}
          </div>

          <div>
            {/* Problems */}
            {errors.length || cut.length || issues.length ? (
              <Group title="To check">
                {errors.map((e) => (
                  <div key={e.code} className="row-wrap">
                    <div className="row">
                      <X size={18} className="red" />
                      <span className="row-main red">{e.message}</span>
                    </div>
                    {e.code === 'duplicate' && !readOnly ? (
                      <div style={{ padding: '0 16px 12px 46px' }}>
                        <button className="btn small" onClick={() => update({ duplicateConfirmed: true })}>
                          It’s a different invoice — keep both
                        </button>
                      </div>
                    ) : null}
                  </div>
                ))}
                {cut.map((c) => (
                  <div key={c.code} className="row-wrap">
                    <div className="row">
                      <AlertTriangle size={18} className={c.blocking ? 'red' : 'orange'} />
                      <span className="row-main">{c.message}</span>
                    </div>
                    {!readOnly ? (
                      <div className="btn-row" style={{ padding: '0 16px 12px 46px' }}>
                        {c.code === 'count-day' ? (
                          <>
                            <button className="btn small" onClick={() => update({ countTiming: 'before' })}>
                              Before the count
                            </button>
                            <button className="btn small" onClick={() => update({ countTiming: 'after' })}>
                              After the count
                            </button>
                          </>
                        ) : (
                          <button className="btn small" onClick={() => update({ cutoffConfirmed: true })}>
                            Yes, {fmtMonth(inv.monthKey)} is right
                          </button>
                        )}
                      </div>
                    ) : null}
                  </div>
                ))}
                {issues
                  .filter((i) => i.level === 'warn')
                  .map((w, i) => (
                    <div key={`${w.code}${i}`} className="row">
                      <AlertTriangle size={18} className="orange" />
                      <span className="row-main">{w.message}</span>
                    </div>
                  ))}
              </Group>
            ) : inv.status === 'draft' && (inv.lines.length || inv.entryMode === 'categories') ? (
              <Banner tone="green">Everything adds up. Ready to approve.</Banner>
            ) : null}

            {/* Details */}
            <Group title="Details">
              <div className="field">
                <label htmlFor="vendor">Vendor</label>
                <select
                  id="vendor"
                  value={inv.vendorId}
                  disabled={readOnly}
                  onChange={async (e) => {
                    if (e.target.value === '__new') {
                      const v = await addVendorPrompt(readVendorName);
                      if (v) update({ vendorId: v.id });
                      return;
                    }
                    const vid = e.target.value;
                    update((cur) => ({ vendorId: vid, lines: applyMatchRules(cur.lines, vid, (rid) => data.matches.get(rid)) }));
                  }}
                >
                  <option value="">Choose…</option>
                  {data.vendors.filter((v) => v.active || v.id === inv.vendorId).map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                  <option value="__new">+ Add a vendor…</option>
                </select>
              </div>
              {readVendorName && !inv.vendorId ? <div className="group-foot orange" style={{ padding: '0 16px 10px' }}>The invoice says “{readVendorName}”. Pick that vendor or add it.</div> : null}
              <SelectField label="Type" value={inv.kind} disabled={readOnly} onChange={(v) => update({ kind: v })} options={[{ value: 'invoice', label: 'Invoice' }, { value: 'credit', label: 'Credit memo (reduces purchases)' }]} />
              <TextField label={inv.kind === 'credit' ? 'Credit memo #' : 'Invoice #'} value={inv.invoiceNumber} disabled={readOnly} onChange={(v) => update({ invoiceNumber: v, duplicateConfirmed: false })} placeholder="As printed" />
              <TextField label="Invoice date" type="date" value={inv.invoiceDate} disabled={readOnly} onChange={(v) => isValidDate(v) && update({ invoiceDate: v })} />
              <TextField label="Delivery date" type="date" value={inv.deliveryDate} disabled={readOnly} onChange={(v) => isValidDate(v) && update({ deliveryDate: v, countTiming: null, cutoffConfirmed: false })} />
              <MoneyField label="Invoice total" cents={inv.totalCents} onChange={(c) => update({ totalCents: c ?? 0 })} hint={inv.kind === 'credit' ? 'Type it as a positive number' : undefined} />
              <div className="row">
                <span className="row-main">
                  Counts toward
                  <span className="row-sub" style={{ display: 'block' }}>
                    {inv.monthOverride ? 'Set by hand' : 'By delivery date'}
                  </span>
                </span>
                <select
                  aria-label="Month this invoice counts toward"
                  value={inv.monthOverride ?? ''}
                  disabled={readOnly}
                  onChange={(e) => update({ monthOverride: e.target.value || null })}
                  style={{ border: 0, background: 'none', color: 'var(--label-2)', fontSize: 17, textAlign: 'right' }}
                >
                  <option value="">{fmtMonth(withMonth({ ...inv, monthOverride: null }, data).monthKey)} (automatic)</option>
                  {[-1, 0, 1].map((d) => {
                    const m = addMonths(monthKeyOf(inv.deliveryDate), d);
                    return (
                      <option key={m} value={m} disabled={isClosed(data, m)}>
                        {fmtMonth(m)} {isClosed(data, m) ? '(closed)' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
            </Group>

            {inv.kind === 'credit' ? (
              <Group title="Credit memo" foot="If the shorted or returned items were already subtracted on the original invoice (in Short/Returned), turn this on so they aren’t subtracted twice.">
                <div className="field">
                  <label htmlFor="orig">
                    <Link2 size={15} style={{ verticalAlign: -2 }} /> Original invoice
                  </label>
                  <select id="orig" value={inv.linkedInvoiceId ?? ''} disabled={readOnly} onChange={(e) => update({ linkedInvoiceId: e.target.value || null })}>
                    <option value="">None</option>
                    {otherInvoices.map((o) => (
                      <option key={o.id} value={o.id}>
                        #{o.invoiceNumber} · {fmtDate(o.deliveryDate)}
                      </option>
                    ))}
                  </select>
                </div>
                <ToggleRow title="Already taken off the original" checked={!!inv.creditAlreadyRecorded} onChange={(v) => update({ creditAlreadyRecorded: v })} disabled={readOnly} />
              </Group>
            ) : null}

            <Segmented
              label="How to enter"
              value={inv.entryMode}
              onChange={(v) => update({ entryMode: v })}
              options={[
                { value: 'lines', label: 'Line items' },
                { value: 'categories', label: 'Category totals' },
              ]}
            />

            {inv.entryMode === 'lines' ? (
              <>
                {inv.lines.map((l, idx) => (
                  <LineCard
                    key={l.id}
                    line={l}
                    data={data}
                    readOnly={readOnly}
                    priceChange={changes.find((c) => c.lineId === l.id)}
                    onChange={(patch) => update((cur) => ({ lines: cur.lines.map((x) => (x.id === l.id ? { ...x, ...patch } : x)) }))}
                    onRemove={() => update((cur) => ({ lines: cur.lines.filter((x) => x.id !== l.id) }))}
                    onMatch={() => setMatchLine(l.id)}
                    index={idx}
                  />
                ))}
                {!readOnly ? (
                  <button className="btn block" style={{ marginBottom: 18 }} onClick={() => update((cur) => ({ lines: [...cur.lines, blankLine({ category: vendor?.mainCategory })] }))}>
                    <Plus size={18} /> Add line
                  </button>
                ) : null}
                <Group title="Totals">
                  <Row title="Lines add up to" value={fmtMoney(billed)} />
                  <Row title="Invoice total" value={fmtMoney(inv.totalCents)} />
                  <Row title="Difference" value={<span className={diff ? 'red strong' : 'green'}>{diff ? fmtMoney(diff, { sign: true }) : 'Adds up ✓'}</span>} />
                  {adjustments ? <Row title="Shorted / returned" sub="Billed but not received — taken off purchases" value={`−${fmtMoney(adjustments)}`} /> : null}
                  <Row title={inv.kind === 'credit' ? 'Reduces purchases by' : 'Adds to purchases'} value={fmtMoney(Math.abs(net))} strongValue />
                </Group>
              </>
            ) : (
              <Group title="Amount by category" foot="Use this for handwritten tickets or invoices without line detail.">
                {BUCKETS.map((b) => (
                  <MoneyField key={b} label={BUCKET_LABEL[b]} cents={inv.categoryAmounts[b] ?? null} allowEmpty onChange={(c) => update((cur) => ({ categoryAmounts: { ...cur.categoryAmounts, [b]: c ?? undefined } }))} />
                ))}
                <Row title="Adds up to" value={<span className={diff ? 'red strong' : 'green'}>{fmtMoney(billed)} {diff ? `(off by ${fmtMoney(Math.abs(diff))})` : '✓'}</span>} />
              </Group>
            )}

            <Group title="Notes">
              <TextAreaField label="Notes" value={inv.notes ?? ''} onChange={(v) => update({ notes: v })} placeholder="e.g. Driver shorted 1 case; credit promised" />
            </Group>

            <div className="btn-row" style={{ marginBottom: 30 }}>
              {!isNew ? (
                <a className="btn" href={`#/settings/audit?record=${encodeURIComponent(inv.id)}`}>
                  Change history
                </a>
              ) : null}
              {!readOnly && savedOnce ? (
                <button className="btn danger" onClick={() => void remove()}>
                  <Trash2 size={18} /> Delete
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {matchLine ? (
        <MatchSheet
          data={data}
          line={inv.lines.find((l) => l.id === matchLine)!}
          vendor={vendor}
          onClose={() => setMatchLine(null)}
          onPick={(patch) => {
            update((cur) => ({ lines: cur.lines.map((x) => (x.id === matchLine ? { ...x, ...patch } : x)) }));
            setMatchLine(null);
          }}
        />
      ) : null}
      {viewer ? <PhotoViewer att={viewer} onClose={() => setViewer(null)} /> : null}
    </>
  );
}

interface ReadResultLite {
  vendor_name: string;
  invoice_number: string;
  invoice_date: string;
  delivery_date: string;
  document_type: 'invoice' | 'credit_memo';
  total: number;
  lines: { description: string; item_code: string; kind: LineKind; quantity: number; unit: string; unit_price: number; extended: number }[];
  unreadable: string;
}

function matchVendor(name: string, vendors: Vendor[]): Vendor | undefined {
  const n = normalizeDesc(name);
  if (!n) return undefined;
  const exact = vendors.find((v) => normalizeDesc(v.name) === n || normalizeDesc(v.name).includes(n) || n.includes(normalizeDesc(v.name)));
  if (exact) return exact;
  const words = new Set(n.split(' ').filter((w) => w.length > 2));
  let best: { v: Vendor; score: number } | undefined;
  for (const v of vendors) {
    const vw = normalizeDesc(v.name).split(' ').filter((w) => w.length > 2);
    const common = vw.filter((w) => words.has(w)).length;
    const score = common / Math.max(1, Math.min(vw.length, words.size));
    if (score >= 0.5 && (!best || score > best.score)) best = { v, score };
  }
  return best?.v;
}

async function addVendorPrompt(suggest: string): Promise<Vendor | null> {
  const r = await ask({ title: 'Add a vendor', input: { label: 'Vendor name', initial: suggest, required: true }, confirm: 'Add vendor' });
  if (!r.ok || !r.text.trim()) return null;
  const v: Vendor = { id: newId('vendor'), type: 'vendor', locationId: null, name: r.text.trim(), mainCategory: 'food', active: true };
  await save(v, `Added vendor ${v.name}`);
  toast('Vendor added. Set its main category and delivery days under Vendors.');
  return v;
}

function LineCard({
  line,
  data,
  readOnly,
  priceChange,
  onChange,
  onRemove,
  onMatch,
  index,
}: {
  line: InvoiceLine;
  data: AppData;
  readOnly: boolean;
  priceChange?: ReturnType<typeof priceChanges>[number];
  onChange: (p: Partial<InvoiceLine>) => void;
  onRemove: () => void;
  onMatch: () => void;
  index: number;
}) {
  const item = line.itemId ? data.ds.items.get(line.itemId) : undefined;
  const mathOff = line.qty && line.unitPriceCents && Math.abs(expectedExtended(line) - line.extendedCents) > 1;
  const [showAdj, setShowAdj] = useState(!!(line.shortQty || line.returnedQty));
  const adj = lineAdjustmentCents(line);
  const warn = (line.kind === 'item' && !line.itemId) || mathOff || (priceChange && !priceChange.confirmed);
  const num = (v: string) => (v.trim() === '' ? 0 : Number(v.replace(/,/g, '')));
  return (
    <div className={`line-card ${warn ? 'warn' : ''}`}>
      <div className="gap-row" style={{ flexWrap: 'nowrap' }}>
        <span className="tiny muted" style={{ minWidth: 18 }}>
          {index + 1}
        </span>
        <input className="line-desc" aria-label="Description" value={line.description} placeholder="Description as printed" disabled={readOnly} onChange={(e) => onChange({ description: e.target.value })} />
        {!readOnly ? (
          <button className="icon-btn" style={{ width: 36, height: 36, color: 'var(--label-3)' }} aria-label="Remove line" onClick={onRemove}>
            <X size={18} />
          </button>
        ) : null}
      </div>
      <div className="line-grid">
        <label>
          Qty
          <input inputMode="decimal" defaultValue={line.qty || ''} disabled={readOnly} onChange={(e) => {
            const qty = num(e.target.value);
            onChange({ qty, extendedCents: roundCents(qty * line.unitPriceCents) });
          }} />
        </label>
        <label>
          Unit price
          <input inputMode="decimal" defaultValue={line.unitPriceCents ? (line.unitPriceCents / 100).toFixed(2) : ''} disabled={readOnly} onChange={(e) => {
            const p = roundCents(num(e.target.value.replace('$', '')) * 100);
            onChange({ unitPriceCents: p, extendedCents: roundCents(line.qty * p), priceConfirmed: false });
          }} />
        </label>
        <label>
          Amount
          <input inputMode="decimal" key={line.extendedCents} defaultValue={(line.extendedCents / 100).toFixed(2)} disabled={readOnly} onBlur={(e) => onChange({ extendedCents: roundCents(num(e.target.value.replace('$', '')) * 100) })} style={mathOff ? { color: 'var(--red)' } : undefined} />
        </label>
        <label>
          Unit
          <input defaultValue={line.unit ?? ''} placeholder="CS, EA…" disabled={readOnly} onChange={(e) => onChange({ unit: e.target.value })} />
        </label>
        <label style={{ gridColumn: 'span 2' }}>
          Kind
          <select value={line.kind} disabled={readOnly} onChange={(e) => onChange({ kind: e.target.value as LineKind, ...(e.target.value !== 'item' ? { itemId: null } : {}) })}>
            {(Object.keys(LINE_KIND_LABEL) as LineKind[]).map((k) => (
              <option key={k} value={k}>
                {LINE_KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {line.kind === 'item' ? (
        <button className={`match-pill ${item ? '' : 'none'}`} onClick={onMatch} disabled={readOnly}>
          {item ? <Check size={16} className="green" /> : <AlertTriangle size={16} />}
          <span style={{ flex: 1, minWidth: 0 }}>
            {item ? (
              <>
                {item.name}
                {(line.unitsPerInvoiceUnit ?? 1) !== 1 ? <span className="muted"> · 1 {line.unit || 'unit'} = {line.unitsPerInvoiceUnit} {item.purchaseUnit}</span> : null}
              </>
            ) : (
              'Not matched — tap to match or add to catalog'
            )}
          </span>
        </button>
      ) : null}
      {line.kind === 'item' && !item ? (
        <div className="line-grid" style={{ gridTemplateColumns: '1fr' }}>
          <label>
            Category (until matched)
            <select value={line.category ?? ''} disabled={readOnly} onChange={(e) => onChange({ category: (e.target.value || undefined) as Category | undefined })}>
              <option value="">Vendor’s main category</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c]}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}
      {mathOff ? (
        <div className="small orange" style={{ marginTop: 6 }}>
          {line.qty} × {fmtMoney(line.unitPriceCents)} = {fmtMoney(expectedExtended(line))}, not {fmtMoney(line.extendedCents)}.{' '}
          {!readOnly ? (
            <button className="btn small plain" onClick={() => onChange({ extendedCents: expectedExtended(line) })}>
              Use {fmtMoney(expectedExtended(line))}
            </button>
          ) : null}
        </div>
      ) : null}
      {priceChange ? (
        <div className={`small ${priceChange.confirmed ? 'muted' : 'orange'}`} style={{ marginTop: 6 }}>
          Price {priceChange.pct > 0 ? 'up' : 'down'} {Math.abs(priceChange.pct).toFixed(1)}%: {fmtMoney(priceChange.oldCents)} → {fmtMoney(priceChange.newCents)} per {item?.purchaseUnit}.{' '}
          {!priceChange.confirmed && !readOnly ? (
            <button className="btn small plain" onClick={() => onChange({ priceConfirmed: true })}>
              Price is right
            </button>
          ) : priceChange.confirmed ? (
            '✓ Confirmed'
          ) : null}
        </div>
      ) : null}
      {line.kind === 'item' ? (
        showAdj ? (
          <div className="line-grid">
            <label>
              Shorted qty
              <input inputMode="decimal" defaultValue={line.shortQty || ''} disabled={readOnly} onChange={(e) => onChange({ shortQty: num(e.target.value) || undefined })} />
            </label>
            <label>
              Returned qty
              <input inputMode="decimal" defaultValue={line.returnedQty || ''} disabled={readOnly} onChange={(e) => onChange({ returnedQty: num(e.target.value) || undefined })} />
            </label>
            <label>
              Taken off
              <input value={adj ? `−${fmtMoney(adj)}` : '$0.00'} disabled readOnly />
            </label>
          </div>
        ) : !readOnly ? (
          <button className="btn small plain" style={{ marginTop: 4, paddingLeft: 0 }} onClick={() => setShowAdj(true)}>
            Shorted or returned?
          </button>
        ) : null
      ) : null}
    </div>
  );
}

function MatchSheet({ data, line, vendor, onClose, onPick }: { data: AppData; line: InvoiceLine; vendor?: Vendor; onClose: () => void; onPick: (p: Partial<InvoiceLine>) => void }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Item | null>(line.itemId ? data.ds.items.get(line.itemId) ?? null : null);
  const [per, setPer] = useState<number | null>(line.unitsPerInvoiceUnit ?? 1);
  const suggestions = suggestItems(line, data.items, vendor?.id, 4);
  const list = q ? data.items.filter((i) => i.active && i.name.toLowerCase().includes(q.toLowerCase())).slice(0, 40) : [];

  const addItem = async () => {
    const r = await ask({ title: 'Add to catalog', message: 'Add this line as a new catalog item. You can fill in the rest (units, area) later under Items.', input: { label: 'Item name', initial: line.description, required: true }, confirm: 'Add item' });
    if (!r.ok) return;
    const item: Item = {
      id: newId('item'),
      type: 'item',
      locationId: null,
      name: r.text.trim(),
      category: line.category ?? vendor?.mainCategory ?? 'food',
      countUnit: 'each',
      purchaseUnit: (line.unit || 'case').toLowerCase(),
      unitsPerPurchase: 1,
      costCents: line.unitPriceCents,
      costSource: { invoiceId: null, date: null, manual: true },
      vendorId: vendor?.id ?? null,
      vendorCode: line.vendorCode,
      packs: [],
      areaIds: [],
      active: true,
      notes: 'Added from an invoice — set its count unit and storage area.',
    };
    await save(item, `Added ${item.name} to the catalog from an invoice`);
    toast('Added. Set its count unit and storage area under Items before the next count.');
    onPick({ itemId: item.id, unitsPerInvoiceUnit: 1 });
  };

  if (picked)
    return (
      <Sheet open title="Match line" onClose={onClose} left={<button className="btn plain" onClick={() => setPicked(null)}>Back</button>} right={<button className="btn plain" style={{ fontWeight: 700 }} onClick={() => onPick({ itemId: picked.id, unitsPerInvoiceUnit: per && per > 0 ? per : 1, kind: 'item' })}>Match</button>}>
        <p className="muted small" style={{ marginTop: 0 }}>
          Invoice line: <b>{line.description || '(no description)'}</b>
        </p>
        <Group title="Catalog item">
          <Row title={picked.name} sub={`Bought by the ${picked.purchaseUnit} (${picked.unitsPerPurchase} ${picked.countUnit}) · ${fmtMoney(picked.costCents)}`} />
        </Group>
        <Group title="Units" foot={`Usually 1. Change it if the vendor bills in a different unit than you buy in — e.g. a line priced per 6-pack when your catalog buys by the single.`}>
          <NumberField label={`${picked.purchaseUnit}s per ${line.unit || 'invoice unit'}`} value={per} onChange={setPer} />
        </Group>
        <p className="small muted">This match is remembered: the next invoice from {vendor?.name ?? 'this vendor'} with this line matches itself.</p>
      </Sheet>
    );

  return (
    <Sheet open title="Match to catalog" onClose={onClose} full closeLabel="Cancel">
      <p className="muted small" style={{ marginTop: 0 }}>
        Invoice line: <b>{line.description || '(no description)'}</b>
        {line.vendorCode ? ` · item # ${line.vendorCode}` : ''}
      </p>
      <Search value={q} onChange={setQ} placeholder="Search the catalog" />
      {!q && suggestions.length ? (
        <Group title="Best guesses">
          {suggestions.map(({ item }) => (
            <Row key={item.id} title={item.name} sub={`${CATEGORY_LABEL[item.category]} · ${data.ds.vendors.get(item.vendorId ?? '')?.name ?? 'No vendor'}`} onClick={() => { setPicked(item); setPer(1); }} />
          ))}
        </Group>
      ) : null}
      {q ? (
        <Group title="Catalog">
          {list.length ? list.map((item) => <Row key={item.id} title={item.name} sub={CATEGORY_LABEL[item.category]} onClick={() => { setPicked(item); setPer(1); }} />) : <Row title="No matches" />}
        </Group>
      ) : null}
      <Group>
        <Row title="Add as a new catalog item" icon={<Plus size={18} />} onClick={() => void addItem()} />
        <Row title="Not an inventory item" sub="Smallwares, uniforms, equipment — kept out of COGS" onClick={() => onPick({ kind: 'other', itemId: null })} />
      </Group>
    </Sheet>
  );
}

function useFileUrl(att: Attachment) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fileUrl(att.key)
      .then((u) => alive && setUrl(u))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [att.key]);
  return { url, failed };
}

function BigPhoto({ att, onOpen }: { att: Attachment; onOpen: () => void }) {
  const { url, failed } = useFileUrl(att);
  if (att.contentType === 'application/pdf')
    return (
      <button className="btn block" onClick={onOpen}>
        <FileText size={20} /> Open PDF ({att.name})
      </button>
    );
  return (
    <button onClick={onOpen} style={{ border: 0, padding: 0, background: 'none', width: '100%', cursor: 'zoom-in' }} aria-label="Open invoice photo">
      {url ? <img className="big-photo" src={url} alt={`Invoice photo ${att.name}`} /> : <div className="photo-thumb" style={{ width: '100%', height: 200 }}>{failed ? 'Photo not available offline' : 'Loading…'}</div>}
      {!att.uploaded ? <div className="tiny muted" style={{ marginTop: 4 }}>Saved on this phone · uploads when online</div> : null}
    </button>
  );
}

function Thumb({ att, onOpen }: { att: Attachment; onOpen: () => void }) {
  const { url } = useFileUrl(att);
  return (
    <button className="photo-thumb" onClick={onOpen} aria-label={`Open ${att.name}`}>
      {att.contentType === 'application/pdf' ? <FileText size={28} /> : url ? <img src={url} alt="" /> : '…'}
      {!att.uploaded ? <span className="tag">Not uploaded</span> : null}
    </button>
  );
}

function PhotoViewer({ att, onClose }: { att: Attachment; onClose: () => void }) {
  const { url } = useFileUrl(att);
  const [zoom, setZoom] = useState(false);
  return (
    <div className="photo-viewer" role="dialog" aria-label="Invoice photo">
      <div style={{ display: 'flex', alignItems: 'center', padding: 'calc(env(safe-area-inset-top) + 6px) 8px 6px', color: '#fff' }}>
        <button className="btn plain" style={{ color: '#fff' }} onClick={onClose}>
          Done
        </button>
        <span className="spacer" />
        {att.contentType !== 'application/pdf' ? (
          <button className="btn plain" style={{ color: '#fff' }} onClick={() => setZoom((z) => !z)}>
            {zoom ? 'Fit' : 'Zoom'}
          </button>
        ) : null}
      </div>
      <div className="img-wrap">
        {url ? att.contentType === 'application/pdf' ? <iframe src={url} title="Invoice PDF" /> : <img src={url} alt="Invoice" style={zoom ? { maxWidth: 'none', width: '220%' } : undefined} /> : <p style={{ color: '#fff' }}>Loading…</p>}
      </div>
    </div>
  );
}

export { emptyInvoice };
