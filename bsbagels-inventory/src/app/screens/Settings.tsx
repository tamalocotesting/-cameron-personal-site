// Settings: store options, staff & PINs, storage areas, stores, phones,
// backup & restore, the change log, sample data, and your own PIN.

import {
  Archive,
  BookOpen,
  ArrowDown,
  ArrowUp,
  Building2,
  DatabaseBackup,
  FlaskConical,
  History as HistoryIcon,
  KeyRound,
  LogOut,
  MapPin,
  Pencil,
  Moon,
  Smartphone,
  Store,
  Trash2,
  UserRound,
  Users,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SyncPill } from '../App';
import { ask, Badge, Banner, Empty, Group, MoneyField, NumberField, PageTitle, Row, Segmented, SelectField, Sheet, TextField, ToggleRow, TopBar } from '../components/ui';
import { newId, ROLE_LABEL, type Area, type Location, type Role, type Staff } from '../../shared/types';
import { api, ApiError, getAuth, setAuth } from '../lib/api';
import { useData, type AppData } from '../lib/data';
import { download, pluralize } from '../lib/logic';
import { go, useRoute } from '../lib/router';
import { getThemePref, setThemePref, type ThemePref } from '../lib/theme';
import { hasAnyPending, hasPending, save, setEpoch, sync, toast, useSyncStatus, wipeLocal } from '../lib/store';

const TIMEZONES = [
  ['America/Indiana/Indianapolis', 'Indiana (Eastern)'],
  ['America/New_York', 'Eastern'],
  ['America/Chicago', 'Central'],
  ['America/Denver', 'Mountain'],
  ['America/Phoenix', 'Arizona'],
  ['America/Los_Angeles', 'Pacific'],
  ['America/Anchorage', 'Alaska'],
  ['Pacific/Honolulu', 'Hawaii'],
];
const tzOptions = (cur: string) => [...(TIMEZONES.some(([v]) => v === cur) ? [] : [[cur, cur]]), ...TIMEZONES].map(([value, label]) => ({ value, label }));

const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
const isPin = (p: string) => /^\d{4}$/.test(p);
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');

export function SettingsRouter({ parts }: { parts: string[] }) {
  const role = getAuth().staff?.role ?? 'counter';
  const mgr = role === 'manager';
  const page = parts[0];
  const managerOnly = ['store', 'staff', 'areas', 'stores', 'phones', 'data'];
  if (page && managerOnly.includes(page) && !mgr) return <SettingsHome />;
  if (page && ['audit', 'backup'].includes(page) && role === 'counter') return <SettingsHome />;
  switch (page) {
    case 'store':
      return <StoreSettings />;
    case 'staff':
      return <StaffSettings />;
    case 'areas':
      return <AreaSettings />;
    case 'stores':
      return <StoresSettings />;
    case 'phones':
      return <PhoneSettings />;
    case 'backup':
      return <BackupSettings />;
    case 'audit':
      return <AuditLog />;
    case 'data':
      return <SampleSettings />;
    case 'pin':
      return <MyPin />;
    default:
      return <SettingsHome />;
  }
}

async function signOut(forget = false) {
  if (hasAnyPending()) {
    const r = await ask({
      title: 'Some changes haven’t synced yet',
      message: forget
        ? 'Forgetting this phone now deletes those changes for good. Get a connection and wait for “Saved” first.'
        : 'They’re saved on this phone and will still sync the next time anyone signs in here with a connection. If you’re online, wait a moment for “Saved” first.',
      confirm: forget ? 'Forget phone anyway' : 'Sign out anyway',
      danger: true,
    });
    if (!r.ok) return;
  }
  if (forget) {
    const r = await ask({ title: 'Forget this phone?', message: 'It will need the phone setup code to be used again. Data on this phone is cleared.', confirm: 'Forget this phone', danger: true });
    if (!r.ok) return;
    await wipeLocal();
    setAuth({ deviceToken: null, sessionToken: null, staff: null, locationId: null });
  } else setAuth({ sessionToken: null, staff: null });
  go('/', { replace: true });
}

function SettingsHome() {
  const data = useData();
  const me = getAuth().staff;
  const role = me?.role ?? 'counter';
  const mgr = role === 'manager';
  const [theme, setTheme] = useState<ThemePref>(getThemePref());
  const reader = localStorage.getItem('bsb.reader') === '1';
  return (
    <>
      <TopBar title="Settings" right={<SyncPill />} />
      <div className="page">
        <PageTitle sub={`${me?.name} · ${ROLE_LABEL[role]} · ${data.location.name}`}>Settings</PageTitle>
        {mgr ? (
          <Group title="Store">
            <Row icon={<Store size={18} />} title="Store settings" sub="Name, time zone, count timing, alert thresholds" href="/settings/store" />
            <Row icon={<MapPin size={18} />} title="Storage areas" sub={`${pluralize(data.areas.length, 'area')}, in walking order`} href="/settings/areas" />
            <Row icon={<Users size={18} />} title="Staff & PINs" sub={pluralize(data.staff.filter((s) => s.active).length, 'active person', 'active people')} href="/settings/staff" />
            <Row icon={<Smartphone size={18} />} title="Phones & setup code" sub="Phones signed in at this store" href="/settings/phones" />
            <Row icon={<Building2 size={18} />} title="Stores" sub={data.locations.length > 1 ? `${data.locations.length} stores · switch or add` : 'Add your second store'} href="/settings/stores" />
          </Group>
        ) : null}
        {role !== 'counter' ? (
          <Group title="Data">
            <Row icon={<DatabaseBackup size={18} />} title="Backup & restore" sub="Download everything in one file" href="/settings/backup" />
            <Row icon={<HistoryIcon size={18} />} title="Change log" sub="Who changed what, and when" href="/settings/audit" />
            {mgr && data.hasSample ? <Row icon={<FlaskConical size={18} />} iconColor="var(--violet)" title="Remove sample data" sub="Clear the placeholders before real use" href="/settings/data" /> : null}
          </Group>
        ) : null}
        {role === 'counter' && data.locations.length > 1 ? (
          <Group title="Store">
            <Row icon={<Building2 size={18} />} title="Switch store" sub={data.location.name} href="/settings/stores" />
          </Group>
        ) : null}
        <Group title="This phone">
          <div style={{ padding: '10px 16px' }}>
            <div className="small muted" style={{ marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Moon size={14} /> Appearance
            </div>
            <Segmented<ThemePref>
              label="Appearance"
              value={theme}
              onChange={(t) => {
                setTheme(t);
                setThemePref(t);
              }}
              options={[
                { value: 'auto', label: 'Automatic' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
          </div>
          <Row icon={<KeyRound size={18} />} title="Change my PIN" href="/settings/pin" />
          <Row icon={<UserRound size={18} />} title="Switch person" sub="Back to the “Who’s using this phone?” list" onClick={() => void signOut()} />
          {mgr ? <Row icon={<LogOut size={18} />} iconColor="var(--red)" title="Forget this phone" sub="For a lost or replaced phone, use Phones instead" onClick={() => void signOut(true)} /> : null}
        </Group>
        <Group>
          <Row icon={<BookOpen size={18} />} title="Staff guide" sub="One page on how to count — print it for the walk-in door" onClick={() => window.open('/staff-guide.html', '_blank', 'noopener')} />
        </Group>
        {mgr ? (
          <p className="small muted" style={{ padding: '0 4px' }}>
            Invoice reading by Claude: {reader ? 'on' : 'off (no API key set on the server)'}.
          </p>
        ) : null}
      </div>
    </>
  );
}

function Sub({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
  return (
    <>
      <TopBar title={title} backTo="/settings" backLabel="Settings" right={<SyncPill />} />
      <div className={`page ${wide ? 'wide' : ''}`}>
        <PageTitle>{title}</PageTitle>
        {children}
      </div>
    </>
  );
}

// ---------- store settings ----------

function StoreSettings() {
  const data = useData();
  const loc = data.locations.find((l) => l.id === data.locationId);
  if (!loc) return <Sub title="Store settings">{<Empty title="Store not loaded yet" />}</Sub>;
  const set = (patch: Partial<Location>, summary: string) => void save({ ...loc, ...patch }, summary);
  return (
    <Sub title="Store settings">
      <Group>
        <TextField label="Store name" value={loc.name} onChange={(v) => v.trim() && set({ name: v }, `Renamed store to ${v}`)} />
        <SelectField label="Time zone" value={loc.timezone} onChange={(v) => set({ timezone: v }, `Time zone: ${v}`)} options={tzOptions(loc.timezone)} />
      </Group>
      <Group title="When you count" foot="Decides which deliveries count toward the month. If you count the morning of the 1st, deliveries on the 1st go to the new month only if they arrived after the count — the app asks.">
        <div style={{ padding: '10px 16px' }}>
          <Segmented
            label="Count timing"
            value={loc.countTiming}
            onChange={(v) => set({ countTiming: v }, `Count timing: ${v}`)}
            options={[
              { value: 'after-close-last-day', label: 'After close, last day' },
              { value: 'before-open-first-day', label: 'Before open, 1st' },
            ]}
          />
        </div>
        <NumberField label="Cutoff window (days)" value={loc.cutoffWindowDays} decimals={false} onChange={(v) => v != null && v >= 0 && v <= 10 && set({ cutoffWindowDays: Math.round(v) }, `Cutoff window: ${v} days`)} hint="Invoices delivered this close to month-end are shown for a second look." />
      </Group>
      <Group title="Alerts" foot="Price changes are flagged when an approved invoice line differs from the item’s last cost by more than this. Big count changes are flagged when an item moves by more than the % AND the dollar amount versus last month.">
        <NumberField label="Price change alert (%)" value={loc.priceChangePct} onChange={(v) => v != null && v > 0 && set({ priceChangePct: v }, `Price change alert: ${v}%`)} />
        <NumberField label="Big count change (%)" value={loc.bigChangePct} onChange={(v) => v != null && v > 0 && set({ bigChangePct: v }, `Big change alert: ${v}%`)} />
        <MoneyField label="…and at least" cents={loc.bigChangeMinCents} onChange={(c) => c != null && set({ bigChangeMinCents: c }, 'Big change dollar threshold')} />
        <NumberField label="Missing invoice grace (days)" value={loc.missingGraceDays} decimals={false} onChange={(v) => v != null && v >= 0 && v <= 14 && set({ missingGraceDays: Math.round(v) }, `Missing invoice grace: ${v} days`)} hint="Days after a delivery day before an invoice counts as missing." />
      </Group>
    </Sub>
  );
}

// ---------- staff ----------

function StaffSettings() {
  const data = useData();
  const sync$ = useSyncStatus();
  const [pins, setPins] = useState<Map<string, { locked: boolean }> | null>(null);
  const [edit, setEdit] = useState<Staff | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const load = () =>
    api<{ staff: { staffId: string; locked: boolean }[] }>('/staff/pins')
      .then((r) => setPins(new Map(r.staff.map((s) => [s.staffId, { locked: s.locked }]))))
      .catch(() => setPins(null));
  useEffect(() => {
    void load();
  }, []);
  const list = data.staff.filter((s) => showInactive || s.active);
  const blank: Staff = { id: newId('staff'), type: 'staff', locationId: null, name: '', role: 'counter', active: true, locationIds: [] };

  return (
    <Sub title="Staff & PINs">
      {!sync$.online ? <Banner tone="orange">You’re offline. Adding people and setting PINs needs a connection.</Banner> : null}
      <Group
        title={pluralize(list.length, 'person', 'people')}
        action={
          <button className="btn plain small" onClick={() => setEdit(blank)}>
            + Add person
          </button>
        }
        foot="Managers can do everything. Counters can only count. Owners can see everything but change nothing. Everyone signs in with a 4-digit PIN, so the change log shows who did what."
      >
        {list.map((s) => {
          const p = pins?.get(s.id);
          return (
            <Row
              key={s.id}
              icon={<UserRound size={18} />}
              iconColor={!s.active ? 'var(--label-3)' : s.role === 'manager' ? 'var(--accent)' : s.role === 'owner' ? 'var(--violet)' : 'var(--blue)'}
              title={
                <>
                  {s.name} {s.sample ? <Badge tone="sample">Sample</Badge> : null} {!s.active ? <Badge>Inactive</Badge> : null} {p?.locked ? <Badge tone="red">Locked out</Badge> : null}
                  {pins && !p ? <Badge tone="orange">No PIN</Badge> : null}
                </>
              }
              sub={`${ROLE_LABEL[s.role]}${data.locations.length > 1 ? ` · ${s.locationIds.length ? s.locationIds.map((l) => data.locations.find((x) => x.id === l)?.name ?? '?').join(', ') : 'All stores'}` : ''}`}
              onClick={() => setEdit(s)}
            />
          );
        })}
      </Group>
      {data.staff.some((s) => !s.active) ? (
        <button className="btn plain small" onClick={() => setShowInactive((x) => !x)}>
          {showInactive ? 'Hide inactive people' : 'Show inactive people'}
        </button>
      ) : null}
      {edit ? <StaffSheet key={edit.id} person={edit} isNew={!data.staffById.has(edit.id)} data={data} onClose={() => setEdit(null)} onPinSet={load} /> : null}
    </Sub>
  );
}

function StaffSheet({ person, isNew, data, onClose, onPinSet }: { person: Staff; isNew: boolean; data: AppData; onClose: () => void; onPinSet: () => void }) {
  const [s, setS] = useState<Staff>(person);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const meId = getAuth().staff?.id;

  const submit = async () => {
    if (!s.name.trim()) return toast('Enter a name.', 'error');
    if (isNew && !isPin(pin)) return toast('Choose a 4-digit PIN for them.', 'error');
    if (pin && !isPin(pin)) return toast('PINs are exactly 4 digits.', 'error');
    if (!isNew && s.id === meId && s.role !== 'manager') {
      const r = await ask({ title: 'Remove your own manager access?', message: 'You won’t be able to change settings after this.', confirm: 'Change my role', danger: true });
      if (!r.ok) return;
    }
    setBusy(true);
    try {
      await save({ ...s, name: s.name.trim() }, isNew ? `Added ${s.role} ${s.name.trim()}` : `Updated ${s.name.trim()}`);
      if (pin) {
        await sync();
        if (hasPending(s.id)) throw new ApiError(0, 'Couldn’t reach the server to save the PIN. Try again when you have a connection.');
        await api('/staff/pin', { body: { staffId: s.id, pin } });
        onPinSet();
      }
      toast(isNew ? `${s.name.trim()} can sign in now.` : pin ? 'Saved, with the new PIN.' : 'Saved.');
      onClose();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open
      title={isNew ? 'Add person' : s.name || 'Person'}
      onClose={onClose}
      left={
        <button className="btn plain" onClick={onClose}>
          Cancel
        </button>
      }
      right={
        <button className="btn plain" style={{ fontWeight: 600 }} disabled={busy} onClick={() => void submit()}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      }
    >
      <Group>
        <TextField label="Name" value={s.name} autoFocus={isNew} onChange={(v) => setS({ ...s, name: v })} placeholder="First name is fine" />
        <SelectField<Role> label="Role" value={s.role} onChange={(role) => setS({ ...s, role })} options={(['manager', 'counter', 'owner'] as Role[]).map((r) => ({ value: r, label: ROLE_LABEL[r] }))} />
      </Group>
      <Group foot={isNew ? 'They’ll use this to sign in. Tell them in person.' : 'Leave blank to keep their current PIN. Setting a new one also unlocks them after too many wrong tries.'}>
        <TextField label={isNew ? 'PIN' : 'New PIN'} value={pin} inputMode="numeric" maxLength={4} type="password" placeholder="4 digits" onChange={(v) => setPin(v.replace(/\D/g, '').slice(0, 4))} />
      </Group>
      {data.locations.length > 1 ? (
        <Group title="Stores" foot="Leave all off for access to every store.">
          {data.locations.map((l) => (
            <ToggleRow key={l.id} title={l.name} checked={s.locationIds.includes(l.id)} onChange={(on) => setS({ ...s, locationIds: on ? [...s.locationIds, l.id] : s.locationIds.filter((x) => x !== l.id) })} />
          ))}
        </Group>
      ) : null}
      {!isNew ? (
        <Group>
          <ToggleRow title="Active" sub="Inactive people can’t sign in. Their history stays." checked={s.active} onChange={(active) => setS({ ...s, active })} />
        </Group>
      ) : null}
    </Sheet>
  );
}

// ---------- storage areas ----------

function AreaSettings() {
  const data = useData();
  const areas = data.areas;
  const counts = (id: string) => data.items.filter((i) => i.active && i.areaIds.includes(id)).length;

  const move = async (idx: number, dir: -1 | 1) => {
    const j = idx + dir;
    if (j < 0 || j >= areas.length) return;
    const next = [...areas];
    [next[idx], next[j]] = [next[j], next[idx]];
    await save(
      next.map((a, i) => ({ ...a, sortOrder: (i + 1) * 10 })),
      `Moved ${areas[idx].name} ${dir < 0 ? 'up' : 'down'} the walking order`,
    );
  };
  const add = async () => {
    const r = await ask({ title: 'Add a storage area', input: { label: 'Name', required: true, placeholder: 'e.g. Basement shelving' }, confirm: 'Add' });
    if (!r.ok) return;
    const a: Area = { id: newId('area'), type: 'area', locationId: data.locationId, name: r.text.trim(), sortOrder: ((areas[areas.length - 1]?.sortOrder ?? 0) as number) + 10, itemOrder: [] };
    await save(a, `Added storage area ${a.name}`);
  };
  const rename = async (a: Area) => {
    const r = await ask({ title: 'Rename area', input: { label: 'Name', required: true, initial: a.name }, confirm: 'Save' });
    if (r.ok && r.text.trim() !== a.name) await save({ ...a, name: r.text.trim() }, `Renamed area ${a.name} to ${r.text.trim()}`);
  };
  const remove = async (a: Area) => {
    const n = counts(a.id);
    const r = await ask({
      title: `Remove ${a.name}?`,
      message: n ? `${pluralize(n, 'item')} ${n === 1 ? 'is' : 'are'} stored here. ${n === 1 ? 'It' : 'They'} will stay in the catalog but won’t be counted here anymore. Past months aren’t affected.` : 'Past months aren’t affected.',
      confirm: 'Remove',
      danger: true,
    });
    if (r.ok) await save({ ...a, deleted: true }, `Removed storage area ${a.name}`);
  };

  return (
    <Sub title="Storage areas">
      <Group
        title={`${data.location.name} — walking order`}
        action={
          <button className="btn plain small" onClick={() => void add()}>
            + Add area
          </button>
        }
        foot="Count mode lists areas in this order. Inside each area, drag items into shelf order from count mode (“Reorder”)."
      >
        {areas.map((a, i) => (
          <Row
            key={a.id}
            title={
              <>
                {a.name} {a.offsite ? <Badge>Off-site</Badge> : null}
              </>
            }
            sub={pluralize(counts(a.id), 'item')}
            right={
              <span style={{ display: 'flex', gap: 2 }}>
                <button className="icon-btn" aria-label={`Rename ${a.name}`} onClick={() => void rename(a)}>
                  <Pencil size={17} />
                </button>
                <button className="icon-btn" aria-label={`Move ${a.name} up`} disabled={i === 0} onClick={() => void move(i, -1)}>
                  <ArrowUp size={18} />
                </button>
                <button className="icon-btn" aria-label={`Move ${a.name} down`} disabled={i === areas.length - 1} onClick={() => void move(i, 1)}>
                  <ArrowDown size={18} />
                </button>
                <button className="icon-btn" aria-label={`Remove ${a.name}`} onClick={() => void remove(a)}>
                  <Trash2 size={18} />
                </button>
              </span>
            }
          />
        ))}
      </Group>
      <Group title="Off-site storage" foot="Mark areas that aren’t in the building (like the bagel warehouse), so the count screen can remind people to count them on the same day.">
        {areas.map((a) => (
          <ToggleRow key={a.id} title={a.name} checked={!!a.offsite} onChange={(v) => void save({ ...a, offsite: v }, `${a.name}: ${v ? 'off-site' : 'on-site'}`)} />
        ))}
      </Group>
    </Sub>
  );
}

// ---------- stores ----------

function StoresSettings() {
  const data = useData();
  const mgr = getAuth().staff?.role === 'manager';
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: '', timezone: data.location.timezone, code: '' });
  const [busy, setBusy] = useState(false);
  const me = data.staffById.get(getAuth().staff?.id ?? '');
  const allowed = data.locations.filter((l) => !me || !me.locationIds.length || me.locationIds.includes(l.id));

  const switchTo = async (l: Location) => {
    if (hasAnyPending()) {
      await sync();
      if (hasAnyPending()) return toast('Wait for your changes to sync before switching stores.', 'error');
    }
    try {
      const r = await api<{ sessionToken: string; locationId: string }>('/session/location', { body: { locationId: l.id } });
      setAuth({ sessionToken: r.sessionToken, locationId: r.locationId });
      await sync();
      toast(`Switched to ${l.name}.`);
      go('/', { replace: true });
    } catch (e) {
      toast(errMsg(e), 'error');
    }
  };

  const addStore = async () => {
    if (!form.name.trim()) return toast('Enter the store name.', 'error');
    if (form.code.trim().length < 6) return toast('The phone setup code needs at least 6 characters.', 'error');
    setBusy(true);
    try {
      await api('/locations', { body: { name: form.name.trim(), timezone: form.timezone, setupCode: form.code.trim() } });
      await sync();
      toast(`${form.name.trim()} added. Its phones use the setup code you chose.`);
      setAdding(false);
      setForm({ name: '', timezone: data.location.timezone, code: '' });
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sub title="Stores">
      <Group title="Your stores" foot="Each store has its own storage areas, counts, invoices and month-end. The item catalog, vendors and staff are shared.">
        {allowed.map((l) => (
          <Row
            key={l.id}
            icon={<Store size={18} />}
            title={
              <>
                {l.name} {l.id === data.locationId ? <Badge tone="green">Current</Badge> : null}
              </>
            }
            sub={tzOptions(l.timezone).find((t) => t.value === l.timezone)?.label}
            onClick={l.id === data.locationId ? undefined : () => void switchTo(l)}
            chevron={l.id !== data.locationId}
          />
        ))}
      </Group>
      {mgr ? (
        adding ? (
          <Group title="New store" foot="New stores start with the standard storage areas (rename them under Storage areas after switching). Phones at the new store register with its own setup code.">
            <TextField label="Store name" value={form.name} autoFocus onChange={(v) => setForm({ ...form, name: v })} placeholder="e.g. B’s Bagels — second location" />
            <SelectField label="Time zone" value={form.timezone} onChange={(v) => setForm({ ...form, timezone: v })} options={tzOptions(form.timezone)} />
            <TextField label="Phone setup code" value={form.code} onChange={(v) => setForm({ ...form, code: v })} placeholder="At least 6 characters" />
            <div className="btn-row" style={{ padding: 12 }}>
              <button className="btn primary" disabled={busy} onClick={() => void addStore()}>
                {busy ? 'Adding…' : 'Add store'}
              </button>
              <button className="btn plain" onClick={() => setAdding(false)}>
                Cancel
              </button>
            </div>
          </Group>
        ) : (
          <button className="btn block" onClick={() => setAdding(true)}>
            + Add a store
          </button>
        )
      ) : null}
    </Sub>
  );
}

// ---------- phones ----------

interface DeviceRow {
  id: string;
  name: string;
  created_at: string;
  last_seen: string | null;
  revoked: number;
}

function PhoneSettings() {
  const [devices, setDevices] = useState<DeviceRow[] | null>(null);
  const [current, setCurrent] = useState('');
  const [error, setError] = useState('');
  const load = () =>
    api<{ devices: DeviceRow[]; current: string }>('/devices')
      .then((r) => {
        setDevices(r.devices);
        setCurrent(r.current);
        setError('');
      })
      .catch((e) => setError(errMsg(e)));
  useEffect(() => {
    void load();
  }, []);

  const revoke = async (d: DeviceRow) => {
    const r = await ask({ title: `Remove “${d.name}”?`, message: 'That phone is signed out right away and needs the setup code to be used again. Use this for a lost phone or one that left with an employee.', confirm: 'Remove phone', danger: true });
    if (!r.ok) return;
    try {
      await api(`/devices/${encodeURIComponent(d.id)}/revoke`, { method: 'POST' });
      toast('Phone removed.');
      void load();
    } catch (e) {
      toast(errMsg(e), 'error');
    }
  };
  const changeCode = async () => {
    const r = await ask({
      title: 'New phone setup code',
      message: 'New phones need this code once, the first time. Phones already set up keep working.',
      input: { label: 'New code (at least 6 characters)', required: true },
      confirm: 'Save code',
    });
    if (!r.ok) return;
    if (r.text.trim().length < 6) return toast('Use at least 6 characters.', 'error');
    try {
      await api('/setup-code', { body: { code: r.text.trim() } });
      toast('Setup code changed.');
    } catch (e) {
      toast(errMsg(e), 'error');
    }
  };

  return (
    <Sub title="Phones">
      {error ? <Banner tone="red">{error}</Banner> : null}
      <Group title="Phones at this store" foot="Each phone or tablet is set up once with the setup code, then people sign in with their PIN.">
        {devices === null ? (
          <Row title={error ? 'Couldn’t load' : 'Loading…'} />
        ) : devices.length ? (
          devices.map((d) => (
            <Row
              key={d.id}
              icon={<Smartphone size={18} />}
              iconColor={d.revoked ? 'var(--label-3)' : undefined}
              title={
                <>
                  {d.name} {d.id === current ? <Badge tone="green">This phone</Badge> : null} {d.revoked ? <Badge>Removed</Badge> : null}
                </>
              }
              sub={`Added ${when(d.created_at)} · last used ${when(d.last_seen)}`}
              right={
                !d.revoked && d.id !== current ? (
                  <button className="btn small" onClick={() => void revoke(d)}>
                    Remove
                  </button>
                ) : undefined
              }
            />
          ))
        ) : (
          <Row title="No phones yet" />
        )}
      </Group>
      <Group>
        <Row icon={<KeyRound size={18} />} title="Change the phone setup code" onClick={() => void changeCode()} />
      </Group>
    </Sub>
  );
}

// ---------- backup & restore ----------

interface BackupList {
  nightly: { name: string; size: number; uploaded: string }[];
  safety: { name: string; size: number; uploaded: string }[];
}

function BackupSettings() {
  const mgr = getAuth().staff?.role === 'manager';
  const [list, setList] = useState<BackupList | null>(null);
  const [busy, setBusy] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const load = () =>
    api<BackupList>('/backups')
      .then(setList)
      .catch(() => setList(null));
  useEffect(() => {
    void load();
  }, []);

  const downloadNow = async () => {
    setBusy('download');
    try {
      await sync();
      const blob = await api<Blob>('/backup', { blob: true });
      download(`bsbagels-backup-${new Date().toISOString().slice(0, 10)}.json`, blob);
      toast('Backup downloaded. Keep it somewhere safe (email it to yourself, or save to Google Drive / iCloud).');
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy('');
    }
  };
  const downloadSaved = async (name: string) => {
    try {
      const blob = await api<Blob>(`/backups/${name}`, { blob: true });
      download(`bsbagels-${name.split('/').slice(-2).join('-')}`, blob);
    } catch (e) {
      toast(errMsg(e), 'error');
    }
  };
  const backupNow = async () => {
    setBusy('now');
    try {
      await api('/backups/now', { method: 'POST' });
      toast('Saved a backup copy on the server.');
      void load();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy('');
    }
  };
  const restore = async (file: File | undefined) => {
    if (!file) return;
    if (fileRef.current) fileRef.current.value = '';
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      return toast('That file isn’t a backup from this app.', 'error');
    }
    try {
      const check = await api<{ summary: { createdAt: string; stores: number; items: number; invoices: number; countLines: number; auditEntries: number } }>('/restore/check', { body: parsed });
      const s = check.summary;
      const r = await ask({
        title: 'Replace ALL data with this backup?',
        message: (
          <>
            <p>
              Backup from <b>{when(s.createdAt)}</b>: {pluralize(s.stores, 'store')}, {pluralize(s.items, 'item')}, {pluralize(s.invoices, 'invoice')}, {pluralize(s.countLines, 'count line')}.
            </p>
            <p>Everything entered after that time will be replaced, on every phone. A safety copy of the current data is saved on the server first, so this can be undone.</p>
          </>
        ),
        input: { label: 'Type RESTORE to confirm', required: true },
        confirm: 'Restore',
        danger: true,
      });
      if (!r.ok) return;
      if (r.text.trim().toUpperCase() !== 'RESTORE') return toast('Restore cancelled — type RESTORE to confirm.', 'error');
      setBusy('restore');
      const res = await api<{ epoch: string; safetyCopy: string }>('/restore', { body: parsed });
      await wipeLocal({ keepFiles: true });
      await setEpoch(res.epoch);
      await sync();
      toast('Restored. Other phones will reload the restored data the next time they sync.');
      void load();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy('');
    }
  };

  const fmtSize = (n: number) => (n > 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

  return (
    <Sub title="Backup & restore">
      <Group foot="One file with every store, item, vendor, invoice, count, month and the full change log. Invoice photos stay on the server (download them per month from Reports).">
        <Row icon={<DatabaseBackup size={18} />} title={busy === 'download' ? 'Preparing…' : 'Download a full backup'} onClick={busy ? undefined : () => void downloadNow()} />
      </Group>
      {mgr ? (
        <Group foot="Replaces all data with a backup file. You’ll see what’s in the file and confirm before anything changes.">
          <Row icon={<Archive size={18} />} title={busy === 'restore' ? 'Restoring…' : 'Restore from a backup file…'} onClick={busy ? undefined : () => fileRef.current?.click()} />
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => void restore(e.target.files?.[0])} />
        </Group>
      ) : null}
      <Group
        title="Automatic nightly backups"
        action={
          mgr ? (
            <button className="btn plain small" disabled={!!busy} onClick={() => void backupNow()}>
              {busy === 'now' ? 'Saving…' : 'Back up now'}
            </button>
          ) : undefined
        }
        foot="The server saves a copy every night and keeps the last 30. Download one, then restore it above."
      >
        {list === null ? (
          <Row title="Loading…" />
        ) : list.nightly.length ? (
          list.nightly.slice(0, 30).map((b) => <Row key={b.name} title={b.name.split('/').pop()!.replace('.json', '')} sub={fmtSize(b.size)} onClick={() => void downloadSaved(b.name)} right={<span className="btn small">Download</span>} chevron={false} />)
        ) : (
          <Row title="None yet — the first one runs tonight" />
        )}
      </Group>
      {list?.safety.length ? (
        <Group title="Safety copies (made before each restore)">
          {list.safety.map((b) => (
            <Row key={b.name} title={b.name.split('/').pop()!.replace('.json', '')} sub={fmtSize(b.size)} onClick={() => void downloadSaved(b.name)} right={<span className="btn small">Download</span>} chevron={false} />
          ))}
        </Group>
      ) : null}
    </Sub>
  );
}

// ---------- change log ----------

interface AuditEntry {
  seq: number;
  record_id: string;
  record_type: string;
  staff_id: string | null;
  device_id: string | null;
  action: string;
  summary: string | null;
  before_data: string | null;
  after_data: string | null;
  client_at: string | null;
  server_at: string;
}

const TYPE_LABEL: Record<string, string> = {
  count: 'Counts',
  invoice: 'Invoices',
  item: 'Items',
  vendor: 'Vendors',
  month: 'Month-end',
  staff: 'Staff',
  area: 'Storage areas',
  schedule: 'Delivery days',
  flagres: 'Review notes',
  alertres: 'Missing invoices',
  location: 'Store settings',
  match: 'Invoice matching',
  device: 'Phones',
  backup: 'Backups',
};
const SKIP_FIELDS = new Set(['version', 'updatedAt', 'updatedBy']);

function diffFields(before: string | null, after: string | null) {
  const b = before ? (JSON.parse(before) as Record<string, unknown>) : {};
  const a = after ? (JSON.parse(after) as Record<string, unknown>) : {};
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => !SKIP_FIELDS.has(k));
  const show = (v: unknown) => (v === undefined || v === null ? '—' : typeof v === 'object' ? JSON.stringify(v).slice(0, 300) : String(v));
  return keys.filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k])).map((k) => ({ field: k, before: show(b[k]), after: show(a[k]) }));
}

function AuditLog() {
  const data = useData();
  const route = useRoute();
  const recordId = route.query.get('record') ?? '';
  const [staffId, setStaffId] = useState('');
  const [type, setType] = useState('');
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [more, setMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<AuditEntry | null>(null);

  const load = async (reset: boolean) => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ limit: '100' });
      if (!reset && entries.length) q.set('before', String(entries[entries.length - 1].seq));
      if (recordId) q.set('recordId', recordId);
      if (staffId) q.set('staffId', staffId);
      if (type) q.set('type', type);
      const r = await api<{ entries: AuditEntry[] }>(`/audit?${q}`);
      setEntries(reset ? r.entries : [...entries, ...r.entries]);
      setMore(r.entries.length === 100);
      setError('');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordId, staffId, type]);

  return (
    <Sub title="Change log" wide>
      <p className="subtitle" style={{ marginTop: -6 }}>
        Every change, by whom, from which phone. Nothing here can be edited or deleted.
      </p>
      {recordId ? (
        <Banner tone="blue">
          Showing one record’s history.{' '}
          <a href="#/settings/audit" className="accent">
            Show everything
          </a>
        </Banner>
      ) : (
        <div className="card" style={{ marginBottom: 14 }}>
          <SelectField label="Person" value={staffId} onChange={setStaffId} options={[{ value: '', label: 'Everyone' }, ...data.staff.map((s) => ({ value: s.id, label: s.name }))]} />
          <SelectField label="What" value={type} onChange={setType} options={[{ value: '', label: 'Everything' }, ...Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label }))]} />
        </div>
      )}
      {error ? <Banner tone="red">{error}</Banner> : null}
      <Group>
        {entries.length ? (
          entries.map((e) => (
            <Row
              key={e.seq}
              title={e.summary || `${e.action} ${TYPE_LABEL[e.record_type] ?? e.record_type}`}
              sub={`${e.staff_id ? data.staffName(e.staff_id) : 'System'} · ${when(e.server_at)}${e.client_at && Math.abs(Date.parse(e.server_at) - Date.parse(e.client_at)) > 5 * 60_000 ? ` (made offline ${when(e.client_at)})` : ''}`}
              onClick={e.before_data || e.after_data ? () => setOpen(e) : undefined}
            />
          ))
        ) : (
          <Row title={loading ? 'Loading…' : 'No changes found'} />
        )}
      </Group>
      {more && entries.length ? (
        <button className="btn block" disabled={loading} onClick={() => void load(false)}>
          {loading ? 'Loading…' : 'Load older changes'}
        </button>
      ) : null}
      <Sheet open={!!open} title="What changed" onClose={() => setOpen(null)}>
        {open ? (
          <>
            <p className="small muted" style={{ margin: '0 0 10px' }}>
              {open.summary} — {open.staff_id ? data.staffName(open.staff_id) : 'System'}, {when(open.server_at)}
            </p>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Field</th>
                    <th>Before</th>
                    <th>After</th>
                  </tr>
                </thead>
                <tbody>
                  {diffFields(open.before_data, open.after_data).map((d) => (
                    <tr key={d.field}>
                      <td>{d.field}</td>
                      <td style={{ wordBreak: 'break-word' }}>{d.before}</td>
                      <td style={{ wordBreak: 'break-word' }}>{d.after}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small muted">
              <a className="accent" href={`#/settings/audit?record=${encodeURIComponent(open.record_id)}`} onClick={() => setOpen(null)}>
                See this record’s full history
              </a>
            </p>
          </>
        ) : null}
      </Sheet>
    </Sub>
  );
}

// ---------- sample data ----------

function SampleSettings() {
  const data = useData();
  const me = data.staffById.get(getAuth().staff?.id ?? '');
  const [busy, setBusy] = useState(false);
  const sampleCounts = {
    items: data.items.filter((i) => i.sample).length,
    vendors: data.vendors.filter((v) => v.sample).length,
    invoices: data.invoices.filter((i) => i.sample).length,
    staff: data.staff.filter((s) => s.sample).length,
  };
  const clear = async () => {
    const r = await ask({
      title: 'Remove all sample data?',
      message: 'Deletes every record marked Sample — items, vendors, invoices, counts, months and the sample people — at every store. Anything you added yourself stays.',
      confirm: 'Remove sample data',
      danger: true,
    });
    if (!r.ok) return;
    setBusy(true);
    try {
      await sync();
      await api('/sample/clear', { method: 'POST' });
      await sync();
      toast('Sample data removed.');
      go('/settings', { replace: true });
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sub title="Sample data">
      {data.hasSample ? (
        <>
          <Banner tone="orange">
            The app is showing placeholder data so you can try every screen: {pluralize(sampleCounts.items, 'item')}, {pluralize(sampleCounts.vendors, 'vendor')}, {pluralize(sampleCounts.invoices, 'invoice')} and {pluralize(sampleCounts.staff, 'sample person', 'sample people')}. None of it is B’s real
            prices, items or vendors.
          </Banner>
          {me?.sample ? <Banner tone="red">You’re signed in as a sample person. Switch to your own account first, so you don’t lock yourself out.</Banner> : null}
          <button className="btn danger block" disabled={busy || !!me?.sample} onClick={() => void clear()}>
            {busy ? 'Removing…' : 'Remove all sample data'}
          </button>
        </>
      ) : (
        <Empty title="No sample data" icon={<FlaskConical size={36} />}>
          <p>Everything here is your real data.</p>
        </Empty>
      )}
    </Sub>
  );
}

// ---------- my PIN ----------

function MyPin() {
  const me = getAuth().staff!;
  const [cur, setCur] = useState('');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const needCurrent = me.role !== 'manager';
  const submit = async () => {
    if (needCurrent && !isPin(cur)) return toast('Enter your current PIN.', 'error');
    if (!isPin(pin)) return toast('Your new PIN must be 4 digits.', 'error');
    if (pin !== again) return toast('The two new PINs don’t match.', 'error');
    if (/^(\d)\1{3}$/.test(pin) || pin === '1234') {
      const r = await ask({ title: 'That PIN is easy to guess', message: 'Use it anyway?', confirm: 'Use it' });
      if (!r.ok) return;
    }
    setBusy(true);
    try {
      await api('/staff/pin', { body: { staffId: me.id, pin, currentPin: needCurrent ? cur : undefined } });
      toast('PIN changed.');
      go('/settings', { replace: true });
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const digits = (set: (v: string) => void) => (v: string) => set(v.replace(/\D/g, '').slice(0, 4));
  return (
    <Sub title="Change my PIN">
      <Group foot="Needs a connection.">
        {needCurrent ? <TextField label="Current PIN" type="password" inputMode="numeric" maxLength={4} value={cur} onChange={digits(setCur)} /> : null}
        <TextField label="New PIN" type="password" inputMode="numeric" maxLength={4} value={pin} onChange={digits(setPin)} />
        <TextField label="New PIN again" type="password" inputMode="numeric" maxLength={4} value={again} onChange={digits(setAgain)} />
      </Group>
      <button className="btn primary block" disabled={busy} onClick={() => void submit()}>
        {busy ? 'Saving…' : 'Change PIN'}
      </button>
    </Sub>
  );
}
