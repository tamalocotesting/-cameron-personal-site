// Big keypads: easy to hit with a thumb, with wet hands or gloves.

import { Delete } from 'lucide-react';
import { useEffect } from 'react';

export function Keypad({ onKey, decimal = true, goLabel, onGo }: { onKey: (k: string) => void; decimal?: boolean; goLabel?: string; onGo?: () => void }) {
  // A hardware keyboard works too (handy on a laptop)
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (/^[0-9]$/.test(e.key)) onKey(e.key);
      else if ((e.key === '.' || e.key === ',') && decimal) onKey('.');
      else if (e.key === 'Backspace') onKey('back');
      else if (e.key === 'Enter' && onGo) {
        e.preventDefault();
        onGo();
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onKey, onGo, decimal]);
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  return (
    <div className="keypad">
      {keys.map((k) => (
        <button key={k} type="button" className="key" onClick={() => onKey(k)}>
          {k}
        </button>
      ))}
      {decimal ? (
        <button type="button" className="key fn" onClick={() => onKey('.')} aria-label="Decimal point">
          .
        </button>
      ) : (
        <span />
      )}
      <button type="button" className="key" onClick={() => onKey('0')}>
        0
      </button>
      <button type="button" className="key fn" onClick={() => onKey('back')} aria-label="Delete">
        <Delete size={26} />
      </button>
      {goLabel && onGo ? (
        <button type="button" className="key go" style={{ gridColumn: '1 / -1' }} onClick={onGo}>
          {goLabel}
        </button>
      ) : null}
    </div>
  );
}

/** Apply a keypad press to a number being typed. */
export function typeKey(current: string, k: string, maxLen = 9): string {
  if (k === 'back') return current.slice(0, -1);
  if (k === 'clear') return '';
  if (k === '.') {
    if (current.includes('.')) return current;
    return current === '' ? '0.' : `${current}.`;
  }
  if (current.replace('.', '').length >= maxLen) return current;
  if (current === '0') return k;
  const dec = current.split('.')[1];
  if (dec != null && dec.length >= 3) return current;
  return current + k;
}

export function PinDots({ length, shake }: { length: number; shake?: boolean }) {
  return (
    <div className={`pin-dots ${shake ? 'shake' : ''}`} aria-label={`${length} of 4 digits entered`}>
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className={i < length ? 'on' : ''} />
      ))}
    </div>
  );
}
