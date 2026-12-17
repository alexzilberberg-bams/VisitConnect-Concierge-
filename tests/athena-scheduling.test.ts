import test from 'node:test';
import assert from 'node:assert/strict';
import { athenaConfigFrom, clearAthenaTokens, createAthenaScheduling, localToUtc, isoToAthenaDob, type AthenaConfig } from '../lib/integrations/athena-scheduling.ts';

type Call = { url: string; init: RequestInit };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function fakeFetch(route: (call: Call) => Response, calls: Call[] = []) {
  return (async (url: string | URL | Request, init: RequestInit = {}) => { const call = { url: String(url), init }; calls.push(call); return route(call); }) as unknown as typeof fetch;
}
const config = (writes = true): AthenaConfig => ({ baseUrl: 'https://api.preview.platform.athenahealth.com', clientId: `vc-${Math.random()}`, clientSecret: 's3cret', practiceId: '195900', departmentId: '1', writesEnabled: writes });
const base = 'https://api.preview.platform.athenahealth.com/v1/195900';
const route = (handlers: Record<string, (call: Call) => Response>) => (call: Call) => {
  if (call.url.endsWith('/oauth2/v1/token')) return json({ access_token: 'tok', expires_in: 3600 });
  const path = call.url.slice(base.length);
  const key = Object.keys(handlers).find(k => { const [method, prefix] = k.split(' '); return (call.init.method || 'GET') === method && path.startsWith(prefix); });
  if (!key) throw new Error(`unexpected ${call.init.method || 'GET'} ${path}`);
  return handlers[key](call);
};
const department = { 'GET /departments/1': () => json([{ departmentid: '1', timezonename: 'America/New_York' }]) };

test('the adapter is off unless the practice turns it on and the secrets and department are set', () => {
  const env = { ATHENA_CLIENT_ID: 'id', ATHENA_CLIENT_SECRET: 'secret' };
  assert.equal(athenaConfigFrom(env, undefined), null);
  assert.equal(athenaConfigFrom(env, { athenaScheduling: false, athenaDepartmentId: '1' }), null);
  assert.equal(athenaConfigFrom({}, { athenaScheduling: true, athenaDepartmentId: '1' }), null);
  assert.equal(athenaConfigFrom(env, { athenaScheduling: true, athenaDepartmentId: '' }), null);
  const c = athenaConfigFrom(env, { athenaScheduling: true, athenaDepartmentId: '1' })!;
  assert.equal(c.practiceId, '195900');
  assert.equal(c.writesEnabled, false);
  // Sandbox only until a BAA covers real patient data: the base URL is fixed to athenahealth Preview.
  assert.equal(athenaConfigFrom({ ...env, ATHENA_BASE_URL: 'https://api.platform.athenahealth.com' }, { athenaScheduling: true, athenaDepartmentId: '1' })!.baseUrl, 'https://api.preview.platform.athenahealth.com');
  assert.equal(athenaConfigFrom(env, { athenaScheduling: true, athenaDepartmentId: '1', athenaBooking: true })!.writesEnabled, true);
});
test('department-local times convert to UTC across daylight saving', () => {
  assert.equal(localToUtc('12/02/2026', '09:30', 'America/New_York')!.toISOString(), '2026-12-02T14:30:00.000Z');
  assert.equal(localToUtc('07/01/2026', '09:30', 'America/New_York')!.toISOString(), '2026-07-01T13:30:00.000Z');
  assert.equal(localToUtc('12/02/2026', '09:30', 'America/Los_Angeles')!.toISOString(), '2026-12-02T17:30:00.000Z');
  assert.equal(localToUtc('2026-12-02', '09:30', 'America/New_York'), null);
  assert.equal(isoToAthenaDob('1980-04-05'), '04/05/1980');
});
test('open slots are read for the provider, type and department and labeled with the VC Concierge doctor', async () => {
  clearAthenaTokens();
  const calls: Call[] = [];
  const fetcher = fakeFetch(route({ ...department, 'GET /appointments/open': () => json({ totalcount: 4, appointments: [
    { appointmentid: '1001', date: '12/02/2026', starttime: '09:30', duration: '20', providerid: '71', appointmenttypeid: '82' },
    { appointmentid: '1002', date: '12/02/2026', starttime: '09:30', duration: '20', providerid: '71' },
    { appointmentid: '1000', date: '11/30/2026', starttime: '08:00', providerid: '71' },
    { appointmentid: '1003', date: '12/01/2026', starttime: '15:00', providerid: '71' },
  ] }) }), calls);
  const from = new Date('2026-12-01T00:00:00Z');
  const c = config();
  const slots = await createAthenaScheduling(c, fetcher).listSlots('doc-1', '71', '82', from);
  assert.deepEqual(slots, [
    { id: 'doc-1|2026-12-01T20:00:00.000Z', startsAt: '2026-12-01T20:00:00.000Z', endsAt: '2026-12-01T20:30:00.000Z', emrSlotId: '1003' },
    { id: 'doc-1|2026-12-02T14:30:00.000Z', startsAt: '2026-12-02T14:30:00.000Z', endsAt: '2026-12-02T14:50:00.000Z', emrSlotId: '1001' },
  ]);
  const token = calls[0];
  assert.equal((token.init.headers as Record<string, string>).Authorization, `Basic ${btoa(`${c.clientId}:s3cret`)}`);
  assert.equal(new URLSearchParams(String(token.init.body)).get('scope'), 'athena/service/Athenanet.MDP.*');
  const search = new URL(calls.find(c => c.url.includes('/appointments/open'))!.url).searchParams;
  assert.equal(search.get('departmentid'), '1');
  assert.equal(search.get('providerid'), '71');
  assert.equal(search.get('appointmenttypeid'), '82');
  assert.equal(search.get('startdate'), '11/30/2026');
  assert.equal(search.get('enddate'), '12/21/2026');
});
test('the token is reused until it expires', async () => {
  clearAthenaTokens();
  const calls: Call[] = [];
  const c = config();
  const fetcher = fakeFetch(route({ ...department, 'GET /appointments/open': () => json({ appointments: [] }) }), calls);
  const adapter = createAthenaScheduling(c, fetcher);
  await adapter.listSlots('d', '71', '82', new Date());
  await createAthenaScheduling(c, fetcher).listSlots('d', '71', '82', new Date());
  assert.equal(calls.filter(x => x.url.endsWith('/oauth2/v1/token')).length, 1);
});
const slot = { id: 'doc-1|2026-12-02T14:30:00.000Z', startsAt: '2026-12-02T14:30:00.000Z', endsAt: '2026-12-02T15:00:00.000Z', emrSlotId: '1001' };
const patient = { name: 'Jordan Q Rivera', dob: '1980-04-05', phone: '(561) 555-0101' };
test('booking matches one existing chart and books the open slot', async () => {
  clearAthenaTokens();
  const calls: Call[] = [];
  const fetcher = fakeFetch(route({
    'GET /patients?': () => json({ totalcount: 1, patients: [{ patientid: '5001', dob: '04/05/1980' }] }),
    'PUT /appointments/1001': () => json([{ appointmentid: '1001', appointmentstatus: 'f', patientid: '5001' }]),
  }), calls);
  const result = await createAthenaScheduling(config(), fetcher).bookAppointment({ slot, providerEmrId: '71', serviceEmrId: '82', patient, idempotencyKey: 'thin-abc' });
  assert.deepEqual(result, { status: 'booked', appointmentId: '1001', patientId: '5001', matched: true });
  const search = new URL(calls.find(c => c.url.includes('/patients?'))!.url).searchParams;
  assert.deepEqual([search.get('firstname'), search.get('lastname'), search.get('dob')], ['Jordan', 'Rivera', '04/05/1980']);
  const put = new URLSearchParams(String(calls.find(c => c.init.method === 'PUT')!.init.body));
  assert.deepEqual([put.get('patientid'), put.get('appointmenttypeid'), put.get('departmentid')], ['5001', '82', '1']);
  assert.match(put.get('bookingnote')!, /thin-abc/);
});
test('booking creates a chart when none matches, sending email and ZIP and retrying without a rejected phone', async () => {
  clearAthenaTokens();
  const creates: URLSearchParams[] = [];
  const fetcher = fakeFetch(route({
    'GET /patients?': () => json({ error: 'No patients found' }, 404),
    'POST /patients': call => { const body = new URLSearchParams(String(call.init.body)); creates.push(body); return body.get('mobilephone') ? json({ error: 'Invalid phone number' }, 400) : json([{ patientid: '6002' }]); },
    'PUT /appointments/1001': () => json([{ appointmentid: '1001', appointmentstatus: 'f' }]),
  }));
  const result = await createAthenaScheduling(config(), fetcher).bookAppointment({ slot, providerEmrId: '71', serviceEmrId: '82', patient: { ...patient, email: 'jordan@example.com', address: '12 Palm Way, Boca Raton, FL 33431' }, idempotencyKey: 'thin-new' });
  assert.deepEqual(result, { status: 'booked', appointmentId: '1001', patientId: '6002', matched: false });
  assert.equal(creates[0].get('mobilephone'), '5615550101');
  assert.equal(creates[0].get('dob'), '04/05/1980');
  assert.equal(creates[0].get('email'), 'jordan@example.com');
  assert.equal(creates[0].get('zip'), '33431');
  assert.equal(creates[1].get('mobilephone'), null);
  assert.equal(creates[1].get('zip'), '33431');
});
test('a patient athenahealth cannot register goes to staff instead of failing', async () => {
  clearAthenaTokens();
  let creates = 0;
  const fetcher = fakeFetch(route({
    'GET /patients?': () => json({ patients: [] }),
    'POST /patients': () => { creates++; return json({ error: 'Data for one or more of the fields listed above are required' }, 400); },
  }));
  const result = await createAthenaScheduling(config(), fetcher).bookAppointment({ slot, providerEmrId: '71', serviceEmrId: '82', patient, idempotencyKey: 'x' });
  assert.equal(result.status, 'needs-staff');
  assert.equal(creates, 1);
});
test('more than one matching chart goes to staff without booking', async () => {
  clearAthenaTokens();
  const calls: Call[] = [];
  const fetcher = fakeFetch(route({ 'GET /patients?': () => json({ patients: [{ patientid: '1' }, { patientid: '2' }] }) }), calls);
  const result = await createAthenaScheduling(config(), fetcher).bookAppointment({ slot, providerEmrId: '71', serviceEmrId: '82', patient, idempotencyKey: 'x' });
  assert.equal(result.status, 'needs-staff');
  assert.ok(!calls.some(c => c.init.method === 'PUT' || c.init.method === 'POST' && !c.url.endsWith('/token')));
});
test('a retried booking whose slot already holds this patient counts as booked', async () => {
  clearAthenaTokens();
  const fetcher = fakeFetch(route({
    'GET /patients?': () => json({ patients: [{ patientid: '5001' }] }),
    'PUT /appointments/1001': () => json({ error: 'The appointment is not open.' }, 400),
    'GET /appointments/1001': () => json([{ appointmentid: '1001', patientid: '5001', appointmentstatus: 'f' }]),
  }));
  const result = await createAthenaScheduling(config(), fetcher).bookAppointment({ slot, providerEmrId: '71', serviceEmrId: '82', patient, idempotencyKey: 'x' });
  assert.equal(result.status, 'booked');
});
test('a slot taken by someone else surfaces the athenahealth error', async () => {
  clearAthenaTokens();
  const fetcher = fakeFetch(route({
    'GET /patients?': () => json({ patients: [{ patientid: '5001' }] }),
    'PUT /appointments/1001': () => json({ error: 'The appointment is not open.' }, 400),
    'GET /appointments/1001': () => json([{ appointmentid: '1001', patientid: '9999', appointmentstatus: 'f' }]),
  }));
  await assert.rejects(createAthenaScheduling(config(), fetcher).bookAppointment({ slot, providerEmrId: '71', serviceEmrId: '82', patient, idempotencyKey: 'x' }), /not open/);
});
test('writes stay off unless booking into athenahealth is turned on', async () => {
  clearAthenaTokens();
  const fetcher = fakeFetch(() => { throw new Error('no network expected'); });
  const result = await createAthenaScheduling(config(false), fetcher).bookAppointment({ slot, providerEmrId: '71', serviceEmrId: '82', patient, idempotencyKey: 'x' });
  assert.equal(result.status, 'needs-staff');
});
test('a slow athenahealth answer times out instead of keeping the patient waiting', async () => {
  clearAthenaTokens();
  const fetcher = (async (url: string, init: RequestInit = {}) => {
    if (String(url).endsWith('/oauth2/v1/token')) return json({ access_token: 'tok' });
    // AbortSignal.timeout does not keep Node's event loop alive, so this timer does.
    const keepAlive = setTimeout(() => {}, 5000);
    return await new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => { clearTimeout(keepAlive); reject(init.signal!.reason); }));
  }) as unknown as typeof fetch;
  await assert.rejects(createAthenaScheduling({ ...config(), timeZone: 'America/Denver', timeoutMs: 50 }, fetcher).listSlots('d', '71', '82', new Date()), /did not answer within/);
});
test('booking waits longer than a list of times, because registering a chart can be slow', async () => {
  clearAthenaTokens();
  const slowFetch = (async (url: string, init: RequestInit = {}) => {
    if (String(url).endsWith('/oauth2/v1/token')) return json({ access_token: 'tok' });
    await new Promise<void>((resolve, reject) => { const t = setTimeout(resolve, 150); init.signal?.addEventListener('abort', () => { clearTimeout(t); reject(init.signal!.reason); }); });
    if (String(url).includes('/patients?')) return json({ patients: [{ patientid: '5001' }] });
    if ((init.method || 'GET') === 'PUT') return json([{ appointmentid: '1001' }]);
    return json({ appointments: [] });
  }) as unknown as typeof fetch;
  const adapter = createAthenaScheduling({ ...config(), timeZone: 'America/Denver', timeoutMs: 50, bookingTimeoutMs: 1000 }, slowFetch);
  await assert.rejects(adapter.listSlots('d', '71', '82', new Date()), /did not answer within/);
  assert.equal((await adapter.bookAppointment({ slot, providerEmrId: '71', serviceEmrId: '82', patient, idempotencyKey: 'x' })).status, 'booked');
});
test('an appointment athenahealth saved after a timeout is found for the same patient, provider and time', async () => {
  const patient = { name: 'Jordan Rivera', dob: '1980-04-05', phone: '5615550101' };
  const handlers = { ...department,
    'GET /patients?': () => json({ patients: [{ patientid: '5001', dob: '04/05/1980' }] }),
    'GET /patients/5001/appointments': () => json({ appointments: [
      { appointmentid: '10', providerid: '71', date: '12/02/2026', starttime: '10:00', appointmentstatus: 'x' },
      { appointmentid: '11', providerid: '99', date: '12/02/2026', starttime: '10:00', appointmentstatus: 'f' },
      { appointmentid: '12', providerid: '71', date: '12/02/2026', starttime: '10:00', appointmentstatus: 'f' }] }),
  };
  const athena = createAthenaScheduling(config(), fakeFetch(route(handlers)));
  assert.deepEqual(await athena.findBooking({ patient, providerEmrId: '71', startsAt: '2026-12-02T15:00:00.000Z' }), { appointmentId: '12', patientId: '5001' });
  assert.equal(await athena.findBooking({ patient, providerEmrId: '71', startsAt: '2026-12-02T16:00:00.000Z' }), null);
});
