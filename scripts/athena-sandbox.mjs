#!/usr/bin/env node
// athenahealth sandbox helper. Reads ATHENA_CLIENT_ID and ATHENA_CLIENT_SECRET from .dev.vars (never committed)
// and talks only to athenahealth's Preview sandbox. Sandbox test data only: never use it with real patients.
//
//   node scripts/athena-sandbox.mjs check
//       Signs in, then lists departments, providers, appointment types and open slots for the next two weeks.
//   node scripts/athena-sandbox.mjs add-slots --department 1 --provider 71 --type 82 [--days 10] [--times 09:00,09:30,...]
//       Creates open slots on weekdays so a demo always has times to show.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = 'https://api.preview.platform.athenahealth.com';
const vars = Object.fromEntries((() => { try { return readFileSync(fileURLToPath(new URL('../.dev.vars', import.meta.url)), 'utf8'); } catch { return ''; } })()
  .split(/\r?\n/).map(l => l.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/)).filter(Boolean).map(m => [m[1], m[2]]));
const env = key => (process.env[key] || vars[key] || '').trim();
const clientId = env('ATHENA_CLIENT_ID'), secret = env('ATHENA_CLIENT_SECRET'), practice = env('ATHENA_PRACTICE_ID') || '195900';
if (!clientId || !secret) { console.error('Add ATHENA_CLIENT_ID and ATHENA_CLIENT_SECRET to .dev.vars first.'); process.exit(1); }

const args = process.argv.slice(2);
const flag = (name, fallback = '') => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };

const tokenResponse = await fetch(`${BASE}/oauth2/v1/token`, { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'athena/service/Athenanet.MDP.*' }) });
if (!tokenResponse.ok) { console.error(`Sign-in failed (${tokenResponse.status}): ${(await tokenResponse.text()).slice(0, 300)}`); process.exit(1); }
const { access_token: token } = await tokenResponse.json();
console.log(`Signed in to the athenahealth sandbox. Practice ${practice}.`);

async function api(path, init = {}) {
  const r = await fetch(`${BASE}/v1/${practice}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(init.headers || {}) } });
  const text = await r.text();
  if (!r.ok) throw new Error(`${init.method || 'GET'} ${path} → ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
const mmddyyyy = d => `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;

if (!args[0] || args[0] === 'check') {
  const departments = (await api('/departments?showalldepartments=false&limit=50')).departments || [];
  console.log(`\nDepartments (${departments.length}):`);
  for (const d of departments.slice(0, 15)) console.log(`  ${d.departmentid}\t${d.name}\t${d.timezonename || ''}`);
  const providers = (await api('/providers?limit=100')).providers || [];
  console.log(`\nProviders (${providers.length}):`);
  for (const p of providers.slice(0, 30)) console.log(`  ${p.providerid}\t${p.displayname || `${p.firstname || ''} ${p.lastname || ''}`}\t${p.specialty || ''}`);
  const types = (await api('/appointmenttypes?limit=100')).appointmenttypes || [];
  console.log(`\nAppointment types (${types.length}):`);
  for (const t of types.slice(0, 30)) console.log(`  ${t.appointmenttypeid}\t${t.name}\t${t.duration || ''} min${t.patient === 'false' ? '' : ''}`);
  const department = flag('department', departments[0]?.departmentid || '1');
  const from = new Date(), until = new Date(Date.now() + 14 * 86_400_000);
  const open = (await api(`/appointments/open?${new URLSearchParams({ departmentid: department, startdate: mmddyyyy(from), enddate: mmddyyyy(until), ignoreschedulablepermission: 'true', limit: '1000' })}`)).appointments || [];
  const byProvider = {};
  for (const a of open) { const k = `${a.providerid} / type ${a.appointmenttypeid || 'any'}`; byProvider[k] = (byProvider[k] || 0) + 1; }
  console.log(`\nOpen slots in department ${department}, next 14 days: ${open.length}`);
  for (const [k, n] of Object.entries(byProvider).sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`  provider ${k}: ${n}`);
} else if (args[0] === 'add-slots') {
  const department = flag('department'), provider = flag('provider'), type = flag('type');
  if (!department || !provider || !type) { console.error('Use --department, --provider and --type.'); process.exit(1); }
  const days = Number(flag('days', '10'));
  const times = flag('times', '09:00,09:30,10:00,10:30,11:00,13:00,13:30,14:00,14:30,15:00');
  let made = 0;
  for (let i = 1; made < days && i < days * 2 + 7; i++) {
    const d = new Date(Date.now() + i * 86_400_000);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    const result = await api('/appointments/open', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ departmentid: department, providerid: provider, appointmenttypeid: type, appointmentdate: mmddyyyy(d), appointmenttime: times }) });
    console.log(`  ${mmddyyyy(d)}: ${Object.keys(result?.appointmentids || {}).length || 'added'} slots`);
    made++;
  }
  console.log('Done. Run "check" to see them.');
} else {
  console.error('Commands: check, add-slots');
  process.exit(1);
}
