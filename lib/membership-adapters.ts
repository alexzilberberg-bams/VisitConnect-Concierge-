// Membership status checks against a billing system (change list item 3, live status). The staff "Check membership"
// button asks these in order and uses the first that knows the person:
//   1. Hint Health, when the practice's Hint API key is set (HINT_API_KEY, optional HINT_API_BASE).
//   2. VC Concierge's own membership billing (lib/membership-billing.ts), when it has a record for the person.
//   3. The demo adapter in lib/practice-options.ts, which answers by phone number and says so.
// Each adapter reads only; none changes anything in the billing system.

import { currentMembership, phoneKey, type MembershipRecord } from './membership-billing.ts';
import { demoMembershipAdapter, type MembershipAdapter, type MembershipCheck, type MembershipCheckStatus, type MembershipInput } from './practice-options.ts';

type Answer = Omit<MembershipCheck, 'checkedAt' | 'checkedBy'>;
// An adapter that may not know the person returns null, and the next one is asked.
export interface ChainedMembershipAdapter { id: string; live: boolean; check(input: MembershipInput): Promise<Answer | null> }

// VC Concierge billing ---------------------------------------------------------
const vcStatus: Record<MembershipRecord['status'], MembershipCheckStatus> = { active: 'active', 'past-due': 'past-due', pending: 'pending', lapsed: 'lapsed', cancelled: 'lapsed' };
export function vcBillingMembershipAdapter(lookup: (phoneDigits: string) => Promise<MembershipRecord[]>): ChainedMembershipAdapter {
  return {
    id: 'vc-billing', live: true,
    async check(input) {
      const m = currentMembership(await lookup(phoneKey(input.phone)), input);
      if (!m) return null;
      const until = m.currentPeriodEnd ? new Date(m.currentPeriodEnd).toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: 'America/New_York' }) : '';
      const message = m.status === 'active' ? `${m.cancelAtPeriodEnd ? 'Active, ends' : 'Active, renews'} ${until}.` : m.status === 'past-due' ? `Payment past due since ${until}. ${m.failedAttempts} failed payment${m.failedAttempts === 1 ? '' : 's'}.` : m.status === 'pending' ? 'Membership started but the first payment has not been made.' : m.status === 'cancelled' ? 'Membership was cancelled.' : 'Membership lapsed after missed payments.';
      return { status: vcStatus[m.status], plan: `${m.planName} (${m.interval === 'year' ? 'yearly' : 'monthly'})`, source: 'billing-system', message: `From VC Concierge membership billing${m.provider === 'demo' ? ' (demo billing, no card charged)' : ' (Stripe)'}: ${message}` };
    },
  };
}

// Hint Health -------------------------------------------------------------------
// Built from Hint's public API docs (https://developers.hint.com): Bearer practice API key, /api/provider/patients
// with exact first_name filtering, limit up to 100. Hint membership statuses are unconfirmed, pending, active, unpaid,
// inactive and archived. NOT YET TESTED against a Hint sandbox: field names (last_name, dob, membership_status,
// memberships[].status, plan.name) must be confirmed with a practice's sandbox key before any live use.
export const HINT_SANDBOX = 'https://api.sandbox.hint.com';
const hintStatus: Record<string, MembershipCheckStatus> = { active: 'active', unpaid: 'past-due', pending: 'pending', unconfirmed: 'pending', inactive: 'lapsed', archived: 'lapsed' };
type HintPatient = { id?: string; first_name?: string; last_name?: string; dob?: string; membership_status?: string; memberships?: Array<{ status?: string; plan?: { name?: string }; plan_name?: string }> };
export function hintMembershipAdapter(config: { apiKey: string; baseUrl?: string; fetch?: typeof fetch; timeoutMs?: number }): ChainedMembershipAdapter {
  const base = (config.baseUrl || HINT_SANDBOX).replace(/\/+$/, '');
  const doFetch = config.fetch ?? fetch;
  return {
    id: 'hint', live: true,
    async check(input) {
      const [first, ...rest] = input.name.trim().split(/\s+/);
      const last = rest.join(' ').toLocaleLowerCase();
      const url = `${base}/api/provider/patients?${new URLSearchParams({ first_name: first, limit: '100' })}`;
      const response = await doFetch(url, { headers: { Authorization: `Bearer ${config.apiKey}`, Accept: 'application/json' }, signal: AbortSignal.timeout(config.timeoutMs ?? 8000) });
      if (!response.ok) throw new Error(`Hint answered ${response.status}`);
      const body = await response.json() as HintPatient[] | { data?: HintPatient[] };
      const patients = Array.isArray(body) ? body : body.data ?? [];
      const matches = patients.filter(p => (p.last_name ?? '').toLocaleLowerCase() === last && p.dob === input.dob);
      if (!matches.length) return null;
      if (matches.length > 1) return { status: 'not-found', plan: '', source: 'billing-system', message: 'More than one Hint patient has this name and date of birth. Check membership in Hint.' };
      const p = matches[0];
      const membership = p.memberships?.find(m => m.status === 'active') ?? p.memberships?.[0];
      const raw = (p.membership_status ?? membership?.status ?? '').toLowerCase();
      const status = hintStatus[raw];
      if (!status) return { status: 'not-found', plan: '', source: 'billing-system', message: 'Found in Hint with no membership.' };
      return { status, plan: membership?.plan?.name ?? membership?.plan_name ?? '', source: 'billing-system', message: `From Hint Health: membership ${raw}.` };
    },
  };
}

// Asks each adapter in turn; the demo adapter always answers last. A failing live adapter is reported, not hidden.
export async function checkMembership(chain: ChainedMembershipAdapter[], input: MembershipInput, fallback: MembershipAdapter = demoMembershipAdapter): Promise<Answer & { adapter: string }> {
  for (const adapter of chain) {
    try {
      const answer = await adapter.check(input);
      if (answer) return { ...answer, adapter: adapter.id };
    } catch {
      return { status: 'unknown', plan: '', source: 'billing-system', message: `${adapter.id === 'hint' ? 'Hint Health' : 'The billing system'} did not answer. Check membership there directly.`, adapter: adapter.id };
    }
  }
  return { ...await fallback.check(input), adapter: fallback.id };
}

export function hintConfigured(bindings: Record<string, unknown>): { apiKey: string; baseUrl: string } | null {
  const apiKey = bindings.HINT_API_KEY, baseUrl = bindings.HINT_API_BASE;
  if (typeof apiKey !== 'string' || !apiKey.trim()) return null;
  const url = typeof baseUrl === 'string' && /^https:\/\/api(\.sandbox|\.staging)?\.hint\.com\/?$/.test(baseUrl) ? baseUrl : HINT_SANDBOX;
  return { apiKey: apiKey.trim(), baseUrl: url };
}
