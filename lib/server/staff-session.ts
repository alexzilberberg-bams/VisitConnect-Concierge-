import { tokenHash } from '../passwords';
import { idleCutoff, touchBefore } from '../session-policy';
import { TENANT_ID, type D1DatabaseLike } from './platform';
export const cookieName = 'bams_staff_session';
export function sessionToken(request: Request) {
  const token = request.headers.get('cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith(cookieName + '='))?.slice(cookieName.length + 1) || '';
  return /^[a-f0-9]{64}$/.test(token) ? token : '';
}
export function sessionCookie(request: Request, token: string, age = 28800) {
  return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`;
}
export type Account = { id: string; name: string; email: string; username: string; role: string; status: string; version: string };
export async function sessionAccount(db: D1DatabaseLike, request: Request, now = Date.now()) {
  const token = sessionToken(request);
  if (!token) return null;
  const hash = tokenHash(token);
  const account = await db.prepare("SELECT a.id, a.name, a.email, a.username, a.role, a.status, a.version FROM staff_accounts a JOIN staff_sessions s ON s.account_id = a.id AND s.tenant_id = a.tenant_id AND s.version = a.version WHERE s.token_hash = ? AND s.tenant_id = ? AND s.expires_at > ? AND COALESCE(s.last_seen_at, '') > ? AND a.status = 'active'").bind(hash, TENANT_ID, new Date(now).toISOString(), idleCutoff(now)).first<Account>();
  // Using the session keeps it alive; sessions idle past the cutoff above are refused and never revived.
  if (account) await db.prepare('UPDATE staff_sessions SET last_seen_at = ? WHERE token_hash = ? AND tenant_id = ? AND last_seen_at < ?').bind(new Date(now).toISOString(), hash, TENANT_ID, touchBefore(now)).run();
  return account;
}
