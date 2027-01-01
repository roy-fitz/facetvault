import { createApp } from './app.js';
import type { Env } from './env.js';
import { d1Adapter } from './db/adapter.js';
import { purgeExpiredTrash } from './jobs/purgeTrash.js';
const app = createApp();
export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(purgeExpiredTrash(d1Adapter(env.DB!)));
  },
};
