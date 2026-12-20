// Screen addresses live after the # (e.g. #/count/walk-in), so the Back
// button and bookmarks work, and the server only ever serves one page.

import { useSyncExternalStore } from 'react';

function current(): string {
  const h = window.location.hash.replace(/^#/, '');
  return h.startsWith('/') ? h : '/';
}

function subscribe(fn: () => void) {
  window.addEventListener('hashchange', fn);
  return () => window.removeEventListener('hashchange', fn);
}

export function useRoute(): { path: string; parts: string[]; query: URLSearchParams } {
  const full = useSyncExternalStore(subscribe, current);
  const [path, qs] = full.split('?');
  return { path, parts: path.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(qs ?? '') };
}

export function go(path: string, opts: { replace?: boolean } = {}) {
  const url = `#${path}`;
  if (opts.replace) window.location.replace(url);
  else window.location.hash = path;
}

let depth = 0;
window.addEventListener('hashchange', () => {
  depth++;
});

/** Back if we navigated inside the app, otherwise to a sensible parent screen. */
export function back(fallback: string) {
  if (depth > 0 && window.history.length > 1) {
    depth -= 2;
    window.history.back();
  } else go(fallback, { replace: true });
}
