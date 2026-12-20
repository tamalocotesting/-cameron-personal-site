// Month-end: sales from Toast, the COGS math, food cost %, and closing the month.

import { Lock, LockOpen, Printer } from 'lucide-react';
import { useState } from 'react';
import { SyncPill } from '../App';
import { fmtFigure, MathValue, useShowMath } from '../components/MathSheet';
import { ask, Badge, Banner, Group, MoneyField, PageTitle, Row, SelectField, Stat, TextField, TopBar } from '../components/ui';
import { buildSnapshot, computeMonth } from '../../shared/compute';
import { countDateFor } from '../../shared/cutoff';
import { addMonths, fmtDate, fmtMonth, isValidDate, lastDay, type MonthKey } from '../../shared/dates';
import { closeReadiness } from '../../shared/flags';
import { fmtMoney } from '../../shared/money';
import { CATEGORIES, CATEGORY_LABEL, type Category, type MonthRecord } from '../../shared/types';
import { getAuth } from '../lib/api';
import { flagsFor, getData, useData, useFlags, useMonth } from '../lib/data';
import { monthRecord } from '../lib/logic';
import { go } from '../lib/router';
import { getSyncStatus, save, sync, toast, useSyncStatus } from '../lib/store';

export function MonthScreen({ monthKey }: { monthKey?: string }) {
  const data = useData();
  const show = useShowMath();
  const mk: MonthKey = monthKey && /^\d{4}-\d{2}$/.test(monthKey) ? monthKey : data.workingMonth;
  const comp = useMonth(data, mk);
  const flags = useFlags(data, mk);
  const rec = monthRecord(data, mk);
  const role = getAuth().staff?.role;
  const closed = rec.status === 'closed';
  const canEdit = role === 'manager' && !closed;
  const ready = closeReadiness(rec, flags);
  const syncStatus = useSyncStatus();
  const [busy, setBusy] = useState(false);

  const months = [...new Set([data.currentMonth, addMonths(data.currentMonth, -1), ...data.months.keys(), mk])].sort().reverse();
  const setRec = (patch: Partial<MonthRecord>, summary: string) => void save({ ...monthRecord(data, mk), ...patch }, summary);

  const close = async () => {
    if (!syncStatus.online) return toast('Connect to Wi-Fi or data to close the month, so it includes everyone’s counts.', 'error');
    setBusy(true);
    try {
      await sync();
      if (getSyncStatus().pending) return toast('Some changes haven’t synced yet. Try again in a moment.', 'error');
      // Recompute from the freshest data, including everyone else's last counts
      const latest = getData();
      const fresh = computeMonth(latest.ds, mk);
      const readyNow = closeReadiness(monthRecord(latest, mk), flagsFor(latest, mk));
      if (!readyNow.ready) return toast(readyNow.blockers.join(' '), 'error');
      const r = await ask({
        title: `Close ${fmtMonth(mk)}?`,
        message: (
          <>
            Counts and invoices for {fmtMonth(mk)} will be locked. The ending inventory of <b>{fmtMoney(fresh.ending.total)}</b> becomes {fmtMonth(addMonths(mk, 1))}’s beginning inventory. A manager can reopen it later if needed.
          </>
        ),
        confirm: 'Close month',
      });
      if (!r.ok) return;
      const me = getAuth().staff!.id;
      const now = new Date().toISOString();
      const cur = monthRecord(latest, mk);
      await save(
        { ...cur, status: 'closed', snapshot: buildSnapshot(fresh), closedBy: me, closedAt: now, history: [...(cur.history ?? []), { action: 'closed', by: me, at: now }] },
        `Closed ${fmtMonth(mk)}`,
      );
      await sync();
      toast(`${fmtMonth(mk)} is closed and locked.`);
    } finally {
      setBusy(false);
    }
  };

  const reopen = async () => {
    const r = await ask({
      title: `Reopen ${fmtMonth(mk)}?`,
      message: `Counts and invoices become editable again, and ${fmtMonth(addMonths(mk, 1))}’s beginning inventory will follow any changes. The change log records who reopened it and why.`,
      input: { label: 'Reason (required)', placeholder: 'e.g. Found a missing invoice', required: true },
      confirm: 'Reopen',
      danger: true,
    });
    if (!r.ok) return;
    const me = getAuth().staff!.id;
    const now = new Date().toISOString();
    await save({ ...rec, status: 'open', snapshot: null, history: [...(rec.history ?? []), { action: 'reopened', by: me, at: now, reason: r.text.trim() }] }, `Reopened ${fmtMonth(mk)}: ${r.text.trim()}`);
  };

  const needsOpening = comp.beginning.source === 'none' || comp.beginning.source === 'opening-balance';

  return (
    <>
      <TopBar title="Month-end" right={<SyncPill />} />
      <div className="page wide">
        <PageTitle sub={closed ? `Closed by ${data.staffName(rec.closedBy)} on ${rec.closedAt ? new Date(rec.closedAt).toLocaleDateString() : ''}` : 'Open — numbers update as counts and invoices come in'}>
          {fmtMonth(mk)} {closed ? <Badge tone="green">Closed</Badge> : <Badge tone="blue">Open</Badge>}
        </PageTitle>
        <div className="card" style={{ marginBottom: 18 }}>
          <SelectField label="Month" value={mk} onChange={(v) => go(`/month/${v}`)} options={months.map((m) => ({ value: m, label: `${fmtMonth(m)}${data.months.get(m)?.status === 'closed' ? ' · closed' : ''}` }))} />
        </div>

        {data.hasSample ? <Banner tone="orange">Sample data — these are placeholder numbers, not B’s real results.</Banner> : null}

        <div className="stats four">
          <Stat label="Food cost" value={fmtFigure(comp.pct.food, 'pct')} sub="Food COGS ÷ food sales" onClick={() => show(comp.figures['pct.food'])} />
          <Stat label="Paper cost" value={fmtFigure(comp.pct.paper, 'pct')} sub="Paper COGS ÷ total sales" onClick={() => show(comp.figures['pct.paper'])} />
          <Stat label="Beverage cost" value={fmtFigure(comp.pct.beverage, 'pct')} sub={comp.sales.beverage == null ? 'Needs beverage sales' : 'Bev COGS ÷ bev sales'} onClick={() => show(comp.figures['pct.beverage'])} />
          <Stat label="Prime cost" value={fmtFigure(comp.pct.prime, 'pct')} sub={comp.labor == null ? 'Needs labor' : '(COGS + labor) ÷ sales'} onClick={() => show(comp.figures['pct.prime'])} />
        </div>

        <Group title="Sales from Toast" foot={canEdit ? 'Net sales for the month, from Toast’s sales summary. Labor is optional (for prime cost).' : undefined}>
          {canEdit ? (
            <>
              <MoneyField label="Food sales" cents={rec.foodSalesCents} allowEmpty onChange={(c) => setRec({ foodSalesCents: c }, `Food sales for ${fmtMonth(mk)}`)} placeholder="Required" />
              <MoneyField label="Beverage sales" cents={rec.beverageSalesCents} allowEmpty onChange={(c) => setRec({ beverageSalesCents: c }, `Beverage sales for ${fmtMonth(mk)}`)} placeholder="Optional" />
              <MoneyField label="Total sales" cents={rec.totalSalesCents} allowEmpty onChange={(c) => setRec({ totalSalesCents: c }, `Total sales for ${fmtMonth(mk)}`)} placeholder="Required" />
              <MoneyField label="Labor" cents={rec.laborCents} allowEmpty onChange={(c) => setRec({ laborCents: c }, `Labor for ${fmtMonth(mk)}`)} placeholder="Optional" />
            </>
          ) : (
            <>
              <Row title="Food sales" value={fmtMoney(comp.sales.food)} />
              <Row title="Beverage sales" value={fmtMoney(comp.sales.beverage)} />
              <Row title="Total sales" value={fmtMoney(comp.sales.total)} />
              <Row title="Labor" value={fmtMoney(comp.labor)} />
            </>
          )}
        </Group>
        {canEdit && rec.foodSalesCents != null && rec.totalSalesCents != null && rec.foodSalesCents > rec.totalSalesCents ? <Banner tone="orange">Food sales are higher than total sales — check the numbers from Toast.</Banner> : null}

        <div className="group-title">
          <span>Cost of goods sold</span>
        </div>
        {/* Phones: one block per category. Wider screens: the full table. */}
        <div className="card narrow-only" style={{ marginBottom: 6 }}>
          {CATEGORIES.map((c) => (
            <div key={c} className="cogs-row">
              <div className="cogs-head">
                <span>{CATEGORY_LABEL[c]} COGS</span>
                <MathValue fig={comp.figures[`cogs.${c}`]} />
              </div>
              <div className="cogs-parts">
                <span>
                  Beginning <MathValue fig={comp.figures[`beginning.${c}`]} />
                </span>
                <span>
                  + Purchases <MathValue fig={comp.figures[`purchases.${c}`]} />
                </span>
                <span>
                  − Ending <MathValue fig={comp.figures[`ending.${c}`]} />
                </span>
              </div>
            </div>
          ))}
          <div className="cogs-row">
            <div className="cogs-head">
              <span>Total COGS</span>
              <span className="num">{fmtMoney(CATEGORIES.reduce((t, c) => t + comp.cogs.byCategory[c], 0))}</span>
            </div>
          </div>
        </div>
        <div className="table-wrap wide-only" style={{ marginBottom: 6 }}>
          <table className="data">
            <thead>
              <tr>
                <th>Category</th>
                <th className="r">Beginning</th>
                <th className="r">+ Purchases</th>
                <th className="r">− Ending</th>
                <th className="r">= COGS</th>
              </tr>
            </thead>
            <tbody>
              {CATEGORIES.map((c) => (
                <tr key={c}>
                  <td>{CATEGORY_LABEL[c]}</td>
                  <td className="r">
                    <MathValue fig={comp.figures[`beginning.${c}`]} />
                  </td>
                  <td className="r">
                    <MathValue fig={comp.figures[`purchases.${c}`]} />
                  </td>
                  <td className="r">
                    <MathValue fig={comp.figures[`ending.${c}`]} />
                  </td>
                  <td className="r">
                    <MathValue fig={comp.figures[`cogs.${c}`]} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="r">
                  <MathValue fig={comp.figures['beginning.total']} />
                </td>
                <td className="r">
                  <MathValue fig={comp.figures['purchases.total']} />
                </td>
                <td className="r">
                  <MathValue fig={comp.figures['ending.total']} />
                </td>
                <td className="r num">{fmtMoney(CATEGORIES.reduce((t, c) => t + comp.cogs.byCategory[c], 0))}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="group-foot" style={{ marginBottom: 22 }}>
          Tap any number to see exactly how it was worked out. Cleaning is counted but kept out of food cost and prime cost.
          {comp.purchases.notCogs ? ` ${fmtMoney(comp.purchases.notCogs)} of tax, deposits and non-inventory items is kept out of COGS.` : ''}
          {comp.drafts.length ? ` ${comp.drafts.length} draft invoice${comp.drafts.length === 1 ? ' is' : 's are'} not included yet.` : ''}
        </p>

        {needsOpening && canEdit ? <OpeningBalance mk={mk} rec={rec} /> : null}

        <div className="split" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
          <Group title="Ending inventory by area">
            {data.areas.map((a) => (
              <Row key={a.id} title={a.name} value={fmtMoney(comp.ending.byArea[a.id] ?? 0)} onClick={() => show(comp.figures[`ending.area.${a.id}`])} />
            ))}
            <Row title={<b>Total</b>} value={fmtMoney(comp.ending.total)} strongValue onClick={() => show(comp.figures['ending.total'])} />
          </Group>
          <Group title="Purchases by vendor">
            {Object.entries(comp.purchases.byVendor)
              .sort((a, b) => b[1] - a[1])
              .map(([vid, cents]) => (
                <Row key={vid} title={data.ds.vendors.get(vid)?.name ?? 'Unknown vendor'} value={fmtMoney(cents)} onClick={() => show(comp.figures[`purchases.vendor.${vid}`])} />
              ))}
            <Row title={<b>Total</b>} value={fmtMoney(comp.purchases.total)} strongValue onClick={() => show(comp.figures['purchases.total'])} />
          </Group>
        </div>

        {canEdit ? (
          <Group title="Count date" foot={`Usually the last day of the month after close. If you counted on a different day, set it here so deliveries land in the right month.`}>
            <TextField label="Counted on" type="date" value={rec.countDate ?? countDateFor(mk, data.location)} onChange={(v) => isValidDate(v) && setRec({ countDate: v === lastDay(mk) && data.location.countTiming === 'after-close-last-day' ? null : v }, `Count date for ${fmtMonth(mk)}`)} />
          </Group>
        ) : null}

        {/* Close / reopen */}
        {role === 'manager' ? (
          closed ? (
            <Group title="This month is locked" foot={`Its ending inventory is ${fmtMonth(addMonths(mk, 1))}’s beginning inventory.`}>
              <Row title="Owner summary" icon={<Printer size={18} />} href={`/reports/summary/${mk}`} />
              <button className="row" onClick={() => void reopen()}>
                <LockOpen size={20} className="red" />
                <span className="row-main red">Reopen {fmtMonth(mk)}…</span>
              </button>
            </Group>
          ) : (
            <Group title="Close the month">
              <div style={{ padding: 16 }}>
                {ready.blockers.length ? (
                  <ul style={{ margin: '0 0 12px', paddingLeft: 20 }}>
                    {ready.blockers.map((b) => (
                      <li key={b} className="small">
                        {b}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="small" style={{ marginTop: 0 }}>
                    Everything is reviewed and the sales are in. Closing locks {fmtMonth(mk)}’s counts and invoices.
                  </p>
                )}
                <div className="btn-row">
                  {ready.openFlags ? (
                    <a className="btn" href={`#/review/${mk}`}>
                      Review {ready.openFlags} flag{ready.openFlags === 1 ? '' : 's'}
                    </a>
                  ) : null}
                  <button className="btn primary" disabled={!ready.ready || busy} onClick={() => void close()}>
                    <Lock size={18} /> {busy ? 'Closing…' : `Close ${fmtMonth(mk)}`}
                  </button>
                </div>
              </div>
            </Group>
          )
        ) : null}

        {rec.history?.length ? (
          <Group title="Close history">
            {rec.history.map((h, i) => (
              <Row key={i} title={`${h.action === 'closed' ? 'Closed' : 'Reopened'} by ${data.staffName(h.by)}`} sub={h.reason} value={fmtDate(h.at.slice(0, 10))} />
            ))}
          </Group>
        ) : null}
      </div>
    </>
  );
}

function OpeningBalance({ mk, rec }: { mk: MonthKey; rec: MonthRecord }) {
  const data = useData();
  const set = (c: Category, cents: number | null) => {
    const cur = monthRecord(data, mk);
    void save({ ...cur, openingInventory: { ...(cur.openingInventory ?? {}), [c]: cents ?? 0 } }, `Opening inventory (${CATEGORY_LABEL[c]}) for ${fmtMonth(mk)}`);
  };
  return (
    <Group title="Beginning inventory (first month only)" foot={`There’s no closed ${fmtMonth(addMonths(mk, -1))} in the app yet. Enter last month’s ending inventory from your old spreadsheet, by category. From next month on this fills in by itself.`}>
      {CATEGORIES.map((c) => (
        <MoneyField key={c} label={CATEGORY_LABEL[c]} cents={rec.openingInventory?.[c] ?? null} allowEmpty onChange={(v) => set(c, v)} />
      ))}
    </Group>
  );
}
