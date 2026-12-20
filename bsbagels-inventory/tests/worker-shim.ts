// Test stand-ins for Cloudflare's D1 database and R2 storage, built on
// Node's built-in SQLite, so the real server code can be tested locally.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { Env } from '../worker/env';

type Row = Record<string, unknown>;
const plain = (r: unknown): Row => ({ ...(r as Row) });

class Stmt {
  constructor(private db: DatabaseSync, public sql: string, private params: unknown[] = []) {}
  bind(...params: unknown[]) {
    return new Stmt(this.db, this.sql, params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p)));
  }
  private prep(): StatementSync {
    return this.db.prepare(this.sql);
  }
  async all<T = Row>() {
    return this.allSync<T>();
  }
  allSync<T = Row>() {
    const st = this.prep();
    const isRead = /^\s*(select|with)/i.test(this.sql) || /returning/i.test(this.sql);
    if (isRead) {
      const rows = (st.all(...(this.params as never[])) as unknown[]).map(plain) as T[];
      return { results: rows, success: true, meta: { changes: 0 } };
    }
    const info = st.run(...(this.params as never[]));
    return { results: [] as T[], success: true, meta: { changes: Number(info.changes) } };
  }
  async first<T = Row>(col?: string): Promise<T | null> {
    const row = this.prep().get(...(this.params as never[]));
    if (!row) return null;
    return (col ? (plain(row)[col] as T) : (plain(row) as T)) ?? null;
  }
  async run() {
    return this.allSync();
  }
}

export class TestD1 {
  db: DatabaseSync;
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec(readFileSync(fileURLToPath(new URL('../worker/migrations/0001_init.sql', import.meta.url).href), 'utf8'));
  }
  prepare(sql: string) {
    return new Stmt(this.db, sql);
  }
  async batch(stmts: Stmt[]) {
    this.db.exec('BEGIN');
    try {
      const out = stmts.map((s) => s.allSync());
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }
  async exec(sql: string) {
    this.db.exec(sql);
    return { count: 1, duration: 0 };
  }
}

export class TestR2 {
  objects = new Map<string, { data: Uint8Array; contentType?: string; uploaded: Date }>();
  async put(key: string, value: ArrayBuffer | string | Blob | Uint8Array, opts?: { httpMetadata?: { contentType?: string } }) {
    let data: Uint8Array;
    if (typeof value === 'string') data = new TextEncoder().encode(value);
    else if (value instanceof Blob) data = new Uint8Array(await value.arrayBuffer());
    else if (value instanceof Uint8Array) data = value;
    else data = new Uint8Array(value);
    this.objects.set(key, { data, contentType: opts?.httpMetadata?.contentType, uploaded: new Date() });
    return { key, size: data.byteLength };
  }
  async get(key: string) {
    const o = this.objects.get(key);
    if (!o) return null;
    return {
      key,
      size: o.data.byteLength,
      httpMetadata: { contentType: o.contentType },
      body: new Blob([o.data as unknown as ArrayBuffer]).stream(),
      arrayBuffer: async () => o.data.buffer.slice(o.data.byteOffset, o.data.byteOffset + o.data.byteLength),
      text: async () => new TextDecoder().decode(o.data),
    };
  }
  async list(opts: { prefix?: string } = {}) {
    const objects = [...this.objects.entries()]
      .filter(([k]) => !opts.prefix || k.startsWith(opts.prefix))
      .map(([key, o]) => ({ key, size: o.data.byteLength, uploaded: o.uploaded }));
    return { objects, truncated: false };
  }
  async delete(keys: string | string[]) {
    for (const k of Array.isArray(keys) ? keys : [keys]) this.objects.delete(k);
  }
}

export function testEnv(extra: Partial<Env> = {}) {
  const DB = new TestD1();
  const FILES = new TestR2();
  const env = {
    DB: DB as unknown as D1Database,
    FILES: FILES as unknown as R2Bucket,
    ASSETS: { fetch: async () => new Response('app') } as unknown as Fetcher,
    SESSION_SECRET: 'test-secret-0123456789abcdef',
    SETUP_KEY: 'test-setup-key',
    INVOICE_READER: 'mock',
    ...extra,
  } satisfies Env;
  return { env, DB, FILES };
}
