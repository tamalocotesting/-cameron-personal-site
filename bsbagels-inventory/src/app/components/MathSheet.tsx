// "Show the math": tap any total to see the formula, the exact numbers, and
// the invoices or items that add up to it.

import { createContext, useContext, useState, type ReactNode } from 'react';
import type { Figure } from '../../shared/compute';
import { fmtMoney, fmtPct } from '../../shared/money';
import { go } from '../lib/router';
import { Sheet } from './ui';

const Ctx = createContext<(f: Figure | null | undefined) => void>(() => {});

export const useShowMath = () => useContext(Ctx);

export const fmtFigure = (v: number | null | undefined, kind: Figure['kind']) => (kind === 'pct' ? fmtPct(v) : v == null ? '—' : fmtMoney(v));

export function MathProvider({ children }: { children: ReactNode }) {
  const [fig, setFig] = useState<Figure | null>(null);
  return (
    <Ctx.Provider value={(f) => setFig(f ?? null)}>
      {children}
      <Sheet open={!!fig} title={fig?.label} onClose={() => setFig(null)} full={!!fig?.rows?.length}>
        {fig ? <MathBody fig={fig} close={() => setFig(null)} /> : null}
      </Sheet>
    </Ctx.Provider>
  );
}

function MathBody({ fig, close }: { fig: Figure; close: () => void }) {
  const [limit, setLimit] = useState(60);
  return (
    <>
      <div style={{ fontSize: 34, fontWeight: 700, textAlign: 'center', margin: '4px 0 4px' }} className="num">
        {fmtFigure(fig.value, fig.kind)}
      </div>
      <p className="math-formula center">{fig.formula}</p>
      <div className="math-parts">
        {fig.parts.map((p, i) => (
          <div key={i} className={`math-part ${p.op === '=' ? 'result' : ''}`}>
            <span className="op">{p.op && p.op !== '=' ? p.op : ''}</span>
            <span className="lbl">
              {p.label}
              {p.sub ? <span className="row-sub" style={{ display: 'block' }}>{p.sub}</span> : null}
            </span>
            <span className="val">{fmtFigure(p.value, p.kind)}</span>
          </div>
        ))}
      </div>
      {fig.note ? <p className="small muted">{fig.note}</p> : null}
      {fig.rows?.length ? (
        <>
          <div className="group-title" style={{ padding: '0 4px 6px' }}>
            <span>
              {fig.rowsTitle ?? 'Made up of'} ({fig.rows.length})
            </span>
          </div>
          <div className="card">
            {fig.rows.slice(0, limit).map((r, i) => {
              const link = r.link;
              const content = (
                <>
                  <span className="row-main">
                    <span className="row-title" style={{ display: 'block', fontSize: 16 }}>
                      {r.label}
                    </span>
                    {r.sub ? <span className="row-sub" style={{ display: 'block' }}>{r.sub}</span> : null}
                  </span>
                  <span className="row-value strong">{fmtMoney(r.valueCents)}</span>
                </>
              );
              return link ? (
                <button
                  key={i}
                  className="row"
                  onClick={() => {
                    close();
                    go(link.kind === 'invoice' ? `/invoices/${encodeURIComponent(link.id)}` : `/catalog/${encodeURIComponent(link.id)}`);
                  }}
                >
                  {content}
                </button>
              ) : (
                <div key={i} className="row">
                  {content}
                </div>
              );
            })}
          </div>
          {fig.rows.length > limit ? (
            <button className="btn block plain" style={{ marginTop: 8 }} onClick={() => setLimit((l) => l + 200)}>
              Show more
            </button>
          ) : null}
        </>
      ) : null}
    </>
  );
}

/** A number that opens its math when tapped. */
export function MathValue({ fig, className = '' }: { fig: Figure | undefined; className?: string }) {
  const show = useShowMath();
  if (!fig) return <span>—</span>;
  return (
    <button type="button" className={`btn plain small num ${className}`} style={{ padding: '0 4px', color: 'inherit', fontWeight: 600, textDecoration: 'underline dotted', textUnderlineOffset: 4 }} onClick={() => show(fig)} aria-label={`${fig.label}: ${fmtFigure(fig.value, fig.kind)}. Show the math`}>
      {fmtFigure(fig.value, fig.kind)}
    </button>
  );
}
