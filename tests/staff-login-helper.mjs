import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { totpCode, currentStep, STEP_SECONDS } from '../lib/totp.ts';
// Fixture authenticator seeds persist between the smoke scripts that share one local database.
const stateFile = process.env.DEMO_TOTP_STATE || join(tmpdir(), 'visitconnect-fixture-totp.json');
const readState = () => { try { return JSON.parse(readFileSync(stateFile, 'utf8')); } catch { return {}; } };
export async function signInFixture(origin) {
  const password = process.env.DEMO_STAFF_PASSWORD || `Fixture-${crypto.randomUUID()}`;
  const username = process.env.DEMO_STAFF_USERNAME || 'fixture-supervisor';
  async function call(operation, data = {}, cookie = '', expected = 200) {
    const response = await fetch(`${origin}/api/staff`, { method:'POST', headers:{origin,'content-type':'application/json',...(cookie ? {cookie} : {})}, body:JSON.stringify({operation,...data}) });
    const result = await response.json();
    assert.equal(response.status, expected, `${operation}: ${JSON.stringify(result)}`);
    return {result, cookie:response.headers.get('set-cookie')?.split(';')[0] || ''};
  }
  // Password alone never signs in. A first sign-in enrolls an authenticator; later sign-ins need a fresh code.
  const key = id => `${origin}|${id}`;
  async function loginMfa(identifier, pass) {
    const first = await call('login',{identifier,password:pass},'',401);
    assert.equal(first.cookie, '', 'password alone must not create a session');
    const enrolling = first.result.mfa === 'enroll';
    const saved = readState();
    if (enrolling) saved[key(identifier)] = { secret: first.result.secret, last: -1 };
    else { assert.equal(first.result.mfa, 'required'); if (process.env.DEMO_STAFF_TOTP_SECRET && identifier === username && !saved[key(identifier)]) saved[key(identifier)] = { secret: process.env.DEMO_STAFF_TOTP_SECRET, last: -1 }; }
    const entry = saved[key(identifier)];
    assert.ok(entry, `no authenticator secret known for ${identifier}`);
    // An accepted step is single-use. Enrollment may use any step in the drift window; later sign-ins need a newer one.
    let step = enrolling ? currentStep() : Math.max(currentStep(), entry.last + 1);
    if (step > currentStep() + 1) { await new Promise(r => setTimeout(r, (step - currentStep() - 1) * STEP_SECONDS * 1000)); }
    const result = await call('login',{identifier,password:pass,code:totpCode(entry.secret, step)});
    entry.last = step; saved[key(identifier)] = entry; writeFileSync(stateFile, JSON.stringify(saved));
    return { ...result, secret: entry.secret, step };
  }
  const state = await (await fetch(`${origin}/api/staff`)).json();
  if (state.setupAllowed) await call('setup',{name:'Fictional Test Supervisor',username,email:'fixture-supervisor@example.invalid',password},'',201);
  else if (!process.env.DEMO_STAFF_PASSWORD) throw new Error('Use a fresh local fixture database or provide DEMO_STAFF_USERNAME and DEMO_STAFF_PASSWORD. No automatic login bypass exists.');
  const {cookie} = await loginMfa(username, password);
  const data = await (await fetch(`${origin}/api/staff`,{headers:{cookie}})).json();
  assert.ok(data.user?.id);
  return {cookie, actorId:data.user.id, call, loginMfa, password, username};
}
