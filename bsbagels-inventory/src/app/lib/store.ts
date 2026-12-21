// The phone's own copy of the data, and syncing it with the server.
//
// Every save goes to this phone's storage first (so nothing is lost if the
// signal drops), then into an "outbox" that is sent to the server as soon as
// there's a connection. The server sends back everyone else's changes.

import { openDB, type IDBPDatabase } from 'idb';
import { useSyncExternalStore } from 'react';
import type { AnyRecord, RecordType } from '../../shared/types';
import { api, ApiError, getAuth } from './api';

interface OutboxEntry {
  seq?: number;
  mid: string;
  id: string;
  record: AnyRecord;
  baseVersion: number | null;
  at: string;
  summary: string;
}

interface PendingFile {
  key: string;
  blob: Blob;
  contentType: string;
}

export interface Rejection {
  at: string;
  summary: string;
  reason: string;
}

export interface SyncStatus {
  online: boolean;
  syncing: boolean;
  pending: number;
  pendingFiles: number;
  lastSync: string | null;
  lastError: string | null;
  rejections: Rejection[];
  loaded: boolean;
  firstSyncDone: boolean;
}

let db: IDBPDatabase | null = null;
const records = new Map<string, AnyRecord>();
const shadows = new Map<string, AnyRecord | null>();
let outbox: OutboxEntry[] = [];
const inflight = new Set<number>();
let pendingFileKeys = new Set<string>();
let version = 0;
let status: SyncStatus = {
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  syncing: false,
  pending: 0,
  pendingFiles: 0,
  lastSync: null,
  lastError: null,
  rejections: [],
  loaded: false,
  firstSyncDone: false,
};
const listeners = new Set<() => void>();
const toastListeners = new Set<(msg: string, kind?: 'error' | 'info') => void>();

function emit() {
  version++;
  listeners.forEach((l) => l());
}

function setStatus(p: Partial<SyncStatus>) {
  status = { ...status, ...p, pending: outbox.length, pendingFiles: pendingFileKeys.size };
  emit();
}

export function onToast(fn: (msg: string, kind?: 'error' | 'info') => void) {
  toastListeners.add(fn);
  return () => {
    toastListeners.delete(fn);
  };
}
export function toast(msg: string, kind: 'error' | 'info' = 'info') {
  toastListeners.forEach((l) => l(msg, kind));
}

// ---------- local database ----------

async function openLocal() {
  if (db) return db;
  db = await openDB('bsbagels', 1, {
    upgrade(d) {
      d.createObjectStore('records', { keyPath: 'id' });
      d.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
      d.createObjectStore('shadow', { keyPath: 'id' });
      d.createObjectStore('files', { keyPath: 'key' });
      d.createObjectStore('meta');
    },
  });
  return db;
}

async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await openLocal()).get('meta', key) as Promise<T | undefined>;
}
async function setMeta(key: string, value: unknown) {
  await (await openLocal()).put('meta', value, key);
}

export async function initStore() {
  const d = await openLocal();
  const [recs, ob, sh, fileKeys] = await Promise.all([d.getAll('records'), d.getAll('outbox'), d.getAll('shadow'), d.getAllKeys('files')]);
  records.clear();
  for (const r of recs as AnyRecord[]) records.set(r.id, r);
  outbox = (ob as OutboxEntry[]).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  for (const s of sh as { id: string; record: AnyRecord | null }[]) shadows.set(s.id, s.record);
  pendingFileKeys = new Set(fileKeys as string[]);
  setStatus({ loaded: true, lastSync: (await getMeta<string>('lastSync')) ?? null });
  window.addEventListener('online', () => {
    setStatus({ online: true });
    void sync();
  });
  window.addEventListener('offline', () => setStatus({ online: false }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void sync();
  });
  setInterval(() => {
    if (document.visibilityState === 'visible' && getAuth().sessionToken) void sync();
  }, 30_000);
}

/** Forget everything on this phone (used when data was restored, or the phone is reset). */
export async function wipeLocal(opts: { keepFiles?: boolean } = {}) {
  const d = await openLocal();
  const tx = d.transaction(['records', 'outbox', 'shadow', 'meta', 'files'], 'readwrite');
  await Promise.all([
    tx.objectStore('records').clear(),
    tx.objectStore('outbox').clear(),
    tx.objectStore('shadow').clear(),
    tx.objectStore('meta').clear(),
    opts.keepFiles ? Promise.resolve() : tx.objectStore('files').clear(),
  ]);
  await tx.done;
  records.clear();
  shadows.clear();
  outbox = [];
  if (!opts.keepFiles) pendingFileKeys.clear();
  setStatus({ lastSync: null, firstSyncDone: false });
}

// ---------- reading ----------

export function getRecord<T extends AnyRecord = AnyRecord>(id: string): T | undefined {
  const r = records.get(id);
  return r && !r.deleted ? (r as T) : undefined;
}

export function allRecords(): IterableIterator<AnyRecord> {
  return records.values();
}

export function recordsOfType<T extends AnyRecord>(type: RecordType, includeDeleted = false): T[] {
  const out: T[] = [];
  for (const r of records.values()) if (r.type === type && (includeDeleted || !r.deleted)) out.push(r as T);
  return out;
}

export function storeVersion() {
  return version;
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Re-render when anything in the store changes. Returns a number that changes with the data. */
export function useStoreVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}

export const getSyncStatus = () => status;

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribe, () => status);
}

export const hasAnyPending = () => outbox.length > 0;

export function hasPending(id: string) {
  return outbox.some((e) => e.id === id);
}

// ---------- saving ----------

let syncTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleSync(ms = 400) {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => void sync(), ms);
}

const newMid = () => `${Date.now().toString(36)}_${crypto.getRandomValues(new Uint32Array(2)).join('')}`;

/** Save records on this phone now; they go to the server in the background. */
export async function save(input: AnyRecord | AnyRecord[], summary: string) {
  const list = Array.isArray(input) ? input : [input];
  if (!list.length) return;
  const d = await openLocal();
  const me = getAuth().staff?.id;
  const now = new Date().toISOString();
  const tx = d.transaction(['records', 'outbox', 'shadow'], 'readwrite');
  for (const rec of list) {
    const prev = records.get(rec.id);
    const next = { ...rec, version: prev?.version ?? rec.version, updatedAt: now, updatedBy: me } as AnyRecord;
    records.set(next.id, next);
    void tx.objectStore('records').put(next);
    const hasPendingForId = outbox.some((e) => e.id === rec.id);
    if (!hasPendingForId) {
      shadows.set(rec.id, prev ?? null);
      void tx.objectStore('shadow').put({ id: rec.id, record: prev ?? null });
    }
    // Merge into the last unsent change for this record, so typing doesn't create hundreds of changes
    const last = [...outbox].reverse().find((e) => e.id === rec.id);
    if (last && last.seq != null && !inflight.has(last.seq) && outbox[outbox.length - 1] === last) {
      last.record = next;
      last.summary = summary;
      last.at = now;
      void tx.objectStore('outbox').put(last);
    } else {
      const entry: OutboxEntry = { mid: newMid(), id: rec.id, record: next, baseVersion: prev?.version ?? null, at: now, summary };
      outbox.push(entry);
      const req = tx.objectStore('outbox').add(entry);
      void req.then((seq) => {
        entry.seq = seq as number;
      });
    }
  }
  await tx.done;
  setStatus({});
  scheduleSync();
}

// ---------- photos waiting to upload ----------

export async function queueFile(key: string, blob: Blob, contentType: string) {
  await (await openLocal()).put('files', { key, blob, contentType } satisfies PendingFile);
  pendingFileKeys.add(key);
  setStatus({});
  scheduleSync(100);
}

export async function localFile(key: string): Promise<Blob | null> {
  const f = (await (await openLocal()).get('files', key)) as PendingFile | undefined;
  return f?.blob ?? null;
}

const fileUrlCache = new Map<string, string>();
/** A viewable address for an invoice photo, from this phone if it hasn't uploaded yet. */
export async function fileUrl(key: string): Promise<string> {
  const hit = fileUrlCache.get(key);
  if (hit) return hit;
  let blob = await localFile(key);
  if (!blob) blob = await api<Blob>(`/files/${key}`);
  const url = URL.createObjectURL(blob);
  fileUrlCache.set(key, url);
  return url;
}

export async function uploadNow(key: string) {
  const d = await openLocal();
  const f = (await d.get('files', key)) as PendingFile | undefined;
  if (!f) return;
  await api(`/files/${key}`, { method: 'PUT', raw: f.blob, contentType: f.contentType });
  await d.delete('files', key);
  pendingFileKeys.delete(key);
  markUploaded(key);
  setStatus({});
}

function markUploaded(key: string) {
  for (const r of records.values()) {
    if (r.type !== 'invoice' || r.deleted) continue;
    const att = r.attachments.find((a) => a.key === key);
    if (att && !att.uploaded) {
      void save({ ...r, attachments: r.attachments.map((a) => (a.key === key ? { ...a, uploaded: true } : a)) }, 'Photo uploaded');
    }
  }
}

async function uploadPending() {
  for (const key of [...pendingFileKeys]) {
    try {
      await uploadNow(key);
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) return;
      if (err instanceof ApiError && (err.status === 400 || err.status === 413)) {
        // The server will never take this file: drop it so it doesn't block the queue
        await (await openLocal()).delete('files', key);
        pendingFileKeys.delete(key);
        toast(`A photo couldn’t be uploaded: ${err.message}`, 'error');
      } else return;
    }
  }
}

// ---------- sync ----------

let running: Promise<void> | null = null;

export function sync(): Promise<void> {
  if (!getAuth().sessionToken) return Promise.resolve();
  if (running) return running;
  running = runSync().finally(() => {
    running = null;
  });
  return running;
}

interface SyncResponse {
  epoch: string | null;
  epochChanged?: boolean;
  results: { mid: string; id: string; status: 'ok' | 'dup' | 'rejected'; reason?: string; version?: number; conflict?: boolean }[];
  records: AnyRecord[];
  cursor: number;
  more: boolean;
}

async function runSync() {
  const loc = getAuth().locationId;
  if (!loc) return;
  setStatus({ syncing: true });
  try {
    const d = await openLocal();
    let cursor = (await getMeta<number>(`cursor:${loc}`)) ?? 0;
    let epoch = (await getMeta<string>('epoch')) ?? null;
    for (let round = 0; round < 50; round++) {
      const batch = outbox.filter((e) => e.seq != null).slice(0, 100);
      batch.forEach((e) => inflight.add(e.seq!));
      let res: SyncResponse;
      try {
        res = await api<SyncResponse>('/sync', {
          body: { mutations: batch.map(({ mid, record, baseVersion, at, summary }) => ({ mid, record, baseVersion, at, summary })), cursor, epoch },
        });
      } finally {
        batch.forEach((e) => inflight.delete(e.seq!));
      }
      if (res.epochChanged) {
        const lost = outbox.length;
        await wipeLocal({ keepFiles: true });
        await setMeta('epoch', res.epoch);
        epoch = res.epoch;
        cursor = 0;
        toast(lost ? `The data was restored from a backup on another device. ${lost} unsynced change${lost === 1 ? '' : 's'} on this phone were dropped.` : 'The data was restored from a backup. Reloading…', lost ? 'error' : 'info');
        continue;
      }
      if (res.epoch && res.epoch !== epoch) {
        epoch = res.epoch;
        await setMeta('epoch', epoch);
      }
      const tx = d.transaction(['records', 'outbox', 'shadow'], 'readwrite');
      // 1. What happened to our changes
      const doneMids = new Set(res.results.map((r) => r.mid));
      const sent = new Map(batch.map((e) => [e.mid, e]));
      outbox = outbox.filter((e) => !doneMids.has(e.mid));
      for (const r of res.results) {
        const e = sent.get(r.mid);
        if (e?.seq != null) void tx.objectStore('outbox').delete(e.seq);
        const stillPending = outbox.some((o) => o.id === r.id);
        if (r.status === 'rejected') {
          status.rejections = [{ at: new Date().toISOString(), summary: e?.summary ?? 'A change', reason: r.reason ?? 'Refused by the server.' }, ...status.rejections].slice(0, 30);
          toast(`Not saved: ${r.reason ?? 'refused by the server.'}`, 'error');
          if (!stillPending) {
            const back = shadows.get(r.id);
            if (back) {
              records.set(r.id, back);
              void tx.objectStore('records').put(back);
            } else if (back === null) {
              records.delete(r.id);
              void tx.objectStore('records').delete(r.id);
            }
          }
        } else if (r.version != null && !stillPending) {
          const cur = records.get(r.id);
          if (cur) {
            const updated = { ...cur, version: r.version };
            records.set(r.id, updated);
            void tx.objectStore('records').put(updated);
          }
        }
        if (!stillPending) {
          shadows.delete(r.id);
          void tx.objectStore('shadow').delete(r.id);
        }
      }
      // 2. Everyone else's changes
      for (const rec of res.records) {
        if (outbox.some((o) => o.id === rec.id)) {
          shadows.set(rec.id, rec);
          void tx.objectStore('shadow').put({ id: rec.id, record: rec });
          continue;
        }
        records.set(rec.id, rec);
        void tx.objectStore('records').put(rec);
      }
      await tx.done;
      cursor = res.cursor;
      await setMeta(`cursor:${loc}`, cursor);
      setStatus({});
      if (!res.more && !outbox.some((e) => e.seq != null)) break;
    }
    await uploadPending();
    const now = new Date().toISOString();
    await setMeta('lastSync', now);
    setStatus({ syncing: false, online: true, lastSync: now, lastError: null, firstSyncDone: true });
  } catch (err) {
    const offline = err instanceof ApiError && err.status === 0;
    setStatus({ syncing: false, online: !offline && navigator.onLine, lastError: offline ? null : (err as Error).message });
  }
}

export async function setEpoch(epoch: string | null) {
  if (epoch) await setMeta('epoch', epoch);
}

export async function getEpoch() {
  return (await getMeta<string>('epoch')) ?? null;
}
