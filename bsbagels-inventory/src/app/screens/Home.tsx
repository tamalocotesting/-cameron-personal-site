// Home: what needs doing now — count progress, missing invoices, drafts,
// this month's purchases, and last month's results.

import { ClipboardList, FileText, LockOpen, PackageX, Plus } from 'lucide-react';
import { useMemo } from 'react';
import { SyncPill } from '../App';
import { useShowMath } from '../components/MathSheet';
import { AreaTiles } from '../components/AreaTiles';
import { Banner, Group, PageTitle, Progress, Row, Stat, TopBar } from '../components/ui';
import { addMonths, fmtDate, fmtMonth } from '../../shared/dates';
import { fmtMoney, fmtPct } from '../../shared/money';
import { CATEGORIES, CATEGORY_LABEL } from '../../shared/types';
import { getAuth } from '../lib/api';
import { useData, useFlags, useMonth } from '../lib/data';
import { areaProgress, pluralize } from '../lib/logic';
import { go } from '../lib/router';
import { resolveAlert } from './Vendors';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function HomeScreen() {
  const data = useData();
  const role = getAuth().staff?.role ?? 'counter';
  const name = getAuth().staff?.name?.replace(/\s*\(.*\)$/, '') ?? '';
  const mk = data.workingMonth;
  const progress = useMemo(() => areaProgress(data, mk), [data, mk]);
  const counted = progress.reduce((t, a) => t + a.counted, 0);
  const total = progress.reduce((t, a) => t + a.total, 0);
  const areasDone = progress.filter((a) => a.done).length;
  const started = counted > 0;

  return (
    <>
      <TopBar title="Home" right={<SyncPill />} />
      <div className="page">
        <PageTitle sub={data.location.name}>
          {greeting()}
          {name ? `, ${name}` : ''}
        </PageTitle>
        {data.hasSample && role === 'manager' ? (
          <Banner tone="orange">
            <b>This is sample data.</b> Vendors, items and prices marked “sample” are placeholders, not B’s real numbers. Clear them out in{' '}
            <a href="#/settings/data">Settings → Sample data</a> when you’re ready to start for real.
          </Banner>
        ) : null}

        <Group title={`${fmtMonth(mk)} count`} className="count-group">
          <div style={{ padding: '14px 16px 6px' }}>
            <div className="gap-row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
              <span className="strong">{started ? <><span className="num">{counted.toLocaleString()}</span> of <span className="num">{total.toLocaleString()}</span> {total === 1 ? 'item' : 'items'} counted</> : 'Not started yet'}</span>
              <span className="muted small">
                <span className="num">{areasDone}</span> of <span className="num">{progress.length}</span> areas done
              </span>
            </div>
            <Progress value={total ? counted / total : 0} />
          </div>
          {role !== 'owner' ? (
            <div style={{ padding: 12 }}>
              <button className="btn primary block big" onClick={() => go(mk === data.currentMonth ? '/count' : `/count?month=${mk}`)}>
                <ClipboardList size={22} /> {started ? 'Continue counting' : 'Start counting'}
              </button>
            </div>
          ) : null}
        </Group>
        {progress.length ? (
          <AreaTiles
            tiles={progress.map((p) => ({
              progress: p,
              href: role !== 'owner' ? `#/count/${encodeURIComponent(p.area.id)}${mk !== data.currentMonth ? `?month=${mk}` : ''}` : undefined,
            }))}
          />
        ) : null}

        {role === 'counter' ? <CounterHelp /> : <ManagerHome />}
      </div>
    </>
  );
}

function CounterHelp() {
  return (
    <Group title="How counting works">
      <div className="card pad small" style={{ lineHeight: 1.5 }}>
        Grab an area, walk the shelves in order, tap each item and punch in what you see. Mixed units are fine, like 2 cases + 5 each. Each count saves when you tap <b>Save</b>, even with no signal. When an area’s finished, tap <b>Mark … done</b>.
      </div>
    </Group>
  );
}

function ManagerHome() {
  const data = useData();
  const role = getAuth().staff?.role;
  const show = useShowMath();
  const mk = data.workingMonth;
  const cur = useMonth(data, data.currentMonth);
  const flags = useFlags(data, mk);
  const openFlags = flags.filter((f) => !f.resolved).length;
  const alerts = data.alerts.filter((a) => !a.resolution || a.resolution.deleted);
  const drafts = data.invoices.filter((i) => i.status === 'draft');
  const lastClosedKey = [...data.months.values()].filter((m) => m.status === 'closed').map((m) => m.monthKey).sort().pop();
  const last = useMonth(data, lastClosedKey ?? addMonths(data.currentMonth, -1));
  const vendorRows = Object.entries(cur.purchases.byVendor).sort((a, b) => b[1] - a[1]);
  const maxVendor = Math.max(1, ...vendorRows.map(([, v]) => v));
  // Last month still open (never closed, or reopened) once count mode has moved on
  const prevKey = addMonths(data.currentMonth, -1);
  const prevRec = data.months.get(prevKey);
  const prevOpen = prevKey !== mk && prevRec?.status === 'open' && (prevRec.areasDone.length > 0 || data.counts.some((c) => c.monthKey === prevKey));

  return (
    <>
      {alerts.length || drafts.length || openFlags || prevOpen ? (
        <Group title="Needs attention">
          {prevOpen ? (
            <Row
              icon={<LockOpen size={18} />}
              iconColor="var(--orange)"
              title={`${fmtMonth(prevKey)} isn’t closed`}
              sub={prevRec?.history?.some((h) => h.action === 'reopened') ? 'It was reopened. Close it again when the fix is done.' : 'Close it so its ending inventory becomes this month’s beginning.'}
              href={`/month/${prevKey}`}
            />
          ) : null}
          {alerts.slice(0, 5).map((a) => {
            const v = data.vendors.find((x) => x.id === a.vendorId);
            return (
              <div key={a.id} className="row-wrap">
                <div className="row">
                  <span className="row-icon" style={{ color: 'var(--red)' }}>
                    <PackageX size={18} />
                  </span>
                  <span className="row-main">
                    <span className="row-title" style={{ display: 'block' }}>
                      No invoice from {v?.name ?? 'a vendor'}
                    </span>
                    <span className="row-sub" style={{ display: 'block' }}>
                      Expected {a.expected.map((d) => fmtDate(d, { weekday: true })).join(' or ')}
                    </span>
                  </span>
                </div>
                {role === 'manager' ? (
                  <div className="btn-row" style={{ padding: '0 16px 12px 52px' }}>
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
          })}
          {alerts.length > 5 ? <Row title={`${alerts.length - 5} more missing invoices`} href="/vendors" /> : null}
          {drafts.length ? <Row icon={<FileText size={18} />} iconColor="var(--orange)" title={`${pluralize(drafts.length, 'invoice')} in Draft`} sub="Drafts don’t count toward purchases until approved." href="/invoices?status=draft" /> : null}
          {openFlags ? <Row icon={<ClipboardList size={18} />} iconColor="var(--orange)" title={`${pluralize(openFlags, 'item')} to review for ${fmtMonth(mk)}`} sub="Check these before closing the month." href="/review" /> : null}
        </Group>
      ) : (
        <Banner tone="green">All caught up. Nothing needs you right now.</Banner>
      )}

      <div className="group-title">
        <span>{fmtMonth(data.currentMonth)} purchases so far</span>
        {role === 'manager' ? (
          <a className="action" href="#/invoices/new">
            <Plus size={15} style={{ verticalAlign: -2 }} /> Invoice
          </a>
        ) : null}
      </div>
      <div className="stats four">
        {CATEGORIES.map((c) => (
          <Stat key={c} label={CATEGORY_LABEL[c]} value={fmtMoney(cur.purchases.byCategory[c], { whole: true })} onClick={() => show(cur.figures[`purchases.${c}`])} />
        ))}
      </div>
      {vendorRows.length ? (
        <Group title="By vendor" foot={`Approved invoices delivered in ${fmtMonth(data.currentMonth)}. Tap a vendor for its invoices.`}>
          <div style={{ padding: '6px 0' }}>
            {vendorRows.map(([vid, cents]) => (
              <button key={vid} className="bar-row" style={{ width: '100%', border: 0, background: 'none', cursor: 'pointer', textAlign: 'left' }} onClick={() => show(cur.figures[`purchases.vendor.${vid}`])}>
                <span className="lbl">{data.ds.vendors.get(vid)?.name ?? 'Unknown vendor'}</span>
                <span className="track">
                  <span className="fill" style={{ display: 'block', width: `${(cents / maxVendor) * 100}%` }} />
                </span>
                <span className="num">{fmtMoney(cents, { whole: true })}</span>
              </button>
            ))}
          </div>
        </Group>
      ) : null}

      {lastClosedKey ? (
        <>
          <div className="group-title">
            <span>{fmtMonth(lastClosedKey)} results</span>
            <a className="action" href={`#/month/${lastClosedKey}`}>
              Details
            </a>
          </div>
          <div className="stats four">
            <Stat label="Food cost" value={fmtPct(last.pct.food)} onClick={() => show(last.figures['pct.food'])} />
            <Stat label="Paper cost" value={fmtPct(last.pct.paper)} onClick={() => show(last.figures['pct.paper'])} />
            <Stat label="Prime cost" value={fmtPct(last.pct.prime)} sub={last.labor == null ? 'Labor not entered' : undefined} onClick={() => show(last.figures['pct.prime'])} />
            <Stat label="Ending inventory" value={fmtMoney(last.ending.total, { whole: true })} onClick={() => show(last.figures['ending.total'])} />
          </div>
        </>
      ) : null}
    </>
  );
}
