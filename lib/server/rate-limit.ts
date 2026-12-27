import { tokenHash } from '../passwords.ts';
import type { D1DatabaseLike } from './platform.ts';

// Fixed-window counters kept in staff_login_limits (key, count, expires_at). Keys never hold raw IP addresses.
const UPSERT = "INSERT INTO staff_login_limits (key, count, expires_at) VALUES (?, '1', ?) ON CONFLICT(key) DO UPDATE SET count = CASE WHEN expires_at <= ? THEN '1' ELSE CAST(CAST(count AS INTEGER) + 1 AS TEXT) END, expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END RETURNING count";

// Cloudflare sets cf-connecting-ip and overwrites any client-supplied value, so it is only trustworthy when
// the Worker is reachable through Cloudflare (the production deployment). With no header, local development
// is not limited (null); production still limits requests that arrive without one in a shared bucket.
export function clientKey(request: Request, dev: boolean): string | null {
  const ip = request.headers.get('cf-connecting-ip')?.trim().slice(0, 64);
  if (!ip) return dev ? null : 'unknown';
  // Local development servers report loopback for every client, so one shared bucket would throttle all tests.
  if (dev && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)) return null;
  return tokenHash(`ip:${ip}`).slice(0, 32);
}

// Counts this attempt and reports whether the key is now over its limit for the window.
export async function overLimit(db: D1DatabaseLike, key: string, limit: number, windowMs: number, now = Date.now()): Promise<boolean> {
  const at = new Date(now).toISOString();
  const row = await db.prepare(UPSERT).bind(key, new Date(now + windowMs).toISOString(), at, at).first<{ count: string }>();
  return Number(row?.count) > limit;
}

export async function clearLimit(db: D1DatabaseLike, key: string) {
  await db.prepare('DELETE FROM staff_login_limits WHERE key = ?').bind(key).run();
}

// Expired counters are removed occasionally so public traffic cannot grow the table without bound.
export async function sweepLimits(db: D1DatabaseLike, now = Date.now(), chance = 0.02) {
  if (Math.random() < chance) await db.prepare('DELETE FROM staff_login_limits WHERE expires_at <= ?').bind(new Date(now).toISOString()).run();
}

export const tooMany = (windowSeconds: number, message = 'Too many requests. Please wait and try again.') =>
  Response.json({ error: message }, { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(windowSeconds) } });

export const LIMITS = {
  submitPerIp: { limit: 20, windowMs: 3600_000 },
  submitGlobal: { limit: 1000, windowMs: 3600_000 },
  availabilityPerIp: { limit: 120, windowMs: 600_000 },
  // Wrong answers to the identity question on one patient's check-in link.
  checkInAnswers: { limit: 6, windowMs: 86_400_000 },
  loginPerIp: { limit: 20, windowMs: 900_000 },
  loginPerAccountAndIp: { limit: 5, windowMs: 900_000 },
  // High enough that one attacker cannot lock a user out, low enough to slow a distributed guessing run.
  loginPerAccount: { limit: 30, windowMs: 900_000 },
} as const;
