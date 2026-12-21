// Building blocks shared by every screen.

import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Info, Search as SearchIcon, X, XCircle } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { fmtMoney, parseMoney } from '../../shared/money';
import { back } from '../lib/router';
import { LOGO_ALT, LOGO_SRC } from '../brand';

export function TopBar({ title, backTo, backLabel = 'Back', left, right }: { title?: ReactNode; backTo?: string; backLabel?: string; left?: ReactNode; right?: ReactNode }) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return (
    <header className={`topbar no-print ${scrolled ? 'scrolled' : ''}`}>
      <div className="topbar-row">
        <div className="topbar-side">
          {backTo ? (
            <button className="btn plain" style={{ paddingLeft: 2 }} onClick={() => back(backTo)}>
              <ChevronLeft size={24} style={{ marginRight: -4 }} />
              {backLabel}
            </button>
          ) : (
            left ?? (
              <a className="topbar-logo hide-desktop" href="#/" aria-label="Home">
                <img src={LOGO_SRC} alt={LOGO_ALT} width={42} height={42} />
              </a>
            )
          )}
        </div>
        <div className="topbar-title">{scrolled ? title : ''}</div>
        <div className="topbar-side right">{right}</div>
      </div>
    </header>
  );
}

export function PageTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <>
      <h1 className="large-title">{children}</h1>
      {sub ? <p className="subtitle">{sub}</p> : null}
    </>
  );
}

export function Group({ title, action, foot, children, className = '' }: { title?: ReactNode; action?: ReactNode; foot?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`group ${className}`}>
      {title || action ? (
        <div className="group-title">
          <span>{title}</span>
          {action ? <span className="action">{action}</span> : null}
        </div>
      ) : null}
      <div className="card">{children}</div>
      {foot ? <div className="group-foot">{foot}</div> : null}
    </section>
  );
}

export function Row({
  title,
  sub,
  value,
  strongValue,
  onClick,
  href,
  icon,
  iconColor,
  chevron,
  right,
  className = '',
  ariaLabel,
}: {
  title: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  strongValue?: boolean;
  onClick?: () => void;
  href?: string;
  icon?: ReactNode;
  iconColor?: string;
  chevron?: boolean;
  right?: ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  const inner = (
    <>
      {icon ? (
        <span className="row-icon" style={iconColor ? { color: iconColor } : undefined}>
          {icon}
        </span>
      ) : null}
      <span className="row-main">
        <span className="row-title" style={{ display: 'block' }}>
          {title}
        </span>
        {sub ? <span className="row-sub" style={{ display: 'block' }}>{sub}</span> : null}
      </span>
      {value != null ? <span className={`row-value ${strongValue ? 'strong' : ''} ${looksNumeric(value) ? 'num' : ''}`}>{value}</span> : null}
      {right}
      {chevron ?? (onClick || href) ? <ChevronRight size={18} className="chev" /> : null}
    </>
  );
  if (href)
    return (
      <a className={`row ${className}`} href={`#${href}`} aria-label={ariaLabel}>
        {inner}
      </a>
    );
  if (onClick)
    return (
      <button type="button" className={`row ${className}`} onClick={onClick} aria-label={ariaLabel}>
        {inner}
      </button>
    );
  return <div className={`row ${className}`}>{inner}</div>;
}

/** Money, counts and percents read best in the number font. */
function looksNumeric(v: ReactNode): boolean {
  return (typeof v === 'number' || typeof v === 'string') && /^[\s$−+\-–]*[\d.,]+\s*(%|×)?$/.test(String(v));
}

export function Badge({ children, tone, title }: { children: ReactNode; tone?: 'green' | 'red' | 'orange' | 'blue' | 'accent' | 'sample' | 'done'; title?: string }) {
  return (
    <span className={`badge ${tone ?? ''}`} title={title}>
      {children}
    </span>
  );
}

export const SampleBadge = () => (
  <Badge tone="sample" title="Sample data — not real">
    Sample
  </Badge>
);

export function Banner({ tone = 'blue', children, icon }: { tone?: 'orange' | 'red' | 'blue' | 'green'; children: ReactNode; icon?: ReactNode }) {
  const Icon = tone === 'red' ? XCircle : tone === 'orange' ? AlertTriangle : tone === 'green' ? CheckCircle2 : Info;
  return (
    <div className={`banner ${tone}`} role={tone === 'red' ? 'alert' : undefined}>
      <span className="banner-icon">{icon ?? <Icon size={20} />}</span>
      <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
    </div>
  );
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <h3>{title}</h3>
      {children}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label?: string }) {
  return (
    <div className="segmented" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={o.value === value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <span className="switch">
      <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </span>
  );
}

export function ToggleRow({ title, sub, checked, onChange, disabled }: { title: ReactNode; sub?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <Row title={title} sub={sub} right={<Switch checked={checked} onChange={onChange} label={typeof title === 'string' ? title : 'Toggle'} disabled={disabled} />} />;
}

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
  inputMode,
  hint,
  stack,
  autoFocus,
  disabled,
  maxLength,
  onBlur,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  inputMode?: 'text' | 'numeric' | 'decimal' | 'email' | 'tel' | 'search';
  hint?: ReactNode;
  stack?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  maxLength?: number;
  onBlur?: () => void;
  error?: boolean;
}) {
  const id = useRef(`f${Math.random().toString(36).slice(2, 9)}`).current;
  return (
    <div className={`field ${stack ? 'stack' : ''} ${error ? 'error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type={type}
        value={value}
        placeholder={placeholder}
        inputMode={inputMode}
        autoFocus={autoFocus}
        disabled={disabled}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
      />
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function TextAreaField({ label, value, onChange, placeholder, rows = 3 }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; rows?: number }) {
  const id = useRef(`f${Math.random().toString(36).slice(2, 9)}`).current;
  return (
    <div className="field stack">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} value={value} rows={rows} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function SelectField<T extends string>({ label, value, onChange, options, disabled }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; disabled?: boolean }) {
  const id = useRef(`f${Math.random().toString(36).slice(2, 9)}`).current;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronRight size={16} className="chev" style={{ transform: 'rotate(90deg)' }} />
    </div>
  );
}

/** Dollar amount field: type "12.5" or "$1,234.56"; stored as cents. */
export function MoneyField({ label, cents, onChange, placeholder = '$0.00', hint, allowEmpty, stack, autoFocus }: { label: string; cents: number | null | undefined; onChange: (c: number | null) => void; placeholder?: string; hint?: ReactNode; allowEmpty?: boolean; stack?: boolean; autoFocus?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (cents == null ? '' : fmtMoney(cents));
  const id = useRef(`f${Math.random().toString(36).slice(2, 9)}`).current;
  return (
    <div className={`field ${stack ? 'stack' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        inputMode="decimal"
        value={shown}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onFocus={() => setText(cents == null ? '' : (cents / 100).toFixed(2))}
        onChange={(e) => {
          setText(e.target.value);
          const c = parseMoney(e.target.value);
          if (c != null) onChange(c);
          else if (!e.target.value.trim() && allowEmpty) onChange(null);
        }}
        onBlur={() => {
          const c = parseMoney(text ?? '');
          if (c == null && !allowEmpty && (text ?? '').trim() === '') onChange(0);
          setText(null);
        }}
        autoComplete="off"
      />
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function NumberField({ label, value, onChange, hint, placeholder, decimals = true }: { label: string; value: number | null | undefined; onChange: (v: number | null) => void; hint?: ReactNode; placeholder?: string; decimals?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value == null ? '' : String(value));
  const id = useRef(`f${Math.random().toString(36).slice(2, 9)}`).current;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        inputMode={decimals ? 'decimal' : 'numeric'}
        value={shown}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          const t = e.target.value.replace(/,/g, '').trim();
          if (!t) onChange(null);
          else if (Number.isFinite(Number(t))) onChange(Number(t));
        }}
        onBlur={() => setText(null)}
        autoComplete="off"
      />
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function Search({ value, onChange, placeholder = 'Search' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="search">
      <SearchIcon size={18} />
      <input type="search" value={value} placeholder={placeholder} aria-label={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function Sheet({ open, title, onClose, left, right, children, full, closeLabel = 'Done' }: { open: boolean; title?: ReactNode; onClose: () => void; left?: ReactNode; right?: ReactNode; children: ReactNode; full?: boolean; closeLabel?: string }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`sheet ${full ? 'full' : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        <div className="sheet-head">
          <div className="side">{left ?? null}</div>
          <div className="title">{title}</div>
          <div className="side right">
            {right ?? (
              <button className="btn plain" onClick={onClose}>
                {closeLabel}
              </button>
            )}
          </div>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function CloseButton({ onClick, label = 'Close' }: { onClick: () => void; label?: string }) {
  return (
    <button className="icon-btn" onClick={onClick} aria-label={label}>
      <X size={22} />
    </button>
  );
}

export function Ring({ value, size = 40, stroke = 5 }: { value: number; size?: number; stroke?: number }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  const done = v >= 1;
  return (
    <svg className="ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill={done ? 'var(--honey)' : 'none'} stroke={done ? 'var(--honey)' : 'var(--bg-fill-2)'} strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={done ? 'var(--honey)' : 'var(--accent)'}
        strokeWidth={stroke}
        strokeDasharray={`${c * v} ${c}`}
        strokeLinecap="round"
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      {done ? <path d={`M${size * 0.32} ${size * 0.52} l${size * 0.12} ${size * 0.12} l${size * 0.24} -${size * 0.26}`} fill="none" stroke="var(--charcoal)" strokeWidth={stroke * 0.7} strokeLinecap="round" strokeLinejoin="round" /> : null}
    </svg>
  );
}

export function Progress({ value }: { value: number }) {
  return (
    <div className={`progress ${value >= 1 ? 'done' : ''}`} role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      <div style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
    </div>
  );
}

export function Stat({ label, value, sub, onClick, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; onClick?: () => void; tone?: 'red' | 'green' | 'orange' }) {
  return (
    <button type="button" className="stat" onClick={onClick} disabled={!onClick} style={!onClick ? { cursor: 'default' } : undefined}>
      <span className="stat-label">{label}</span>
      <span className={`stat-value ${tone ?? ''}`}>{value}</span>
      {sub ? <span className="stat-sub">{sub}</span> : null}
    </button>
  );
}

// ---------- confirm / prompt dialogs ----------

interface AskOptions {
  title: string;
  message?: ReactNode;
  confirm?: string;
  cancel?: string;
  danger?: boolean;
  input?: { label: string; placeholder?: string; required?: boolean; initial?: string; multiline?: boolean };
  choices?: { value: string; label: string; danger?: boolean }[];
}
type AskResult = { ok: boolean; text: string; choice?: string };
let askHost: ((o: AskOptions, resolve: (r: AskResult) => void) => void) | null = null;

/** A calm iOS-style confirmation. Resolves to {ok, text}. */
export function ask(o: AskOptions): Promise<AskResult> {
  return new Promise((resolve) => {
    if (askHost) askHost(o, resolve);
    else resolve({ ok: window.confirm(o.title), text: '' });
  });
}

export function AskHost() {
  const [state, setState] = useState<{ o: AskOptions; resolve: (r: AskResult) => void } | null>(null);
  const [text, setText] = useState('');
  useEffect(() => {
    askHost = (o, resolve) => {
      setText(o.input?.initial ?? '');
      setState({ o, resolve });
    };
    return () => {
      askHost = null;
    };
  }, []);
  if (!state) return null;
  const { o, resolve } = state;
  const done = (r: AskResult) => {
    setState(null);
    resolve(r);
  };
  const canGo = !o.input?.required || text.trim().length > 0;
  return (
    <Sheet open title={o.title} onClose={() => done({ ok: false, text })} right={<span />} left={<span />}>
      {o.message ? <div style={{ marginBottom: 16 }}>{o.message}</div> : null}
      {o.input ? (
        <div style={{ marginBottom: 16 }}>
          <label className="small muted" htmlFor="ask-input" style={{ display: 'block', marginBottom: 6 }}>
            {o.input.label}
          </label>
          {o.input.multiline ? (
            <textarea id="ask-input" className="input" autoFocus value={text} placeholder={o.input.placeholder} onChange={(e) => setText(e.target.value)} />
          ) : (
            <input id="ask-input" className="input" autoFocus value={text} placeholder={o.input.placeholder} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && canGo && done({ ok: true, text })} />
          )}
        </div>
      ) : null}
      <div style={{ display: 'grid', gap: 10 }}>
        {o.choices ? (
          o.choices.map((c) => (
            <button key={c.value} className={`btn block ${c.danger ? 'danger' : ''}`} onClick={() => done({ ok: true, text, choice: c.value })}>
              {c.label}
            </button>
          ))
        ) : (
          <button className={`btn block ${o.danger ? 'danger' : 'primary'}`} disabled={!canGo} onClick={() => done({ ok: true, text })}>
            {o.confirm ?? 'OK'}
          </button>
        )}
        <button className="btn block plain" onClick={() => done({ ok: false, text })}>
          {o.cancel ?? 'Cancel'}
        </button>
      </div>
    </Sheet>
  );
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
