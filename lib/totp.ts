import { createHmac, randomBytes } from 'node:crypto';

// RFC 6238 time-based one-time passwords (HMAC-SHA1, 6 digits, 30-second steps), as used by
// authenticator apps. Codes are accepted for the current step and one step either side to allow clock drift.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP_SECONDS = 30;

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0, value = 0, out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(text: string): Uint8Array {
  const clean = text.replace(/[\s=-]/g, '').toUpperCase();
  let bits = 0, value = 0; const out: number[] = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) throw new Error('Invalid base32 secret.');
    value = (value << 5) | index; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Uint8Array.from(out);
}

export const newTotpSecret = () => base32Encode(randomBytes(20));

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 15;
  const binary = ((hmac[offset] & 127) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(binary % 1_000_000).padStart(6, '0');
}

export const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP_SECONDS);

// Returns the matched step so the caller can reject a replay of the same or an earlier step.
export function verifyTotp(secret: string, code: unknown, now = Date.now(), lastStep = -1): number | null {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) return null;
  const submitted = code.trim();
  const center = currentStep(now);
  let match: number | null = null;
  // Compare every candidate so timing does not reveal which step matched.
  for (const step of [center - 1, center, center + 1]) {
    if (totpCode(secret, step) === submitted && step > lastStep) match = step;
  }
  return match;
}

export function otpauthUri(secret: string, account: string, issuer = 'VC Concierge'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;
}

// Optional at-rest protection for stored seeds. With a 32-byte base64 MFA_ENCRYPTION_KEY the seed is
// AES-GCM encrypted; without one it is stored with a "plain:" prefix (local development only).
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));
async function aesKey(keyB64: string) {
  const raw = unb64(keyB64);
  if (raw.length !== 32) throw new Error('MFA_ENCRYPTION_KEY must be 32 bytes, base64 encoded.');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function sealSecret(secret: string, keyB64: string | null, aad: string): Promise<string> {
  if (!keyB64) return `plain:${secret}`;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) }, await aesKey(keyB64), new TextEncoder().encode(secret));
  return `v1:${b64(iv)}:${b64(new Uint8Array(data))}`;
}
export async function openSecret(stored: string, keyB64: string | null, aad: string): Promise<string> {
  if (stored.startsWith('plain:')) return stored.slice(6);
  const [version, iv, data] = stored.split(':');
  if (version !== 'v1' || !iv || !data || !keyB64) throw new Error('MFA secret cannot be read.');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: new TextEncoder().encode(aad) }, await aesKey(keyB64), unb64(data));
  return new TextDecoder().decode(plain);
}
