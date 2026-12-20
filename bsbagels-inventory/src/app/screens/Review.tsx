// Review before closing: everything that looks off, grouped. Fix it (the flag
// clears itself) or confirm it's right with a note.

import { AlertTriangle, Check, CheckCircle2, ChevronRight, RotateCcw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { SyncPill } from '../App';
import { ask, Badge, Banner, Empty, Group, PageTitle, Segmented, TopBar } from '../components/ui';
import { addMonths, fmtMonth } from '../../shared/dates';
import { FLAG_GROUP_LABEL, type Flag, type FlagType } from '../../shared/flags';
import { ids, type FlagResolution } from '../../shared/types';
import { getAuth } from '../lib/api';
import { useData, useFlags, type AppData } from '../lib/data';
import { isClosed } from '../lib/logic';
import { go } from '../lib/router';
import { save } from '../lib/store';
import { resolveAlert, unresolveAlert } from './Vendors';

export function ReviewScreen({ monthKey }: { monthKey?: string }) {
  const data = useData();
  const mk = monthKey && /^\d{4}-\d{2}$/.test(monthKey) ? monthKey : data.workingMonth;
  const flags = useFlags(data, mk);
  const [show, setShow] = useState<'open' | 'all'>('open');
  const role = getAuth().staff?.role;
  const closed = isClosed(data, mk);
  const open = flags.filter((f) => !f.resolved);
  const list = show === 'open' ? open : flags;
  const groups = useMemo(() => {
    const m = new Map<string, Flag[]>();
    for (const f of list) {
      const g = FLAG_GROUP_LABEL[f.type];
      m.set(g, [...(m.get(g) ?? []), f]);
    }
    return [...m.entries()];
  }, [list]);

  const prevOpen = data.months.get(addMonths(data.currentMonth, -1))?.status === 'open';

  return (
    <>
      <TopBar title="Review" right={<SyncPill />} />
      <div className="page">
        <PageTitle sub={`${fmtMonth(mk)} · ${open.length ? `${open.length} to look at` : 'all clear'}`}>Review</PageTitle>
        {prevOpen && mk !== addMonths(data.currentMonth, -1) ? (
          <Banner tone="blue">
            {fmtMonth(addMonths(data.currentMonth, -1))} is still open. <a href={`#/review/${addMonths(data.currentMonth, -1)}`}>Review it</a>
          </Banner>
        ) : null}
        {closed ? <Banner tone="green">{fmtMonth(mk)} is closed. These flags are shown for reference.</Banner> : null}
        <Segmented label="Show" value={show} onChange={setShow} options={[{ value: 'open', label: `To look at (${open.length})` }, { value: 'all', label: `All (${flags.length})` }]} />
        {!list.length ? (
          <Empty title="Nothing to review" icon={<CheckCircle2 size={44} className="green" />}>
            <p>No skipped items, likely typos, big swings, drafts or missing invoices.</p>
            <p>
              <a href={`#/month/${mk}`}>Go to Month-end</a>
            </p>
          </Empty>
        ) : (
          groups.map(([title, fl]) => (
            <Group key={title} title={`${title} (${fl.length})`}>
              {fl.map((f) => (
                <FlagRow key={f.id} flag={f} data={data} mk={mk} canAct={role === 'manager' && !closed} />
              ))}
            </Group>
          ))
        )}
        {open.length === 0 && flags.length && !closed ? (
          <button className="btn primary block big" onClick={() => go(`/month/${mk}`)}>
            Continue to Month-end <ChevronRight size={20} />
          </button>
        ) : null}
      </div>
    </>
  );
}

function fixLink(f: Flag, mk: string, data: AppData): { label: string; path: string } | null {
  const month = `?month=${mk}`;
  const areaId = f.refs.areaId ?? (f.refs.itemId ? data.ds.items.get(f.refs.itemId)?.areaIds.find((a) => data.areas.some((x) => x.id === a)) : undefined);
  switch (f.type as FlagType) {
    case 'skipped':
    case 'typo-10x':
    case 'typo-swap':
    case 'jump':
    case 'drop':
    case 'double-count':
      return areaId ? { label: 'Go to count', path: `/count/${encodeURIComponent(areaId)}${month}` } : null;
    case 'area-unfinished':
      return f.refs.areaId ? { label: 'Finish area', path: `/count/${encodeURIComponent(f.refs.areaId)}${month}` } : null;
    case 'draft-invoice':
    case 'invoice-problem':
    case 'cutoff':
      return f.refs.invoiceId ? { label: 'Open invoice', path: `/invoices/${encodeURIComponent(f.refs.invoiceId)}` } : null;
    case 'beginning':
      return { label: 'Month-end', path: `/month/${mk}` };
    case 'missing-invoice':
      return f.refs.vendorId ? { label: 'Enter invoice', path: `/invoices/new?vendor=${encodeURIComponent(f.refs.vendorId)}&date=${f.refs.weekStart ?? ''}` } : null;
    default:
      return null;
  }
}

function FlagRow({ flag: f, data, mk, canAct }: { flag: Flag; data: AppData; mk: string; canAct: boolean }) {
  const link = fixLink(f, mk, data);
  const confirm = async () => {
    if (f.type === 'missing-invoice') {
      const alert = data.alerts.find((a) => a.id === f.refs.alertId);
      if (alert) await resolveAlert(data, alert);
      return;
    }
    const r = await ask({
      title: 'Confirm it’s right',
      message: (
        <>
          <b>{f.title}</b>
          <div className="small muted">{f.detail}</div>
        </>
      ),
      input: { label: f.requiresNote ? 'Note (required)' : 'Note (optional)', placeholder: 'e.g. Recounted — big catering order', required: f.requiresNote, multiline: true },
      confirm: 'Confirm',
    });
    if (!r.ok) return;
    const res: FlagResolution = {
      id: ids.flagres(data.locationId, mk, f.id),
      type: 'flagres',
      locationId: data.locationId,
      monthKey: mk,
      flagId: f.id,
      fingerprint: f.fingerprint,
      resolution: 'confirmed',
      note: r.text.trim(),
      by: getAuth().staff!.id,
      at: new Date().toISOString(),
    };
    await save(res, `Confirmed review flag: ${f.title}`);
  };
  const undo = async () => {
    if (f.type === 'missing-invoice') {
      const alert = data.alerts.find((a) => a.id === f.refs.alertId);
      if (alert) await unresolveAlert(data, alert);
      return;
    }
    const existing = data.flagRes.get(ids.flagres(data.locationId, mk, f.id));
    if (existing) await save({ ...existing, deleted: true }, `Reopened review flag: ${f.title}`);
  };
  const res = f.resolution;
  return (
    <div className="row-wrap">
      <div className="row" style={{ alignItems: 'flex-start' }}>
        {f.resolved ? <Check size={20} className="green" style={{ marginTop: 2 }} /> : <AlertTriangle size={20} className={f.severity === 'high' ? 'red' : 'orange'} style={{ marginTop: 2 }} />}
        <span className="row-main">
          <span className="row-title" style={{ display: 'block' }}>
            {f.title} {f.severity === 'high' && !f.resolved ? <Badge tone="red">Important</Badge> : null}
          </span>
          <span className="row-sub" style={{ display: 'block' }}>
            {f.detail}
          </span>
          {res ? (
            <span className="row-sub" style={{ display: 'block', marginTop: 4 }}>
              ✓ {data.staffName(res.by)}: {res.note || ('resolution' in res && res.resolution === 'no-delivery' ? 'No delivery that week' : 'Confirmed')}
            </span>
          ) : null}
        </span>
      </div>
      {canAct ? (
        <div className="btn-row" style={{ padding: '0 16px 12px 48px' }}>
          {!f.resolved && link ? (
            <button className="btn small primary" onClick={() => go(link.path)}>
              {link.label}
            </button>
          ) : null}
          {!f.resolved && f.confirmable ? (
            <button className="btn small" onClick={() => void confirm()}>
              {f.type === 'missing-invoice' ? 'No delivery…' : 'It’s right…'}
            </button>
          ) : null}
          {f.resolved && res ? (
            <button className="btn small plain" onClick={() => void undo()}>
              <RotateCcw size={15} /> Undo
            </button>
          ) : null}
          {!f.resolved && !f.confirmable ? <span className="small muted" style={{ alignSelf: 'center' }}>Needs fixing</span> : null}
        </div>
      ) : null}
    </div>
  );
}
