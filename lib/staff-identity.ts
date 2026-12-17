import { activeStaff, type StaffRole } from './access-policy.ts';

export type StaffIdentity = { email: string; name: string; authenticated: boolean };
export type StaffMember = { id: string; tenantId: string; name: string; email: string; role: StaffRole; status: 'active' | 'invited'; createdAt: string; updatedAt: string };
type IdentityStore = { prepare(query: string): { bind(...values: unknown[]): { first<T>(): Promise<T | null> } } };

// Only the server runtime binding can attest the trusted proxy; request headers cannot.
export function identityFromRequest(request: Request, proxyBinding: unknown): StaffIdentity {
  if (proxyBinding !== 'verified') return { email: '', name: 'Unverified identity', authenticated: false };
  const email = request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase() ?? '';
  const encodedName = request.headers.get('oai-authenticated-user-full-name') ?? '';
  let name = '';
  if (encodedName && request.headers.get('oai-authenticated-user-full-name-encoding') === 'percent-encoded-utf-8') {
    try { name = decodeURIComponent(encodedName); } catch { name = ''; }
  }
  return { email, name: name || email.split('@')[0] || 'Workspace user', authenticated: Boolean(email) };
}

export async function findActiveStaff(db: IdentityStore, tenantId: string, identity: StaffIdentity): Promise<StaffMember | null> {
  if (!identity.authenticated || !identity.email) return null;
  const row = await db.prepare('SELECT id, tenant_id AS tenantId, name, email, role, status, created_at AS createdAt, updated_at AS updatedAt FROM team_members WHERE tenant_id = ? AND lower(email) = ? LIMIT 1').bind(tenantId, identity.email).first<StaffMember>();
  return activeStaff(row) ? row : null;
}
