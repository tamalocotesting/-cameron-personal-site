// Vendors and their delivery days (which drive missing-invoice alerts).

import { PackageX, Plus, RotateCcw, Truck } from 'lucide-react';
import { useState } from 'react';
import { SyncPill } from '../App';
import { ask, Badge, Empty, Group, PageTitle, Row, Segmented, SelectField, TextAreaField, TextField, ToggleRow, TopBar } from '../components/ui';
import type { MissingAlert } from '../../shared/alerts';
import { fmtDate, isValidDate, WEEKDAY_NAMES, weekStart } from '../../shared/dates';
import { invoiceNetCents } from '../../shared/invoices';
import { fmtMoney } from '../../shared/money';
import { CATEGORIES, CATEGORY_LABEL, ids, newId, type AlertResolution, type Category, type Schedule, type Vendor } from '../../shared/types';
import { getAuth } from '../lib/api';
import { useData, type AppData } from '../lib/data';
import { go } from '../lib/router';
import { getRecord, save, toast } from '../lib/store';

export async function resolveAlert(data: AppData, a: MissingAlert) {
  const v = data.ds.vendors.get(a.vendorId)?.name ?? 'this vendor';
  const r = await ask({
    title: `No invoice from ${v}?`,
    message: `Week of ${fmtDate(a.weekStart)}. If there was a delivery, enter its invoice instead — otherwise it’s missing from purchases.`,
    input: { label: 'Note (optional)', placeholder: 'e.g. Closed for the holiday, no order' },
    choices: [
      { value: 'no-delivery', label: 'There was no delivery that week' },
      { value: 'other', label: 'Something else (explain in the note)' },
    ],
  });
  if (!r.ok) return;
  const res: AlertResolution = {
    id: ids.alertres(data.locationId, a.vendorId, a.weekStart),
    type: 'alertres',
    locationId: data.locationId,
    vendorId: a.vendorId,
    weekStart: a.weekStart,
    resolution: (r.choice as AlertResolution['resolution']) ?? 'no-delivery',
    note: r.text.trim(),
    by: getAuth().staff!.id,
    at: new Date().toISOString(),
  };
  await save(res, `Marked no invoice expected from ${v} (week of ${a.weekStart})`);
}

export async function unresolveAlert(data: AppData, a: MissingAlert) {
  const existing = getRecord<AlertResolution>(ids.alertres(data.locationId, a.vendorId, a.weekStart));
  if (existing) await save({ ...existing, deleted: true }, `Reopened missing-invoice alert (week of ${a.weekStart})`);
}

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

function scheduleText(s: Schedule | undefined) {
  if (!s || !s.active || !s.weekdays.length) return 'No delivery days set';
  const days = DAY_ORDER.filter((d) => s.weekdays.includes(d)).map((d) => WEEKDAY_NAMES[d].slice(0, 3));
  return `${s.frequency === 'biweekly' ? 'Every other week' : 'Weekly'}: ${days.join(', ')}`;
}

export function VendorsScreen() {
  const data = useData();
  const role = getAuth().staff?.role;
  const [showInactive, setShowInactive] = useState(false);
  const open = data.alerts.filter((a) => !a.resolution || a.resolution.deleted);
  const list = data.vendors.filter((v) => showInactive || v.active);

  const add = async () => {
    const r = await ask({ title: 'Add a vendor', input: { label: 'Vendor name', required: true }, confirm: 'Add' });
    if (!r.ok) return;
    const v: Vendor = { id: newId('vendor'), type: 'vendor', locationId: null, name: r.text.trim(), mainCategory: 'food', active: true };
    await save(v, `Added vendor ${v.name}`);
    go(`/vendors/${v.id}`);
  };

  return (
    <>
      <TopBar title="Vendors" right={<SyncPill />} />
      <div className="page">
        <PageTitle sub="Delivery days drive the missing-invoice alerts.">Vendors</PageTitle>
        {open.length ? (
          <Group title={`Missing invoices (${open.length})`}>
            {open.map((a) => (
              <AlertRow key={a.id} a={a} data={data} canAct={role === 'manager'} />
            ))}
          </Group>
        ) : null}
        <Group
          title={`${list.length} vendors`}
          action={
            role === 'manager' ? (
              <button className="btn plain small" onClick={() => void add()}>
                <Plus size={16} /> Add
              </button>
            ) : undefined
          }
        >
          {list.length ? (
            list.map((v) => {
              const s = data.schedules.find((x) => x.vendorId === v.id);
              return (
                <Row
                  key={v.id}
                  icon={<Truck size={18} />}
                  iconColor={v.active ? undefined : 'var(--label-3)'}
                  title={
                    <>
                      {v.name} {v.sample ? <Badge tone="sample">Sample</Badge> : null} {!v.active ? <Badge>Inactive</Badge> : null}
                    </>
                  }
                  sub={`${CATEGORY_LABEL[v.mainCategory]} · ${scheduleText(s)}`}
                  href={`/vendors/${encodeURIComponent(v.id)}`}
                />
              );
            })
          ) : (
            <Empty title="No vendors yet" icon={<Truck size={36} />}>
              <p>Add your vendors and the days they deliver.</p>
            </Empty>
          )}
        </Group>
        {data.vendors.some((v) => !v.active) ? (
          <button className="btn plain small" onClick={() => setShowInactive((s) => !s)}>
            {showInactive ? 'Hide inactive vendors' : 'Show inactive vendors'}
          </button>
        ) : null}
      </div>
    </>
  );
}

function AlertRow({ a, data, canAct }: { a: MissingAlert; data: AppData; canAct: boolean }) {
  return (
    <div className="row-wrap">
      <div className="row">
        <span className="row-icon" style={{ background: 'var(--red)' }}>
          <PackageX size={18} />
        </span>
        <span className="row-main">
          <span className="row-title" style={{ display: 'block' }}>
            {data.ds.vendors.get(a.vendorId)?.name ?? 'Vendor'}
          </span>
          <span className="row-sub" style={{ display: 'block' }}>
            Week of {fmtDate(a.weekStart)} — expected {a.expected.map((d) => fmtDate(d, { weekday: true })).join(' or ')}
          </span>
        </span>
      </div>
      {canAct ? (
        <div className="btn-row" style={{ padding: '0 16px 12px 58px' }}>
          <button className="btn small primary" onClick={() => go(`/invoices/new?vendor=${encodeURIComponent(a.vendorId)}&date=${a.expected[0]}`)}>
            Enter invoice
          </button>
          <button className="btn small" onClick={() => void resolveAlert(data, a)}>
            No delivery…
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function VendorScreen({ id }: { id: string }) {
  const data = useData();
  const role = getAuth().staff?.role;
  const vendor = data.ds.vendors.get(id);
  const readOnly = role !== 'manager';
  if (!vendor)
    return (
      <>
        <TopBar backTo="/vendors" backLabel="Vendors" />
        <div className="page">
          <Empty title="Vendor not found" />
        </div>
      </>
    );
  const schedule = data.schedules.find((s) => s.vendorId === id);
  const setV = (patch: Partial<Vendor>, summary: string) => void save({ ...vendor, ...patch }, summary);
  const sched: Schedule = schedule ?? {
    id: `sched_${id}_${data.locationId}`,
    type: 'schedule',
    locationId: data.locationId,
    vendorId: id,
    weekdays: [],
    frequency: 'weekly',
    startDate: weekStart(data.today),
    active: true,
  };
  const setS = (patch: Partial<Schedule>) => void save({ ...sched, ...patch }, `Delivery schedule for ${vendor.name}`);
  const invoices = data.invoices.filter((i) => i.vendorId === id).slice(0, 12);
  const resolved = data.alerts.filter((a) => a.vendorId === id && a.resolution && !a.resolution.deleted).slice(0, 6);

  return (
    <>
      <TopBar title={vendor.name} backTo="/vendors" backLabel="Vendors" right={<SyncPill />} />
      <div className="page">
        <PageTitle>
          {vendor.name} {vendor.sample ? <Badge tone="sample">Sample</Badge> : null}
        </PageTitle>
        <Group title="Vendor" foot="Shared by all stores. Fees on this vendor’s invoices go to the invoice’s main category.">
          <TextField label="Name" value={vendor.name} disabled={readOnly} onChange={(v) => v.trim() && setV({ name: v }, `Renamed vendor to ${v}`)} />
          <SelectField label="Main category" value={vendor.mainCategory} disabled={readOnly} onChange={(c: Category) => setV({ mainCategory: c }, `${vendor.name}: main category ${CATEGORY_LABEL[c]}`)} options={CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))} />
          <TextField label="Rep / phone" value={vendor.contact ?? ''} disabled={readOnly} onChange={(v) => setV({ contact: v }, `${vendor.name}: contact`)} placeholder="Optional" />
          <ToggleRow title="Active" sub="Inactive vendors are hidden from new invoices and alerts." checked={vendor.active} disabled={readOnly} onChange={(v) => setV({ active: v }, `${vendor.name} ${v ? 'activated' : 'deactivated'}`)} />
        </Group>

        <Group title={`Delivery days at ${data.location.name}`} foot="If a delivery day passes (plus a grace day) with no invoice from this vendor that week, you’ll get a missing-invoice alert.">
          <div style={{ padding: '12px 16px' }}>
            <div className="chips" style={{ flexWrap: 'wrap', paddingBottom: 4 }}>
              {DAY_ORDER.map((d) => {
                const on = sched.weekdays.includes(d);
                return (
                  <button key={d} className={`chip ${on ? 'on' : ''}`} style={{ border: '1px solid var(--sep)' }} disabled={readOnly} aria-pressed={on} onClick={() => setS({ weekdays: on ? sched.weekdays.filter((x) => x !== d) : [...sched.weekdays, d].sort() })}>
                    {WEEKDAY_NAMES[d].slice(0, 3)}
                  </button>
                );
              })}
            </div>
          </div>
          <div style={{ padding: '0 16px 4px' }}>
            <Segmented label="How often" value={sched.frequency} onChange={(f) => !readOnly && setS({ frequency: f })} options={[{ value: 'weekly', label: 'Every week' }, { value: 'biweekly', label: 'Every other week' }]} />
          </div>
          <TextField label={sched.frequency === 'biweekly' ? 'A delivery week starts' : 'Alerts start'} type="date" value={sched.startDate} disabled={readOnly} onChange={(v) => isValidDate(v) && setS({ startDate: v })} />
          <ToggleRow title="Send missing-invoice alerts" checked={sched.active} disabled={readOnly} onChange={(v) => setS({ active: v })} />
        </Group>

        <Group title="Notes">
          {readOnly ? <Row title={vendor.notes || 'No notes'} /> : <TextAreaField label="Notes" value={vendor.notes ?? ''} onChange={(v) => setV({ notes: v }, `${vendor.name}: notes`)} placeholder="Order cutoff times, account #, credit policy…" />}
        </Group>

        <Group title="Recent invoices">
          {invoices.length ? (
            invoices.map((inv) => (
              <Row key={inv.id} title={`#${inv.invoiceNumber || '—'} · ${fmtDate(inv.deliveryDate, { year: true })}`} sub={inv.status === 'draft' ? 'Draft' : undefined} value={fmtMoney(invoiceNetCents(inv, (iid) => data.ds.items.get(iid), vendor))} href={`/invoices/${encodeURIComponent(inv.id)}`} />
            ))
          ) : (
            <Row title="No invoices yet" />
          )}
        </Group>

        {resolved.length ? (
          <Group title="Weeks marked “no delivery”">
            {resolved.map((a) => (
              <Row
                key={a.id}
                title={`Week of ${fmtDate(a.weekStart)}`}
                sub={`${data.staffName(a.resolution!.by)}${a.resolution!.note ? `: ${a.resolution!.note}` : ''}`}
                right={
                  !readOnly ? (
                    <button className="btn small plain" onClick={() => void unresolveAlert(data, a).then(() => toast('Alert reopened'))}>
                      <RotateCcw size={15} /> Undo
                    </button>
                  ) : undefined
                }
              />
            ))}
          </Group>
        ) : null}
      </div>
    </>
  );
}
