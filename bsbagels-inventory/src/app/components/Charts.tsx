// Small, calm charts: one series each (so no legend needed), one axis, thin
// marks, recessive grid, a hover/focus readout, and the numbers also in a table.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

export interface Point {
  label: string; // short x label, e.g. "Nov"
  full: string; // tooltip label, e.g. "November 2026"
  value: number | null;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(320);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(220, Math.floor(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return { ref, w };
}

function niceStep(range: number, target: number) {
  const raw = range / Math.max(1, target);
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}

function ticks(min: number, max: number, count = 3) {
  const step = niceStep(max - min || Math.abs(max) || 1, count);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

const H = 170;
const PAD = { l: 46, r: 12, t: 12, b: 24 };

export function TrendChart({
  title,
  points,
  format,
  axisFormat,
  kind,
  zeroBased,
  note,
}: {
  title: string;
  points: Point[];
  format: (v: number) => string;
  axisFormat: (v: number) => string;
  kind: 'line' | 'columns';
  zeroBased?: boolean;
  note?: string;
}) {
  const { ref, w } = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const vals = points.map((p) => p.value).filter((v): v is number => v != null);
  const last = [...points].reverse().find((p) => p.value != null);
  if (!vals.length) {
    return (
      <div className="card chart-wrap">
        <div className="chart-head">
          <span className="chart-title">{title}</span>
        </div>
        <p className="small muted">{note ?? 'Not enough closed months yet.'}</p>
      </div>
    );
  }
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (kind === 'columns' || zeroBased) lo = Math.min(0, lo);
  else {
    const pad = (hi - lo || Math.abs(hi) * 0.1 || 1) * 0.25;
    lo -= pad;
    hi += pad;
  }
  const t = ticks(lo, hi, 3);
  const y0 = t[0];
  const y1 = t[t.length - 1];
  const plotW = w - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;
  const band = plotW / points.length;
  const x = (i: number) => PAD.l + band * i + band / 2;
  const y = (v: number) => PAD.t + plotH - ((v - y0) / (y1 - y0 || 1)) * plotH;
  const barW = Math.min(24, band * 0.6);
  const labelEvery = Math.ceil(points.length / Math.max(1, Math.floor(plotW / 44)));

  const onMove = (clientX: number) => {
    const rect = ref.current!.getBoundingClientRect();
    const px = clientX - rect.left - 14; // chart-wrap padding
    const i = Math.max(0, Math.min(points.length - 1, Math.floor((px - PAD.l) / band)));
    setActive(i);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') setActive((a) => Math.min(points.length - 1, (a ?? -1) + 1));
    else if (e.key === 'ArrowLeft') setActive((a) => Math.max(0, (a ?? points.length) - 1));
    else if (e.key === 'Escape') setActive(null);
    else return;
    e.preventDefault();
  };

  const linePts = points.map((p, i) => (p.value == null ? null : `${x(i)},${y(p.value)}`));
  const segments: string[] = [];
  let cur: string[] = [];
  for (const p of linePts) {
    if (p) cur.push(p);
    else if (cur.length) {
      segments.push(cur.join(' '));
      cur = [];
    }
  }
  if (cur.length) segments.push(cur.join(' '));
  const a = active != null ? points[active] : null;
  const lastIdx = points.lastIndexOf(last!);

  return (
    <div
      className="card chart-wrap"
      ref={ref}
      tabIndex={0}
      role="img"
      aria-label={`${title}. Latest ${last!.full}: ${format(last!.value!)}. Use left and right arrows to read each month.`}
      onPointerMove={(e) => onMove(e.clientX)}
      onPointerDown={(e) => onMove(e.clientX)}
      onPointerLeave={() => setActive(null)}
      onKeyDown={onKey}
      onBlur={() => setActive(null)}
    >
      <div className="chart-head">
        <span className="chart-title">{title}</span>
        <span className="chart-now">{format(last!.value!)}</span>
      </div>
      <svg className="chart" width={w - 28} height={H} viewBox={`0 0 ${w - 28} ${H}`} aria-hidden="true">
        {t.map((v) => (
          <g key={v}>
            <line className={v === y0 ? 'baseline' : 'grid'} x1={PAD.l} x2={w - 28 - PAD.r + 14} y1={y(v)} y2={y(v)} />
            <text x={PAD.l - 8} y={y(v) + 4} textAnchor="end" className="num">
              {axisFormat(v)}
            </text>
          </g>
        ))}
        {points.map((p, i) =>
          i % labelEvery === 0 || i === points.length - 1 ? (
            <text key={p.full} x={x(i)} y={H - 6} textAnchor="middle">
              {p.label}
            </text>
          ) : null,
        )}
        {kind === 'columns'
          ? points.map((p, i) => {
              if (p.value == null) return null;
              const top = y(Math.max(0, p.value));
              const base = y(0);
              const h = Math.max(1, base - top);
              const r = Math.min(4, h);
              const x0 = x(i) - barW / 2;
              return (
                <path
                  key={p.full}
                  d={`M${x0},${base} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + barW - r} Q${x0 + barW},${top} ${x0 + barW},${top + r} V${base} Z`}
                  fill="var(--chart-1)"
                  opacity={active == null || active === i ? 1 : 0.55}
                />
              );
            })
          : null}
        {kind === 'line' ? (
          <>
            {a ? <line x1={x(active!)} x2={x(active!)} y1={PAD.t} y2={PAD.t + plotH} stroke="var(--chart-axis)" strokeWidth={1} /> : null}
            {segments.map((s, i) => (
              <polyline key={i} points={s} fill="none" stroke="var(--chart-1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            ))}
            {points.map((p, i) =>
              p.value != null && (i === lastIdx || i === active) ? <circle key={p.full} cx={x(i)} cy={y(p.value)} r={4.5} fill="var(--chart-1)" stroke="var(--bg-elev)" strokeWidth={2} /> : null,
            )}
          </>
        ) : null}
      </svg>
      {a ? (
        <div className="chart-tip" style={{ left: Math.min(Math.max(x(active!) + 14, 70), w - 70), top: (a.value != null ? y(a.value) : PAD.t) + 34 }}>
          <div className="strong num">{a.value == null ? 'No data' : format(a.value)}</div>
          <div className="muted">{a.full}</div>
        </div>
      ) : null}
      {note ? <div className="tiny muted">{note}</div> : null}
    </div>
  );
}
