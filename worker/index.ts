// Worker entry: the vinext app handles every request; the scheduled job sends appointment reminder texts.
// Cron: see "triggers" in wrangler.jsonc (every 5 minutes).
import handler from 'vinext/server/fetch-handler';
import { getDatabase } from '../lib/server/platform';
import { logError } from '../lib/server/log';
import { sendDueReminders } from '../lib/server/text-messages';

type Ctx = { waitUntil(promise: Promise<unknown>): void };
const app = handler as unknown as { fetch(request: Request, env: unknown, ctx: Ctx): Promise<Response> };

export default {
  fetch(request: Request, env: unknown, ctx: Ctx) { return app.fetch(request, env, ctx); },
  scheduled(_controller: unknown, _env: unknown, ctx: Ctx) {
    const db = getDatabase();
    if (!db) return;
    ctx.waitUntil(sendDueReminders(db).catch(e => logError('texts.scheduled', e)));
  },
};
