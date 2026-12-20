// The Cloudflare Worker entry point: web requests go to the app, and the
// nightly timer makes a backup. (Only the default export lives here — Workers
// treats every named export of this file as a separate entry point.)

import { DEFAULT_LOCATION_SETTINGS } from '../src/shared/types';
import { todayIn } from '../src/shared/dates';
import { app } from './app';
import { nightlyBackup } from './backup';
import type { Env } from './env';

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(nightlyBackup(env.DB, env.FILES, todayIn(DEFAULT_LOCATION_SETTINGS.timezone)));
  },
} satisfies ExportedHandler<Env>;
