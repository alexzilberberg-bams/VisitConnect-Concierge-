// Which practice this deployment serves, read from runtime bindings set per Wrangler environment.
// Without PRACTICE_ID the app runs as the local demo. A pilot deployment serves exactly one practice,
// with its own Worker and its own D1 database, and never falls back to demo practice data.
export type DeploymentMode = 'demo' | 'pilot';
// sampleTimes: generated appointment times may be offered. Always true for the local demo. A hosted
// deployment turns it on only with DEMO_TIMES = "fictional-only", for a showcase practice that uses
// fictional data. A real practice leaves it off and shows only EMR times.
export type Deployment = { tenantId: string; mode: DeploymentMode; sampleTimes: boolean };
export const DEMO_TENANT_ID = 'thin-back-on-rhythm-demo';
export const PRACTICE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,59}$/;

export function readDeployment(bindings: Record<string, unknown>): Deployment {
  const id = bindings.PRACTICE_ID;
  if (id === undefined || id === '') return { tenantId: DEMO_TENANT_ID, mode: 'demo', sampleTimes: true };
  if (typeof id !== 'string' || !PRACTICE_ID_PATTERN.test(id) || id === DEMO_TENANT_ID) throw new Error('PRACTICE_ID must be 3 to 60 lower-case letters, digits or dashes, and not the demo ID.');
  const demoTimes = bindings.DEMO_TIMES;
  if (demoTimes !== undefined && demoTimes !== '' && demoTimes !== 'fictional-only') throw new Error('DEMO_TIMES must be "fictional-only" or unset.');
  return { tenantId: `practice-${id}`, mode: 'pilot', sampleTimes: demoTimes === 'fictional-only' };
}
