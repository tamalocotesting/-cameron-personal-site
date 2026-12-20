// Month-over-month history and trends, from the locked numbers of each closed month.

import { useMemo, useState } from 'react';
import { SyncPill } from '../App';
import { TrendChart, type Point } from '../components/Charts';
import { Empty, PageTitle, Segmented, TopBar } from '../components/ui';
import { fmtMonth } from '../../shared/dates';
import { fmtMoney, fmtPct } from '../../shared/money';
import { CATEGORIES, type MonthSnapshot } from '../../shared/types';
import { useData } from '../lib/data';
import { download } from '../lib/logic';
import { toCsv } from '../../shared/exports';

const compactMoney = (c: number) => {
  const d = c / 100;
  if (Math.abs(d) >= 1000) return `$${(d / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })}K`;
  return `$${Math.round(d).toLocaleString('en-US')}`;
};

export function HistoryScreen() {
  const data = useData();
  const [range, setRange] = useState<'6' | '12' | 'all'>('12');
  const closed = useMemo(
    () =>
      [...data.months.values()]
        .filter((m) => m.status === 'closed' && m.snapshot)
        .sort((a, b) => (a.monthKey < b.monthKey ? -1 : 1))
        .map((m) => ({ mk: m.monthKey, s: m.snapshot as MonthSnapshot })),
    [data],
  );
  const rows = range === 'all' ? closed : closed.slice(-Number(range));
  const pts = (fn: (s: MonthSnapshot) => number | null): Point[] => rows.map((r) => ({ label: fmtMonth(r.mk, true).split(' ')[0], full: fmtMonth(r.mk), value: fn(r.s) }));
  const sumCogs = (s: MonthSnapshot) => CATEGORIES.reduce((t, c) => t + s.cogsByCategory[c], 0);
  const sumPurch = (s: MonthSnapshot) => CATEGORIES.reduce((t, c) => t + s.purchasesByCategory[c], 0);

  const exportCsv = () => {
    const out = [
      ['Month', 'Food sales', 'Total sales', 'Labor', 'Food COGS', 'Paper COGS', 'Beverage COGS', 'Cleaning COGS', 'Total purchases', 'Ending inventory', 'Food cost %', 'Paper cost %', 'Beverage cost %', 'Prime cost %'],
      ...closed.map(({ mk, s }) => [
        fmtMonth(mk),
        dollars(s.foodSalesCents),
        dollars(s.totalSalesCents),
        dollars(s.laborCents),
        dollars(s.cogsByCategory.food),
        dollars(s.cogsByCategory.paper),
        dollars(s.cogsByCategory.beverage),
        dollars(s.cogsByCategory.cleaning),
        dollars(sumPurch(s)),
        dollars(s.endingTotal),
        pct(s.foodCostPct),
        pct(s.paperCostPct),
        pct(s.beverageCostPct),
        pct(s.primeCostPct),
      ]),
    ];
    download(`${data.location.name}-monthly-history.csv`, toCsv(out));
  };

  return (
    <>
      <TopBar title="History" right={<SyncPill />} />
      <div className="page wide">
        <PageTitle sub="Closed months only — these numbers are locked.">History</PageTitle>
        {!closed.length ? (
          <Empty title="No closed months yet">
            <p>Close your first month on the Month-end screen and its results will show here.</p>
          </Empty>
        ) : (
          <>
            {data.hasSample ? <p className="small orange" style={{ marginTop: -6 }}>Sample data — placeholder numbers.</p> : null}
            <div style={{ maxWidth: 360 }}>
              <Segmented label="Range" value={range} onChange={setRange} options={[{ value: '6', label: '6 months' }, { value: '12', label: '12 months' }, { value: 'all', label: 'All' }]} />
            </div>
            <div className="multiples">
              <TrendChart title="Food cost %" kind="line" points={pts((s) => s.foodCostPct)} format={(v) => fmtPct(v)} axisFormat={(v) => `${v.toFixed(v % 1 ? 1 : 0)}%`} />
              <TrendChart title="Prime cost %" kind="line" points={pts((s) => s.primeCostPct)} format={(v) => fmtPct(v)} axisFormat={(v) => `${v.toFixed(v % 1 ? 1 : 0)}%`} note={rows.some((r) => r.s.primeCostPct == null) ? 'Months without labor entered have no prime cost.' : undefined} />
              <TrendChart title="Paper cost %" kind="line" points={pts((s) => s.paperCostPct)} format={(v) => fmtPct(v)} axisFormat={(v) => `${v.toFixed(1)}%`} />
              <TrendChart title="Beverage cost %" kind="line" points={pts((s) => s.beverageCostPct)} format={(v) => fmtPct(v)} axisFormat={(v) => `${v.toFixed(v % 1 ? 1 : 0)}%`} note={rows.some((r) => r.s.beverageCostPct == null) ? 'Needs beverage sales from Toast.' : undefined} />
              <TrendChart title="Ending inventory" kind="columns" points={pts((s) => s.endingTotal)} format={(v) => fmtMoney(v, { whole: true })} axisFormat={compactMoney} />
              <TrendChart title="Total COGS" kind="columns" points={pts(sumCogs)} format={(v) => fmtMoney(v, { whole: true })} axisFormat={compactMoney} />
            </div>

            <div className="group-title">
              <span>Month by month</span>
              <button className="btn plain small action" onClick={exportCsv}>
                Download CSV
              </button>
            </div>
            <div className="table-wrap" style={{ marginBottom: 24 }}>
              <table className="data">
                <thead>
                  <tr>
                    <th>Month</th>
                    <th className="r">Food sales</th>
                    <th className="r">Total sales</th>
                    <th className="r">Purchases</th>
                    <th className="r">COGS</th>
                    <th className="r">Ending inv.</th>
                    <th className="r">Food %</th>
                    <th className="r">Paper %</th>
                    <th className="r">Prime %</th>
                  </tr>
                </thead>
                <tbody>
                  {[...closed].reverse().map(({ mk, s }) => (
                    <tr key={mk}>
                      <td>
                        <a href={`#/month/${mk}`}>{fmtMonth(mk, true)}</a>
                      </td>
                      <td className="r">{fmtMoney(s.foodSalesCents, { whole: true })}</td>
                      <td className="r">{fmtMoney(s.totalSalesCents, { whole: true })}</td>
                      <td className="r">{fmtMoney(sumPurch(s), { whole: true })}</td>
                      <td className="r">{fmtMoney(sumCogs(s), { whole: true })}</td>
                      <td className="r">{fmtMoney(s.endingTotal, { whole: true })}</td>
                      <td className="r">{fmtPct(s.foodCostPct)}</td>
                      <td className="r">{fmtPct(s.paperCostPct)}</td>
                      <td className="r">{fmtPct(s.primeCostPct)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </>
  );
}

const dollars = (c: number | null | undefined) => (c == null ? '' : (c / 100).toFixed(2));
const pct = (p: number | null | undefined) => (p == null ? '' : p.toFixed(1));
