import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportJWK, jwtVerify } from 'jose';
import { createFhirScheduling, fhirConfigFrom, type FhirConfig } from '../lib/integrations/fhir-scheduling.ts';

async function config(writes = true): Promise<{ config: FhirConfig; publicKey: CryptoKey }> {
  const { privateKey, publicKey } = await generateKeyPair('RS384', { extractable: true });
  const jwk = { ...await exportJWK(privateKey), alg: 'RS384', kid: 'k1' };
  return { publicKey: publicKey as CryptoKey, config: { baseUrl: 'https://ehr.example/fhir', tokenUrl: 'https://ehr.example/token', clientId: 'visitconnect', privateKey: JSON.stringify(jwk), scopes: 'system/Slot.read', writesEnabled: writes } };
}
type Call = { url: string; init: RequestInit };
function fakeFetch(routes: (call: Call) => Response, calls: Call[] = []) {
  return Object.assign(async (url: string | URL | Request, init: RequestInit = {}) => { const call = { url: String(url), init }; calls.push(call); return routes(call); }, { calls }) as unknown as typeof fetch & { calls: Call[] };
}
const fhir = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/fhir+json', ...headers } });
const bundle = (resources: unknown[]) => ({ resourceType: 'Bundle', entry: resources.map(resource => ({ resource })) });

test('the adapter stays off until every connection setting is present and uses https', () => {
  assert.equal(fhirConfigFrom({}), null);
  const full = { EMR_FHIR_BASE_URL: 'https://ehr.example/fhir/', EMR_FHIR_TOKEN_URL: 'https://ehr.example/token', EMR_FHIR_CLIENT_ID: 'vc', EMR_FHIR_PRIVATE_KEY: '{}' };
  assert.equal(fhirConfigFrom(full)?.baseUrl, 'https://ehr.example/fhir');
  assert.equal(fhirConfigFrom(full)?.writesEnabled, false);
  assert.equal(fhirConfigFrom({ ...full, EMR_BOOKING_WRITES: 'enabled' })?.writesEnabled, true);
  assert.equal(fhirConfigFrom({ ...full, EMR_FHIR_BASE_URL: 'http://ehr.example/fhir' }), null);
  assert.equal(fhirConfigFrom({ ...full, EMR_FHIR_CLIENT_ID: '' }), null);
});
test('slot search signs a SMART backend assertion and returns free future slots', async () => {
  const { config: c, publicKey } = await config();
  const calls: Call[] = [];
  const from = new Date('2026-12-01T00:00:00Z');
  const fetcher = fakeFetch(({ url, init }) => {
    if (url === c.tokenUrl) return fhir({ access_token: 'tok' });
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer tok');
    return fhir(bundle([
      { resourceType: 'Slot', id: 's1', status: 'free', start: '2026-12-02T15:00:00Z', end: '2026-12-02T15:30:00Z' },
      { resourceType: 'Slot', id: 's2', status: 'busy', start: '2026-12-02T16:00:00Z' },
      { resourceType: 'Slot', id: 's3', status: 'free', start: '2026-11-30T16:00:00Z' },
      { resourceType: 'Slot', status: 'free', start: '2026-12-03T16:00:00Z' },
    ]));
  }, calls);
  const slots = await createFhirScheduling(c, fetcher).listSlots('doc-1', 'P1', 'T8', from);
  assert.deepEqual(slots, [{ id: 'doc-1|2026-12-02T15:00:00.000Z', startsAt: '2026-12-02T15:00:00.000Z', endsAt: '2026-12-02T15:30:00.000Z', emrSlotId: 's1' }]);
  const assertion = new URLSearchParams(String(calls[0].init.body)).get('client_assertion')!;
  const { payload } = await jwtVerify(assertion, publicKey, { audience: c.tokenUrl, issuer: 'visitconnect', subject: 'visitconnect' });
  assert.ok(payload.jti && payload.exp! - payload.iat! === 300);
  const search = new URL(calls[1].url);
  assert.equal(search.pathname, '/fhir/Slot');
  assert.equal(search.searchParams.get('schedule.actor'), 'Practitioner/P1');
  assert.equal(search.searchParams.get('service-type'), 'T8');
  assert.deepEqual(search.searchParams.getAll('start'), ['ge2026-12-01T00:00:00.000Z', 'lt2026-12-22T00:00:00.000Z']);
});
const slot = { id: 'doc-1|2026-12-02T15:00:00.000Z', startsAt: '2026-12-02T15:00:00.000Z', endsAt: '2026-12-02T15:30:00.000Z', emrSlotId: 's1' };
const patient = { name: 'Jordan Q Rivera', dob: '1980-04-05', phone: '5555550101' };
test('booking matches exactly one chart and creates an idempotent appointment', async () => {
  const { config: c } = await config();
  const calls: Call[] = [];
  const fetcher = fakeFetch(({ url }) => url === c.tokenUrl ? fhir({ access_token: 'tok' }) : url.includes('/Patient?') ? fhir(bundle([{ resourceType: 'Patient', id: 'pat-9', birthDate: '1980-04-05' }])) : fhir({ resourceType: 'Appointment', id: 'appt-1' }, 201), calls);
  const result = await createFhirScheduling(c, fetcher).bookAppointment({ slot, providerEmrId: 'P1', serviceEmrId: 'T8', patient, idempotencyKey: 'thin-abc' });
  assert.deepEqual(result, { status: 'booked', appointmentId: 'appt-1' });
  const query = new URL(calls[1].url).searchParams;
  assert.deepEqual([query.get('family'), query.get('given'), query.get('birthdate')], ['Rivera', 'Jordan', '1980-04-05']);
  const post = calls[2];
  assert.equal(post.init.method, 'POST');
  assert.equal((post.init.headers as Record<string, string>)['If-None-Exist'], 'identifier=urn:visitconnect:request|thin-abc');
  const body = JSON.parse(String(post.init.body));
  assert.deepEqual(body.slot, [{ reference: 'Slot/s1' }]);
  assert.deepEqual(body.participant.map((p: { actor: { reference: string } }) => p.actor.reference), ['Patient/pat-9', 'Practitioner/P1']);
});
test('ambiguous or missing charts, and disabled writes, go to staff without writing', async () => {
  for (const [patients, writes, reason] of [[[], true, /No chart/], [[{ resourceType: 'Patient', id: 'a', birthDate: '1980-04-05' }, { resourceType: 'Patient', id: 'b', birthDate: '1980-04-05' }], true, /More than one/], [[], false, /turned off/]] as const) {
    const { config: c } = await config(writes);
    const calls: Call[] = [];
    const fetcher = fakeFetch(({ url }) => url === c.tokenUrl ? fhir({ access_token: 'tok' }) : fhir(bundle([...patients])), calls);
    const result = await createFhirScheduling(c, fetcher).bookAppointment({ slot, providerEmrId: 'P1', serviceEmrId: 'T8', patient, idempotencyKey: 'thin-abc' });
    assert.equal(result.status, 'needs-staff');
    assert.match((result as { reason: string }).reason, reason);
    assert.ok(!calls.some(call => call.init.method === 'POST' && call.url.endsWith('/Appointment')));
  }
});
test('EHR errors surface as failures instead of silent bookings', async () => {
  const { config: c } = await config();
  const fetcher = fakeFetch(({ url }) => url === c.tokenUrl ? fhir({ error: 'invalid_client' }, 401) : fhir({}));
  await assert.rejects(createFhirScheduling(c, fetcher).listSlots('doc-1', 'P1', 'T8', new Date()), /token request failed \(401\)/);
});
