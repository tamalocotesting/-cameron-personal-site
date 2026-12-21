// First-time setup, adding a phone, and signing in with a PIN.

import { ChevronLeft, ChevronRight, KeyRound, UserRound } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_LOCATION_SETTINGS, ROLE_LABEL } from '../../shared/types';
import { Keypad, PinDots } from '../components/Keypad';
import { ask, Badge, Banner, Group, Switch, TextField } from '../components/ui';
import { LOGO_ALT, LOGO_SRC } from '../brand';
import { api, ApiError, getAuth, setAuth, type StaffInfo } from '../lib/api';
import { getEpoch, hasAnyPending, setEpoch, sync, toast, wipeLocal } from '../lib/store';

const TIMEZONES = [
  ['America/Indiana/Indianapolis', 'Indiana (Eastern)'],
  ['America/New_York', 'Eastern'],
  ['America/Chicago', 'Central'],
  ['America/Denver', 'Mountain'],
  ['America/Phoenix', 'Arizona'],
  ['America/Los_Angeles', 'Pacific'],
];

function guessDeviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android phone';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  return 'Device';
}

export function SetupScreen({ configured }: { configured: boolean }) {
  const [step, setStep] = useState<'welcome' | 'form'>('welcome');
  const [f, setF] = useState({ setupKey: '', storeName: '', timezone: DEFAULT_LOCATION_SETTINGS.timezone, managerName: '', pin: '', pin2: '', setupCode: '', deviceName: guessDeviceName(), sample: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  const submit = async () => {
    setError('');
    if (!/^\d{4}$/.test(f.pin)) return setError('Your PIN must be exactly 4 digits.');
    if (f.pin !== f.pin2) return setError('The two PINs don’t match.');
    if (f.setupCode.trim().length < 6) return setError('The phone setup code must be at least 6 characters.');
    setBusy(true);
    try {
      const r = await api<{ deviceToken: string; sessionToken: string; staff: StaffInfo; locationId: string; epoch: string }>('/setup', { body: f });
      await wipeLocal();
      await setEpoch(r.epoch);
      setAuth({ deviceToken: r.deviceToken, sessionToken: r.sessionToken, staff: r.staff, locationId: r.locationId });
      void sync();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (step === 'welcome')
    return (
      <div className="auth">
        <div className="auth-box">
          <img className="auth-logo" src={LOGO_SRC} alt={LOGO_ALT} width={128} height={128} />
          <h1>Kitchen Inventory</h1>
          <p className="lead">
            Invoices every week. Counts at <span className="nowrap">month-end</span>.
          </p>
          {!configured ? (
            <Banner tone="red">
              <b>The server isn’t finished being set up.</b> The SESSION_SECRET setting is missing. Follow step 6 in docs/DEPLOY.md, then reload this page.
            </Banner>
          ) : null}
          <Group>
            <button className="row" onClick={() => setStep('form')} disabled={!configured}>
              <span className="row-icon">
                <KeyRound size={18} />
              </span>
              <span className="row-main">
                <span className="row-title" style={{ display: 'block' }}>
                  Set up the store
                </span>
                <span className="row-sub" style={{ display: 'block' }}>
                  First time only. Have the setup key from the deploy steps handy.
                </span>
              </span>
              <ChevronRight size={18} className="chev" />
            </button>
          </Group>
        </div>
      </div>
    );

  return (
    <div className="auth" style={{ justifyContent: 'flex-start' }}>
      <div className="auth-box">
        <button className="btn plain" style={{ paddingLeft: 0, marginBottom: 8 }} onClick={() => setStep('welcome')}>
          <ChevronLeft size={22} /> Back
        </button>
        <h1 style={{ textAlign: 'left' }}>Set up the store</h1>
        <p className="muted small" style={{ marginTop: 0 }}>
          This runs once. Afterwards, staff phones join with the phone setup code you choose below.
        </p>
        <Group title="Setup key" foot="The SETUP_KEY you created when deploying (docs/DEPLOY.md, step 6).">
          <TextField label="Setup key" value={f.setupKey} onChange={(v) => set({ setupKey: v })} placeholder="Required" />
        </Group>
        <Group title="Store">
          <TextField label="Store name" value={f.storeName} onChange={(v) => set({ storeName: v })} placeholder="e.g. Westfield" maxLength={80} />
          <div className="field">
            <label htmlFor="tz">Time zone</label>
            <select id="tz" value={f.timezone} onChange={(e) => set({ timezone: e.target.value })}>
              {TIMEZONES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        </Group>
        <Group title="You (first manager)" foot="Your PIN is 4 digits. You’ll use it to sign in; it’s how the change log knows who did what.">
          <TextField label="Your name" value={f.managerName} onChange={(v) => set({ managerName: v })} placeholder="First name" maxLength={60} />
          <TextField label="PIN" value={f.pin} onChange={(v) => set({ pin: v.replace(/\D/g, '').slice(0, 4) })} type="password" inputMode="numeric" placeholder="4 digits" />
          <TextField label="PIN again" value={f.pin2} onChange={(v) => set({ pin2: v.replace(/\D/g, '').slice(0, 4) })} type="password" inputMode="numeric" placeholder="4 digits" />
        </Group>
        <Group title="Phone setup code" foot="Staff type this once on each new phone. Pick something easy to say out loud but hard to guess (6+ characters). You can change it later in Settings.">
          <TextField label="Setup code" value={f.setupCode} onChange={(v) => set({ setupCode: v })} placeholder="e.g. POPPY-SEED-42" maxLength={40} />
          <TextField label="This device" value={f.deviceName} onChange={(v) => set({ deviceName: v })} maxLength={60} />
        </Group>
        <Group foot="Fills the app with clearly-labeled SAMPLE vendors, items, invoices and five past months so you can try every screen. Remove it all with one tap in Settings when you’re ready for real data.">
          <div className="row">
            <span className="row-main">
              <span className="row-title" style={{ display: 'block' }}>
                Load sample data
              </span>
            </span>
            <Switch checked={f.sample} onChange={(v) => set({ sample: v })} label="Load sample data" />
          </div>
        </Group>
        {error ? <Banner tone="red">{error}</Banner> : null}
        <button className="btn primary block big" disabled={busy || !f.setupKey || !f.storeName.trim() || !f.managerName.trim()} onClick={submit}>
          {busy ? 'Setting up…' : 'Set up store'}
        </button>
      </div>
    </div>
  );
}

export function RegisterScreen() {
  const [code, setCode] = useState('');
  const [name, setName] = useState(guessDeviceName());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ deviceToken: string; locationId: string }>('/device/register', { body: { setupCode: code, deviceName: name }, device: true });
      setAuth({ deviceToken: r.deviceToken, locationId: r.locationId, sessionToken: null, staff: null });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="auth">
      <div className="auth-box">
        <img className="auth-logo small" src={LOGO_SRC} alt={LOGO_ALT} width={84} height={84} />
        <h1>Add this phone</h1>
        <p className="lead">Ask a manager for the phone setup code. You only do this once.</p>
        <Group>
          <TextField label="Setup code" value={code} onChange={setCode} placeholder="Setup code" autoFocus maxLength={40} />
          <TextField label="Phone name" value={name} onChange={setName} placeholder="e.g. Alex’s iPhone" maxLength={60} />
        </Group>
        {error ? <Banner tone="red">{error}</Banner> : null}
        <button className="btn primary block big" disabled={busy || code.trim().length < 6} onClick={submit}>
          {busy ? 'Checking…' : 'Add phone'}
        </button>
      </div>
    </div>
  );
}

interface DeviceInfo {
  location: { id: string; name: string } | null;
  staff: StaffInfo[];
  epoch: string | null;
}

const SAMPLE_PINS: Record<string, string> = { 'Alex (sample)': '1111', 'Jordan (sample)': '2222', 'Sam (sample owner)': '3333' };

export function SignInScreen() {
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [error, setError] = useState('');
  const [who, setWho] = useState<StaffInfo | null>(null);
  const [pin, setPin] = useState('');
  const [shake, setShake] = useState(false);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      setInfo(await api<DeviceInfo>('/device/info', { device: true }));
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const submit = useCallback(
    async (p: string) => {
      if (!who) return;
      setBusy(true);
      try {
        const r = await api<{ sessionToken: string; staff: StaffInfo; locationId: string }>('/login', { body: { staffId: who.id, pin: p }, device: true });
        const local = await getEpoch();
        if (info?.epoch && local && local !== info.epoch && !hasAnyPending()) await wipeLocal({ keepFiles: true });
        if (info?.epoch) await setEpoch(info.epoch);
        setAuth({ sessionToken: r.sessionToken, staff: r.staff, locationId: getAuth().locationId ?? r.locationId });
        void sync();
      } catch (err) {
        setShake(true);
        setTimeout(() => setShake(false), 400);
        setPin('');
        setError(err instanceof ApiError ? err.message : 'Couldn’t sign in.');
      } finally {
        setBusy(false);
      }
    },
    [who, info],
  );

  const onKey = useCallback(
    (k: string) => {
      if (busy) return;
      setError('');
      if (k === 'back') return setPin((p) => p.slice(0, -1));
      if (k === '.' || pin.length >= 4) return;
      const next = pin + k;
      setPin(next);
      if (next.length === 4) void submit(next);
    },
    [busy, submit, pin],
  );

  if (who && forgot) return <ForgotPin who={who} onDone={() => { setForgot(false); setPin(''); setError(''); }} />;

  if (who)
    return (
      <div className="auth">
        <div className="auth-box" style={{ maxWidth: 360 }}>
          <button className="btn plain" style={{ paddingLeft: 0 }} onClick={() => { setWho(null); setPin(''); setError(''); }}>
            <ChevronLeft size={22} /> Everyone
          </button>
          <h1 style={{ marginTop: 8 }}>{who.name}</h1>
          <p className="lead" style={{ marginBottom: 4 }}>Enter your PIN</p>
          <PinDots length={pin.length} shake={shake} />
          <p className="center small" style={{ minHeight: 20, color: 'var(--red)', margin: '-8px 0 12px' }} role="alert">
            {error}
          </p>
          <Keypad onKey={onKey} decimal={false} />
          {SAMPLE_PINS[who.name] ? <p className="center small muted">Sample person — PIN {SAMPLE_PINS[who.name]}</p> : null}
          <p className="center" style={{ margin: '14px 0 0' }}>
            <button className="btn plain small" onClick={() => setForgot(true)}>
              Forgot PIN?
            </button>
          </p>
        </div>
      </div>
    );

  return (
    <div className="auth">
      <div className="auth-box">
        <img className="auth-logo" src={LOGO_SRC} alt={LOGO_ALT} width={128} height={128} />
        <h1>{info?.location?.name ?? 'Kitchen Inventory'}</h1>
        <p className="lead">Who’s using this phone?</p>
        {error ? (
          <Banner tone="red">
            {error}{' '}
            <button className="btn small plain" onClick={load}>
              Try again
            </button>
          </Banner>
        ) : null}
        {info ? (
          <Group>
            {info.staff.map((s) => (
              <button key={s.id} className="row" onClick={() => setWho(s)}>
                <span className="row-icon" style={{ color: s.role === 'manager' ? 'var(--accent)' : s.role === 'owner' ? 'var(--violet)' : 'var(--blue)' }}>
                  <UserRound size={18} />
                </span>
                <span className="row-main">
                  <span className="row-title" style={{ display: 'block' }}>
                    {s.name}
                  </span>
                  <span className="row-sub" style={{ display: 'block' }}>
                    {ROLE_LABEL[s.role]}
                  </span>
                </span>
                {s.sample ? <Badge tone="sample">Sample</Badge> : null}
                <ChevronRight size={18} className="chev" />
              </button>
            ))}
          </Group>
        ) : !error ? (
          <p className="center muted">Loading…</p>
        ) : null}
        <p className="center small">
          <button
            className="btn plain small"
            onClick={async () => {
              const r = await ask({ title: 'Use a different setup code?', message: 'This phone will forget its store and ask for a setup code again.', confirm: 'Continue' });
              if (r.ok) setAuth({ deviceToken: null, sessionToken: null, staff: null });
            }}
          >
            Use a different setup code
          </button>
        </p>
      </div>
    </div>
  );
}

/** Forgot PIN: counters and owners ask a manager; managers can use the server's setup key. */
function ForgotPin({ who, onDone }: { who: StaffInfo; onDone: () => void }) {
  const [key, setKey] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const manager = who.role === 'manager';
  const submit = async () => {
    if (pin !== pin2) return setError('The two PINs don’t match.');
    setBusy(true);
    setError('');
    try {
      await api('/pin/recover', { body: { staffId: who.id, setupKey: key, pin }, device: true });
      toast('New PIN saved. Sign in with it now.');
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="auth">
      <div className="auth-box" style={{ maxWidth: 400 }}>
        <button className="btn plain" style={{ paddingLeft: 0 }} onClick={onDone}>
          <ChevronLeft size={22} /> Back
        </button>
        <h1 style={{ marginTop: 8 }}>Forgot PIN</h1>
        {manager ? (
          <>
            <p className="lead">Another manager can set a new PIN for you in Settings → Staff &amp; PINs. If no other manager can sign in, use the setup key from when the app was put online (docs/DEPLOY.md, step 6).</p>
            <Group>
              <TextField label="Setup key" value={key} onChange={setKey} placeholder="Setup key" type="password" maxLength={200} />
              <TextField label="New PIN" value={pin} onChange={(v) => setPin(v.replace(/\D/g, '').slice(0, 4))} type="password" inputMode="numeric" placeholder="4 digits" />
              <TextField label="New PIN again" value={pin2} onChange={(v) => setPin2(v.replace(/\D/g, '').slice(0, 4))} type="password" inputMode="numeric" placeholder="4 digits" />
            </Group>
            {error ? <Banner tone="red">{error}</Banner> : null}
            <button className="btn primary block big" disabled={busy || !key.trim() || pin.length !== 4 || pin2.length !== 4} onClick={() => void submit()}>
              {busy ? 'Saving…' : 'Set new PIN'}
            </button>
          </>
        ) : (
          <p className="lead">Ask a manager to set a new PIN for you. They can do it from their phone in Settings → Staff &amp; PINs, and you can sign in right after.</p>
        )}
      </div>
    </div>
  );
}
