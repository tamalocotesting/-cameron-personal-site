export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  /** Long random string used to sign logins. Set with: npx wrangler secret put SESSION_SECRET */
  SESSION_SECRET?: string;
  /** One-time key required to set up the store the first time. */
  SETUP_KEY?: string;
  /** Optional: turns on invoice photo reading. */
  ANTHROPIC_API_KEY?: string;
  /** Development only: "mock" returns a canned invoice reading so the flow can be tested without a key. */
  INVOICE_READER?: string;
}

export interface Session {
  staffId: string;
  deviceId: string;
  locationId: string;
  role: 'manager' | 'counter' | 'owner';
  name: string;
}
