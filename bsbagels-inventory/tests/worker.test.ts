// Server tests: sign-in, permissions, closed-month locks, sync, conflicts,
// sample data, backup/restore and photo storage — run against the real
// server code with a local SQLite database standing in for Cloudflare D1.

import { describe, expect, it } from 'vitest';
import type { AnyRecord, CountLine, Invoice, Item, MonthRecord, Staff } from '../src/shared/types';
import { app } from '../worker/app';
import { testEnv } from './worker-shim';

type Env = ReturnType<typeof testEnv>['env'];

function client(env: Env) {
  const call = async (method: string, path: string, opts: { body?: unknown; token?: string; device?: string; raw?: BodyInit; type?: string } = {}) => {
    const headers: Record<string, string> = {};
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.device) headers['x-device'] = opts.device;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (opts.type) headers['content-type'] = opts.type;
    const res = await app.request(path, { method, headers, body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined) }, env);
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, json, headers: res.headers };
  };
  return call;
}

let midN = 0;
const mut = (record: AnyRecord, baseVersion: number | null = null) => ({ mid: `m_${++midN}_${Math.random().toString(36).slice(2)}`, record, baseVersion, at: new Date().toISOString(), summary: 'test' });

async function setupStore(opts: { sample?: boolean } = {}) {
  const { env, DB, FILES } = testEnv();
  const call = client(env);
  const r = await call('POST', '/api/setup', {
    body: { setupKey: 'test-setup-key', storeName: 'Test Store', timezone: 'America/Indiana/Indianapolis', managerName: 'Pat', pin: '4321', setupCode: 'BAGELS1', sample: !!opts.sample },
  });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  const loc: string = r.json.locationId;
  const manager = { token: r.json.sessionToken as string, device: r.json.deviceToken as string, id: r.json.staff.id as string };
  const sync = async (token: string, mutations: unknown[] = [], cursor = 0, epoch?: string) => (await call('POST', '/api/sync', { token, body: { mutations, cursor, epoch } })).json;

  /** Create a staff member with a PIN and sign them in on the manager's phone. */
  const addStaff = async (name: string, role: Staff['role'], pin: string) => {
    const s: Staff = { id: `staff_${name.toLowerCase()}`, type: 'staff', locationId: null, name, role, active: true, locationIds: [] };
    const res = await sync(manager.token, [mut(s)]);
    expect(res.results[0].status).toBe('ok');
    expect((await call('POST', '/api/staff/pin', { token: manager.token, body: { staffId: s.id, pin } })).status).toBe(200);
    const login = await call('POST', '/api/login', { device: manager.device, body: { staffId: s.id, pin } });
    expect(login.status).toBe(200);
    return { token: login.json.sessionToken as string, id: s.id, staff: s };
  };
  return { env, DB, FILES, call, loc, manager, sync, addStaff };
}

const item = (id: string, extra: Partial<Item> = {}): Item => ({
  id,
  type: 'item',
  locationId: null,
  name: `Item ${id}`,
  category: 'food',
  countUnit: 'each',
  purchaseUnit: 'case',
  unitsPerPurchase: 12,
  costCents: 1200,
  vendorId: null,
  packs: [],
  areaIds: [],
  active: true,
  ...extra,
});

const count = (loc: string, mk: string, itemId: string, by: string, qty: number, extra: Partial<CountLine> = {}): CountLine => ({
  id: `count:${loc}:${mk}:area1:${itemId}`,
  type: 'count',
  locationId: loc,
  monthKey: mk,
  areaId: 'area1',
  itemId,
  entries: [{ unit: 'each', qty, factor: 1 }],
  countedBy: by,
  countedAt: new Date().toISOString(),
  ...extra,
});

const month = (loc: string, mk: string, extra: Partial<MonthRecord> = {}): MonthRecord => ({
  id: `month:${loc}:${mk}`,
  type: 'month',
  locationId: loc,
  monthKey: mk,
  status: 'open',
  areasDone: [],
  ...extra,
});

describe('first-time setup and sign-in', () => {
  it('needs the setup key, and only runs once', async () => {
    const { env } = testEnv();
    const call = client(env);
    expect((await call('GET', '/api/status')).json.setupNeeded).toBe(true);
    const bad = await call('POST', '/api/setup', { body: { setupKey: 'nope', storeName: 'X', managerName: 'Y', pin: '1234', setupCode: 'ABCDEF' } });
    expect(bad.status).toBe(403);
    const ok = await call('POST', '/api/setup', { body: { setupKey: 'test-setup-key', storeName: 'X', managerName: 'Y', pin: '1234', setupCode: 'ABCDEF' } });
    expect(ok.status).toBe(200);
    expect((await call('GET', '/api/status')).json.setupNeeded).toBe(false);
    const again = await call('POST', '/api/setup', { body: { setupKey: 'test-setup-key', storeName: 'X', managerName: 'Y', pin: '1234', setupCode: 'ABCDEF' } });
    expect(again.status).toBe(409);
  });

  it('refuses short setup codes and bad PINs', async () => {
    const { env } = testEnv();
    const call = client(env);
    expect((await call('POST', '/api/setup', { body: { setupKey: 'test-setup-key', storeName: 'X', managerName: 'Y', pin: '12345', setupCode: 'ABCDEF' } })).status).toBe(400);
    expect((await call('POST', '/api/setup', { body: { setupKey: 'test-setup-key', storeName: 'X', managerName: 'Y', pin: '1234', setupCode: 'ABC' } })).status).toBe(400);
    expect((await call('GET', '/api/status')).json.setupNeeded).toBe(true);
  });

  it('registers a new phone with the setup code (any letter case) and lists staff', async () => {
    const t = await setupStore();
    const wrong = await t.call('POST', '/api/device/register', { body: { setupCode: 'WRONG1' } });
    expect(wrong.status).toBe(403);
    const reg = await t.call('POST', '/api/device/register', { body: { setupCode: 'bagels1', deviceName: 'Kitchen phone' } });
    expect(reg.status).toBe(200);
    const info = await t.call('GET', '/api/device/info', { device: reg.json.deviceToken });
    expect(info.json.location.name).toBe('Test Store');
    expect(info.json.staff.map((s: Staff) => s.name)).toEqual(['Pat']);
  });

  it('locks a person out after 5 wrong PINs', async () => {
    const t = await setupStore();
    for (let i = 0; i < 4; i++) {
      const r = await t.call('POST', '/api/login', { device: t.manager.device, body: { staffId: t.manager.id, pin: '0000' } });
      expect(r.status).toBe(403);
    }
    const fifth = await t.call('POST', '/api/login', { device: t.manager.device, body: { staffId: t.manager.id, pin: '0000' } });
    expect(fifth.json.code).toBe('locked');
    const right = await t.call('POST', '/api/login', { device: t.manager.device, body: { staffId: t.manager.id, pin: '4321' } });
    expect(right.status).toBe(429);
  });

  it('signs out a removed phone and a deactivated person', async () => {
    const t = await setupStore();
    const counter = await t.addStaff('Casey', 'counter', '1111');
    expect((await t.call('GET', '/api/me', { token: counter.token })).status).toBe(200);
    await t.sync(t.manager.token, [mut({ ...counter.staff, active: false })]);
    expect((await t.call('GET', '/api/me', { token: counter.token })).json.code).toBe('signed-out');
    // remove the phone itself
    await t.call('POST', `/api/devices/${encodeURIComponent((await t.call('GET', '/api/devices', { token: t.manager.token })).json.devices[0].id)}/revoke`, { token: t.manager.token });
    expect((await t.call('GET', '/api/me', { token: t.manager.token })).json.code).toBe('device-unknown');
  });

  it('lets people change their own PIN only with the current one', async () => {
    const t = await setupStore();
    const counter = await t.addStaff('Casey', 'counter', '1111');
    expect((await t.call('POST', '/api/staff/pin', { token: counter.token, body: { staffId: counter.id, pin: '2222', currentPin: '9999' } })).status).toBe(403);
    expect((await t.call('POST', '/api/staff/pin', { token: counter.token, body: { staffId: counter.id, pin: '2222', currentPin: '1111' } })).status).toBe(200);
    expect((await t.call('POST', '/api/staff/pin', { token: counter.token, body: { staffId: t.manager.id, pin: '2222' } })).status).toBe(403);
    expect((await t.call('POST', '/api/login', { device: t.manager.device, body: { staffId: counter.id, pin: '2222' } })).status).toBe(200);
  });

  it('a manager who forgot their PIN can reset it with the setup key (and only a manager)', async () => {
    const t = await setupStore();
    const counter = await t.addStaff('Casey', 'counter', '1111');
    const dev = t.manager.device;
    // Locked out after 5 wrong PINs — the setup key still works and unlocks
    for (let i = 0; i < 5; i++) await t.call('POST', '/api/login', { device: dev, body: { staffId: t.manager.id, pin: '0000' } });
    expect((await t.call('POST', '/api/login', { device: dev, body: { staffId: t.manager.id, pin: '4321' } })).status).toBe(429);
    expect((await t.call('POST', '/api/pin/recover', { body: { staffId: t.manager.id, setupKey: 'test-setup-key', pin: '5555' } })).status).toBe(401); // needs a set-up phone
    expect((await t.call('POST', '/api/pin/recover', { device: dev, body: { staffId: t.manager.id, setupKey: 'wrong', pin: '5555' } })).status).toBe(403);
    expect((await t.call('POST', '/api/pin/recover', { device: dev, body: { staffId: counter.id, setupKey: 'test-setup-key', pin: '5555' } })).status).toBe(403);
    expect((await t.call('POST', '/api/pin/recover', { device: dev, body: { staffId: t.manager.id, setupKey: 'test-setup-key', pin: '5555' } })).status).toBe(200);
    expect((await t.call('POST', '/api/login', { device: dev, body: { staffId: t.manager.id, pin: '5555' } })).status).toBe(200);
    const log = await t.DB.prepare("SELECT summary FROM changes WHERE action = 'pin' ORDER BY seq DESC LIMIT 1").first<{ summary: string }>();
    expect(log?.summary).toBe('Reset their own PIN with the setup key');
  });

  it('stops guessing the setup key after 5 wrong tries', async () => {
    const t = await setupStore();
    for (let i = 0; i < 5; i++) {
      expect((await t.call('POST', '/api/pin/recover', { device: t.manager.device, body: { staffId: t.manager.id, setupKey: `guess${i}`, pin: '5555' } })).status).toBe(403);
    }
    expect((await t.call('POST', '/api/pin/recover', { device: t.manager.device, body: { staffId: t.manager.id, setupKey: 'test-setup-key', pin: '5555' } })).status).toBe(429);
  });
});

describe('sync', () => {
  it('applies a change once even if the phone sends it twice', async () => {
    const t = await setupStore();
    const m = mut(item('i1'));
    const first = await t.sync(t.manager.token, [m]);
    expect(first.results[0].status).toBe('ok');
    expect(first.results[0].version).toBeGreaterThan(0);
    const second = await t.sync(t.manager.token, [m]);
    expect(second.results[0].status).toBe('dup');
    const audit = await t.call('GET', '/api/audit?recordId=i1', { token: t.manager.token });
    expect(audit.json.entries).toHaveLength(1);
  });

  it('sends back only what changed since the cursor', async () => {
    const t = await setupStore();
    const all = await t.sync(t.manager.token);
    expect(all.records.some((r: AnyRecord) => r.type === 'location')).toBe(true);
    const cursor = all.cursor;
    await t.sync(t.manager.token, [mut(item('i2'))]);
    const next = await t.sync(t.manager.token, [], cursor);
    expect(next.records.map((r: AnyRecord) => r.id)).toEqual(['i2']);
  });

  it('keeps each store’s counts and invoices separate but shares the catalog', async () => {
    const t = await setupStore();
    const added = await t.call('POST', '/api/locations', { token: t.manager.token, body: { name: 'Store 2', setupCode: 'STORE22' } });
    expect(added.status).toBe(200);
    const loc2 = added.json.locationId;
    await t.sync(t.manager.token, [mut(item('shared1')), mut(count(t.loc, '2026-12', 'shared1', t.manager.id, 5))]);
    const switched = await t.call('POST', '/api/session/location', { token: t.manager.token, body: { locationId: loc2 } });
    const pulled = await t.sync(switched.json.sessionToken);
    const ids = pulled.records.map((r: AnyRecord) => r.id);
    expect(ids).toContain('shared1');
    expect(ids.some((id: string) => id.startsWith('count:'))).toBe(false);
    expect(pulled.records.filter((r: AnyRecord) => r.type === 'area').every((a: AnyRecord) => a.locationId === loc2)).toBe(true);
    // a count for store 1 can't be written while signed in to store 2
    const cross = await t.sync(switched.json.sessionToken, [mut(count(t.loc, '2026-12', 'shared1', t.manager.id, 9))]);
    expect(cross.results[0].status).toBe('rejected');
  });

  it('marks a count line saved by two people at once', async () => {
    const t = await setupStore();
    const a = await t.addStaff('Alex', 'counter', '1111');
    const b = await t.addStaff('Blake', 'counter', '2222');
    await t.sync(t.manager.token, [mut(item('i1'))]);
    const r1 = await t.sync(a.token, [mut(count(t.loc, '2026-12', 'i1', a.id, 10))]);
    expect(r1.results[0].conflict).toBe(false);
    // Blake's phone never saw Alex's line
    const r2 = await t.sync(b.token, [mut(count(t.loc, '2026-12', 'i1', b.id, 12), null)]);
    expect(r2.results[0].status).toBe('ok');
    expect(r2.results[0].conflict).toBe(true);
    const line = (await t.sync(t.manager.token)).records.find((r: AnyRecord) => r.id === `count:${t.loc}:2026-12:area1:i1`) as CountLine;
    expect(line.entries[0].qty).toBe(12);
    expect(line.conflict?.otherBy).toBe(a.id);
    expect(line.conflict?.otherEntries[0].qty).toBe(10);
  });

  it('does not flag a conflict when the same number is saved, or the phone had the latest version', async () => {
    const t = await setupStore();
    const a = await t.addStaff('Alex', 'counter', '1111');
    const b = await t.addStaff('Blake', 'counter', '2222');
    await t.sync(t.manager.token, [mut(item('i1'))]);
    const r1 = await t.sync(a.token, [mut(count(t.loc, '2026-12', 'i1', a.id, 10))]);
    const same = await t.sync(b.token, [mut(count(t.loc, '2026-12', 'i1', b.id, 10), null)]);
    expect(same.results[0].conflict).toBe(false);
    const v = same.results[0].version;
    const fresh = await t.sync(a.token, [mut(count(t.loc, '2026-12', 'i1', a.id, 11), v)]);
    expect(fresh.results[0].conflict).toBe(false);
    expect(r1.results[0].version).toBeLessThan(v);
  });
});

describe('areas marked done at the same time', () => {
  it('keeps both areas when two counters finish together', async () => {
    const t = await setupStore();
    const a = await t.addStaff('Alex', 'counter', '1111');
    const b = await t.addStaff('Blake', 'counter', '2222');
    const r1 = await t.sync(a.token, [mut(month(t.loc, '2026-12', { areasDone: ['walkin'] }))]);
    expect(r1.results[0].status).toBe('ok');
    // Blake's phone hadn't seen Alex's change yet
    const r2 = await t.sync(b.token, [mut(month(t.loc, '2026-12', { areasDone: ['freezer'] }), null)]);
    expect(r2.results[0].status).toBe('ok');
    const rec = (await t.sync(t.manager.token)).records.find((r: AnyRecord) => r.id === `month:${t.loc}:2026-12`) as MonthRecord;
    expect(rec.areasDone.sort()).toEqual(['freezer', 'walkin']);
    // With the latest version, reopening an area works
    const r3 = await t.sync(a.token, [mut(month(t.loc, '2026-12', { areasDone: ['freezer'] }), r2.results[0].version)]);
    expect(r3.results[0].status).toBe('ok');
    const rec2 = (await t.sync(t.manager.token)).records.find((r: AnyRecord) => r.id === `month:${t.loc}:2026-12`) as MonthRecord;
    expect(rec2.areasDone).toEqual(['freezer']);
  });
});

describe('permissions', () => {
  it('counters can count and mark areas done, nothing else', async () => {
    const t = await setupStore();
    const c = await t.addStaff('Casey', 'counter', '1111');
    await t.sync(t.manager.token, [mut(item('i1'))]);
    const res = await t.sync(c.token, [
      mut(count(t.loc, '2026-12', 'i1', c.id, 3)),
      mut(month(t.loc, '2026-12', { areasDone: ['area1'] })),
      mut(item('i9')),
    ]);
    expect(res.results.map((r: { status: string }) => r.status)).toEqual(['ok', 'ok', 'rejected']);
    const sales = await t.sync(c.token, [mut(month(t.loc, '2026-12', { areasDone: ['area1'], foodSalesCents: 100 }))]);
    expect(sales.results[0].status).toBe('rejected');
    expect(sales.results[0].reason).toMatch(/manager/);
  });

  it('counters can reorder shelves but not rename areas', async () => {
    const t = await setupStore();
    const c = await t.addStaff('Casey', 'counter', '1111');
    const areas = (await t.sync(c.token)).records.filter((r: AnyRecord) => r.type === 'area');
    const walkin = areas[0];
    const ok = await t.sync(c.token, [mut({ ...walkin, itemOrder: ['b', 'a'] }, walkin.version)]);
    expect(ok.results[0].status).toBe('ok');
    const again = await t.sync(c.token, [mut({ ...walkin, itemOrder: ['a', 'b'] }, ok.results[0].version)]);
    expect(again.results[0].status).toBe('ok');
    const rename = await t.sync(c.token, [mut({ ...walkin, name: 'Cooler' })]);
    expect(rename.results[0].status).toBe('rejected');
  });

  it('owners are view-only', async () => {
    const t = await setupStore();
    const o = await t.addStaff('Olive', 'owner', '3333');
    const res = await t.sync(o.token, [mut(count(t.loc, '2026-12', 'i1', o.id, 3))]);
    expect(res.results[0].status).toBe('rejected');
    expect((await t.sync(o.token)).records.length).toBeGreaterThan(0);
    expect((await t.call('GET', '/api/audit', { token: o.token })).status).toBe(200);
    expect((await t.call('POST', '/api/restore', { token: o.token, body: {} })).status).toBe(403);
  });

  it('the last active manager can’t be removed', async () => {
    const t = await setupStore();
    const me = (await t.sync(t.manager.token)).records.find((r: AnyRecord) => r.id === t.manager.id) as Staff;
    const res = await t.sync(t.manager.token, [mut({ ...me, role: 'counter' })]);
    expect(res.results[0].status).toBe('rejected');
    await t.addStaff('Morgan', 'manager', '5555');
    const ok = await t.sync(t.manager.token, [mut({ ...me, active: false })]);
    expect(ok.results[0].status).toBe('ok');
  });
});

describe('closed months', () => {
  it('lock counts and invoices until a manager reopens', async () => {
    const t = await setupStore();
    const c = await t.addStaff('Casey', 'counter', '1111');
    await t.sync(t.manager.token, [mut(item('i1')), mut(month(t.loc, '2026-11'))]);
    const closed = await t.sync(t.manager.token, [mut(month(t.loc, '2026-11', { status: 'closed', closedBy: t.manager.id }))]);
    expect(closed.results[0].status).toBe('ok');

    const cnt = await t.sync(c.token, [mut(count(t.loc, '2026-11', 'i1', c.id, 3))]);
    expect(cnt.results[0].status).toBe('rejected');
    expect(cnt.results[0].reason).toMatch(/November 2026 is closed/);

    const inv: Invoice = {
      id: 'inv1', type: 'invoice', locationId: t.loc, vendorId: 'v1', invoiceNumber: '1', kind: 'invoice', invoiceDate: '2026-12-02', deliveryDate: '2026-12-02',
      totalCents: 100, status: 'entered', entryMode: 'categories', lines: [], categoryAmounts: { food: 100 }, monthKey: '2026-12', attachments: [],
    };
    expect((await t.sync(t.manager.token, [mut(inv)])).results[0].status).toBe('ok');
    // moving it into the closed month is refused
    expect((await t.sync(t.manager.token, [mut({ ...inv, monthKey: '2026-11' })])).results[0].status).toBe('rejected');

    // counters can't reopen; managers can
    expect((await t.sync(c.token, [mut(month(t.loc, '2026-11', { status: 'open' }))])).results[0].status).toBe('rejected');
    expect((await t.sync(t.manager.token, [mut(month(t.loc, '2026-11', { status: 'open' }))])).results[0].status).toBe('ok');
    expect((await t.sync(c.token, [mut(count(t.loc, '2026-11', 'i1', c.id, 3))])).results[0].status).toBe('ok');
  });

  it('a closed month can’t be edited without reopening, even by a manager', async () => {
    const t = await setupStore();
    await t.sync(t.manager.token, [mut(month(t.loc, '2026-11', { status: 'closed' }))]);
    const edit = await t.sync(t.manager.token, [mut(month(t.loc, '2026-11', { status: 'closed', foodSalesCents: 5 }))]);
    expect(edit.results[0].status).toBe('rejected');
  });
});

describe('sample data', () => {
  it('loads clearly-marked sample data and removes it in one go', async () => {
    const t = await setupStore({ sample: true });
    const pulled = await t.sync(t.manager.token, [], 0, undefined);
    let records: AnyRecord[] = pulled.records;
    let cursor = pulled.cursor;
    let more = pulled.more;
    while (more) {
      const next = await t.sync(t.manager.token, [], cursor);
      records = records.concat(next.records);
      cursor = next.cursor;
      more = next.more;
    }
    const sample = records.filter((r) => r.sample);
    expect(sample.length).toBeGreaterThan(500);
    expect(records.filter((r) => r.type === 'vendor').every((v) => (v as { name: string }).name.includes('(sample)'))).toBe(true);
    const draft = records.find((r) => r.type === 'invoice' && (r as Invoice).status === 'draft') as Invoice;
    expect(draft.attachments[0].key).toMatch(/^files\/.+\/sample\//);
    const img = await t.call('GET', `/api/files/${draft.attachments[0].key}`, { token: t.manager.token });
    expect(img.status).toBe(200);
    expect(img.headers.get('content-security-policy')).toMatch(/sandbox/);

    const info = await t.call('GET', '/api/device/info', { device: t.manager.device });
    expect(info.json.staff.map((s: Staff) => s.name).sort()).toEqual(['Alex (sample)', 'Jordan (sample)', 'Pat', 'Sam (sample owner)']);

    expect((await t.call('POST', '/api/sample/clear', { token: t.manager.token })).status).toBe(200);
    const after = await t.sync(t.manager.token, [], cursor);
    expect(after.records.length).toBe(sample.length);
    expect(after.records.every((r: AnyRecord) => r.deleted)).toBe(true);
    const info2 = await t.call('GET', '/api/device/info', { device: t.manager.device });
    expect(info2.json.staff.map((s: Staff) => s.name)).toEqual(['Pat']);
    expect([...t.FILES.objects.keys()].some((k) => k.includes('/sample/'))).toBe(false);
  });
});

describe('backup and restore', () => {
  it('round-trips everything and makes every phone reload', async () => {
    const t = await setupStore();
    await t.sync(t.manager.token, [mut(item('keep'))]);
    const backup = await t.call('GET', '/api/backup', { token: t.manager.token });
    expect(backup.status).toBe(200);
    expect(backup.headers.get('content-disposition')).toMatch(/bsbagels-backup-.*\.json/);
    expect(backup.json.app).toBe('bsbagels-inventory');
    const epochBefore = (await t.sync(t.manager.token)).epoch;

    await t.sync(t.manager.token, [mut(item('after-backup'))]);
    const check = await t.call('POST', '/api/restore/check', { token: t.manager.token, body: backup.json });
    expect(check.json.summary.items).toBe(1);
    const restored = await t.call('POST', '/api/restore', { token: t.manager.token, body: backup.json });
    expect(restored.status).toBe(200);
    expect([...t.FILES.objects.keys()].some((k) => k.startsWith('backups/before-restore/'))).toBe(true);

    // old phone state is told to start over
    const stale = await t.sync(t.manager.token, [], 999, epochBefore);
    expect(stale.epochChanged).toBe(true);
    const fresh = await t.sync(t.manager.token, [], 0, restored.json.epoch);
    const ids = fresh.records.map((r: AnyRecord) => r.id);
    expect(ids).toContain('keep');
    expect(ids).not.toContain('after-backup');
    // PINs survive a restore
    expect((await t.call('POST', '/api/login', { device: t.manager.device, body: { staffId: t.manager.id, pin: '4321' } })).status).toBe(200);
    // new changes after a restore still get newer version numbers
    const next = await t.sync(t.manager.token, [mut(item('new-after-restore'))], fresh.cursor, restored.json.epoch);
    expect(next.records.map((r: AnyRecord) => r.id)).toContain('new-after-restore');
  });

  it('rejects files that aren’t backups', async () => {
    const t = await setupStore();
    const r = await t.call('POST', '/api/restore', { token: t.manager.token, body: { hello: 'world' } });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/isn’t a B’s Bagels/);
  });

  it('writes a nightly copy and keeps the last 30', async () => {
    const t = await setupStore();
    for (let d = 1; d <= 32; d++) await t.FILES.put(`backups/nightly/2026-10-${String(d).padStart(2, '0')}.json`, '{}');
    expect((await t.call('POST', '/api/backups/now', { token: t.manager.token })).status).toBe(200);
    const list = await t.call('GET', '/api/backups', { token: t.manager.token });
    expect(list.json.nightly).toHaveLength(30);
  });
});

describe('invoice photos', () => {
  it('stores photos per store, managers only', async () => {
    const t = await setupStore();
    const c = await t.addStaff('Casey', 'counter', '1111');
    const key = `files/${t.loc}/2026-12/abc-invoice.jpg`;
    const up = await t.call('PUT', `/api/files/${key}`, { token: t.manager.token, raw: new Uint8Array([1, 2, 3]), type: 'image/jpeg' });
    expect(up.status).toBe(200);
    expect((await t.call('PUT', `/api/files/${key}`, { token: c.token, raw: new Uint8Array([1]), type: 'image/jpeg' })).status).toBe(403);
    expect((await t.call('PUT', `/api/files/files/other-store/x.jpg`, { token: t.manager.token, raw: new Uint8Array([1]), type: 'image/jpeg' })).status).toBe(400);
    expect((await t.call('PUT', `/api/files/files/${t.loc}/x.html`, { token: t.manager.token, raw: '<script>', type: 'text/html' })).status).toBe(400);
    const got = await t.call('GET', `/api/files/${key}`, { token: c.token });
    expect(got.status).toBe(200);
  });

  it('reads an invoice (practice mode without a key)', async () => {
    const t = await setupStore();
    const key = `files/${t.loc}/2026-12/inv.jpg`;
    await t.call('PUT', `/api/files/${key}`, { token: t.manager.token, raw: new Uint8Array([1, 2, 3]), type: 'image/jpeg' });
    const r = await t.call('POST', '/api/invoices/read', { token: t.manager.token, body: { keys: [key] } });
    expect(r.status).toBe(200);
    expect(r.json.result.lines.length).toBeGreaterThan(0);
    expect(r.json.result.vendor_name).toMatch(/sample/);
  });
});
