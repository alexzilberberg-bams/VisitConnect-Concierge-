import { getDatabase, getRuntimeBindings, TENANT_ID } from '../../../lib/server/platform';
import { clearLimit, clientKey, LIMITS, overLimit } from '../../../lib/server/rate-limit';
import { SESSION_MAX_MS } from '../../../lib/session-policy';
import { recentAccess } from '../../../lib/server/access-log';
import { logError } from '../../../lib/server/log';
import { newTotpSecret, openSecret, otpauthUri, sealSecret, verifyTotp } from '../../../lib/totp';
import { googleConfigured } from '../../../lib/server/google-auth';
import { authorizeStaff, readStaffPolicy } from '../../../lib/server/staff-access';
import { sessionAccount, sessionCookie, sessionToken } from '../../../lib/server/staff-session';
import { accountFields, hashPassword, newToken, tokenHash, verifyPassword, passwordValid } from '../../../lib/passwords';
import { validatePolicy } from '../../../lib/staff-permissions';
import { readBrowserJson, RequestBoundaryError } from '../../../lib/request-boundary';
export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200, cookie?: string) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...(cookie ? { 'Set-Cookie': cookie } : {}) } });
const localSetup = (r: Request) => import.meta.env.DEV && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(r.url).hostname);
export async function GET(request: Request) {
  const db = getDatabase(); if (!db) return json({ error: 'Storage unavailable.' }, 503);
  try {
    const user = await authorizeStaff(db, request, 'view');
    if (!user) {
      const exists = await db.prepare('SELECT id FROM staff_accounts WHERE tenant_id = ? LIMIT 1').bind(TENANT_ID).first();
      return json({ user: null, setupAllowed: localSetup(request) && !exists, googleEnabled: googleConfigured() });
    }
    if (!user.permissions.includes('manage-team')) return json({ user });
    const accounts = await db.prepare('SELECT id, name, email, username, role, status, version, mfa_enabled_at IS NOT NULL AS mfaEnabled FROM staff_accounts WHERE tenant_id = ? ORDER BY name').bind(TENANT_ID).all();
    return json({ user, accounts: accounts.results, access: await recentAccess(db), ...await readStaffPolicy(db) });
  } catch (e) { logError('staff.get', e); return json({ error: 'Staff access is unavailable. Please try again.' }, 503); }
}
export async function POST(request: Request) {
  let body;
  try { body = await readBrowserJson(request); } catch (e) { return json({ error: (e as Error).message }, e instanceof RequestBoundaryError ? e.status : 400); }
  const db = getDatabase(); if (!db) return json({ error: 'Storage unavailable.' }, 503);
  const now = new Date().toISOString();
  const event = (actorId: string, actor: string, action: string, detail: string) => {
    const id = `audit-${crypto.randomUUID()}`;
    return db.prepare('INSERT INTO audit_events (id, tenant_id, data_json, created_at) SELECT ?, ?, ?, ? WHERE changes() = 1').bind(id, TENANT_ID, JSON.stringify({ id, actorId, actor, actorType: 'staff', action, detail, timestamp: now }), now);
  };
  const changed = (rows: unknown[]) => (rows[0] as { meta?: { changes?: number } })?.meta?.changes === 1;
  try {
    if (body.operation === 'logout') {
      await db.prepare('DELETE FROM staff_sessions WHERE token_hash = ? AND tenant_id = ?').bind(tokenHash(sessionToken(request)), TENANT_ID).run();
      return json({ ok: true }, 200, sessionCookie(request, '', 0));
    }
    if (body.operation === 'login') {
      if (typeof body.identifier !== 'string' || body.identifier.length > 254 || !passwordValid(body.password)) return json({ error: 'Email, username or password is incorrect.' }, 401);
      const identifier = body.identifier.trim().toLowerCase();
      const account = await db.prepare('SELECT id, name, email, password_hash AS hash, version, status, mfa_secret AS mfaSecret, mfa_last_step AS lastStep, mfa_pending_secret AS pendingSecret, mfa_pending_expires AS pendingExpires FROM staff_accounts WHERE tenant_id = ? AND (email = ? OR username = ?) LIMIT 1').bind(TENANT_ID, identifier, identifier).first<{ id: string; name: string; email: string; hash: string; version: string; status: string; mfaSecret: string | null; lastStep: string | null; pendingSecret: string | null; pendingExpires: string | null }>();
      // Limits are per address, per account from one address, and (much higher) per account, so one attacker can
      // lock out only themselves. A successful sign-in clears that address's failures for the account.
      const ip = clientKey(request, import.meta.env.DEV);
      const accountKey = `${TENANT_ID}:account:${account?.id || tokenHash(identifier)}`;
      const checks = [...(ip ? [[`${TENANT_ID}:ip:${ip}`, LIMITS.loginPerIp], [`${accountKey}:${ip}`, LIMITS.loginPerAccountAndIp]] as const : []), [accountKey, LIMITS.loginPerAccount] as const];
      for (const [key, rule] of checks) if (await overLimit(db, key, rule.limit, rule.windowMs)) return json({ error: 'Too many sign-in attempts. Try again in 15 minutes.' }, 429);
      const dummy = 'scrypt-16384-8-5$00000000000000000000000000000000$' + '0'.repeat(64);
      const valid = verifyPassword(body.password, account?.hash || dummy);
      if (!account || !valid || account.status !== 'active') return json({ error: 'Email, username or password is incorrect.' }, 401);
      // Second factor. Password-only sign-in never creates a session: accounts without an authenticator are
      // walked through enrollment first, and enrolled accounts must present a fresh code.
      const rawKey = getRuntimeBindings().MFA_ENCRYPTION_KEY, mfaKey = typeof rawKey === 'string' && rawKey ? rawKey : null;
      if (!mfaKey && !import.meta.env.DEV) return json({ error: 'Two-step sign-in is not configured. Contact your administrator.' }, 503);
      const code = typeof body.code === 'string' && body.code.trim() ? body.code : null;
      const consumed = (r: unknown) => (r as { meta?: { changes?: number } })?.meta?.changes === 1;
      if (account.mfaSecret) {
        if (!code) return json({ error: 'Enter the 6-digit code from your authenticator app.', mfa: 'required' }, 401);
        const step = verifyTotp(await openSecret(account.mfaSecret, mfaKey, account.id), code, Date.now(), Number(account.lastStep ?? -1));
        if (step === null) return json({ error: 'The code is incorrect or expired.', mfa: 'required' }, 401);
        // A code is single-use: record its step before issuing the session.
        if (!consumed(await db.prepare('UPDATE staff_accounts SET mfa_last_step = ? WHERE id = ? AND tenant_id = ? AND (mfa_last_step IS NULL OR CAST(mfa_last_step AS INTEGER) < ?)').bind(String(step), account.id, TENANT_ID, step).run())) return json({ error: 'That code was already used. Wait for the next code.', mfa: 'required' }, 401);
      } else if (!code) {
        const secret = newTotpSecret();
        await db.prepare('UPDATE staff_accounts SET mfa_pending_secret = ?, mfa_pending_expires = ? WHERE id = ? AND tenant_id = ? AND mfa_secret IS NULL').bind(await sealSecret(secret, mfaKey, account.id), new Date(Date.now() + 10 * 60_000).toISOString(), account.id, TENANT_ID).run();
        return json({ error: 'Set up two-step sign-in: add this key to an authenticator app, then enter the 6-digit code.', mfa: 'enroll', secret, uri: otpauthUri(secret, account.email) }, 401);
      } else {
        if (!account.pendingSecret || !account.pendingExpires || account.pendingExpires <= now) return json({ error: 'Setup expired. Sign in again to start over.', mfa: 'restart' }, 401);
        const pending = await openSecret(account.pendingSecret, mfaKey, account.id);
        const step = verifyTotp(pending, code);
        if (step === null) return json({ error: 'The code is incorrect or expired.', mfa: 'enroll' }, 401);
        const enrolled = await db.batch([
          db.prepare('UPDATE staff_accounts SET mfa_secret = ?, mfa_enabled_at = ?, mfa_last_step = ?, mfa_pending_secret = NULL, mfa_pending_expires = NULL WHERE id = ? AND tenant_id = ? AND mfa_secret IS NULL AND version = ?').bind(await sealSecret(pending, mfaKey, account.id), now, String(step), account.id, TENANT_ID, account.version),
          event(account.id, account.name, 'Staff two-step sign-in enrolled', account.id),
        ]);
        if (!changed(enrolled)) return json({ error: 'Account changed. Please sign in again.', mfa: 'restart' }, 401);
      }
      if (ip) await clearLimit(db, `${accountKey}:${ip}`);
      const token = newToken();
      const result = await db.batch([
        db.prepare("INSERT INTO staff_sessions (token_hash, tenant_id, account_id, version, expires_at, last_seen_at) SELECT ?, ?, id, version, ?, ? FROM staff_accounts WHERE id = ? AND tenant_id = ? AND version = ? AND status = 'active'").bind(tokenHash(token), TENANT_ID, new Date(Date.now() + SESSION_MAX_MS).toISOString(), now, account.id, TENANT_ID, account.version),
        event(account.id, account.name, 'Staff signed in', account.id),
        db.prepare('DELETE FROM staff_sessions WHERE expires_at <= ? AND tenant_id = ?').bind(now, TENANT_ID),
        db.prepare('DELETE FROM staff_login_limits WHERE expires_at <= ?').bind(now),
      ]);
      if (!changed(result)) return json({ error: 'Account changed. Please sign in again.' }, 401);
      return json({ ok: true }, 200, sessionCookie(request, token));
    }
    if (body.operation === 'setup' || body.operation === 'create-account') {
      const setup = body.operation === 'setup';
      const actor = setup ? null : await authorizeStaff(db, request, 'manage-team');
      if (setup ? !localSetup(request) : !actor) return json({ error: 'Supervisor access required.' }, 403);
      const fields = accountFields(body);
      const role = setup ? 'supervisor' : body.role;
      if (!['supervisor', 'staff'].includes(role)) return json({ error: 'Choose supervisor or regular staff.' }, 422);
      const id = setup ? `${TENANT_ID}-initial-supervisor` : crypto.randomUUID();
      const result = await db.batch([
        db.prepare(`INSERT INTO staff_accounts (id, tenant_id, name, email, username, password_hash, role, status, version) SELECT ?, ?, ?, ?, ?, ?, ?, 'active', ? ${setup ? 'WHERE NOT EXISTS (SELECT 1 FROM staff_accounts WHERE tenant_id = ?)' : ''} ON CONFLICT DO NOTHING`).bind(id, TENANT_ID, fields.name, fields.email, fields.username, hashPassword(fields.password), role, crypto.randomUUID(), ...(setup ? [TENANT_ID] : [])),
        event(actor?.id || id, actor?.name || fields.name, 'Staff account created', `${id} · ${role}`),
      ]);
      return changed(result) ? json({ ok: true }, 201) : json({ error: 'Account already exists or setup is complete. Use a different email and username, or sign in.' }, 409);
    }
    if (body.operation === 'password') {
      const account = await sessionAccount(db, request);
      if (!account) return json({ error: 'Sign in to change your password.' }, 401);
      const old = await db.prepare('SELECT password_hash AS hash FROM staff_accounts WHERE id = ? AND tenant_id = ?').bind(account.id, TENANT_ID).first<{ hash: string }>();
      if (!passwordValid(body.currentPassword) || !verifyPassword(body.currentPassword, old?.hash || '')) return json({ error: 'Current password is incorrect.' }, 401);
      const result = await db.batch([
        db.prepare('UPDATE staff_accounts SET password_hash = ?, version = ? WHERE id = ? AND tenant_id = ? AND version = ?').bind(hashPassword(body.password), crypto.randomUUID(), account.id, TENANT_ID, account.version),
        event(account.id, account.name, 'Staff password changed', account.id),
        db.prepare('DELETE FROM staff_sessions WHERE account_id = ? AND tenant_id = ?').bind(account.id, TENANT_ID),
      ]);
      return json({ ok: changed(result) }, 200, sessionCookie(request, '', 0));
    }
    const actor = await authorizeStaff(db, request, 'manage-team');
    if (!actor) return json({ error: 'Supervisor access required.' }, 403);
    if (body.operation === 'policy') {
      const policy = validatePolicy(body.policy); const revision = crypto.randomUUID();
      const result = await db.batch([
        db.prepare("INSERT INTO staff_access_policy (tenant_id, policy_json, revision) SELECT ?, ?, ? WHERE ? = 'initial' OR EXISTS (SELECT 1 FROM staff_access_policy WHERE tenant_id = ? AND revision = ?) ON CONFLICT(tenant_id) DO UPDATE SET policy_json = excluded.policy_json, revision = excluded.revision WHERE staff_access_policy.revision = ?").bind(TENANT_ID, JSON.stringify(policy), revision, body.revision, TENANT_ID, body.revision, body.revision),
        event(actor.id, actor.name, 'Staff permissions updated', JSON.stringify(policy)),
      ]);
      return changed(result) ? json({ ok: true }) : json({ error: 'Permissions changed elsewhere. Reload before saving.' }, 409);
    }
    if (body.operation === 'reset-mfa') {
      if (typeof body.id !== 'string' || body.id === actor.id || typeof body.version !== 'string') return json({ error: 'Choose another account. Another supervisor must reset your own authenticator.' }, 422);
      // The new version also ends that account's existing sessions.
      const result = await db.batch([
        db.prepare('UPDATE staff_accounts SET mfa_secret = NULL, mfa_enabled_at = NULL, mfa_last_step = NULL, mfa_pending_secret = NULL, mfa_pending_expires = NULL, version = ? WHERE id = ? AND tenant_id = ? AND version = ?').bind(crypto.randomUUID(), body.id, TENANT_ID, body.version),
        event(actor.id, actor.name, 'Staff two-step sign-in reset', body.id),
      ]);
      return changed(result) ? json({ ok: true }) : json({ error: 'Account changed elsewhere. Reload before saving.' }, 409);
    }
    if (body.operation === 'update-account') {
      if (typeof body.id !== 'string' || body.id === actor.id || body.id === `${TENANT_ID}-initial-supervisor` || !['supervisor', 'staff'].includes(body.role) || !['active', 'disabled'].includes(body.status) || typeof body.version !== 'string') return json({ error: 'Choose another account and valid access settings. You cannot change your own role or disable yourself.' }, 422);
      const result = await db.batch([
        db.prepare('UPDATE staff_accounts SET role = ?, status = ?, version = ? WHERE id = ? AND tenant_id = ? AND version = ?').bind(body.role, body.status, crypto.randomUUID(), body.id, TENANT_ID, body.version),
        event(actor.id, actor.name, 'Staff access updated', `${body.id} · ${body.role} · ${body.status}`),
      ]);
      return changed(result) ? json({ ok: true }) : json({ error: 'Account changed elsewhere. Reload before saving.' }, 409);
    }
    return json({ error: 'Unknown operation.' }, 400);
  } catch (e) { logError('staff.post', e); return json({ error: e instanceof Error && /Use a password|Enter a name|permissions|supervisors/.test(e.message) ? e.message : 'Staff change could not be saved. Reload and try again.' }, 422); }
}
