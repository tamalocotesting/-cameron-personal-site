// Writes dist/sw.js after each build: a tiny service worker that keeps the
// app's own files on the phone so it opens and works with no signal.
// Data requests (/api/...) always go to the network; the app handles offline itself.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

// Files in public/ that every screen uses (bundled files are listed automatically).
// Keep this in step with public/fonts/ and public/brand/: a missing file stops the offline copy installing.
const PUBLIC_FILES = [
  '/favicon-32.png',
  '/brand/logo.jpg',
  '/fonts/archivo-latin-var.woff2',
  '/fonts/dm-sans-latin-var.woff2',
  '/fonts/ibm-plex-mono-latin-400.woff2',
  '/fonts/ibm-plex-mono-latin-500.woff2',
  '/fonts/ibm-plex-mono-latin-600.woff2',
];

export function serviceWorker(): Plugin {
  return {
    name: 'bsbagels-service-worker',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'sw.js');
      const precache = [
        '/',
        ...files.map((f) => `/${f}`),
        '/manifest.webmanifest',
        '/icon-192.png',
        '/apple-touch-icon.png',
        ...PUBLIC_FILES,
      ];
      // New version whenever a bundled file name or a public brand file's contents change
      const hash = createHash('sha256').update([...files].sort().join('|'));
      for (const f of PUBLIC_FILES) hash.update(readFileSync(resolve('public', f.slice(1))));
      const version = hash.digest('hex').slice(0, 12);
      const source = `// Generated at build time. Version ${version}.
const CACHE = 'bsb-${version}';
const PRECACHE = ${JSON.stringify([...new Set(precache)])};

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    // Plain pages like /staff-guide.html aren't the app: never save them as the app's offline copy.
    if (/\.[a-z0-9]+$/i.test(url.pathname) && url.pathname !== '/index.html') return;
    // Fresh app when online (with a short wait), the saved copy when not.
    event.respondWith(
      Promise.race([
        fetch(req).then((res) => {
          if (res.ok) caches.open(CACHE).then((c) => c.put('/', res.clone()));
          return res;
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('slow')), 3500)),
      ]).catch(() => caches.match('/').then((r) => r || fetch(req))),
    );
    return;
  }
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && url.pathname.startsWith('/assets/')) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
`;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}
