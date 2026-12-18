// Every request handled: owner, due time and the patient's private status page, against a local server.
import assert from 'node:assert/strict';
import { emptyIntake } from '../lib/demo.ts';
import { signInFixture } from './staff-login-helper.mjs';
const origin = process.env.DEMO_TEST_ORIGIN;
if (!origin || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname)) throw new Error('Set DEMO_TEST_ORIGIN to the local demo server. Never run fixture writes on a live site.');
const login = await signInFixture(origin);
async function call(operation, data = {}, expected = 200, staff = true) {
  const response = await fetch(`${origin}/api/demo`, { method: 'POST', headers: { 'Content-Type': 'application/json', origin, ...(staff ? { cookie: login.cookie } : {}) }, body: JSON.stringify({ operation, ...data }) });
  const json = await response.json();
  assert.ok((Array.isArray(expected) ? expected : [expected]).includes(response.status), `${operation} ${response.status}: ${JSON.stringify(json)}`);
  return json;
}
const { practice: p } = await (await fetch(`${origin}/api/demo`)).json();
const intake = { ...emptyIntake(), kind: 'existing', action: 'refill', medication: 'Fictional med 10 mg', pharmacy: 'Fictional Pharmacy', name: 'Tracking Test Patient', dob: '1980-01-02', phone: '555-555-0177', consent: true, signature: 'Tracking Test Patient', formsVersion: p.formsVersion, revision: p.revision, idempotencyKey: crypto.randomUUID() };
const submitted = await call('submit', { intake }, 201, false);
assert.match(submitted.statusToken, /^[a-f0-9]{64}$/);
const id = submitted.requestId;

// Patient sees "received", the team, and a due time two days out for a refill.
let tracked = await call('track', { requestId: id, token: submitted.statusToken }, 200, false);
assert.equal(tracked.request.stage, 'received');
assert.equal(tracked.request.team, 'Clinical team');
assert.equal(Date.parse(tracked.request.dueAt) - Date.parse(tracked.request.createdAt), 48 * 3600_000);
assert.equal(JSON.stringify(tracked).includes('Fictional med'), false, 'no clinical detail on the status page');
await call('track', { requestId: id, token: 'f'.repeat(64) }, 404, false);
await call('track', { requestId: id, token: 'nope' }, 404, false);

// Staff never see the token hash.
const queue = await (await fetch(`${origin}/api/demo?view=staff&requestId=${id}`, { headers: { cookie: login.cookie } })).json();
assert.equal(JSON.stringify(queue).includes('statusTokenHash'), false);
assert.ok(queue.request.dueAt);

// A repeated submission returns a fresh token, and the old one stops working.
const again = await call('submit', { intake }, 200, false);
assert.notEqual(again.statusToken, submitted.statusToken);
await call('track', { requestId: id, token: submitted.statusToken }, 404, false);
const token = again.statusToken;

// Owner and patient update; anonymous callers can't change them.
await call('handle', { id, owner: 'me' }, 403, false);
let saved = await call('handle', { id, owner: 'me', patientUpdate: 'Sent to Dr. Marsh for approval.' });
assert.ok(saved.request.owner?.name);
assert.equal(saved.request.patientUpdate.text, 'Sent to Dr. Marsh for approval.');
await call('handle', { id, patientUpdate: 'x'.repeat(281) }, 422);
await call('handle', { id, owner: 'someone-else' }, 422);
saved = await call('status', { id, status: 'in-review', expectedStatus: 'pending', expectedVersion: saved.request.workflowVersion ?? 0 });
tracked = await call('track', { requestId: id, token }, 200, false);
assert.equal(tracked.request.stage, 'in-progress');
assert.equal(tracked.request.update.text, 'Sent to Dr. Marsh for approval.');
assert.equal(tracked.request.ownerFirstName, saved.request.owner.name.split(' ')[0]);

saved = await call('status', { id, status: 'completed', expectedStatus: 'in-review', expectedVersion: saved.request.workflowVersion });
assert.ok(saved.request.completedAt);
tracked = await call('track', { requestId: id, token }, 200, false);
assert.equal(tracked.request.stage, 'done');
saved = await call('handle', { id, owner: 'none' });
assert.equal(saved.request.owner, null);
// Staff can replace a lost link; the old one stops working. Status checks are counted.
await call('statusLink', { id }, 403, false);
const replaced = await call('statusLink', { id });
assert.match(replaced.statusToken, /^[a-f0-9]{64}$/);
await call('track', { requestId: id, token }, 404, false);
await call('track', { requestId: id, token: replaced.statusToken }, 200, false);
const results = await (await fetch(`${origin}/api/results?days=7`, { headers: { cookie: login.cookie } })).json();
assert.ok(results.handled.statusChecks >= 4, JSON.stringify(results.handled));
console.log('tracking smoke ok');
