// Logins, in plain terms:
//  • A phone is set up once with the store's setup code. It gets a "device
//    pass" that only lets it show the staff list and ask for a PIN.
//  • Staff tap their name and type a 4-digit PIN. A correct PIN gives a
//    signed "session pass" that says who they are, for 30 days on that phone.
//  • 5 wrong PINs in a row locks that person out for 5 minutes.
//  • PINs are never stored — only a salted, slow hash of them.

const enc = new TextEncoder();

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

async function hmacKey(secret: string) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export type TokenPayload =
  | { kind: 'device'; did: string; loc: string; iat: number }
  | { kind: 'session'; sid: string; did: string; loc: string; exp: number; iat: number };

export async function signToken(payload: TokenPayload, secret: string): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

export async function verifyToken(token: string | undefined | null, secret: string): Promise<TokenPayload | null> {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(body))) as TokenPayload;
    if (payload.kind === 'session' && payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function randomHex(bytes = 16): string {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// A 4-digit PIN has only 10,000 possibilities, so no hash setting can make a
// stolen database "safe" — the real protection is the lockout below and the
// database never leaving your Cloudflare account. The PIN's job is to record
// who did what. 20,000 rounds keeps sign-in quick on Cloudflare's servers.
export const PIN_HASH_ROUNDS = 20_000;

export async function hashPin(pin: string, saltHex: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PIN_HASH_ROUNDS }, key, 256);
  return b64url(bits);
}

/** Constant-time string compare, so timing can't leak how much of a hash matched. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function isValidPin(pin: unknown): pin is string {
  return typeof pin === 'string' && /^\d{4}$/.test(pin);
}

export const SESSION_DAYS = 30;
export const MAX_PIN_FAILS = 5;
export const LOCK_MINUTES = 5;
