import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
export function passwordValid(password: unknown): password is string {
  return typeof password === 'string' && password.length >= 15 && password.length <= 128;
}
export function hashPassword(password: string) {
  if (!passwordValid(password)) throw new Error('Use a password of 15–128 characters.');
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 5 }).toString('hex');
  return `scrypt-16384-8-5$${salt}$${hash}`;
}
export function verifyPassword(password: string, stored: string) {
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt-16384-8-5' || !/^[a-f0-9]{32}$/.test(salt || '') || !/^[a-f0-9]{64}$/.test(hash || '') || !passwordValid(password)) return false;
  return timingSafeEqual(scryptSync(password, salt, 32, { N: 16384, r: 8, p: 5 }), Buffer.from(hash, 'hex'));
}
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('hex');
export function accountFields(body: Record<string, unknown>) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  if (!name || name.length > 100 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[a-z0-9][a-z0-9._-]{2,49}$/.test(username)) throw new Error('Enter a name, valid email and a 3–50 character username (letters, numbers, dot, dash or underscore).');
  if (!passwordValid(body.password)) throw new Error('Use a password of 15–128 characters.');
  return { name, email, username, password: body.password };
}
