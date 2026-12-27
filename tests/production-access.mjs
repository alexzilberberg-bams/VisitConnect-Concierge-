import assert from 'node:assert/strict';

const origin = process.env.PRODUCTION_TEST_ORIGIN || 'http://127.0.0.1:4174';
const url = new URL(origin);
assert.ok(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use only a local compiled Worker with fictional data');
const get = (path, headers = {}) => fetch(`${origin}/api/demo${path}`, { headers, signal: AbortSignal.timeout(10_000) });
const publicResponse = await get('');
assert.equal(publicResponse.status, 200, 'Local database and public practice endpoint must be ready');
assert.ok((await publicResponse.json()).practice);

// Every response, including the root page, static assets' fallbacks and API routes, carries the security headers.
for (const path of ['/', '/check-in', '/pass', '/verify', '/api/demo']) {
  const response = await fetch(`${origin}${path}`, { signal: AbortSignal.timeout(10_000) });
  await response.arrayBuffer();
  assert.match(response.headers.get('strict-transport-security') || '', /max-age=\d{7,}/, `${path} needs HSTS`);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff', `${path} needs nosniff`);
  assert.equal(response.headers.get('x-frame-options'), 'DENY', `${path} must not be framable`);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.match(response.headers.get('permissions-policy') || '', /camera=\(self\)/);
  assert.match(response.headers.get('content-security-policy-report-only') || '', /frame-ancestors 'none'/);
}
// Fail before any mutation probe if the development owner bypass is still active.
assert.equal((await get('?view=staff')).status, 403, 'Compiled Worker must not use the local development owner');
const headersToTry = [
  {},
  { 'oai-authenticated-user-email': 'fictional-owner@example.invalid', 'oai-authenticated-user-full-name': 'Fictional Owner' },
  { 'BAMS_TRUSTED_IDENTITY_PROXY': 'verified', 'oai-authenticated-user-email': 'fictional-owner@example.invalid', 'x-forwarded-user': 'owner' },
];
for (const spoofed of headersToTry) {
  for (const path of ['?view=staff', '?view=staff&requestId=thin-00000000-0000-4000-8000-000000000000']) {
    const response = await get(path, spoofed);
    assert.equal(response.status, 403, 'Staff reads must reject unverified request headers');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(body.requests, undefined);
    assert.equal(body.request, undefined);
    assert.equal(body.audit, undefined);
  }
  for (const operation of ['publish', 'note', 'status']) {
    const response = await fetch(`${origin}/api/demo`, {
      method: 'POST',
      headers: { ...spoofed, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation }),
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(response.status, 403, `${operation} must reject unverified identity before validating its payload`);
  }
}
console.log('Compiled Worker access checks passed: no development owner bypass, no staff data disclosure, and no staff mutations from spoofed identity headers.');
