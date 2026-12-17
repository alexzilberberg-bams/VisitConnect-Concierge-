import { TENANT_ID, type D1DatabaseLike } from './platform';

type Actor = { id: string; name: string; role: string };
// Awaited before PHI is returned: if the access cannot be recorded, the read fails rather than going unlogged.
export async function logAccess(db: D1DatabaseLike, actor: Actor, action: string, detail: string) {
  await db.prepare('INSERT INTO phi_access_log (id, tenant_id, actor_id, actor, role, action, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), TENANT_ID, actor.id, actor.name, actor.role, action, detail.slice(0, 6000), new Date().toISOString()).run();
}
export async function recentAccess(db: D1DatabaseLike, limit = 100) {
  return (await db.prepare('SELECT actor, role, action, detail, created_at AS createdAt FROM phi_access_log WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?').bind(TENANT_ID, limit).all<{ actor: string; role: string; action: string; detail: string; createdAt: string }>()).results;
}
