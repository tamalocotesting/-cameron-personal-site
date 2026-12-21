// The app frame: sign-in gate, tab bar (phone) / sidebar (desktop), and screen routing.

import {
  BarChart3,
  BookOpen,
  ClipboardCheck,
  ClipboardList,
  CloudOff,
  FileText,
  Home as HomeIcon,
  LineChart,
  MoreHorizontal,
  Package,
  RefreshCw,
  Settings as SettingsIcon,
  Truck,
  TriangleAlert,
  Check,
} from 'lucide-react';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { MathProvider } from './components/MathSheet';
import { AskHost, Badge, Sheet } from './components/ui';
import { LOGO_ALT, LOGO_SRC } from './brand';
import { api, getAuth, onAuthChange } from './lib/api';
import { flagsFor, useData } from './lib/data';
import { useRoute } from './lib/router';
import { onToast, sync, useSyncStatus } from './lib/store';
import { RegisterScreen, SetupScreen, SignInScreen } from './screens/Auth';
import { CatalogScreen, ImportScreen, ItemScreen } from './screens/Catalog';
import { CountAreaScreen, CountHomeScreen } from './screens/Count';
import { HistoryScreen } from './screens/History';
import { HomeScreen } from './screens/Home';
import { InvoiceScreen, InvoicesScreen } from './screens/Invoices';
import { MonthScreen } from './screens/Month';
import { MoreScreen } from './screens/More';
import { OwnerSummary, ReportsScreen } from './screens/Reports';
import { ReviewScreen } from './screens/Review';
import { SettingsRouter } from './screens/Settings';
import { VendorScreen, VendorsScreen } from './screens/Vendors';

function useAuth() {
  return useSyncExternalStore(onAuthChange, getAuth);
}

export function App() {
  const auth = useAuth();
  const [status, setStatus] = useState<{ setupNeeded: boolean; configured: boolean; readerEnabled: boolean } | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    api('/status')
      .then((s) => {
        setStatus(s);
        localStorage.setItem('bsb.reader', s.readerEnabled ? '1' : '0');
      })
      .catch(() => setOffline(true));
  }, [auth.deviceToken]);

  return (
    <>
      <Gate auth={auth} status={status} offline={offline} />
      <AskHost />
      <Toasts />
    </>
  );
}

function Gate({ auth, status, offline }: { auth: ReturnType<typeof useAuth>; status: { setupNeeded: boolean; configured: boolean } | null; offline: boolean }) {
  if (auth.sessionToken && auth.staff && auth.locationId) return <Main />;
  if (!status) {
    return (
      <div className="auth">
        <div className="auth-box center">
          <img className="auth-logo" src={LOGO_SRC} alt={LOGO_ALT} width={96} height={96} />
          <p className="muted">{offline ? 'No signal. Hop on Wi-Fi or data to sign in.' : 'Loading…'}</p>
        </div>
      </div>
    );
  }
  if (!auth.deviceToken) return status.setupNeeded ? <SetupScreen configured={status.configured} /> : <RegisterScreen />;
  return <SignInScreen />;
}

interface NavItem {
  path: string;
  label: string;
  icon: ReactNode;
  roles: ('manager' | 'counter' | 'owner')[];
  tab?: boolean;
  badge?: number;
}

function Main() {
  const route = useRoute();
  const data = useData();
  const role = getAuth().staff?.role ?? 'counter';
  const p = route.parts;

  const openFlags = role === 'counter' ? 0 : flagsFor(data, data.workingMonth).filter((f) => !f.resolved).length;
  const drafts = data.invoices.filter((i) => i.status === 'draft').length;

  const nav: NavItem[] = [
    { path: '/', label: 'Home', icon: <HomeIcon size={22} />, roles: ['manager', 'counter', 'owner'], tab: true },
    { path: '/count', label: 'Count', icon: <ClipboardList size={22} />, roles: ['manager', 'counter'], tab: true },
    { path: '/invoices', label: 'Invoices', icon: <FileText size={22} />, roles: ['manager', 'owner'], tab: true, badge: role === 'manager' ? drafts : 0 },
    { path: '/review', label: 'Review', icon: <ClipboardCheck size={22} />, roles: ['manager', 'owner'], badge: openFlags },
    { path: '/month', label: 'Month-end', icon: <BarChart3 size={22} />, roles: ['manager', 'owner'], tab: true },
    { path: '/history', label: 'History', icon: <LineChart size={22} />, roles: ['manager', 'owner'] },
    { path: '/reports', label: 'Reports', icon: <BookOpen size={22} />, roles: ['manager', 'owner'] },
    { path: '/catalog', label: 'Items', icon: <Package size={22} />, roles: ['manager', 'owner'] },
    { path: '/vendors', label: 'Vendors', icon: <Truck size={22} />, roles: ['manager', 'owner'] },
    { path: '/settings', label: 'Settings', icon: <SettingsIcon size={22} />, roles: ['manager', 'counter', 'owner'] },
  ].filter((n) => n.roles.includes(role)) as NavItem[];

  const tabs = nav.filter((n) => n.tab);
  const moreBadge = nav.filter((n) => !n.tab).reduce((t, n) => t + (n.badge ?? 0), 0);
  const active = (path: string) => (path === '/' ? route.path === '/' : route.path === path || route.path.startsWith(`${path}/`));
  const moreActive = !tabs.some((t) => active(t.path));

  let screen: ReactNode;
  const allowed = (path: string) => nav.some((n) => n.path === path);
  switch (p[0]) {
    case undefined:
      screen = <HomeScreen />;
      break;
    case 'count':
      screen = !allowed('/count') ? <NoAccess /> : p[1] ? <CountAreaScreen key={p[1]} areaId={p[1]} monthKey={route.query.get('month')} /> : <CountHomeScreen monthKey={route.query.get('month')} />;
      break;
    case 'invoices':
      screen = !allowed('/invoices') ? <NoAccess /> : p[1] ? <InvoiceScreen key={p[1]} id={p[1]} /> : <InvoicesScreen />;
      break;
    case 'review':
      screen = !allowed('/review') ? <NoAccess /> : <ReviewScreen monthKey={p[1]} />;
      break;
    case 'month':
      screen = !allowed('/month') ? <NoAccess /> : <MonthScreen monthKey={p[1]} />;
      break;
    case 'history':
      screen = !allowed('/history') ? <NoAccess /> : <HistoryScreen />;
      break;
    case 'reports':
      screen = !allowed('/reports') ? <NoAccess /> : p[1] === 'summary' ? <OwnerSummary monthKey={p[2]} /> : <ReportsScreen />;
      break;
    case 'catalog':
      screen = !allowed('/catalog') ? <NoAccess /> : p[1] === 'import' ? <ImportScreen /> : p[1] ? <ItemScreen key={p[1]} id={p[1]} /> : <CatalogScreen />;
      break;
    case 'vendors':
      screen = !allowed('/vendors') ? <NoAccess /> : p[1] ? <VendorScreen key={p[1]} id={p[1]} /> : <VendorsScreen />;
      break;
    case 'settings':
      screen = <SettingsRouter parts={p.slice(1)} />;
      break;
    case 'more':
      screen = <MoreScreen nav={nav.filter((n) => !n.tab)} />;
      break;
    default:
      screen = <NoAccess title="Page not found" />;
  }

  const printOnly = p[0] === 'reports' && p[1] === 'summary';

  return (
    <MathProvider>
      <div className="shell">
        {!printOnly ? (
          <nav className="sidebar no-print" aria-label="Main">
            <a className="side-brand" href="#/" aria-label="Home">
              <span className="side-logo">
                <img src={LOGO_SRC} alt={LOGO_ALT} width={40} height={40} />
              </span>
              <span className="side-title">Kitchen Inventory</span>
            </a>
            <div className="side-store">
              {data.location.name}
              {data.locations.length > 1 ? <span className="muted"> · switch in Settings</span> : null}
            </div>
            {nav.map((n) => (
              <a key={n.path} href={`#${n.path}`} className={`side-link ${active(n.path) ? 'active' : ''}`}>
                {n.icon}
                {n.label}
                {n.badge ? <Badge tone="red">{n.badge}</Badge> : null}
              </a>
            ))}
            <div className="side-foot">
              <SyncPill />
              <div style={{ marginTop: 6 }}>Signed in as {getAuth().staff?.name}</div>
            </div>
          </nav>
        ) : null}
        <main className="main" style={printOnly ? { padding: 0 } : undefined}>
          {screen}
        </main>
        {!printOnly ? (
          <nav className="tabbar no-print" aria-label="Main">
            {tabs.map((t) => (
              <a key={t.path} href={`#${t.path}`} className={`tab ${active(t.path) ? 'active' : ''}`} aria-current={active(t.path) ? 'page' : undefined}>
                {t.icon}
                {t.label}
                {t.badge ? <span className="dot">{t.badge}</span> : null}
              </a>
            ))}
            <a href="#/more" className={`tab ${moreActive ? 'active' : ''}`}>
              <MoreHorizontal size={22} />
              More
              {moreBadge ? <span className="dot">{moreBadge}</span> : null}
            </a>
          </nav>
        ) : null}
      </div>
    </MathProvider>
  );
}

function NoAccess({ title = 'Not available' }: { title?: string }) {
  return (
    <div className="page" style={{ paddingTop: 60 }}>
      <div className="empty">
        <h3>{title}</h3>
        <p>
          <a href="#/">Go to Home</a>
        </p>
      </div>
    </div>
  );
}

export function SyncPill() {
  const s = useSyncStatus();
  const [open, setOpen] = useState(false);
  let cls = '';
  let icon: ReactNode = <Check size={15} />;
  let text = 'Saved';
  if (!s.online) {
    cls = 'offline';
    icon = <CloudOff size={15} />;
    text = s.pending ? `Offline · ${s.pending} to sync` : 'Offline';
  } else if (s.syncing) {
    icon = <RefreshCw size={15} className="spin" />;
    text = s.pending ? `Syncing ${s.pending}…` : 'Syncing…';
  } else if (s.lastError) {
    cls = 'problem';
    icon = <TriangleAlert size={15} />;
    text = 'Sync problem';
  } else if (s.pending || s.pendingFiles) {
    icon = <RefreshCw size={15} />;
    text = `${s.pending + s.pendingFiles} waiting`;
  }
  return (
    <>
      <button className={`sync-pill ${cls}`} onClick={() => setOpen(true)} aria-label={`Sync status: ${text}`}>
        <span className="pill-in">
          {icon}
          {text}
        </span>
      </button>
      <Sheet open={open} title="Sync" onClose={() => setOpen(false)}>
        <div className="card">
          <div className="row">
            <span className="row-main">Connection</span>
            <span className="row-value">{s.online ? 'Online' : 'Offline'}</span>
          </div>
          <div className="row">
            <span className="row-main">Changes waiting to send</span>
            <span className="row-value num">{s.pending}</span>
          </div>
          <div className="row">
            <span className="row-main">Photos waiting to upload</span>
            <span className="row-value num">{s.pendingFiles}</span>
          </div>
          <div className="row">
            <span className="row-main">Last synced</span>
            <span className="row-value">{s.lastSync ? new Date(s.lastSync).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Not yet'}</span>
          </div>
        </div>
        <p className="small muted" style={{ padding: '8px 4px' }}>
          Everything saves on this phone first, so you can keep counting with no signal. It sends on its own once you’re back online.
        </p>
        {s.lastError ? <p className="small red">{s.lastError}</p> : null}
        {s.rejections.length ? (
          <>
            <div className="group-title" style={{ paddingTop: 10 }}>
              Not saved by the server
            </div>
            <div className="card">
              {s.rejections.map((r, i) => (
                <div key={i} className="row">
                  <span className="row-main">
                    <span className="row-title" style={{ display: 'block', fontSize: 15 }}>
                      {r.summary}
                    </span>
                    <span className="row-sub" style={{ display: 'block' }}>
                      {r.reason}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : null}
        <button className="btn block" style={{ marginTop: 16 }} onClick={() => void sync()}>
          Sync now
        </button>
      </Sheet>
    </>
  );
}

function Toasts() {
  const [items, setItems] = useState<{ id: number; msg: string; kind?: string }[]>([]);
  useEffect(
    () =>
      onToast((msg, kind) => {
        const id = Date.now() + Math.random();
        setItems((x) => [...x.slice(-2), { id, msg, kind }]);
        setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), kind === 'error' ? 6000 : 3000);
      }),
    [],
  );
  return (
    <div className="toasts" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast ${t.kind ?? ''}`}>
          {t.msg}
        </div>
      ))}
    </div>
  );
}
