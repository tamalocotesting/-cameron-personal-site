// Storage areas as a grid of cards: name, how many are counted, and a status in words.
// Status is always a word (with a check when done), never color alone.

import { CheckCircle2, Users } from 'lucide-react';
import type { AreaProgress } from '../lib/logic';

export interface AreaTileInfo {
  progress: AreaProgress;
  /** Someone else counted here in the last half hour. */
  who?: { name: string; when: string } | null;
  /** Link target; leave out for a view-only tile (owners). */
  href?: string;
}

function status(p: AreaProgress) {
  if (p.done) return { word: 'Done', done: true };
  if (!p.total) return { word: 'No items', done: false };
  if (!p.counted) return { word: 'Not started', done: false };
  if (p.counted >= p.total) return { word: 'All counted', done: false };
  return { word: 'In progress', done: false };
}

export function AreaTiles({ tiles }: { tiles: AreaTileInfo[] }) {
  return (
    <div className="area-tiles">
      {tiles.map(({ progress: p, who, href }) => {
        const st = status(p);
        const share = p.total ? Math.min(1, p.counted / p.total) : 0;
        const body = (
          <>
            <span className="t-name">{p.area.name}</span>
            <span className="t-count">
              <b>{p.counted}</b> / {p.total}
              <span className="sr-only"> counted</span>
            </span>
            <span className="t-bar" aria-hidden="true">
              <i style={{ width: `${share * 100}%` }} />
            </span>
            <span className={`t-status ${st.done ? 'done' : ''}`}>
              {st.done ? <CheckCircle2 size={16} aria-hidden="true" /> : null}
              {st.word}
            </span>
            {who ? (
              <span className="t-who">
                <Users size={14} aria-hidden="true" /> {who.name} · {who.when}
              </span>
            ) : null}
          </>
        );
        const cls = `area-tile ${st.done ? 'done' : ''}`;
        return href ? (
          <a key={p.area.id} className={cls} href={href}>
            {body}
          </a>
        ) : (
          <div key={p.area.id} className={cls}>
            {body}
          </div>
        );
      })}
    </div>
  );
}
