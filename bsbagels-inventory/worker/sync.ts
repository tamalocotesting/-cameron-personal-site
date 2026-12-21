// Sync: phones send their changes ("mutations"); the server checks each one,
// stores it with its audit-log entry, and sends back everything newer than
// what the phone already has.
//
// Rules enforced here (the phone can't skip them):
//  • Owners are view-only. Counters may only count (and reorder shelves /
//    mark an area done). Managers can do everything.
//  • Nothing in a closed month can change until a manager reopens it.
//  • The same change sent twice (spotty signal) is only applied once.
//  • If two people save the same count line, the later one wins and the
//    line is marked so Review shows "counted twice".
//  • The last active manager can't be removed or demoted.
//
// Cloudflare limits how many database calls one request may make, so a whole
// batch of changes is checked against records loaded in bulk (one query) and
// written with a handful of statements that take the rows as one JSON list —
// not one call per change.

import { fmtMonth, isValidMonthKey } from '../src/shared/dates';
import type { AnyRecord, CountLine, MonthRecord, RecordType, Staff } from '../src/shared/types';
import type { Session } from './env';

export interface Mutation {
  mid: string;
  record: AnyRecord;
  baseVersion: number | null;
  at?: string;
  summary?: string;
}

export interface MutationResult {
  mid: string;
  id: string;
  status: 'ok' | 'dup' | 'rejected';
  reason?: string;
  version?: number;
  conflict?: boolean;
}

const SHARED_TYPES = new Set<RecordType>(['staff', 'vendor', 'item', 'match']);
const LOCATION_TYPES = new Set<RecordType>(['area', 'schedule', 'invoice', 'count', 'month', 'flagres', 'alertres']);
const MAX_RECORD_BYTES = 400_000;
export const MAX_MUTATIONS_PER_REQUEST = 200;
/** D1 caps one value at 2 MB; keep each JSON list well under that. */
const MAX_LIST_BYTES = 800_000;

interface Row {
  id: string;
  type: string;
  location_id: string | null;
  data: string;
  version: number;
  deleted: number;
  updated_by: string | null;
}

interface CacheEntry {
  record: AnyRecord;
  type: string;
  locationId: string | null;
  version: number;
  updatedBy: string | null;
  /** Raw JSON as stored, for the audit log's "before". */
  raw: string;
}

function strip<T extends Record<string, unknown>>(r: T): Omit<T, 'version' | 'updatedAt' | 'updatedBy'> {
  const { version: _v, updatedAt: _a, updatedBy: _b, ...rest } = r;
  return rest;
}

/** JSON with keys in a fixed order, so "same content" compares equal. */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

function onlyChanged(current: object | null, incoming: object, allowed: string[]): boolean {
  const base = { ...(current ?? {}) } as Record<string, unknown>;
  const next = { ...incoming } as Record<string, unknown>;
  for (const k of [...allowed, 'version', 'updatedAt', 'updatedBy']) {
    delete base[k];
    delete next[k];
  }
  // "not deleted" and "no value" mean the same whether the field is missing, false or null
  for (const o of [base, next]) {
    for (const k of Object.keys(o)) if (o[k] == null || (k === 'deleted' && o[k] === false)) delete o[k];
  }
  return stableStringify(base) === stableStringify(next);
}

function validate(m: Mutation, session: Session): string | null {
  const r = m?.record as AnyRecord | undefined;
  if (!m || !m.mid || typeof m.mid !== 'string' || m.mid.length > 100) return 'Bad change id.';
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id || r.id.length > 200) return 'Bad record.';
  if (!SHARED_TYPES.has(r.type) && !LOCATION_TYPES.has(r.type) && r.type !== 'location') return 'Unknown record type.';
  if (SHARED_TYPES.has(r.type) && r.locationId !== null) return 'Shared records can’t belong to one store.';
  if (LOCATION_TYPES.has(r.type) && r.locationId !== session.locationId) return 'That record belongs to a different store.';
  if (r.type === 'location' && (r.locationId !== r.id || r.id !== session.locationId)) return 'You can only change the store you are signed in to.';
  if ((r.type === 'count' || r.type === 'month' || r.type === 'invoice' || r.type === 'flagres') && !isValidMonthKey((r as { monthKey?: string }).monthKey)) {
    return 'Bad month.';
  }
  return null;
}

function permission(session: Session, incoming: AnyRecord, current: AnyRecord | null): string | null {
  if (session.role === 'owner') return 'View-only accounts can’t change anything.';
  if (session.role === 'manager') return null;
  switch (incoming.type) {
    case 'count':
      return null;
    case 'month': {
      if (!current) {
        const m = incoming as MonthRecord;
        const clean = m.status === 'open' && m.foodSalesCents == null && m.totalSalesCents == null && !m.snapshot && !m.openingInventory;
        return clean ? null : 'Only a manager can change month-end numbers.';
      }
      return onlyChanged(current, incoming, ['areasDone']) ? null : 'Only a manager can change month-end numbers.';
    }
    case 'area':
      return current && onlyChanged(current, incoming, ['itemOrder']) ? null : 'Only a manager can change storage areas.';
    default:
      return 'Only a manager can change this.';
  }
}

const monthKeyOf = (r: AnyRecord | null | undefined): string | undefined =>
  r && (r.type === 'count' || r.type === 'invoice' || r.type === 'flagres') ? (r as { monthKey?: string }).monthKey : undefined;

/** Split a list into JSON arrays no bigger than MAX_LIST_BYTES. */
export function jsonChunks(values: unknown[]): string[] {
  const out: string[] = [];
  let parts: string[] = [];
  let size = 2;
  for (const v of values) {
    const j = JSON.stringify(v);
    if (parts.length && size + j.length + 1 > MAX_LIST_BYTES) {
      out.push(`[${parts.join(',')}]`);
      parts = [];
      size = 2;
    }
    parts.push(j);
    size += j.length + 1;
  }
  if (parts.length) out.push(`[${parts.join(',')}]`);
  return out;
}

async function loadRows(db: D1Database, ids: string[]): Promise<Row[]> {
  if (!ids.length) return [];
  const res = await db
    .prepare('SELECT id, type, location_id, data, version, deleted, updated_by FROM records WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify([...new Set(ids)]))
    .all<Row>();
  return res.results ?? [];
}

async function loadSeen(db: D1Database, mids: string[]): Promise<Set<string>> {
  if (!mids.length) return new Set();
  const res = await db
    .prepare('SELECT mutation_id FROM changes WHERE mutation_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify([...new Set(mids)]))
    .all<{ mutation_id: string }>();
  return new Set((res.results ?? []).map((r) => r.mutation_id));
}

function toEntry(row: Row): CacheEntry {
  return {
    record: { ...(JSON.parse(row.data) as AnyRecord), version: row.version, deleted: !!row.deleted },
    type: row.type,
    locationId: row.location_id,
    version: row.version,
    updatedBy: row.updated_by,
    raw: row.data,
  };
}

export async function applyMutations(db: D1Database, session: Session, mutations: Mutation[]): Promise<MutationResult[]> {
  const results: MutationResult[] = new Array(mutations.length);
  const valid: number[] = [];
  mutations.forEach((m, i) => {
    const bad = validate(m, session);
    if (bad) results[i] = { mid: m?.mid ?? '', id: m?.record?.id ?? '', status: 'rejected', reason: bad };
    else valid.push(i);
  });
  if (!valid.length) return results;

  // Load everything we need in bulk
  const ids = valid.map((i) => mutations[i].record.id);
  const cache = new Map<string, CacheEntry>();
  for (const row of await loadRows(db, ids)) cache.set(row.id, toEntry(row));
  const monthIds = new Set<string>();
  for (const i of valid) {
    const r = mutations[i].record;
    for (const mk of [monthKeyOf(r), monthKeyOf(cache.get(r.id)?.record)]) if (mk) monthIds.add(`month:${session.locationId}:${mk}`);
  }
  const missingMonths = [...monthIds].filter((id) => !cache.has(id));
  for (const row of await loadRows(db, missingMonths)) cache.set(row.id, toEntry(row));
  const seen = await loadSeen(db, valid.map((i) => mutations[i].mid));
  let staffList: Staff[] | null = null;
  const loadStaff = async () => {
    if (!staffList) {
      const res = await db.prepare("SELECT data FROM records WHERE type = 'staff' AND deleted = 0").all<{ data: string }>();
      staffList = (res.results ?? []).map((r) => JSON.parse(r.data) as Staff);
    }
    return staffList;
  };

  const now = new Date().toISOString();
  const writes: (WriteRow & { index: number })[] = [];

  for (const i of valid) {
    const m = mutations[i];
    const id = m.record.id;
    if (seen.has(m.mid)) {
      results[i] = { mid: m.mid, id, status: 'dup', version: cache.get(id)?.version };
      continue;
    }
    seen.add(m.mid);
    const entry = cache.get(id) ?? null;
    const current = entry?.record ?? null;
    const reject = (reason: string) => (results[i] = { mid: m.mid, id, status: 'rejected', reason });

    if (entry && entry.type !== m.record.type) {
      reject('Record type can’t change.');
      continue;
    }
    const locationId = m.record.type === 'location' ? m.record.id : m.record.locationId;
    if (entry && entry.locationId !== locationId) {
      reject('Record belongs to a different store.');
      continue;
    }
    const perm = permission(session, m.record, current);
    if (perm) {
      reject(perm);
      continue;
    }

    // Closed-month locks
    let lock: string | null = null;
    if (m.record.type === 'month') {
      const cur = current as MonthRecord | null;
      const inc = m.record as MonthRecord;
      if (cur?.status === 'closed' && !(inc.status === 'open' && session.role === 'manager')) {
        lock = `${fmtMonth(cur.monthKey)} is closed. A manager must reopen it to change anything.`;
      }
    } else {
      for (const mk of new Set([monthKeyOf(m.record), monthKeyOf(current)].filter(Boolean) as string[])) {
        const month = cache.get(`month:${session.locationId}:${mk}`)?.record as MonthRecord | undefined;
        if (month?.status === 'closed') lock = `${fmtMonth(mk)} is closed. A manager must reopen it to change anything.`;
      }
    }
    if (lock) {
      reject(lock);
      continue;
    }

    // The last active manager stays
    if (m.record.type === 'staff' && current) {
      const cur = current as Staff;
      const inc = m.record as Staff;
      const was = cur.role === 'manager' && cur.active && !cur.deleted;
      const still = inc.role === 'manager' && inc.active && !inc.deleted;
      if (was && !still) {
        const others = (await loadStaff()).filter((s) => s.id !== cur.id && s.role === 'manager' && s.active);
        if (!others.length) {
          reject('You can’t remove the last active manager — add another manager first.');
          continue;
        }
      }
    }

    let incoming = strip(m.record as unknown as Record<string, unknown>) as unknown as AnyRecord;
    let conflict = false;
    // Two people marking different areas done at the same moment: keep both.
    if (incoming.type === 'month' && current && !current.deleted && m.baseVersion !== entry!.version) {
      const cur = current as MonthRecord;
      const inc = incoming as MonthRecord;
      if (cur.status === 'open' && inc.status === 'open') incoming = { ...inc, areasDone: [...new Set([...(cur.areasDone ?? []), ...(inc.areasDone ?? [])])] };
    }
    if (incoming.type === 'count' && current && !current.deleted) {
      const cur = current as CountLine;
      const inc = incoming as CountLine;
      const stale = m.baseVersion == null || m.baseVersion !== entry!.version;
      if (stale && entry!.updatedBy && entry!.updatedBy !== session.staffId && stableStringify(cur.entries ?? []) !== stableStringify(inc.entries ?? [])) {
        conflict = true;
        incoming = { ...inc, conflict: { otherBy: cur.countedBy, otherEntries: cur.entries, at: now } };
      }
    }

    const data = JSON.stringify(incoming);
    if (data.length > MAX_RECORD_BYTES) {
      reject('Record is too large.');
      continue;
    }
    const action = !current ? 'create' : incoming.deleted && !current.deleted ? 'delete' : !incoming.deleted && current.deleted ? 'restore' : 'update';
    const monthKey = 'monthKey' in incoming ? ((incoming as { monthKey?: string }).monthKey ?? null) : null;
    const summary = typeof m.summary === 'string' ? m.summary.slice(0, 300) : null;
    writes.push({
      index: i,
      mid: m.mid,
      id: incoming.id,
      type: incoming.type,
      loc: locationId,
      mk: monthKey,
      data,
      before: entry?.raw ?? null,
      action,
      summary,
      clientAt: typeof m.at === 'string' ? m.at.slice(0, 40) : null,
      deleted: incoming.deleted ? 1 : 0,
      sample: incoming.sample ? 1 : 0,
    });
    results[i] = { mid: m.mid, id, status: 'ok', conflict };
    // Later changes in this same batch see this one
    cache.set(id, { record: { ...incoming, version: -1 }, type: incoming.type, locationId, version: -1, updatedBy: session.staffId, raw: data });
  }

  if (writes.length) {
    try {
      const versions = await writeRows(db, session, writes, now);
      for (const w of writes) results[w.index] = { ...results[w.index], version: versions.get(w.mid) };
    } catch (err) {
      for (const w of writes) {
        results[w.index] = { mid: w.mid, id: w.id, status: 'rejected', reason: `Server error: ${(err as Error).message}` };
      }
    }
  }
  return results;
}

export interface WriteRow {
  mid: string;
  id: string;
  type: string;
  loc: string | null;
  mk: string | null;
  data: string;
  before: string | null;
  action: string;
  summary: string | null;
  clientAt: string | null;
  deleted: 0 | 1;
  sample: 0 | 1;
}

/**
 * Store rows and their audit entries in one all-or-nothing batch.
 * Each record's version is the audit entry's number, so "newer" is simple.
 */
export async function writeRows(db: D1Database, session: Pick<Session, 'staffId' | 'deviceId'>, rows: WriteRow[], now: string) {
  const lists = jsonChunks(rows.map(({ mid, id, type, loc, mk, data, before, action, summary, clientAt, deleted, sample }) => ({ mid, id, type, loc, mk, data, before, action, summary, clientAt, deleted, sample })));
  const stmts: D1PreparedStatement[] = [];
  for (const list of lists) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO changes (mutation_id, record_id, record_type, location_id, staff_id, device_id, action, summary, before_data, after_data, client_at, server_at)
           SELECT json_extract(j.value, '$.mid'), json_extract(j.value, '$.id'), json_extract(j.value, '$.type'), json_extract(j.value, '$.loc'), ?1, ?2,
                  json_extract(j.value, '$.action'), json_extract(j.value, '$.summary'), json_extract(j.value, '$.before'), json_extract(j.value, '$.data'),
                  json_extract(j.value, '$.clientAt'), ?3
           FROM json_each(?4) AS j`,
        )
        .bind(session.staffId, session.deviceId, now, list),
      db
        .prepare(
          `INSERT INTO records (id, type, location_id, month_key, data, version, deleted, sample, updated_at, updated_by)
           SELECT json_extract(j.value, '$.id'), json_extract(j.value, '$.type'), json_extract(j.value, '$.loc'), json_extract(j.value, '$.mk'),
                  json_extract(j.value, '$.data'), (SELECT seq FROM changes WHERE mutation_id = json_extract(j.value, '$.mid')),
                  json_extract(j.value, '$.deleted'), json_extract(j.value, '$.sample'), ?1, ?2
           FROM json_each(?3) AS j WHERE true
           ON CONFLICT(id) DO UPDATE SET type = excluded.type, location_id = excluded.location_id, month_key = excluded.month_key,
             data = excluded.data, version = excluded.version, deleted = excluded.deleted, sample = excluded.sample,
             updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
        )
        .bind(now, session.staffId, list),
    );
  }
  stmts.push(
    db.prepare('SELECT mutation_id, seq FROM changes WHERE mutation_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(rows.map((r) => r.mid))),
  );
  const res = await db.batch(stmts);
  const versions = new Map<string, number>();
  for (const r of (res[res.length - 1].results ?? []) as { mutation_id: string; seq: number }[]) versions.set(r.mutation_id, r.seq);
  return versions;
}

export async function pullRecords(db: D1Database, locationId: string, cursor: number, limit = 1000) {
  const rows = await db
    .prepare(
      `SELECT id, type, location_id, data, version, deleted, updated_at, updated_by FROM records
       WHERE version > ? AND (location_id IS NULL OR location_id = ? OR type = 'location')
       ORDER BY version LIMIT ?`,
    )
    .bind(cursor, locationId, limit + 1)
    .all<Row & { updated_at: string }>();
  const list = rows.results ?? [];
  const more = list.length > limit;
  const page = more ? list.slice(0, limit) : list;
  const records = page.map((r) => ({
    ...(JSON.parse(r.data) as AnyRecord),
    version: r.version,
    deleted: !!r.deleted,
    updatedAt: r.updated_at,
    updatedBy: r.updated_by ?? undefined,
  }));
  return { records, cursor: page.length ? page[page.length - 1].version : cursor, more };
}

/** Create records as the system (store setup, sample data), with audit entries. No rule checks. */
export async function systemWrite(db: D1Database, session: Pick<Session, 'staffId' | 'deviceId'>, records: AnyRecord[], summary: string) {
  const now = new Date().toISOString();
  const tag = crypto.randomUUID().slice(0, 8);
  const rows: WriteRow[] = records.map((r, i) => {
    const clean = strip(r as unknown as Record<string, unknown>) as unknown as AnyRecord;
    return {
      mid: `sys_${tag}_${i}`,
      id: r.id,
      type: r.type,
      loc: r.type === 'location' ? r.id : r.locationId,
      mk: 'monthKey' in clean ? ((clean as { monthKey?: string }).monthKey ?? null) : null,
      data: JSON.stringify(clean),
      before: null,
      action: 'create',
      summary,
      clientAt: null,
      deleted: clean.deleted ? 1 : 0,
      sample: clean.sample ? 1 : 0,
    };
  });
  return writeRows(db, session, rows, now);
}

/** Mark every sample record deleted in two statements (with audit entries). */
export async function clearSample(db: D1Database, session: Session) {
  const now = new Date().toISOString();
  const tag = crypto.randomUUID().slice(0, 8);
  await db.batch([
    db.prepare("DELETE FROM auth_staff WHERE staff_id IN (SELECT id FROM records WHERE type = 'staff' AND sample = 1)"),
    db
      .prepare(
        `INSERT INTO changes (mutation_id, record_id, record_type, location_id, staff_id, device_id, action, summary, before_data, after_data, client_at, server_at)
         SELECT 'clear_' || ? || '_' || id, id, type, location_id, ?, ?, 'delete', 'Removed sample data', NULL, NULL, NULL, ?
         FROM records WHERE sample = 1 AND deleted = 0`,
      )
      .bind(tag, session.staffId, session.deviceId, now),
    db
      .prepare(
        `UPDATE records SET deleted = 1, data = json_set(data, '$.deleted', json('true')), updated_at = ?, updated_by = ?,
           version = (SELECT seq FROM changes WHERE mutation_id = 'clear_' || ? || '_' || records.id)
         WHERE sample = 1 AND deleted = 0`,
      )
      .bind(now, session.staffId, tag),
  ]);
}
