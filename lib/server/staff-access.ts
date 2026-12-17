import { resolveCurrentUser, TENANT_ID, type D1DatabaseLike } from './platform';
import { sessionAccount } from './staff-session';
import { defaultPolicy, permissionsFor, validatePolicy, type Permission } from '../staff-permissions';

export async function readStaffPolicy(db: D1DatabaseLike) {
  const row = await db.prepare('SELECT policy_json AS policy, revision FROM staff_access_policy WHERE tenant_id = ?').bind(TENANT_ID).first<{ policy: string; revision: string }>();
  return row ? { policy: validatePolicy(JSON.parse(row.policy)), revision: row.revision } : { policy: structuredClone(defaultPolicy), revision: 'initial' };
}
export async function authorizeStaff(db: D1DatabaseLike, request: Request, action: Permission) {
  const user = await sessionAccount(db, request) || await resolveCurrentUser(db, request);
  if (!user.email || user.id === 'workspace-viewer') return null;
  const { policy } = await readStaffPolicy(db);
  const permissions = permissionsFor(user.role, policy);
  return permissions.includes(action) ? { id: user.id, name: user.name, email: user.email, role: user.role, permissions } : null;
}
