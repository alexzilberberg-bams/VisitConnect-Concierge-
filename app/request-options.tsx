'use client';
import { useEffect, useState } from 'react';
import type { Handoff, BookingRecord } from '../lib/demo';
import { browserJson } from '../lib/browser-json';
import { EnrollForm, MembershipRow, membershipsApi } from './memberships';
import type { MembershipPlan, MembershipRecord } from '../lib/membership-billing';
import { formatCents, paymentDescriptionOptions, type EligibilityResult, type MembershipCheck, type PaymentRecord } from '../lib/practice-options';
import { byText, channelOption, leadText, type MessageChannel, type MessagePlan, type TextRecord } from '../lib/text-messages';

type TextSummary = { consent: boolean; consentAt: string | null; plan: MessagePlan | null; reachable: MessageChannel[]; stopped: MessageChannel[]; optedOut: boolean; messages: TextRecord[]; reminder: { remindAt: string; status: string } | null; providerNote: string };
const textStatusLabel = { simulated: 'Simulated (not sent)', sent: 'Sent', failed: 'Failed', 'opted-out': 'Not sent: opted out' } as const;
const reminderLabel: Record<string, string> = { scheduled: 'Scheduled', sending: 'Sending', sent: 'Sent', simulated: 'Simulated (not sent)', failed: 'Failed', 'opted-out': 'Not sent: opted out', late: 'Skipped: booked too close to the visit', cancelled: 'Cancelled' };

type Summary = { options: { billingModel?: string; googleReviewUrl: string; paymentsEnabled: boolean; eligibilityChecks: boolean; bookingMode: string; stripe: boolean; athenaBooking?: boolean; textMessages?: boolean }; payments: PaymentRecord[]; passStatus: string | null; reviewAllowed: boolean; reviewRequestedAt: string | null; eligibility: EligibilityResult | null; membershipCheck: MembershipCheck | null; booking: BookingRecord | null; texts: TextSummary | null };
const call = (operation: string, payload: Record<string, unknown>, timeoutMs?: number) => browserJson('/api/options', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation, ...payload }), cache: 'no-store' }, timeoutMs);
const when = (value: string) => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/New_York' }).format(new Date(value));
const membershipLabel = { active: 'Active', 'past-due': 'Payment past due', lapsed: 'Membership ended', 'not-found': 'No membership found', pending: 'Waiting for first payment', unknown: 'Billing system did not answer' } as const;
const eligibilityLabel = { active: 'Active coverage', inactive: 'Not active', unknown: 'No answer from payer' } as const;
const bookingLabel = { 'not-connected': 'Held in VC Concierge. The EHR is not connected, so add it to the EHR schedule.', booked: 'Booked in the EHR', 'needs-staff': 'Needs staff to book in the EHR' } as const;

// Staff tools for one appointment request: instant-booking status, eligibility, payments and review requests.
export default function RequestOptions({ record, canManage }: { record: Handoff; canManage: boolean }) {
  const [data, setData] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState<string>(paymentDescriptionOptions[0]);
  const [paymentId, setPaymentId] = useState(() => crypto.randomUUID());
  const [review, setReview] = useState<{ message: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const refresh = async () => { try { setData(await call('summary', { requestId: record.id })); setError(''); } catch (e) { setError((e as Error).message); } };
  useEffect(() => { setData(null); setReview(null); void refresh(); }, [record.id]);
  if (record.action !== 'schedule') return null;
  const act = async (operation: string, payload: Record<string, unknown>, done?: (r: any) => void, timeoutMs?: number) => {
    setBusy(true); setError('');
    try { const r = await call(operation, { requestId: record.id, ...payload }, timeoutMs); done?.(r); await refresh(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { setError('Copy is blocked by this browser. Select the message and copy it manually.'); } };
  const booking = data?.booking;
  const eligibility = data?.eligibility;
  const membershipCheck = data?.membershipCheck;
  return <section className="handoffSection practiceOptions">
    <h3>Booking, membership, coverage and payments</h3>
    {error && <p role="alert" className="error">{error}</p>}
    {!data ? <p className="hint">Loading…</p> : <>
      {booking && <dl className="summary"><div><dt>Booking</dt><dd>Booked by the patient {when(booking.bookedAt)} ET</dd></div><div><dt>EHR</dt><dd>{booking.emr.status === 'booked' && booking.emr.vendor === 'athena' ? 'Booked in athenahealth' : bookingLabel[booking.emr.status]}{booking.emr.appointmentId ? ` · appointment ${booking.emr.appointmentId}` : ''}{booking.emr.patientId ? ` · patient ${booking.emr.patientId} (${booking.emr.matched ? 'existing chart' : 'new chart created'})` : ''}{booking.emr.reason ? ` · ${booking.emr.reason}` : ''}</dd></div></dl>}
      {booking && booking.emr.status === 'needs-staff' && booking.emr.vendor === 'athena' && data.options.athenaBooking && <>
        <button type="button" className="primary" disabled={busy || !canManage} onClick={() => void act('athena-book', {}, undefined, 300_000)}>{busy ? 'Booking in athenahealth…' : 'Book in athenahealth'}</button>
        <p className="hint">athenahealth's sandbox can take about two minutes to answer. Keep this page open until it finishes. VC Concierge finds or creates the patient's chart, then books the time the patient chose.</p>
      </>}

      {data.options.billingModel !== 'insurance' && <><h4>Membership</h4>
        <RequestMemberships requestId={record.id} joining={record.membership === 'joining'} canManage={canManage}/>
        {record.membership === 'joining' ? <p className="hint">Wants to become a member. Contact them about membership options and the membership agreement, then start their membership above.</p> : record.membership !== 'member' ? <p className="hint">The patient has not said whether they are a member yet.</p> : <>
          {membershipCheck ? <dl className="summary"><div><dt>Status</dt><dd><span className={`badge membership-${membershipCheck.status}`}>{membershipLabel[membershipCheck.status]}</span></dd></div>{membershipCheck.plan && <div><dt>Plan</dt><dd>{membershipCheck.plan}</dd></div>}<div><dt>Checked</dt><dd>{when(membershipCheck.checkedAt)} ET · {membershipCheck.checkedBy}</dd></div></dl> : <p className="hint">Says they are a member. Not checked yet.</p>}
          {membershipCheck && <p className="hint">{membershipCheck.message}</p>}
          <button type="button" className="secondary" disabled={busy || !canManage} onClick={() => void act('membership-check', {})}>{membershipCheck ? 'Check again' : 'Check membership'}</button>
        </>}
      </>}

      <h4>Patient messages</h4>
      {!data.options.textMessages ? <p className="hint">Patient messages are off for this practice. Turn them on in Practice setup.</p> : !data.texts ? null : !data.texts.consent ? <p className="hint">The patient did not ask for messages when booking.</p> : <>
        <dl className="summary"><div><dt>Agreed to messages</dt><dd>{when(data.texts.consentAt!)} ET · {byText(channelOption(data.texts.plan!.channels))}, reminder {leadText(data.texts.plan!.leadMinutes)} before{data.texts.stopped.length ? ` · opted out of ${data.texts.stopped.map(c => c === 'text' ? 'texts' : 'emails').join(' and ')}` : ''}</dd></div><div><dt>Forms</dt><dd>{record.onboarding === 'pending' ? 'Not finished yet' : 'Finished'}</dd></div>{data.texts.reminder && <div><dt>Reminder</dt><dd>{reminderLabel[data.texts.reminder.status] ?? data.texts.reminder.status} · {when(data.texts.reminder.remindAt)} ET</dd></div>}</dl>
        {data.texts.messages.length ? <ul className="paymentList">{data.texts.messages.map(m => <li key={m.id}><span><strong>{{ intake: 'Forms link', reminder: 'Reminder', 'check-in': 'Check-in link' }[m.kind]}</strong> · {m.channel === 'email' ? 'Email' : 'Text'} · {when(m.createdAt)} ET<br/><span className="hint">{m.body}</span></span><span className={`badge text-${m.status}`}>{textStatusLabel[m.status]}{m.error ? ` · ${m.error}` : ''}</span></li>)}</ul> : <p className="hint">No messages yet.</p>}
        {canManage && <div className="actions">
          {record.onboarding === 'pending' && !data.texts.optedOut && <button type="button" className="secondary" disabled={busy} onClick={() => void act('text-forms-link', {})}>Send the forms link again</button>}
          <button type="button" className="secondary" disabled={busy || !data.texts.reachable.length} onClick={() => void act(data.texts!.optedOut ? 'text-opt-in' : 'text-opt-out', {})}>{data.texts.optedOut ? 'Patient asked to restart messages' : 'Patient asked to stop messages'}</button>
        </div>}
        <p className="hint">{data.texts.providerNote} Links in messages are hidden here; each works only for this appointment and expires 2 hours after it starts.</p>
      </>}

      <h4>Insurance eligibility</h4>
      {record.coverage !== 'insurance' ? <p className="hint">{record.coverage === 'self-pay' ? 'Self-pay.' : 'No insurance on this request.'} No eligibility check needed.</p> : !data.options.eligibilityChecks ? <p className="hint">Eligibility checks are off for this practice. Turn them on in Practice setup.</p> : <>
        {eligibility ? <dl className="summary"><div><dt>Result</dt><dd><span className={`badge eligibility-${eligibility.status}`}>{eligibilityLabel[eligibility.status]}</span></dd></div><div><dt>Plan</dt><dd>{eligibility.planName}</dd></div>{eligibility.copayCents !== null && <div><dt>Specialist copay</dt><dd>{formatCents(eligibility.copayCents)}</dd></div>}<div><dt>Checked</dt><dd>{when(eligibility.checkedAt)} ET · {eligibility.checkedBy}</dd></div></dl> : <p className="hint">Not checked yet.</p>}
        {eligibility && <p className="hint">{eligibility.message}</p>}
        <button type="button" className="secondary" disabled={busy || !canManage} onClick={() => void act('eligibility', {})}>{eligibility ? 'Check again' : 'Check eligibility'}</button>
      </>}

      <h4>Patient payments</h4>
      {!data.options.paymentsEnabled ? <p className="hint">Patient payments are off for this practice. Turn them on in Practice setup.</p> : <>
        {data.payments.length ? <ul className="paymentList">{data.payments.map(p => <li key={p.id}><span><strong>{formatCents(p.amountCents)}</strong> · {p.description}</span><span className={`badge payment-${p.status}`}>{p.status === 'paid' ? `Paid${p.provider === 'demo' ? ' (demo)' : ''}` : p.status === 'cancelled' ? 'Cancelled' : 'Due'}</span>{p.status === 'requested' && canManage && <button type="button" className="secondary" disabled={busy} onClick={() => void act('payment-cancel', { paymentId: p.id, expectedVersion: p.version })}>Cancel</button>}</li>)}</ul> : <p className="hint">No payments requested.</p>}
        {canManage && <form className="paymentForm" onSubmit={e => { e.preventDefault(); void act('payment-request', { amount, description, paymentId }, () => { setAmount(''); setPaymentId(crypto.randomUUID()); }); }}>
          <label className="field"><span>Amount (USD)</span><input inputMode="decimal" required placeholder="40.00" value={amount} maxLength={12} onChange={e => setAmount(e.target.value)}/></label>
          <label className="field"><span>For</span><select value={description} onChange={e => setDescription(e.target.value)}>{paymentDescriptionOptions.map(o => <option key={o}>{o}</option>)}</select></label>
          <button className="secondary" type="submit" disabled={busy || !amount.trim()}>Request payment</button>
        </form>}
        <p className="hint">The patient pays from their check-in pass. {data.options.stripe ? 'Cards are processed by Stripe Checkout. Only the amount and a generic description are sent to Stripe.' : 'Demo mode: no Stripe key is set, so no card is charged and payments are marked paid for demonstration.'}</p>
      </>}

      <h4>Google review request</h4>
      {!data.options.googleReviewUrl ? <p className="hint">Add the practice's Google review link in Practice setup to send review requests.</p> : !data.reviewAllowed ? <p className="hint">Available after the patient checks in or the visit is marked review completed.</p> : <>
        {data.reviewRequestedAt && <p className="hint">Last requested {when(data.reviewRequestedAt)} ET.</p>}
        <button type="button" className="secondary" disabled={busy || !canManage} onClick={() => void act('review-request', {}, r => setReview({ message: r.message, url: r.url }))}>{data.reviewRequestedAt ? 'Request again' : 'Request a review'}</button>
        {review && <div className="reviewDraft"><p className="patientMessage">{review.message}</p><div className="actions"><button type="button" className="secondary" onClick={() => void copy(review.message)}>{copied ? 'Copied' : 'Copy message'}</button>{record.email && <a className="secondary" href={`mailto:${encodeURIComponent(record.email)}?subject=${encodeURIComponent('Thank you for your visit')}&body=${encodeURIComponent(review.message)}`}>Email (opens draft)</a>}<a className="secondary" href={`sms:${record.phone.replace(/[^\d+]/g, '')}?&body=${encodeURIComponent(review.message)}`}>Text (opens draft)</a></div><p className="hint">Nothing is sent automatically. Patients who checked in also see the review link on their pass.</p></div>}
      </>}
    </>}
  </section>;
}

// Memberships started from this request, and the form to start one for people who want to join.
function RequestMemberships({ requestId, joining, canManage }: { requestId: string; joining: boolean; canManage: boolean }) {
  const [data, setData] = useState<{ memberships: MembershipRecord[]; plans: MembershipPlan[] } | null>(null);
  const [error, setError] = useState('');
  const refresh = async (message?: string) => { setError(message ?? ''); try { setData(await membershipsApi('for-request', { requestId })); } catch (e) { setError((e as Error).message); } };
  useEffect(() => { setData(null); void refresh(); }, [requestId]);
  if (!data) return error ? <p role="alert" className="error">{error}</p> : null;
  const open = data.memberships.some(m => ['pending', 'active', 'past-due'].includes(m.status));
  return <>
    {error && <p role="alert" className="error">{error}</p>}
    {data.memberships.length > 0 && <ul className="membershipList">{data.memberships.map(m => <MembershipRow key={m.id} m={m} charges={[]} canManage={canManage} onChanged={message => void refresh(message)}/>)}</ul>}
    {joining && !open && canManage && <EnrollForm plans={data.plans} requestId={requestId} onDone={message => void refresh(message)}/>}
  </>;
}
