'use client';
import { useEffect, useState } from 'react';
import { browserJson } from '../lib/browser-json';
import { formatCents } from '../lib/practice-options';
import { GRACE_DAYS, MAX_FAILED_ATTEMPTS, membershipStatusLabel, planPrice, type MembershipCharge, type MembershipInterval, type MembershipPlan, type MembershipRecord } from '../lib/membership-billing';

export const membershipsApi = (operation: string, payload: Record<string, unknown> = {}) => browserJson('/api/memberships', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation, ...payload }), cache: 'no-store' });
const day = (value: string | null) => value ? new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'America/New_York' }).format(new Date(value)) : '—';
export const priceLabel = (cents: number, interval: MembershipInterval | string) => `${formatCents(cents)}/${interval === 'year' ? 'year' : 'month'}`;

// One membership's status line, actions and recent charges. Used on the Memberships page and on a request.
export function MembershipRow({ m, charges, canManage, onChanged }: { m: MembershipRecord; charges: MembershipCharge[]; canManage: boolean; onChanged: (error?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const act = async (operation: string) => {
    setBusy(true);
    try { await membershipsApi(operation, { membershipId: m.id, expectedVersion: m.version }); onChanged(); } catch (e) { onChanged((e as Error).message); } finally { setBusy(false); }
  };
  const billing = ['pending', 'active', 'past-due'].includes(m.status) && !m.cancelAtPeriodEnd;
  return <li className="membershipRow">
    <div><strong>{m.memberName}</strong> · {m.planName} · {priceLabel(m.amountCents, m.interval)}<br/>
      <small>{m.status === 'active' || m.status === 'past-due' ? `${m.cancelAtPeriodEnd ? 'Ends' : 'Renews'} ${day(m.currentPeriodEnd)}` : m.status === 'pending' ? (m.provider === 'stripe' ? 'The patient starts the subscription from their check-in pass.' : 'First payment failed. Retry or contact the patient.') : `Since ${day(m.updatedAt)}`}{m.failedAttempts > 0 ? ` · ${m.failedAttempts} failed payment${m.failedAttempts > 1 ? 's' : ''}` : ''} · {m.provider === 'stripe' ? 'Stripe' : 'Demo billing, no card charged'}</small></div>
    <span className={`badge membership-${m.status}`}>{membershipStatusLabel[m.status]}{m.cancelAtPeriodEnd && m.status !== 'cancelled' ? ' · ending' : ''}</span>
    {canManage && <div className="actions">
      {m.provider === 'demo' && billing && <button type="button" className="secondary" disabled={busy} onClick={() => void act('bill-now')}>{m.status === 'active' ? 'Demo: bill next period now' : 'Retry payment'}</button>}
      {['pending', 'active', 'past-due'].includes(m.status) && !m.cancelAtPeriodEnd && <button type="button" className="secondary" disabled={busy} onClick={() => void act('cancel')}>{m.status === 'pending' ? 'Cancel' : 'Cancel at period end'}</button>}
    </div>}
    {charges.length > 0 && <ul className="chargeList">{charges.slice(0, 4).map(c => <li key={c.id}>{day(c.createdAt)} · {formatCents(c.amountCents)} · {c.status === 'paid' ? 'Paid' : 'Failed'} · covers {day(c.periodStart)} to {day(c.periodEnd)}</li>)}</ul>}
  </li>;
}

// Start a membership. With a request, the member is the patient on that request; otherwise staff type the details.
export function EnrollForm({ plans, requestId, onDone }: { plans: MembershipPlan[]; requestId?: string; onDone: (error?: string) => void }) {
  const [planId, setPlanId] = useState(plans[0]?.id ?? '');
  const plan = plans.find(p => p.id === planId);
  const [interval, setBilling] = useState<MembershipInterval>(plan && !plan.monthlyCents ? 'year' : 'month');
  const [membershipId, setMembershipId] = useState(() => crypto.randomUUID());
  const [who, setWho] = useState({ name: '', dob: '', phone: '' });
  const [busy, setBusy] = useState(false);
  if (!plans.length) return <p className="hint">Add membership plans and prices in Practice setup to start memberships here.</p>;
  const price = plan ? planPrice(plan, interval) : null;
  return <form className="enrollForm" onSubmit={async e => {
    e.preventDefault(); setBusy(true);
    try { await membershipsApi('enroll', { membershipId, planId, interval, ...(requestId ? { requestId } : who) }); setMembershipId(crypto.randomUUID()); setWho({ name: '', dob: '', phone: '' }); onDone(); } catch (err) { onDone((err as Error).message); } finally { setBusy(false); }
  }}>
    {!requestId && <>
      <label className="field"><span>Member's full name</span><input required maxLength={100} value={who.name} onChange={e => setWho({ ...who, name: e.target.value })}/></label>
      <label className="field"><span>Date of birth</span><input required type="date" value={who.dob} onChange={e => setWho({ ...who, dob: e.target.value })}/></label>
      <label className="field"><span>Phone</span><input required type="tel" maxLength={20} value={who.phone} onChange={e => setWho({ ...who, phone: e.target.value })}/></label>
    </>}
    <label className="field"><span>Plan</span><select value={planId} onChange={e => { setPlanId(e.target.value); const next = plans.find(p => p.id === e.target.value); if (next && !planPrice(next, interval)) setBilling(interval === 'month' ? 'year' : 'month'); }}>{plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <label className="field"><span>Billed</span><select value={interval} onChange={e => setBilling(e.target.value as MembershipInterval)}>{plan?.monthlyCents ? <option value="month">Monthly · {formatCents(plan.monthlyCents)}</option> : null}{plan?.annualCents ? <option value="year">Yearly · {formatCents(plan.annualCents)}</option> : null}</select></label>
    <button className="primary" type="submit" disabled={busy || price === null}>Start membership</button>
  </form>;
}

export default function Memberships({ canManage }: { canManage: boolean }) {
  const [data, setData] = useState<{ memberships: MembershipRecord[]; charges: MembershipCharge[]; plans: MembershipPlan[]; stripe: boolean; renewals: { charged: number; failed: number; ended: number; lapsed: number } | null } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState('open');
  const refresh = async (message?: string) => { if (message) { setError(message); } try { const d = await membershipsApi('list'); setData(d); if (!message) setError(''); const r = d.renewals; if (r && r.charged + r.failed + r.ended + r.lapsed > 0) setNotice(`Renewals just ran: ${r.charged} paid, ${r.failed} failed, ${r.ended} ended, ${r.lapsed} lapsed.`); } catch (e) { setError((e as Error).message); } };
  useEffect(() => { void refresh(); }, []);
  if (!data) return <section className="card">{error ? <p role="alert" className="error">{error}</p> : <p role="status">Loading memberships…</p>}</section>;
  const shown = data.memberships.filter(m => filter === 'all' || (filter === 'open' ? ['pending', 'active', 'past-due'].includes(m.status) : m.status === filter));
  const count = (status: string) => data.memberships.filter(m => m.status === status).length;
  const monthly = data.memberships.filter(m => m.status === 'active').reduce((sum, m) => sum + (m.interval === 'year' ? Math.round(m.amountCents / 12) : m.amountCents), 0);
  return <>
    <div className="stats"><section className="card"><strong>{count('active')}</strong><span>Active members</span></section><section className="card"><strong>{count('past-due') + count('pending')}</strong><span>Past due or waiting for first payment</span></section><section className="card"><strong>{formatCents(monthly)}</strong><span>Monthly membership revenue (active)</span></section></div>
    <div className="staffGrid">
      <section className="card"><h2>Members</h2>
        {error && <p role="alert" className="error">{error}</p>}
        {notice && <p role="status" className="success">{notice}</p>}
        <label className="field"><span>Show</span><select value={filter} onChange={e => setFilter(e.target.value)}><option value="open">Active, past due and waiting</option><option value="past-due">Past due</option><option value="lapsed">Lapsed</option><option value="cancelled">Cancelled</option><option value="all">All</option></select></label>
        {shown.length ? <ul className="membershipList">{shown.map(m => <MembershipRow key={m.id} m={m} charges={data.charges.filter(c => c.membershipId === m.id)} canManage={canManage} onChanged={message => void refresh(message)}/>)}</ul> : <p className="hint empty">No memberships here yet.</p>}
        {canManage && <button type="button" className="secondary" onClick={async () => { try { const { renewals: r } = await membershipsApi('run-renewals'); setNotice(`Renewals ran: ${r.charged} paid, ${r.failed} failed, ${r.ended} ended, ${r.lapsed} lapsed.`); await refresh(); } catch (e) { setError((e as Error).message); } }}>Run renewals now</button>}
      </section>
      <section className="card"><h2>Start a membership</h2>
        {canManage ? <EnrollForm plans={data.plans} onDone={message => void refresh(message)}/> : <p className="hint">Your role can view memberships only.</p>}
        <h3>How billing works</h3>
        <p className="hint">{data.stripe ? 'Memberships are Stripe subscriptions. The patient starts theirs from the check-in pass, then Stripe bills each month or year and VC Concierge follows the result. Only the plan name and price are sent to Stripe.' : 'Demo billing: no card is collected or charged. The first payment is taken when a membership starts, and each renewal is billed when its period ends (renewals run when staff open this page). Phone numbers ending in 9 fail, to show past-due handling.'}</p>
        <p className="hint">A failed payment makes the membership past due. Payments are retried daily. After {MAX_FAILED_ATTEMPTS} failures, or {GRACE_DAYS} days after the period ended, the membership lapses. Cancelling keeps the membership active until the end of the period already paid for.</p>
      </section>
    </div>
  </>;
}
