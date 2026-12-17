import test from 'node:test';
import assert from 'node:assert/strict';
import { base32Encode, base32Decode, totpCode, verifyTotp, newTotpSecret, otpauthUri, sealSecret, openSecret } from '../lib/totp.ts';

// RFC 6238 appendix B: ASCII secret "12345678901234567890", T=59s gives 94287082 (last six digits 287082).
const rfcSecret = base32Encode(new TextEncoder().encode('12345678901234567890'));

test('matches the RFC 6238 SHA-1 test vectors', () => {
  assert.equal(totpCode(rfcSecret, Math.floor(59 / 30)), '287082');
  assert.equal(totpCode(rfcSecret, Math.floor(1111111109 / 30)), '081804');
  assert.equal(totpCode(rfcSecret, Math.floor(20000000000 / 30)), '353130');
});

test('base32 round trips and rejects invalid characters', () => {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  assert.deepEqual(base32Decode(base32Encode(bytes)), bytes);
  assert.throws(() => base32Decode('not*base32'));
  assert.equal(newTotpSecret().length, 32);
});

test('accepts one step of drift, rejects older codes, wrong formats and replays', () => {
  const now = 1_700_000_000_000, step = Math.floor(now / 30000);
  assert.equal(verifyTotp(rfcSecret, totpCode(rfcSecret, step), now), step);
  assert.equal(verifyTotp(rfcSecret, totpCode(rfcSecret, step - 1), now), step - 1);
  assert.equal(verifyTotp(rfcSecret, totpCode(rfcSecret, step + 1), now), step + 1);
  assert.equal(verifyTotp(rfcSecret, totpCode(rfcSecret, step - 2), now), null);
  assert.equal(verifyTotp(rfcSecret, totpCode(rfcSecret, step), now, step), null, 'same step cannot be reused');
  assert.equal(verifyTotp(rfcSecret, totpCode(rfcSecret, step - 1), now, step), null, 'earlier step cannot be reused');
  for (const bad of ['', '12345', '1234567', 'abcdef', 123456, null, undefined]) assert.equal(verifyTotp(rfcSecret, bad, now), null);
});

test('otpauth URI carries the secret and encodes the account', () => {
  const uri = otpauthUri('ABCDEF', 'a b@example.com');
  assert.match(uri, /^otpauth:\/\/totp\/VC%20Concierge%3Aa%20b%40example\.com\?secret=ABCDEF&issuer=VC%20Concierge/);
});

test('seeds are encrypted when a key is configured and bound to the account', async () => {
  const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  const sealed = await sealSecret('JBSWY3DPEHPK3PXP', key, 'account-1');
  assert.match(sealed, /^v1:/);
  assert.ok(!sealed.includes('JBSWY3DPEHPK3PXP'));
  assert.equal(await openSecret(sealed, key, 'account-1'), 'JBSWY3DPEHPK3PXP');
  await assert.rejects(openSecret(sealed, key, 'account-2'));
  assert.equal(await openSecret(await sealSecret('ABC', null, 'x'), null, 'x'), 'ABC');
  await assert.rejects(sealSecret('ABC', btoa('short'), 'x'));
});
