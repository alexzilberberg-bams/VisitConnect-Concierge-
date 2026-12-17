import { createHash } from 'node:crypto';
import { createRemoteJWKSet } from 'jose';
import { getDatabase, getRuntimeBindings, TENANT_ID } from './platform';
import { newToken, tokenHash } from '../passwords';
import { sessionCookie } from './staff-session';
import { logError } from './log';
import { SESSION_MAX_MS } from '../session-policy';
import { flowCookie, flowState, googleCallback as defaultCallback, googleOrigin as defaultOrigin, verifyGoogleAdmin } from '../google-auth';

// The public origin comes from the PUBLIC_ORIGIN binding (an https origin with no path) so the app can move
// hosts without a code change; the original prototype host remains the default.
function appOrigin() {
  const value = getRuntimeBindings().PUBLIC_ORIGIN;
  if (typeof value !== 'string' || !value) return defaultOrigin;
  try { const url = new URL(value); return url.protocol === 'https:' && url.origin === value.replace(/\/+$/, '') ? url.origin : defaultOrigin; } catch { return defaultOrigin; }
}
const appCallback = () => appOrigin() + new URL(defaultCallback).pathname;
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
export function googleConfigured() {
  const e = getRuntimeBindings();
  return typeof e.GOOGLE_CLIENT_ID === 'string' && !!e.GOOGLE_CLIENT_ID && typeof e.GOOGLE_CLIENT_SECRET === 'string' && !!e.GOOGLE_CLIENT_SECRET;
}
function redirect(location: string, cookie: string, session?: string) {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  headers.append('Set-Cookie', cookie);
  if (session) headers.append('Set-Cookie', session);
  return new Response(null, { status: 303, headers });
}
export async function beginGoogle(request: Request) {
  const db = getDatabase();
  if (!db || !googleConfigured()) return Response.json({ error: 'Google sign-in is not configured.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  // Do not start OAuth under a forwarded or attacker-controlled origin.
  if (new URL(request.url).origin !== appOrigin()) return new Response('Invalid origin', { status: 400 });
  const state = newToken(), nonce = newToken(), verifier = newToken();
  const now = new Date().toISOString();
  try {
    await db.batch([
      db.prepare('DELETE FROM google_oauth_flows WHERE expires_at <= ?').bind(now),
      db.prepare('INSERT INTO google_oauth_flows (state_hash, tenant_id, nonce, verifier, expires_at) VALUES (?, ?, ?, ?, ?)').bind(tokenHash(state), TENANT_ID, nonce, verifier, new Date(Date.now() + 600_000).toISOString()),
    ]);
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ client_id: String(getRuntimeBindings().GOOGLE_CLIENT_ID), redirect_uri: appCallback(),
      response_type: 'code', scope: 'openid email', state, nonce, prompt: 'select_account', hd: 'bamstechnology.com',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }).toString();
    return redirect(url.toString(), flowCookie(state));
  } catch (e) { logError('google.begin', e); return Response.json({ error: 'Google sign-in is temporarily unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } }); }
}
export async function finishGoogle(request: Request) {
  const failed = () => redirect(appOrigin() + '/?googleSignIn=failed', flowCookie('', 0));
  const db = getDatabase(), state = flowState(request);
  if (!db || !googleConfigured() || !state || new URL(request.url).origin !== appOrigin()) return failed();
  try {
    // Atomically consume the flow before token exchange, including denied sign-ins.
    const flow = await db.prepare('DELETE FROM google_oauth_flows WHERE state_hash = ? AND tenant_id = ? AND expires_at > ? RETURNING nonce, verifier').bind(tokenHash(state), TENANT_ID, new Date().toISOString()).first<{ nonce: string; verifier: string }>();
    const params = new URL(request.url).searchParams, code = params.get('code');
    if (!flow || params.has('error') || !code || code.length > 4096) return failed();
    const e = getRuntimeBindings();
    const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(10_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: String(e.GOOGLE_CLIENT_ID), client_secret: String(e.GOOGLE_CLIENT_SECRET),
        redirect_uri: appCallback(), grant_type: 'authorization_code', code_verifier: flow.verifier }) });
    if (!response.ok) return failed();
    const tokens = await response.json() as { id_token?: unknown };
    if (typeof tokens.id_token !== 'string') return failed();
    const identity = await verifyGoogleAdmin(tokens.id_token, String(e.GOOGLE_CLIENT_ID), flow.nonce, googleKeys);
    const id = 'google-' + tokenHash(identity.sub), now = new Date().toISOString();
    // Stable Google subject binds the account. Never link a same-email password
    // account, re-enable a disabled account, or silently restore a changed role.
    await db.batch([
      db.prepare("INSERT INTO staff_accounts (id, tenant_id, name, email, username, password_hash, role, status, version) VALUES (?, ?, ?, ?, ?, 'oauth-only', 'supervisor', 'active', ?) ON CONFLICT DO NOTHING").bind(id, TENANT_ID, identity.name, identity.email, 'google-' + tokenHash(identity.sub).slice(0,32), crypto.randomUUID()),
      db.prepare('INSERT INTO audit_events (id, tenant_id, data_json, created_at) SELECT ?, ?, ?, ? WHERE changes() = 1').bind(crypto.randomUUID(), TENANT_ID, JSON.stringify({ actorId: id, actor: identity.name, actorType: 'staff', action: 'Google administrator provisioned', timestamp: now }), now),
    ]);
    const token = newToken();
    const rows = await db.batch([
      db.prepare("INSERT INTO staff_sessions (token_hash, tenant_id, account_id, version, expires_at, last_seen_at) SELECT ?, ?, id, version, ?, ? FROM staff_accounts WHERE id = ? AND tenant_id = ? AND email = ? AND status = 'active'").bind(tokenHash(token), TENANT_ID, new Date(Date.now() + SESSION_MAX_MS).toISOString(), now, id, TENANT_ID, identity.email),
      db.prepare('INSERT INTO audit_events (id, tenant_id, data_json, created_at) SELECT ?, ?, ?, ? WHERE changes() = 1').bind(crypto.randomUUID(), TENANT_ID, JSON.stringify({ actorId: id, actor: identity.name, actorType: 'staff', action: 'Google sign-in', timestamp: now }), now),
      db.prepare('DELETE FROM staff_sessions WHERE tenant_id = ? AND expires_at <= ?').bind(TENANT_ID, now),
    ]);
    if ((rows[0] as { meta?: { changes?: number } })?.meta?.changes !== 1) return failed();
    return redirect(appOrigin() + '/?googleSignIn=success', flowCookie('', 0), sessionCookie(request, token));
  } catch (e) { logError('google.finish', e); return failed(); }
}
