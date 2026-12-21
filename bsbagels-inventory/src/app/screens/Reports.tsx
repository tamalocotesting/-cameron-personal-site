// Reports: the one-page owner summary (print or save as PDF) and spreadsheet
// exports of the count and the invoice log.

import { zipSync } from 'fflate';
import { ClipboardList, FileSpreadsheet, FileText, Images, LineChart, Printer } from 'lucide-react';
import { useState } from 'react';
import { SyncPill } from '../App';
import { Banner, Group, PageTitle, Row, SelectField, TopBar } from '../components/ui';
import type { MonthComputation } from '../../shared/compute';
import { addMonths, fmtDate, fmtMonth, type MonthKey } from '../../shared/dates';
import { countExportRows, invoiceLineRows, invoiceLogRows, toCsv } from '../../shared/exports';
import { fmtMoney, fmtPct, pctOf } from '../../shared/money';
import { CATEGORIES, CATEGORY_LABEL } from '../../shared/types';
import { getAuth } from '../lib/api';
import { flagsFor, useData, useMonth, type AppData } from '../lib/data';
import { download, monthRecord, pluralize } from '../lib/logic';
import { go } from '../lib/router';
import { LOGO_ALT, LOGO_SRC } from '../brand';
import { fileUrl, toast } from '../lib/store';

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'store';

function monthOptions(data: AppData, mk: MonthKey) {
  const keys = new Set<MonthKey>([data.currentMonth, addMonths(data.currentMonth, -1), mk, ...data.months.keys()]);
  for (const inv of data.invoices) keys.add(inv.monthKey);
  return [...keys].sort().reverse().map((m) => ({ value: m, label: `${fmtMonth(m)}${data.months.get(m)?.status === 'closed' ? ' · closed' : ''}` }));
}

export function ReportsScreen() {
  const data = useData();
  const [mk, setMk] = useState<MonthKey>(data.workingMonth);
  const comp = useMonth(data, mk);
  const [busy, setBusy] = useState(false);
  const store = slug(data.location.name);
  const monthInvoices = data.invoices.filter((i) => i.monthKey === mk);

  // Sample data is labelled in the file itself, so a stray export can't pass for real numbers
  const csv = (rows: (string | number | null | undefined)[][]) => toCsv(data.hasSample ? [['SAMPLE DATA — placeholder numbers, not B’s real results'], ...rows] : rows);
  const exportCount = () => download(`${store}-count-${mk}.csv`, csv(countExportRows(data.ds, comp, data.staffName)));
  const exportLog = (all: boolean) => {
    const list = all ? data.invoices : monthInvoices;
    download(`${store}-invoices-${all ? 'all' : mk}.csv`, csv(invoiceLogRows(data.ds, list, data.staffName)));
  };
  const exportLines = () => download(`${store}-invoice-lines-${mk}.csv`, csv(invoiceLineRows(data.ds, monthInvoices)));

  const exportPhotos = async () => {
    const atts = monthInvoices.flatMap((inv) => inv.attachments.map((a, i) => ({ inv, a, i })));
    if (!atts.length) return toast('No invoice photos for this month.');
    setBusy(true);
    try {
      const files: Record<string, Uint8Array> = {};
      let failed = 0;
      for (const { inv, a, i } of atts) {
        try {
          const blob = await (await fetch(await fileUrl(a.key))).blob();
          const vendor = slug(data.ds.vendors.get(inv.vendorId)?.name ?? 'vendor');
          const ext = a.name.includes('.') ? a.name.slice(a.name.lastIndexOf('.')) : a.contentType === 'application/pdf' ? '.pdf' : '.jpg';
          files[`${inv.deliveryDate}_${vendor}_${slug(inv.invoiceNumber || 'no-number')}${atts.length > 1 ? `_${i + 1}` : ''}${ext}`] = new Uint8Array(await blob.arrayBuffer());
        } catch {
          failed++;
        }
      }
      if (!Object.keys(files).length) return toast('Couldn’t download the photos. Check your connection.', 'error');
      download(`${store}-invoice-photos-${mk}.zip`, new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' }));
      if (failed) toast(`${failed} photo${failed === 1 ? '' : 's'} couldn’t be downloaded.`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar title="Reports" right={<SyncPill />} />
      <div className="page">
        <PageTitle sub="Spreadsheets open in Excel, Numbers or Google Sheets.">Reports</PageTitle>
        <div className="card" style={{ marginBottom: 18 }}>
          <SelectField label="Month" value={mk} onChange={setMk} options={monthOptions(data, mk)} />
        </div>
        {data.hasSample ? <Banner tone="orange">Sample data is loaded — every export is labelled “SAMPLE DATA” at the top.</Banner> : null}
        {!comp.closed ? <Banner tone="blue">{fmtMonth(mk)} is still open, so these numbers can change until it’s closed.</Banner> : null}

        <Group title="For the owner">
          <Row icon={<Printer size={18} />} title="One-page owner summary" sub="Food cost %, prime cost, COGS, inventory by area — print it or save as PDF" href={`/reports/summary/${mk}`} />
          <Row icon={<LineChart size={18} />} title="Month-over-month history" sub="Trends and a spreadsheet of every closed month" href="/history" />
        </Group>

        <Group title="Spreadsheets">
          <Row icon={<ClipboardList size={18} />} title="Count sheet" sub={`${pluralize(comp.lines.length, 'line')} · ending inventory ${fmtMoney(comp.ending.total)}`} onClick={exportCount} chevron={false} right={<span className="btn small">Download</span>} />
          <Row icon={<FileText size={18} />} title={`Invoice log — ${fmtMonth(mk)}`} sub={`${pluralize(monthInvoices.length, 'invoice')}, one row each with category totals`} onClick={() => exportLog(false)} chevron={false} right={<span className="btn small">Download</span>} />
          <Row icon={<FileSpreadsheet size={18} />} title={`Invoice lines — ${fmtMonth(mk)}`} sub="Every line on every invoice, with the matched item" onClick={exportLines} chevron={false} right={<span className="btn small">Download</span>} />
          <Row icon={<FileText size={18} />} title="Invoice log — all months" sub={pluralize(data.invoices.length, 'invoice')} onClick={() => exportLog(true)} chevron={false} right={<span className="btn small">Download</span>} />
        </Group>

        <Group title="Invoice photos" foot="A zip file of every invoice photo for the month, named by date, vendor and invoice number. Needs a connection.">
          <Row icon={<Images size={18} />} title={busy ? 'Preparing…' : `Download photos — ${fmtMonth(mk)}`} sub={pluralize(monthInvoices.reduce((t, i) => t + i.attachments.length, 0), 'photo')} onClick={busy ? undefined : () => void exportPhotos()} chevron={false} right={<span className="btn small">{busy ? '…' : 'Download'}</span>} />
        </Group>
      </div>
    </>
  );
}

// ---------- one-page owner summary ----------

function pctChange(now: number | null, before: number | null) {
  if (now == null || before == null) return '';
  const d = now - before; // both already in percent, so this is percentage points
  if (Math.abs(d) < 0.05) return 'same as last month';
  return `${d > 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(1)} pts vs last month`;
}

export function OwnerSummary({ monthKey }: { monthKey?: string }) {
  const data = useData();
  const mk: MonthKey = monthKey && /^\d{4}-\d{2}$/.test(monthKey) ? monthKey : data.workingMonth;
  const comp = useMonth(data, mk);
  const prevMk = addMonths(mk, -1);
  const prevRec = data.months.get(prevMk);
  const prev: MonthComputation | null = useMonth(data, prevMk);
  const hasPrev = !!prevRec && (prevRec.status === 'closed' || prev.lines.length > 0);
  const rec = monthRecord(data, mk);
  const flags = flagsFor(data, mk);
  const confirmed = flags.filter((f) => f.resolved && f.resolution && 'note' in f.resolution && f.resolution.note);
  const open = flags.filter((f) => !f.resolved);
  const vendors = Object.entries(comp.purchases.byVendor)
    .filter(([, c]) => c !== 0)
    .sort((a, b) => b[1] - a[1]);
  const topVendors = vendors.slice(0, 8);
  const otherVendors = vendors.slice(8).reduce((t, [, c]) => t + c, 0);
  const salesPct = (cents: number, base: number | null) => fmtPct(pctOf(cents, base));
  const me = getAuth().staff?.name ?? '';
  const now = new Date();

  return (
    <>
      <div className="print-toolbar no-print">
        <button className="btn" onClick={() => go('/reports')}>
          Back
        </button>
        <select className="input" style={{ width: 'auto' }} value={mk} onChange={(e) => go(`/reports/summary/${e.target.value}`, { replace: true })} aria-label="Month">
          {monthOptions(data, mk).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <button className="btn primary" onClick={() => window.print()}>
          <Printer size={17} /> Print / Save as PDF
        </button>
      </div>
      <article className="print-page">
        {data.hasSample ? (
          <div style={{ border: '2px solid #000', padding: '6px 10px', marginBottom: 10, fontWeight: 700, textAlign: 'center' }}>SAMPLE DATA — PLACEHOLDER NUMBERS, NOT B’S REAL RESULTS</div>
        ) : null}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12 }}>
          <div className="print-brand">
            <img src={LOGO_SRC} alt={LOGO_ALT} width={52} height={52} />
            <div>
              <h1>
                {data.location.name} — {fmtMonth(mk)}
              </h1>
              <div>Month-end inventory &amp; food cost summary</div>
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <b>{comp.closed ? 'CLOSED' : 'OPEN — NOT FINAL'}</b>
            <div>{comp.closed && rec.closedAt ? `Closed ${new Date(rec.closedAt).toLocaleDateString()} by ${data.staffName(rec.closedBy)}` : `Count date ${fmtDate(rec.countDate ?? null, { year: true })}`}</div>
          </div>
        </div>

        <div className="kpis">
          <div className="kpi">
            Food cost
            <b>{fmtPct(comp.pct.food)}</b>
            <small>{hasPrev ? pctChange(comp.pct.food, prev.pct.food) : 'Food COGS ÷ food sales'}</small>
          </div>
          <div className="kpi">
            Paper cost
            <b>{fmtPct(comp.pct.paper)}</b>
            <small>{hasPrev ? pctChange(comp.pct.paper, prev.pct.paper) : 'Paper COGS ÷ total sales'}</small>
          </div>
          <div className="kpi">
            Prime cost
            <b>{fmtPct(comp.pct.prime)}</b>
            <small>{comp.labor == null ? 'Labor not entered' : hasPrev ? pctChange(comp.pct.prime, prev.pct.prime) : '(COGS + labor) ÷ total sales'}</small>
          </div>
          <div className="kpi">
            Ending inventory
            <b>{fmtMoney(comp.ending.total, { whole: true })}</b>
            <small>{hasPrev ? `${fmtMoney(prev.ending.total, { whole: true })} last month` : `${comp.lines.length} items counted`}</small>
          </div>
        </div>

        <h2>Cost of goods sold</h2>
        <table>
          <thead>
            <tr>
              <th>Category</th>
              <th className="r">Beginning</th>
              <th className="r">+ Purchases</th>
              <th className="r">− Ending</th>
              <th className="r">= COGS</th>
              <th className="r">% of sales</th>
            </tr>
          </thead>
          <tbody>
            {CATEGORIES.map((c) => (
              <tr key={c}>
                <td>{CATEGORY_LABEL[c]}</td>
                <td className="r">{fmtMoney(comp.beginning.byCategory[c])}</td>
                <td className="r">{fmtMoney(comp.purchases.byCategory[c])}</td>
                <td className="r">{fmtMoney(comp.ending.byCategory[c])}</td>
                <td className="r">{fmtMoney(comp.cogs.byCategory[c])}</td>
                <td className="r">
                  {c === 'food' ? fmtPct(comp.pct.food) : c === 'paper' ? fmtPct(comp.pct.paper) : c === 'beverage' ? fmtPct(comp.pct.beverage) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td>
              <td className="r">{fmtMoney(comp.beginning.total)}</td>
              <td className="r">{fmtMoney(comp.purchases.total)}</td>
              <td className="r">{fmtMoney(comp.ending.total)}</td>
              <td className="r">{fmtMoney(CATEGORIES.reduce((t, c) => t + comp.cogs.byCategory[c], 0))}</td>
              <td className="r">{salesPct(CATEGORIES.reduce((t, c) => t + comp.cogs.byCategory[c], 0), comp.sales.total)}</td>
            </tr>
          </tfoot>
        </table>
        <p style={{ margin: '4px 0 0', color: '#333' }}>
          Food % uses food sales; paper % uses total sales; beverage % uses beverage sales. Cleaning is counted but kept out of food and prime cost.
          {comp.purchases.notCogs ? ` Tax, deposits and non-inventory items (${fmtMoney(comp.purchases.notCogs)}) are left out of COGS.` : ''}
          {comp.beginning.source === 'none' ? ' No beginning inventory was entered, so COGS is understated.' : ''}
          {comp.beginning.source === 'previous-month-open' ? ` ${fmtMonth(prevMk)} isn’t closed yet, so the beginning inventory may still change.` : ''}
        </p>

        <div className="cols">
          <div>
            <h2>Sales &amp; labor (from Toast)</h2>
            <table>
              <tbody>
                <tr>
                  <td>Food sales</td>
                  <td className="r">{fmtMoney(comp.sales.food)}</td>
                </tr>
                <tr>
                  <td>Beverage sales</td>
                  <td className="r">{fmtMoney(comp.sales.beverage)}</td>
                </tr>
                <tr className="total">
                  <td>Total sales</td>
                  <td className="r">{fmtMoney(comp.sales.total)}</td>
                </tr>
                <tr>
                  <td>Labor</td>
                  <td className="r">{fmtMoney(comp.labor)}</td>
                </tr>
                <tr>
                  <td>Prime cost (food + bev + paper COGS + labor)</td>
                  <td className="r">{comp.labor == null ? '—' : fmtMoney(comp.cogs.primeCogs + comp.labor)}</td>
                </tr>
              </tbody>
            </table>

            <h2>Ending inventory by area</h2>
            <table>
              <tbody>
                {data.areas.map((a) => (
                  <tr key={a.id}>
                    <td>{a.name}</td>
                    <td className="r">{fmtMoney(comp.ending.byArea[a.id] ?? 0)}</td>
                  </tr>
                ))}
                <tr className="total">
                  <td>Total</td>
                  <td className="r">{fmtMoney(comp.ending.total)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div>
            <h2>Purchases by vendor</h2>
            <table>
              <tbody>
                {topVendors.map(([id, c]) => (
                  <tr key={id}>
                    <td>{data.ds.vendors.get(id)?.name ?? 'Unknown vendor'}</td>
                    <td className="r">{fmtMoney(c)}</td>
                  </tr>
                ))}
                {otherVendors ? (
                  <tr>
                    <td>{vendors.length - 8} other vendors</td>
                    <td className="r">{fmtMoney(otherVendors)}</td>
                  </tr>
                ) : null}
                <tr className="total">
                  <td>Total ({pluralize(comp.purchases.invoiceIds.length, 'invoice')})</td>
                  <td className="r">{fmtMoney(vendors.reduce((t, [, c]) => t + c, 0))}</td>
                </tr>
              </tbody>
            </table>
            {comp.drafts.length ? <p style={{ margin: '4px 0 0' }}>{pluralize(comp.drafts.length, 'invoice')} still in Draft — not included.</p> : null}

            <h2>Review notes</h2>
            {open.length ? <p style={{ margin: '0 0 4px' }}>{pluralize(open.length, 'review item')} {comp.closed ? 'came up after the month was closed' : 'still open'}.</p> : null}
            {confirmed.length ? (
              <ul style={{ margin: 0, paddingLeft: 16 }}>
                {confirmed.slice(0, 6).map((f) => (
                  <li key={f.id}>
                    {f.title}: <i>{(f.resolution as { note: string }).note}</i>
                  </li>
                ))}
                {confirmed.length > 6 ? <li>…and {confirmed.length - 6} more (see the Review screen)</li> : null}
              </ul>
            ) : (
              <p style={{ margin: 0 }}>{open.length ? '' : 'No unusual counts or invoices needed a note.'}</p>
            )}
          </div>
        </div>

        <p style={{ marginTop: 18, fontSize: 10, color: '#444', borderTop: '0.5px solid #999', paddingTop: 6 }}>
          COGS = beginning inventory + purchases (Entered and Checked invoices by delivery date) − ending inventory. Printed {now.toLocaleDateString()} {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          {me ? ` by ${me}` : ''} from inventory.bsbagelskitchen.com.
        </p>
      </article>
    </>
  );
}
