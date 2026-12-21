// The server. It does four jobs:
//  1. Sign-in: phones register once with the store's setup code; staff sign in with a PIN.
//  2. Sync: phones send their changes and receive everyone else's (see sync.ts).
//  3. Invoice photos: stored in your R2 storage; optionally read by Claude.
//  4. Backups: one-tap download / restore, plus an automatic nightly copy.
// Everything else (the screens) is plain files served from dist/.

import { Hono, type Context, type Next } from 'hono';
import { todayIn } from '../src/shared/dates';
import { DEFAULT_AREAS, generateSample, type AreaKey } from '../src/shared/sample';
import { DEFAULT_LOCATION_SETTINGS, type AnyRecord, type Area, type Invoice, type Location, type Role, type Staff, type Vendor } from '../src/shared/types';
import { hashPin, isValidPin, LOCK_MINUTES, MAX_PIN_FAILS, randomHex, safeEqual, SESSION_DAYS, signToken, verifyToken } from './auth';
import { backupSummary, buildBackup, checkBackup, nightlyBackup, NIGHTLY_PREFIX, restoreBackup, SAFETY_PREFIX, type BackupFile } from './backup';
import type { Env, Session } from './env';
import { readerEnabled, readInvoice } from './reader';
import { sampleInvoiceSvg } from './sampleImage';
import { applyMutations, clearSample, MAX_MUTATIONS_PER_REQUEST, pullRecords, systemWrite, type Mutation } from './sync';

type Vars = { session: Session; deviceId: string; deviceLoc: string };
type C = Context<{ Bindings: Env; Variables: Vars }>;

const app = new Hono<{ Bindings: Env; Variables: Vars }>();

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const UPLOAD_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']);
const DAILY_READ_LIMIT = 150;
const REGISTER_MAX_FAILS = 10;

class ApiError extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 | 503, message: string, public code?: string) {
    super(message);
  }
}
const fail = (status: ApiError['status'], message: string, code?: string): never => {
  throw new ApiError(status, message, code);
};

app.onError((err, c) => {
  if (err instanceof ApiError) return c.json({ error: err.message, code: err.code }, err.status);
  console.error(err);
  return c.json({ error: 'Something went wrong on the server. Please try again.' }, 500);
});

app.use('/api/*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
});

// ---------- helpers ----------

function secret(c: C): string {
  const s = c.env.SESSION_SECRET;
  if (!s || s.length < 16) fail(503, 'The server isn’t finished being set up (SESSION_SECRET is missing). See docs/DEPLOY.md.', 'not-configured');
  return s!;
}

async function body<T>(c: C): Promise<T> {
  try {
    return (await c.req.json()) as T;
  } catch {
    return fail(400, 'The request was not understood.');
  }
}

async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

const setSetting = (db: D1Database, key: string, value: string) =>
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value);

async function getRecord<T extends AnyRecord>(db: D1Database, id: string): Promise<T | null> {
  const row = await db.prepare('SELECT data, deleted FROM records WHERE id = ?').bind(id).first<{ data: string; deleted: number }>();
  if (!row || row.deleted) return null;
  return JSON.parse(row.data) as T;
}

const canUseLocation = (s: Staff, locationId: string) => !s.locationIds?.length || s.locationIds.includes(locationId);

function cleanText(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

async function hashCode(code: string) {
  const salt = randomHex(16);
  return JSON.stringify({ salt, hash: await hashPin(code.trim().toUpperCase(), salt) });
}

async function checkCode(code: string, stored: string): Promise<boolean> {
  try {
    const { salt, hash } = JSON.parse(stored) as { salt: string; hash: string };
    return safeEqual(await hashPin(code.trim().toUpperCase(), salt), hash);
  } catch {
    return false;
  }
}

async function sessionToken(c: C, staffId: string, deviceId: string, locationId: string) {
  return signToken({ kind: 'session', sid: staffId, did: deviceId, loc: locationId, iat: Date.now(), exp: Date.now() + SESSION_DAYS * 86_400_000 }, secret(c));
}

const publicStaff = (s: Staff) => ({ id: s.id, name: s.name, role: s.role, sample: !!s.sample });

// ---------- auth middleware ----------

/** A registered phone (device pass) — enough to show the staff list and accept a PIN. */
async function requireDevice(c: C, next: Next) {
  const p = await verifyToken(c.req.header('x-device'), secret(c));
  if (!p || p.kind !== 'device') return fail(401, 'This phone needs to be set up again with the store’s setup code.', 'device-unknown');
  const dev = await c.env.DB.prepare('SELECT revoked FROM devices WHERE id = ?').bind(p.did).first<{ revoked: number }>();
  if (!dev || dev.revoked) return fail(401, 'This phone was removed from the store. Set it up again with the setup code.', 'device-unknown');
  c.set('deviceId', p.did);
  c.set('deviceLoc', p.loc);
  await next();
}

/** A signed-in person. Their role is re-read on every request, so changes apply at once. */
async function requireSession(c: C, next: Next) {
  const token = (c.req.header('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const p = await verifyToken(token, secret(c));
  if (!p || p.kind !== 'session') return fail(401, 'Please sign in again.', 'signed-out');
  const [dev, staffRow] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT revoked FROM devices WHERE id = ?').bind(p.did),
    c.env.DB.prepare("SELECT data, deleted FROM records WHERE id = ? AND type = 'staff'").bind(p.sid),
  ]);
  const d = dev.results?.[0] as { revoked: number } | undefined;
  if (!d || d.revoked) return fail(401, 'This phone was removed from the store. Set it up again with the setup code.', 'device-unknown');
  const sr = staffRow.results?.[0] as { data: string; deleted: number } | undefined;
  const staff = sr && !sr.deleted ? (JSON.parse(sr.data) as Staff) : null;
  if (!staff || !staff.active || !canUseLocation(staff, p.loc)) return fail(401, 'Your sign-in is no longer active. Ask a manager.', 'signed-out');
  c.set('session', { staffId: staff.id, deviceId: p.did, locationId: p.loc, role: staff.role, name: staff.name });
  await next();
}

const allow = (...roles: Role[]) => async (c: C, next: Next) => {
  if (!roles.includes(c.get('session').role)) return fail(403, roles.length === 1 && roles[0] === 'manager' ? 'Only a manager can do this.' : 'Your account can’t do this.');
  await next();
};

// ---------- status & first-time setup ----------

app.get('/api/status', async (c) => {
  const done = await getSetting(c.env.DB, 'setup_done').catch(() => null);
  return c.json({
    setupNeeded: !done,
    configured: !!c.env.SESSION_SECRET && c.env.SESSION_SECRET.length >= 16,
    readerEnabled: readerEnabled(c.env),
    serverTime: new Date().toISOString(),
  });
});

interface SetupBody {
  setupKey: string;
  storeName: string;
  timezone: string;
  managerName: string;
  pin: string;
  setupCode: string;
  deviceName?: string;
  sample?: boolean;
}

app.post('/api/setup', async (c) => {
  const b = await body<SetupBody>(c);
  const db = c.env.DB;
  secret(c);
  if (!c.env.SETUP_KEY) fail(503, 'The server’s SETUP_KEY isn’t set. See docs/DEPLOY.md.', 'not-configured');
  if (!b.setupKey || !safeEqual(String(b.setupKey).trim(), c.env.SETUP_KEY!.trim())) fail(403, 'That setup key is not right.');
  const storeName = cleanText(b.storeName, 80);
  const managerName = cleanText(b.managerName, 60);
  const timezone = cleanText(b.timezone, 60) || DEFAULT_LOCATION_SETTINGS.timezone;
  const setupCode = cleanText(b.setupCode, 40);
  if (!storeName) fail(400, 'Enter the store’s name.');
  if (!managerName) fail(400, 'Enter your name.');
  if (!isValidPin(b.pin)) fail(400, 'PINs are exactly 4 digits.');
  if (setupCode.length < 6) fail(400, 'The phone setup code must be at least 6 characters.');
  if (!validTimezone(timezone)) fail(400, 'Unknown time zone.');

  // Claim setup first so two people can't run it at once
  try {
    await db.prepare("INSERT INTO settings (key, value) VALUES ('setup_done', 'in-progress')").run();
  } catch {
    fail(409, 'This store is already set up. Sign in instead.', 'already-setup');
  }
  try {
    const result = await createStore(c, { storeName, timezone, managerName, pin: b.pin, setupCode, deviceName: cleanText(b.deviceName, 60), sample: !!b.sample });
    await setSetting(db, 'setup_done', '1').run();
    return c.json(result);
  } catch (err) {
    await db.prepare("DELETE FROM settings WHERE key = 'setup_done'").run();
    throw err;
  }
});

async function createStore(c: C, a: { storeName: string; timezone: string; managerName: string; pin: string; setupCode: string; deviceName: string; sample: boolean }) {
  const db = c.env.DB;
  const locId = `loc_${randomHex(6)}`;
  const managerId = `staff_${randomHex(6)}`;
  const deviceId = `dev_${randomHex(8)}`;
  const now = new Date().toISOString();
  const location = newLocation(locId, a.storeName, a.timezone);
  const { areas, areaKeys } = defaultAreas(locId);
  const manager: Staff = { id: managerId, type: 'staff', locationId: null, name: a.managerName, role: 'manager', active: true, locationIds: [] };
  const sys = { staffId: managerId, deviceId };
  const records: AnyRecord[] = [location, manager];
  const auth: { id: string; pin: string }[] = [{ id: managerId, pin: a.pin }];
  let finalAreas: Area[] = areas;
  let draftSvg: { key: string; svg: string } | null = null;

  if (a.sample) {
    const people: { name: string; role: Role; pin: string }[] = [
      { name: 'Alex (sample)', role: 'counter', pin: '1111' },
      { name: 'Jordan (sample)', role: 'counter', pin: '2222' },
      { name: 'Sam (sample owner)', role: 'owner', pin: '3333' },
    ];
    const extra: Staff[] = people.map((p, i) => ({ id: `staff_sample_${i + 1}_${randomHex(3)}`, type: 'staff', locationId: null, name: p.name, role: p.role, active: true, locationIds: [], sample: true }));
    extra.forEach((s, i) => auth.push({ id: s.id, pin: people[i].pin }));
    records.push(...extra);
    const key = `files/${locId}/sample/sample-draft-invoice.svg`;
    const sample = generateSample({
      location,
      areas,
      areaKeys,
      managerId,
      counterIds: extra.filter((s) => s.role === 'counter').map((s) => s.id),
      today: todayIn(a.timezone),
      draftAttachment: { key, name: 'Sample invoice photo', contentType: 'image/svg+xml', size: 0 },
    });
    finalAreas = sample.areas;
    records.push(...sample.records);
    const draft = sample.records.find((r) => r.id === sample.draftInvoiceId) as Invoice | undefined;
    if (draft) {
      const vendor = sample.records.find((r) => r.id === draft.vendorId) as Vendor | undefined;
      draftSvg = { key, svg: sampleInvoiceSvg(draft, vendor?.name ?? 'Sample vendor') };
      const att = draft.attachments.find((x) => x.key === key);
      if (att) att.size = draftSvg.svg.length;
    }
  }
  records.splice(1, 0, ...finalAreas);
  await systemWrite(db, sys, records, a.sample ? 'Store set up (with sample data)' : 'Store set up');

  const authStmts = await Promise.all(
    auth.map(async ({ id, pin }) => {
      const salt = randomHex(16);
      return db.prepare('INSERT INTO auth_staff (staff_id, pin_hash, pin_salt, failed, locked_until) VALUES (?, ?, ?, 0, NULL)').bind(id, await hashPin(pin, salt), salt);
    }),
  );
  const epoch = crypto.randomUUID();
  await db.batch([
    ...authStmts,
    db.prepare('INSERT INTO devices (id, location_id, name, created_at, created_by, last_seen, revoked) VALUES (?, ?, ?, ?, ?, ?, 0)').bind(deviceId, locId, a.deviceName || 'First phone', now, managerId, now),
    setSetting(db, `setupcode:${locId}`, await hashCode(a.setupCode)),
    setSetting(db, 'data_epoch', epoch),
  ]);
  if (draftSvg) await c.env.FILES.put(draftSvg.key, draftSvg.svg, { httpMetadata: { contentType: 'image/svg+xml' } });

  return {
    deviceToken: await signToken({ kind: 'device', did: deviceId, loc: locId, iat: Date.now() }, secret(c)),
    sessionToken: await sessionToken(c, managerId, deviceId, locId),
    staff: publicStaff(manager),
    locationId: locId,
    epoch,
  };
}

function newLocation(id: string, name: string, timezone: string): Location {
  return { id, type: 'location', locationId: id, name, ...DEFAULT_LOCATION_SETTINGS, timezone };
}

function defaultAreas(locId: string) {
  const areaKeys = {} as Record<AreaKey, string>;
  const areas: Area[] = DEFAULT_AREAS.map((a, i) => {
    const id = `area_${a.key}_${locId.slice(4)}`;
    areaKeys[a.key] = id;
    return { id, type: 'area', locationId: locId, name: a.name, sortOrder: i, itemOrder: [], ...(a.offsite ? { offsite: true } : {}) };
  });
  return { areas, areaKeys };
}

// ---------- phones ----------

app.post('/api/device/register', async (c) => {
  const b = await body<{ setupCode: string; deviceName?: string }>(c);
  const db = c.env.DB;
  secret(c);
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const failKey = `regfail:${ip}`;
  const failRaw = await getSetting(db, failKey);
  const failState = failRaw ? (JSON.parse(failRaw) as { n: number; until: number }) : { n: 0, until: 0 };
  if (failState.until > Date.now()) fail(429, 'Too many wrong codes. Wait 15 minutes and try again.');
  const code = cleanText(b.setupCode, 40);
  const rows = await db.prepare("SELECT key, value FROM settings WHERE key LIKE 'setupcode:%'").all<{ key: string; value: string }>();
  let locId: string | null = null;
  for (const r of rows.results ?? []) {
    if (code && (await checkCode(code, r.value))) {
      locId = r.key.slice('setupcode:'.length);
      break;
    }
  }
  if (!locId) {
    const n = failState.n + 1;
    await setSetting(db, failKey, JSON.stringify({ n: n >= REGISTER_MAX_FAILS ? 0 : n, until: n >= REGISTER_MAX_FAILS ? Date.now() + 15 * 60_000 : 0 })).run();
    fail(403, 'That setup code isn’t right. Ask a manager for the store’s phone setup code.');
  }
  if (failRaw) await db.prepare('DELETE FROM settings WHERE key = ?').bind(failKey).run();
  const deviceId = `dev_${randomHex(8)}`;
  const now = new Date().toISOString();
  await db
    .prepare('INSERT INTO devices (id, location_id, name, created_at, created_by, last_seen, revoked) VALUES (?, ?, ?, ?, NULL, ?, 0)')
    .bind(deviceId, locId, cleanText(b.deviceName, 60) || 'Phone', now, now)
    .run();
  return c.json({ deviceToken: await signToken({ kind: 'device', did: deviceId, loc: locId!, iat: Date.now() }, secret(c)), locationId: locId });
});

/** What the sign-in screen needs: the store name and who can sign in here. */
app.get('/api/device/info', requireDevice, async (c) => {
  const db = c.env.DB;
  const loc = await getRecord<Location>(db, c.get('deviceLoc'));
  const rows = await db.prepare("SELECT data FROM records WHERE type = 'staff' AND deleted = 0").all<{ data: string }>();
  const staff = (rows.results ?? [])
    .map((r) => JSON.parse(r.data) as Staff)
    .filter((s) => s.active && canUseLocation(s, c.get('deviceLoc')))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(publicStaff);
  return c.json({ location: loc ? { id: loc.id, name: loc.name } : null, staff, epoch: await getSetting(db, 'data_epoch') });
});

app.post('/api/login', requireDevice, async (c) => {
  const b = await body<{ staffId: string; pin: string }>(c);
  const db = c.env.DB;
  const staff = await getRecord<Staff>(db, String(b.staffId ?? ''));
  if (!staff || !staff.active || !canUseLocation(staff, c.get('deviceLoc'))) fail(403, 'That person can’t sign in here.');
  const auth = await db.prepare('SELECT pin_hash, pin_salt, failed, locked_until FROM auth_staff WHERE staff_id = ?').bind(staff!.id).first<{ pin_hash: string; pin_salt: string; failed: number; locked_until: number | null }>();
  if (!auth) fail(403, 'No PIN is set for this person yet. Ask a manager to set one.');
  if (auth!.locked_until && auth!.locked_until > Date.now()) {
    const mins = Math.ceil((auth!.locked_until - Date.now()) / 60_000);
    fail(429, `Too many wrong PINs. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`, 'locked');
  }
  const ok = isValidPin(b.pin) && safeEqual(await hashPin(b.pin, auth!.pin_salt), auth!.pin_hash);
  if (!ok) {
    const failed = auth!.failed + 1;
    const locked = failed >= MAX_PIN_FAILS ? Date.now() + LOCK_MINUTES * 60_000 : null;
    await db.prepare('UPDATE auth_staff SET failed = ?, locked_until = ? WHERE staff_id = ?').bind(locked ? 0 : failed, locked, staff!.id).run();
    const left = MAX_PIN_FAILS - failed;
    fail(403, locked ? `Too many wrong PINs. Locked for ${LOCK_MINUTES} minutes.` : `Wrong PIN. ${left} tr${left === 1 ? 'y' : 'ies'} left.`, locked ? 'locked' : 'wrong-pin');
  }
  await db.batch([
    db.prepare('UPDATE auth_staff SET failed = 0, locked_until = NULL WHERE staff_id = ?').bind(staff!.id),
    db.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').bind(new Date().toISOString(), c.get('deviceId')),
  ]);
  return c.json({ sessionToken: await sessionToken(c, staff!.id, c.get('deviceId'), c.get('deviceLoc')), staff: publicStaff(staff!), locationId: c.get('deviceLoc') });
});

/**
 * Forgot PIN, for managers: the server's SETUP_KEY (from deploying) lets a
 * manager set a new PIN on a registered phone, so the store can't get locked
 * out when the only manager forgets theirs. Wrong keys are rate-limited.
 */
app.post('/api/pin/recover', requireDevice, async (c) => {
  const b = await body<{ staffId: string; setupKey: string; pin: string }>(c);
  const db = c.env.DB;
  if (!c.env.SETUP_KEY) fail(503, 'The server’s SETUP_KEY isn’t set. See docs/DEPLOY.md.', 'not-configured');
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const failKey = `regfail:pin:${ip}`; // "regfail:" keys are left out of backups
  const failRaw = await getSetting(db, failKey);
  const failState = failRaw ? (JSON.parse(failRaw) as { n: number; until: number }) : { n: 0, until: 0 };
  if (failState.until > Date.now()) fail(429, 'Too many wrong setup keys. Wait 15 minutes and try again.');
  const staff = await getRecord<Staff>(db, String(b.staffId ?? ''));
  if (!staff || !staff.active || !canUseLocation(staff, c.get('deviceLoc'))) fail(403, 'That person can’t sign in here.');
  if (staff!.role !== 'manager') fail(403, 'Only managers can reset their PIN this way. Ask a manager to set a new PIN for you.');
  if (!isValidPin(b.pin)) fail(400, 'PINs are exactly 4 digits.');
  if (!b.setupKey || !safeEqual(String(b.setupKey).trim(), c.env.SETUP_KEY!.trim())) {
    const n = failState.n + 1;
    await setSetting(db, failKey, JSON.stringify({ n: n >= MAX_PIN_FAILS ? 0 : n, until: n >= MAX_PIN_FAILS ? Date.now() + 15 * 60_000 : 0 })).run();
    fail(403, 'That setup key isn’t right. It’s the SETUP_KEY chosen when the app was put online.');
  }
  if (failRaw) await db.prepare('DELETE FROM settings WHERE key = ?').bind(failKey).run();
  const salt = randomHex(16);
  await db.batch([
    db
      .prepare('INSERT INTO auth_staff (staff_id, pin_hash, pin_salt, failed, locked_until) VALUES (?, ?, ?, 0, NULL) ON CONFLICT(staff_id) DO UPDATE SET pin_hash = excluded.pin_hash, pin_salt = excluded.pin_salt, failed = 0, locked_until = NULL')
      .bind(staff!.id, await hashPin(b.pin, salt), salt),
    db
      .prepare("INSERT INTO changes (mutation_id, record_id, record_type, location_id, staff_id, device_id, action, summary, server_at) VALUES (?, ?, 'staff', NULL, ?, ?, 'pin', ?, ?)")
      .bind(`pin_${randomHex(8)}`, staff!.id, staff!.id, c.get('deviceId'), 'Reset their own PIN with the setup key', new Date().toISOString()),
  ]);
  return c.json({ ok: true });
});

// ---------- everything below needs a signed-in person ----------

const authed = new Hono<{ Bindings: Env; Variables: Vars }>();
authed.use('*', requireSession);

authed.get('/me', (c) => c.json({ session: c.get('session') }));

/** Set a PIN: managers for anyone; everyone for themselves (with their current PIN). */
authed.post('/staff/pin', async (c) => {
  const b = await body<{ staffId: string; pin: string; currentPin?: string }>(c);
  const s = c.get('session');
  const db = c.env.DB;
  if (!isValidPin(b.pin)) fail(400, 'PINs are exactly 4 digits.');
  const target = await getRecord<Staff>(db, String(b.staffId ?? ''));
  if (!target) fail(404, 'That person isn’t in the staff list yet. Save them first (you may need a connection).');
  const self = target!.id === s.staffId;
  if (!self && s.role !== 'manager') fail(403, 'Only a manager can set someone else’s PIN.');
  const auth = await db.prepare('SELECT pin_hash, pin_salt FROM auth_staff WHERE staff_id = ?').bind(target!.id).first<{ pin_hash: string; pin_salt: string }>();
  if (self && s.role !== 'manager') {
    if (!auth || !isValidPin(b.currentPin) || !safeEqual(await hashPin(b.currentPin!, auth.pin_salt), auth.pin_hash)) fail(403, 'Your current PIN isn’t right.');
  }
  const salt = randomHex(16);
  await db
    .prepare('INSERT INTO auth_staff (staff_id, pin_hash, pin_salt, failed, locked_until) VALUES (?, ?, ?, 0, NULL) ON CONFLICT(staff_id) DO UPDATE SET pin_hash = excluded.pin_hash, pin_salt = excluded.pin_salt, failed = 0, locked_until = NULL')
    .bind(target!.id, await hashPin(b.pin, salt), salt)
    .run();
  await db
    .prepare("INSERT INTO changes (mutation_id, record_id, record_type, location_id, staff_id, device_id, action, summary, server_at) VALUES (?, ?, 'staff', NULL, ?, ?, 'pin', ?, ?)")
    .bind(`pin_${randomHex(8)}`, target!.id, s.staffId, s.deviceId, self ? 'Changed their own PIN' : `Set PIN for ${target!.name}`, new Date().toISOString())
    .run();
  return c.json({ ok: true });
});

authed.get('/staff/pins', allow('manager'), async (c) => {
  const rows = await c.env.DB.prepare('SELECT staff_id, locked_until FROM auth_staff').all<{ staff_id: string; locked_until: number | null }>();
  return c.json({ staff: (rows.results ?? []).map((r) => ({ staffId: r.staff_id, locked: !!r.locked_until && r.locked_until > Date.now() })) });
});

authed.post('/session/location', async (c) => {
  const b = await body<{ locationId: string }>(c);
  const s = c.get('session');
  const db = c.env.DB;
  const loc = await getRecord<Location>(db, String(b.locationId ?? ''));
  if (!loc || loc.type !== 'location') fail(404, 'Unknown store.');
  const staff = await getRecord<Staff>(db, s.staffId);
  if (!staff || !canUseLocation(staff, loc!.id)) fail(403, 'You don’t have access to that store.');
  return c.json({ sessionToken: await sessionToken(c, s.staffId, s.deviceId, loc!.id), locationId: loc!.id });
});

authed.post('/locations', allow('manager'), async (c) => {
  const b = await body<{ name: string; timezone?: string; setupCode: string }>(c);
  const s = c.get('session');
  const name = cleanText(b.name, 80);
  const timezone = cleanText(b.timezone, 60) || DEFAULT_LOCATION_SETTINGS.timezone;
  const code = cleanText(b.setupCode, 40);
  if (!name) fail(400, 'Enter the new store’s name.');
  if (!validTimezone(timezone)) fail(400, 'Unknown time zone.');
  if (code.length < 6) fail(400, 'The phone setup code must be at least 6 characters.');
  const locId = `loc_${randomHex(6)}`;
  const { areas } = defaultAreas(locId);
  await systemWrite(c.env.DB, s, [newLocation(locId, name, timezone), ...areas], `Added store ${name}`);
  await setSetting(c.env.DB, `setupcode:${locId}`, await hashCode(code)).run();
  return c.json({ locationId: locId });
});

authed.post('/setup-code', allow('manager'), async (c) => {
  const b = await body<{ code: string }>(c);
  const s = c.get('session');
  const code = cleanText(b.code, 40);
  if (code.length < 6) fail(400, 'The phone setup code must be at least 6 characters.');
  await c.env.DB.batch([
    setSetting(c.env.DB, `setupcode:${s.locationId}`, await hashCode(code)),
    c.env.DB
      .prepare("INSERT INTO changes (mutation_id, record_id, record_type, location_id, staff_id, device_id, action, summary, server_at) VALUES (?, ?, 'location', ?, ?, ?, 'setup-code', 'Changed the phone setup code', ?)")
      .bind(`code_${randomHex(8)}`, s.locationId, s.locationId, s.staffId, s.deviceId, new Date().toISOString()),
  ]);
  return c.json({ ok: true });
});

authed.get('/devices', allow('manager'), async (c) => {
  const rows = await c.env.DB.prepare('SELECT id, name, created_at, last_seen, revoked FROM devices WHERE location_id = ? ORDER BY created_at').bind(c.get('session').locationId).all();
  return c.json({ devices: rows.results ?? [], current: c.get('session').deviceId });
});

authed.post('/devices/:id/revoke', allow('manager'), async (c) => {
  const s = c.get('session');
  const id = c.req.param('id') ?? '';
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE devices SET revoked = 1 WHERE id = ? AND location_id = ?').bind(id, s.locationId),
    c.env.DB
      .prepare("INSERT INTO changes (mutation_id, record_id, record_type, location_id, staff_id, device_id, action, summary, server_at) VALUES (?, ?, 'device', ?, ?, ?, 'revoke', 'Removed a phone', ?)")
      .bind(`rev_${randomHex(8)}`, id, s.locationId, s.staffId, s.deviceId, new Date().toISOString()),
  ]);
  return c.json({ ok: true });
});

// ---------- sync ----------

authed.post('/sync', async (c) => {
  const b = await body<{ mutations?: Mutation[]; cursor?: number; epoch?: string | null; limit?: number }>(c);
  const s = c.get('session');
  const db = c.env.DB;
  const epoch = await getSetting(db, 'data_epoch');
  if (b.epoch && epoch && b.epoch !== epoch) {
    // Data was restored from a backup since this phone last synced: start over.
    return c.json({ epochChanged: true, epoch, results: [], records: [], cursor: 0, more: true });
  }
  const mutations = Array.isArray(b.mutations) ? b.mutations.slice(0, MAX_MUTATIONS_PER_REQUEST) : [];
  const results = mutations.length ? await applyMutations(db, s, mutations) : [];
  const cursor = Number.isFinite(b.cursor) ? Number(b.cursor) : 0;
  const pulled = await pullRecords(db, s.locationId, cursor, Math.min(Math.max(Number(b.limit) || 2000, 100), 5000));
  return c.json({ epoch, results, ...pulled, me: { id: s.staffId, name: s.name, role: s.role, locationId: s.locationId }, serverTime: new Date().toISOString() });
});

// ---------- invoice photos ----------

const fileKeyOk = (key: string, locationId: string) => key.startsWith(`files/${locationId}/`) && /^[A-Za-z0-9_\-./]+$/.test(key) && !key.includes('..') && key.length < 300;

authed.put('/files/:key{.+}', allow('manager'), async (c) => {
  const s = c.get('session');
  const key = c.req.param('key') ?? '';
  if (!fileKeyOk(key, s.locationId)) fail(400, 'Bad file name.');
  const type = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!UPLOAD_TYPES.has(type)) fail(400, 'Only photos (JPEG, PNG, WebP, HEIC) and PDFs can be attached.');
  const data = await c.req.arrayBuffer();
  if (!data.byteLength) fail(400, 'The file is empty.');
  if (data.byteLength > MAX_UPLOAD_BYTES) fail(413, 'That file is over 15 MB. Try a smaller photo.');
  await c.env.FILES.put(key, data, { httpMetadata: { contentType: type }, customMetadata: { by: s.staffId, at: new Date().toISOString() } });
  return c.json({ ok: true, key, size: data.byteLength });
});

authed.get('/files/:key{.+}', async (c) => {
  const s = c.get('session');
  const key = c.req.param('key') ?? '';
  if (!fileKeyOk(key, s.locationId)) fail(404, 'File not found.');
  const obj = await c.env.FILES.get(key);
  if (!obj) fail(404, 'File not found.');
  return new Response(obj!.body, {
    headers: {
      'Content-Type': obj!.httpMetadata?.contentType ?? 'application/octet-stream',
      'Cache-Control': 'private, max-age=31536000, immutable',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

authed.post('/invoices/read', allow('manager'), async (c) => {
  const b = await body<{ keys: string[] }>(c);
  const s = c.get('session');
  const db = c.env.DB;
  if (!readerEnabled(c.env)) fail(503, 'Invoice reading isn’t turned on. Type the invoice in, or see docs/DEPLOY.md to turn it on.', 'reader-off');
  const keys = (Array.isArray(b.keys) ? b.keys : []).slice(0, 10);
  if (!keys.length) fail(400, 'Attach a photo or PDF first.');
  const day = new Date().toISOString().slice(0, 10);
  const countKey = `reads:${day}`;
  const used = Number(await getSetting(db, countKey)) || 0;
  if (used >= DAILY_READ_LIMIT) fail(429, `The daily limit of ${DAILY_READ_LIMIT} invoice readings is used up (it protects against surprise costs). Type this one in, or try tomorrow.`);
  const files: { data: ArrayBuffer; contentType: string }[] = [];
  for (const key of keys) {
    if (!fileKeyOk(key, s.locationId)) fail(400, 'Bad file name.');
    const obj = await c.env.FILES.get(key);
    if (!obj) fail(404, 'A photo hasn’t finished uploading yet. Try again in a moment.');
    files.push({ data: await obj!.arrayBuffer(), contentType: obj!.httpMetadata?.contentType ?? '' });
  }
  await db.batch([setSetting(db, countKey, String(used + 1)), db.prepare("DELETE FROM settings WHERE key LIKE 'reads:%' AND key < ?").bind(`reads:${day}`)]);
  try {
    return c.json({ result: await readInvoice(c.env, files) });
  } catch (err) {
    console.error('invoice read failed', err);
    const msg = (err as Error).message ?? '';
    fail(502 as 500, msg && msg.length < 200 && !/api[_ -]?key|401|authentication/i.test(msg) ? msg : 'The invoice couldn’t be read right now. Please enter it by hand.');
  }
});

// ---------- audit log ----------

authed.get('/audit', allow('manager', 'owner'), async (c) => {
  const s = c.get('session');
  const before = Number(c.req.query('before')) || Number.MAX_SAFE_INTEGER;
  const limit = Math.min(Number(c.req.query('limit')) || 100, 300);
  const recordId = c.req.query('recordId');
  const staffId = c.req.query('staffId');
  const type = c.req.query('type');
  const where = ['seq < ?', '(location_id = ? OR location_id IS NULL)'];
  const params: unknown[] = [before, s.locationId];
  if (recordId) where.push('record_id = ?'), params.push(recordId);
  if (staffId) where.push('staff_id = ?'), params.push(staffId);
  if (type) where.push('record_type = ?'), params.push(type);
  const rows = await c.env.DB.prepare(
    `SELECT seq, record_id, record_type, staff_id, device_id, action, summary, before_data, after_data, client_at, server_at
     FROM changes WHERE ${where.join(' AND ')} ORDER BY seq DESC LIMIT ?`,
  )
    .bind(...params, limit)
    .all();
  return c.json({ entries: rows.results ?? [] });
});

// ---------- backup & restore ----------

const stamp = () => new Date().toISOString().replace(/[:]/g, '-').slice(0, 19);

authed.get('/backup', allow('manager', 'owner'), async (c) => {
  const s = c.get('session');
  const parts = await buildBackup(c.env.DB, { by: s.name });
  return new Response(new Blob(parts, { type: 'application/json' }), {
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="bsbagels-backup-${stamp()}.json"`,
      'Cache-Control': 'no-store',
    },
  });
});

authed.post('/restore/check', allow('manager'), async (c) => {
  const b = await body<BackupFile>(c);
  const problem = checkBackup(b);
  if (problem) fail(400, problem);
  return c.json({ ok: true, summary: backupSummary(b) });
});

authed.post('/restore', allow('manager'), async (c) => {
  const s = c.get('session');
  const db = c.env.DB;
  const b = await body<BackupFile>(c);
  const problem = checkBackup(b);
  if (problem) fail(400, problem);
  // Safety copy of what's there now
  const safety = await buildBackup(db, { kind: 'before-restore', by: s.name });
  const safetyKey = `${SAFETY_PREFIX}${stamp()}.json`;
  await c.env.FILES.put(safetyKey, new Blob(safety, { type: 'application/json' }), { httpMetadata: { contentType: 'application/json' } });
  const device = await db.prepare('SELECT * FROM devices WHERE id = ?').bind(s.deviceId).first<Record<string, unknown>>();
  const epoch = await restoreBackup(db, b, device);
  await db
    .prepare("INSERT INTO changes (mutation_id, record_id, record_type, location_id, staff_id, device_id, action, summary, server_at) VALUES (?, 'restore', 'backup', NULL, ?, ?, 'restore', ?, ?)")
    .bind(`restore_${randomHex(8)}`, s.staffId, s.deviceId, `Restored backup from ${b.createdAt} (safety copy: ${safetyKey})`, new Date().toISOString())
    .run();
  return c.json({ ok: true, epoch, safetyCopy: safetyKey, summary: backupSummary(b) });
});

authed.get('/backups', allow('manager', 'owner'), async (c) => {
  const [nightly, safety] = await Promise.all([c.env.FILES.list({ prefix: NIGHTLY_PREFIX, limit: 100 }), c.env.FILES.list({ prefix: SAFETY_PREFIX, limit: 100 })]);
  const map = (o: R2Object) => ({ name: o.key, size: o.size, uploaded: o.uploaded.toISOString() });
  return c.json({
    nightly: nightly.objects.map(map).sort((a, b) => b.name.localeCompare(a.name)),
    safety: safety.objects.map(map).sort((a, b) => b.name.localeCompare(a.name)),
  });
});

authed.get('/backups/:name{.+}', allow('manager', 'owner'), async (c) => {
  const name = c.req.param('name') ?? '';
  if (!(name.startsWith(NIGHTLY_PREFIX) || name.startsWith(SAFETY_PREFIX)) || name.includes('..')) fail(404, 'Backup not found.');
  const obj = await c.env.FILES.get(name);
  if (!obj) fail(404, 'Backup not found.');
  return new Response(obj!.body, {
    headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="bsbagels-${name.split('/').slice(-2).join('-')}"`, 'Cache-Control': 'no-store' },
  });
});

authed.post('/backups/now', allow('manager'), async (c) => {
  await nightlyBackup(c.env.DB, c.env.FILES, new Date().toISOString().slice(0, 10));
  return c.json({ ok: true });
});

// ---------- sample data ----------

authed.post('/sample/clear', allow('manager'), async (c) => {
  const s = c.get('session');
  const me = await getRecord<Staff>(c.env.DB, s.staffId);
  if (me?.sample) fail(400, 'Sign in as yourself (not a sample person) to remove the sample data.');
  await clearSample(c.env.DB, s);
  const list = await c.env.FILES.list({ prefix: `files/${s.locationId}/sample/` });
  if (list.objects.length) await c.env.FILES.delete(list.objects.map((o) => o.key));
  return c.json({ ok: true });
});

app.route('/api', authed);

app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404));
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

export { app };
