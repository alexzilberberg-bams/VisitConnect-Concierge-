import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { defaultPracticeOptions, demoEligibilityAdapter, eligibilityInputFrom, parseAmountCents, readPracticeOptions, reviewRequestAllowed, stripeCheckoutForm, validPaymentDescription, validReviewUrl, verifyStripeSignature } from '../lib/practice-options.ts';
import { initialPractice, publishPractice, correctionStep } from '../lib/demo.ts';

test('only https Google review links are accepted', () => {
  for (const url of ['', 'https://g.page/r/CabcDEF/review', 'https://search.google.com/local/writereview?placeid=ChIJ', 'https://maps.app.goo.gl/abc123']) assert.ok(validReviewUrl(url), url);
  for (const url of ['http://g.page/r/abc', 'https://evil.example/review', 'https://g.page.evil.example/r', 'javascript:alert(1)', 'https://user:pw@g.page/r/x', 'https://g.page:8443/r/x', `https://g.page/${'a'.repeat(500)}`]) assert.ok(!validReviewUrl(url), url);
});
test('practice options default to off and keep previous values when omitted', () => {
  assert.deepEqual(readPracticeOptions(undefined), defaultPracticeOptions);
  const previous = { practiceType: 'medical' as const, billingModel: 'insurance' as const, membershipAgreement: '', brandColor: '', logoDataUrl: '', googleReviewUrl: 'https://g.page/r/x/review', paymentsEnabled: true, eligibilityChecks: false, bookingMode: 'instant' as const, specialtyTemplate: '' as const, familyBooking: false, athenaScheduling: false, athenaDepartmentId: '', athenaBooking: false, telehealthUrl: '', membershipPlans: [], memberLine: '', textMessages: false, messageChannel: 'text' as const, reminderLeadMinutes: 30, verifiedCheckIn: false };
  assert.deepEqual(readPracticeOptions({}, previous), previous);
  assert.deepEqual(readPracticeOptions({ eligibilityChecks: true, googleReviewUrl: ' https://g.page/r/y ' }, previous), { ...previous, eligibilityChecks: true, googleReviewUrl: 'https://g.page/r/y' });
  assert.throws(() => readPracticeOptions({ bookingMode: 'auto' }), /request or instant/);
  assert.throws(() => readPracticeOptions({ paymentsEnabled: 'yes' }), /payment/);
  assert.throws(() => readPracticeOptions({ googleReviewUrl: 'https://example.com' }), /Google review/);
});
test('publishing a practice saves validated options', () => {
  const published = publishPractice({ ...initialPractice, options: { googleReviewUrl: 'https://g.page/r/abc', paymentsEnabled: true, eligibilityChecks: true, bookingMode: 'instant' } }, initialPractice);
  assert.deepEqual(published.options, { practiceType: 'medical', billingModel: 'insurance', membershipAgreement: '', brandColor: '', logoDataUrl: '', googleReviewUrl: 'https://g.page/r/abc', paymentsEnabled: true, eligibilityChecks: true, bookingMode: 'instant', specialtyTemplate: '', familyBooking: false, athenaScheduling: false, athenaDepartmentId: '', athenaBooking: false, telehealthUrl: '', membershipPlans: [], memberLine: '', textMessages: false, messageChannel: 'text' as const, reminderLeadMinutes: 30, verifiedCheckIn: false });
  assert.deepEqual(publishPractice(initialPractice, initialPractice).options, { ...defaultPracticeOptions, billingModel: 'insurance' });
  assert.throws(() => publishPractice({ ...initialPractice, options: { googleReviewUrl: 'https://phish.example' } }, initialPractice), /Google review/);
});
test('members keep a direct line in membership practices only', () => {
  assert.equal(readPracticeOptions({ billingModel: 'hybrid', memberLine: ' (561) 555-0199 ' }).memberLine, '(561) 555-0199');
  assert.equal(readPracticeOptions({ billingModel: 'insurance', memberLine: '(561) 555-0199' }).memberLine, '');
  assert.equal(readPracticeOptions({ billingModel: 'membership', memberLine: '' }).memberLine, '');
  assert.equal(readPracticeOptions({ billingModel: 'hybrid' }, { memberLine: '5615550199' }).memberLine, '5615550199');
  for (const bad of ['call me', '555-0199', 42]) assert.throws(() => readPracticeOptions({ billingModel: 'hybrid', memberLine: bad }), /member direct line/);
});
test('athenahealth scheduling is off by default and needs a numeric department ID', () => {
  assert.equal(defaultPracticeOptions.athenaScheduling, false);
  assert.equal(defaultPracticeOptions.athenaBooking, false);
  assert.throws(() => readPracticeOptions({ athenaScheduling: true }), /department ID/);
  assert.throws(() => readPracticeOptions({ athenaDepartmentId: '1; DROP' }), /department ID/);
  assert.deepEqual(readPracticeOptions({ athenaScheduling: true, athenaDepartmentId: ' 1 ', athenaBooking: true }), { ...defaultPracticeOptions, athenaScheduling: true, athenaDepartmentId: '1', athenaBooking: true });
  // Booking into athenahealth cannot stay on while athenahealth scheduling is off.
  assert.equal(readPracticeOptions({ athenaScheduling: false, athenaBooking: true }).athenaBooking, false);
});
test('payment amounts are bounded and descriptions carry no clinical text', () => {
  assert.equal(parseAmountCents('40'), 4000);
  assert.equal(parseAmountCents('$1,250.5'), 125050);
  assert.equal(parseAmountCents(12.34), 1234);
  for (const bad of ['0.99', '5000.01', '-5', '12.345', 'abc', '', null]) assert.equal(parseAmountCents(bad), null, String(bad));
  assert.ok(validPaymentDescription('Copay'));
  assert.ok(!validPaymentDescription('Copay for atrial fibrillation'));
});
test('Stripe Checkout receives only the amount, a generic description and our payment ID', () => {
  const form = stripeCheckoutForm({ id: 'pay-123', amountCents: 4000, description: 'Copay' }, 'Cardiac Arrhythmia Service', 'https://demo.example/pass', 'tenant-1');
  assert.equal(form.get('line_items[0][price_data][unit_amount]'), '4000');
  assert.equal(form.get('line_items[0][price_data][product_data][name]'), 'Copay · Cardiac Arrhythmia Service');
  assert.equal(form.get('metadata[payment_id]'), 'pay-123');
  assert.equal(form.get('success_url'), 'https://demo.example/pass?payment=success');
  assert.ok(![...form.keys()].some(k => /customer_email|name\]$|phone|dob/.test(k) && !k.includes('product_data')));
});
test('Stripe webhook signatures are verified with a time tolerance', async () => {
  const payload = '{"type":"checkout.session.completed"}', secret = 'whsec_test', t = 1_800_000_000;
  const sig = createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex');
  assert.ok(await verifyStripeSignature(payload, `t=${t},v1=${sig}`, secret, t + 10));
  assert.ok(await verifyStripeSignature(payload, `t=${t},v1=bad,v1=${sig}`, secret, t));
  assert.ok(!await verifyStripeSignature(payload, `t=${t},v1=${sig}`, secret, t + 301));
  assert.ok(!await verifyStripeSignature(payload + ' ', `t=${t},v1=${sig}`, secret, t));
  assert.ok(!await verifyStripeSignature(payload, `t=${t},v1=${sig}`, 'whsec_other', t));
  assert.ok(!await verifyStripeSignature(payload, null, secret, t));
});
test('demo eligibility answers are predictable and labeled as not from the insurer', async () => {
  const base = { carrier: 'Aetna', dob: '1980-01-01', serviceDate: '2026-12-01' };
  assert.equal((await demoEligibilityAdapter.check({ ...base, memberId: 'W1234' })).status, 'active');
  assert.equal((await demoEligibilityAdapter.check({ ...base, memberId: 'W1230' })).status, 'inactive');
  assert.equal((await demoEligibilityAdapter.check({ ...base, memberId: 'W1239' })).status, 'unknown');
  for (const id of ['W1234', 'W1230', 'W1239']) assert.match((await demoEligibilityAdapter.check({ ...base, memberId: id })).message, /Not from the insurer/);
  assert.equal(eligibilityInputFrom({ coverage: 'self-pay', dob: '1980-01-01' }), null);
  assert.deepEqual(eligibilityInputFrom({ coverage: 'insurance', carrier: 'Aetna', memberId: ' W1 ', dob: '1980-01-01', slotId: 'prov|2026-12-03T15:00:00.000Z' }), { carrier: 'Aetna', memberId: 'W1', dob: '1980-01-01', serviceDate: '2026-12-03' });
});
test('review requests open only after a completed in-person visit with a configured link', () => {
  const url = 'https://g.page/r/x';
  assert.ok(reviewRequestAllowed({ action: 'schedule', status: 'pending' }, 'arrived', url));
  assert.ok(reviewRequestAllowed({ action: 'schedule', status: 'completed' }, null, url));
  assert.ok(!reviewRequestAllowed({ action: 'schedule', status: 'pending' }, 'active', url));
  assert.ok(!reviewRequestAllowed({ action: 'refill', status: 'completed' }, null, url));
  assert.ok(!reviewRequestAllowed({ action: 'schedule', status: 'completed' }, 'arrived', ''));
});
test('a slot taken by another patient sends the patient back to choose a time', () => {
  assert.equal(correctionStep(['slotTaken']), 2);
});
