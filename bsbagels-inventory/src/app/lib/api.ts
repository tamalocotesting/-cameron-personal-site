// Talking to the server. Sign-in passes are kept on this phone only.

const KEY = 'bsb.auth.v1';

export interface StaffInfo {
  id: string;
  name: string;
  role: 'manager' | 'counter' | 'owner';
  sample?: boolean;
}

export interface AuthState {
  deviceToken: string | null;
  sessionToken: string | null;
  staff: StaffInfo | null;
  locationId: string | null;
}

let auth: AuthState = load();
const listeners = new Set<() => void>();

function load(): AuthState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { deviceToken: null, sessionToken: null, staff: null, locationId: null, ...JSON.parse(raw) };
  } catch {
    /* private mode */
  }
  return { deviceToken: null, sessionToken: null, staff: null, locationId: null };
}

export function getAuth(): AuthState {
  return auth;
}

export function setAuth(next: Partial<AuthState>) {
  auth = { ...auth, ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(auth));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function onAuthChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export const isOfflineError = (e: unknown) => e instanceof ApiError && e.status === 0;

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; raw?: BodyInit; contentType?: string; device?: boolean; signal?: AbortSignal; blob?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (auth.sessionToken && !opts.device) headers.authorization = `Bearer ${auth.sessionToken}`;
  if (auth.deviceToken) headers['x-device'] = auth.deviceToken;
  let body: BodyInit | undefined;
  if (opts.raw !== undefined) {
    body = opts.raw;
    if (opts.contentType) headers['content-type'] = opts.contentType;
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['content-type'] = 'application/json';
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, signal: opts.signal });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'No connection. Your work is saved on this phone and will sync when you’re back online.', 'offline');
  }
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok) {
    let msg = `The server answered with an error (${res.status}).`;
    let code: string | undefined;
    if (type.includes('json')) {
      const j = await res.json().catch(() => null);
      if (j?.error) msg = j.error;
      code = j?.code;
    }
    if (res.status === 401 && (code === 'signed-out' || code === 'device-unknown')) {
      if (code === 'device-unknown') setAuth({ deviceToken: null, sessionToken: null, staff: null });
      else setAuth({ sessionToken: null, staff: null });
    }
    throw new ApiError(res.status, msg, code);
  }
  if (type.includes('json') && !opts.blob) return (await res.json()) as T;
  return (await res.blob()) as unknown as T;
}
