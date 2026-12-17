import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT, createLocalJWKSet, exportJWK } from 'jose';
import { verifyGoogleAdmin, googleAdminEmail, flowState, flowCookie } from '../lib/google-auth.ts';

const keys = await generateKeyPair('RS256');
const jwk = await exportJWK(keys.publicKey);
const resolver = createLocalJWKSet({ keys: [{ ...jwk, kid: 'test', alg: 'RS256' }] });
const claims = { email: googleAdminEmail, email_verified: true, hd: 'bamstechnology.com', nonce: 'expected' };
async function sign(overrides = {}, audience = 'client', issuer = 'https://accounts.google.com', expiry = '5m') {
  return new SignJWT({ ...claims, ...overrides }).setProtectedHeader({ alg: 'RS256', kid: 'test' }).setSubject('stable-google-id').setIssuedAt().setExpirationTime(expiry).setIssuer(issuer).setAudience(audience).sign(keys.privateKey);
}
test('verified BAMS admin identity is accepted after signature validation', async () => {
  assert.equal((await verifyGoogleAdmin(await sign(), 'client', 'expected', resolver)).email, googleAdminEmail);
});
test('different email, unverified email, wrong domain, nonce and authorized party are rejected', async () => {
  for (const override of [{email:'someone@bamstechnology.com'}, {email_verified:false}, {email_verified:'true'}, {hd:'other.com'}, {nonce:'wrong'}, {azp:'other-client'}]) {
    await assert.rejects(() => sign(override).then(token => verifyGoogleAdmin(token, 'client', 'expected', resolver)));
  }
});
test('wrong audience, issuer, expired token and forged signature are rejected', async () => {
  for (const token of [await sign({},'other'), await sign({},'client','https://evil.example'), await sign({},'client','https://accounts.google.com','-1h')]) {
    await assert.rejects(() => verifyGoogleAdmin(token, 'client', 'expected', resolver));
  }
  const parts = (await sign()).split('.'); parts[2] = 'invalid';
  await assert.rejects(() => verifyGoogleAdmin(parts.join('.'), 'client', 'expected', resolver));
});
test('OAuth state must match exactly one secure flow cookie', () => {
  const state = 'a'.repeat(64), url = 'https://example.com/callback?state=' + state;
  assert.equal(flowState(new Request(url)), null);
  assert.equal(flowState(new Request(url, {headers:{cookie:flowCookie('b'.repeat(64)).split(';')[0]}})), null);
  const cookie = flowCookie(state).split(';')[0];
  assert.equal(flowState(new Request(url, {headers:{cookie}})), state);
  assert.equal(flowState(new Request(url, {headers:{cookie:cookie+'; '+cookie}})), null);
  assert.match(flowCookie(state), /HttpOnly; Secure; SameSite=Lax/);
});
