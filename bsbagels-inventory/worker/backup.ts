// Backups: one JSON file holding everything — every record, the full audit
// log, staff PIN hashes, registered phones and settings. Invoice photos stay
// in your R2 storage (the app can download them as a zip separately).
//
// Restoring replaces everything in one all-or-nothing step, after saving a
// safety copy of the current data to R2.

import { jsonChunks } from './sync';

export const BACKUP_APP = 'bsbagels-inventory';
export const BACKUP_FORMAT = 1;
const TABLES = ['records', 'changes', 'auth_staff', 'devices', 'settings'] as const;
type Table = (typeof TABLES)[number];
const CHANGES_PAGE = 5000;

const COLUMNS: Record<Table, string[]> = {
  records: ['id', 'type', 'location_id', 'month_key', 'data', 'version', 'deleted', 'sample', 'updated_at', 'updated_by'],
  changes: ['seq', 'mutation_id', 'record_id', 'record_type', 'location_id', 'staff_id', 'device_id', 'action', 'summary', 'before_data', 'after_data', 'client_at', 'server_at'],
  auth_staff: ['staff_id', 'pin_hash', 'pin_salt', 'failed', 'locked_until'],
  devices: ['id', 'location_id', 'name', 'created_at', 'created_by', 'last_seen', 'revoked'],
  settings: ['key', 'value'],
};
const REQUIRED: Record<Table, string[]> = {
  records: ['id', 'type', 'data', 'version', 'updated_at'],
  changes: ['seq', 'record_id', 'record_type', 'action', 'server_at'],
  auth_staff: ['staff_id', 'pin_hash', 'pin_salt'],
  devices: ['id', 'location_id', 'created_at'],
  settings: ['key', 'value'],
};

/** The backup as text pieces (joined, they form one JSON document). */
export async function buildBackup(db: D1Database, meta: Record<string, unknown> = {}): Promise<string[]> {
  const head = JSON.stringify({ app: BACKUP_APP, format: BACKUP_FORMAT, createdAt: new Date().toISOString(), ...meta });
  const parts: string[] = [head.slice(0, -1), ',"tables":{'];
  const [records, auth, devices, settings] = await db.batch([
    db.prepare(`SELECT ${COLUMNS.records.join(', ')} FROM records ORDER BY version`),
    db.prepare(`SELECT ${COLUMNS.auth_staff.join(', ')} FROM auth_staff`),
    db.prepare(`SELECT ${COLUMNS.devices.join(', ')} FROM devices`),
    db.prepare(`SELECT ${COLUMNS.settings.join(', ')} FROM settings WHERE key NOT LIKE 'regfail:%'`),
  ]);
  parts.push('"records":', JSON.stringify(records.results ?? []));
  parts.push(',"changes":[');
  let after = 0;
  let first = true;
  for (;;) {
    const page = await db
      .prepare(`SELECT ${COLUMNS.changes.join(', ')} FROM changes WHERE seq > ? ORDER BY seq LIMIT ?`)
      .bind(after, CHANGES_PAGE)
      .all<{ seq: number }>();
    const rows = page.results ?? [];
    if (rows.length) {
      const text = JSON.stringify(rows).slice(1, -1);
      parts.push(first ? text : `,${text}`);
      first = false;
      after = rows[rows.length - 1].seq;
    }
    if (rows.length < CHANGES_PAGE) break;
  }
  parts.push('],"auth_staff":', JSON.stringify(auth.results ?? []));
  parts.push(',"devices":', JSON.stringify(devices.results ?? []));
  parts.push(',"settings":', JSON.stringify(settings.results ?? []));
  parts.push('}}');
  return parts;
}

export interface BackupFile {
  app: string;
  format: number;
  createdAt: string;
  tables: Record<Table, Record<string, unknown>[]>;
}

/** Check a backup file before restoring it. Returns a plain-English problem, or null. */
export function checkBackup(data: unknown): string | null {
  const b = data as BackupFile;
  if (!b || typeof b !== 'object' || b.app !== BACKUP_APP) return 'This file isn’t a B’s Bagels inventory backup.';
  if (b.format !== BACKUP_FORMAT) return 'This backup was made by a different version of the app.';
  if (!b.tables || typeof b.tables !== 'object') return 'The backup file is incomplete.';
  for (const t of TABLES) {
    const rows = b.tables[t];
    if (!Array.isArray(rows)) return `The backup file is missing its ${t} section.`;
    for (const r of rows) {
      if (!r || typeof r !== 'object') return `The backup’s ${t} section is damaged.`;
      for (const col of REQUIRED[t]) if (r[col] === undefined || r[col] === null) return `The backup’s ${t} section is damaged (missing ${col}).`;
    }
  }
  if (!b.tables.records.some((r) => r.type === 'location')) return 'The backup has no store in it.';
  return null;
}

export function backupSummary(b: BackupFile) {
  const count = (type: string) => b.tables.records.filter((r) => r.type === type && !r.deleted).length;
  return {
    createdAt: b.createdAt,
    stores: count('location'),
    items: count('item'),
    invoices: count('invoice'),
    countLines: count('count'),
    auditEntries: b.tables.changes.length,
  };
}

/**
 * Replace all data with the backup in one transaction. The phone doing the
 * restore stays registered, and every phone reloads its data afterwards.
 */
export async function restoreBackup(db: D1Database, b: BackupFile, keepDevice: Record<string, unknown> | null): Promise<string> {
  const epoch = crypto.randomUUID();
  const stmts: D1PreparedStatement[] = TABLES.map((t) => db.prepare(`DELETE FROM ${t}`));
  for (const t of TABLES) {
    const cols = COLUMNS[t];
    const rows = b.tables[t].map((r) => {
      const o: Record<string, unknown> = {};
      for (const c of cols) o[c] = r[c] ?? null;
      return o;
    });
    for (const list of jsonChunks(rows)) {
      stmts.push(
        db
          .prepare(`INSERT INTO ${t} (${cols.join(', ')}) SELECT ${cols.map((c) => `json_extract(j.value, '$.${c}')`).join(', ')} FROM json_each(?) AS j`)
          .bind(list),
      );
    }
  }
  if (keepDevice) {
    const cols = COLUMNS.devices;
    stmts.push(
      db.prepare(`INSERT OR IGNORE INTO devices (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...cols.map((c) => keepDevice[c] ?? null)),
    );
  }
  stmts.push(db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('data_epoch', ?)").bind(epoch));
  stmts.push(db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('setup_done', '1')"));
  await db.batch(stmts);
  return epoch;
}

export const NIGHTLY_PREFIX = 'backups/nightly/';
export const SAFETY_PREFIX = 'backups/before-restore/';
const KEEP_NIGHTLY = 30;

export async function nightlyBackup(db: D1Database, files: R2Bucket, date: string) {
  const done = await db.prepare("SELECT value FROM settings WHERE key = 'setup_done'").first<{ value: string }>();
  if (!done) return;
  const parts = await buildBackup(db, { kind: 'nightly' });
  await files.put(`${NIGHTLY_PREFIX}${date}.json`, new Blob(parts, { type: 'application/json' }), {
    httpMetadata: { contentType: 'application/json' },
  });
  const list = await files.list({ prefix: NIGHTLY_PREFIX, limit: 1000 });
  const names = list.objects.map((o) => o.key).sort();
  const old = names.slice(0, Math.max(0, names.length - KEEP_NIGHTLY));
  if (old.length) await files.delete(old);
}
