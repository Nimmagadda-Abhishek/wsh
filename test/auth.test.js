import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isRecoveryAccessToken } from '../src/utils/auth.js';
import { verifyCheckoutSignature } from '../src/utils/razorpay.js';
import { createHmac } from 'node:crypto';

const tokenWith = (payload) => `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;

test('allows a recovery session claim', () => {
  assert.equal(isRecoveryAccessToken(tokenWith({ amr: [{ method: 'recovery' }] })), true);
});

test('rejects ordinary login tokens and malformed tokens', () => {
  assert.equal(isRecoveryAccessToken(tokenWith({ amr: [{ method: 'password' }] })), false);
  assert.equal(isRecoveryAccessToken(tokenWith({})), false);
  assert.equal(isRecoveryAccessToken('bad-token'), false);
});

test('business detail query selects its owner through the explicit foreign key', async () => {
  const source = await readFile(new URL('../src/routes/business.js', import.meta.url), 'utf8');
  assert.match(source, /owner:profiles!businesses_owner_id_fkey\(/);
});

test('signup fee signature is verified and malformed/tampered signatures fail', () => {
  const secret = 'test-secret';
  const orderId = 'order_test123';
  const paymentId = 'pay_test123';
  const signature = createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
  assert.equal(verifyCheckoutSignature(secret, orderId, paymentId, signature), true);
  assert.equal(verifyCheckoutSignature(secret, orderId, paymentId, `${signature.slice(0, -1)}0`), false);
  assert.equal(verifyCheckoutSignature(secret, orderId, paymentId, `${signature}bad`), false);
});

test('signup is free for now and admin API exposes approval actions', async () => {
  const authSource = await readFile(new URL('../src/routes/auth.js', import.meta.url), 'utf8');
  const adminSource = await readFile(new URL('../src/routes/admin.js', import.meta.url), 'utf8');
  assert.match(authSource, /r\.post\('\/signup'/);
  assert.doesNotMatch(authSource, /signup\/order|razorpay_signature|signup_payments/);
  assert.match(authSource, /member_type: memberType/);
  assert.match(adminSource, /r\.patch\('\/users\/:id\/approval'/);
});

test('admin payments list includes payer and purchase details with status filtering', async () => {
  const adminSource = await readFile(new URL('../src/routes/admin.js', import.meta.url), 'utf8');
  assert.match(adminSource, /r\.get\('\/payments'/);
  assert.match(adminSource, /profiles!payments_user_id_fkey\(full_name, email\)/);
  assert.doesNotMatch(adminSource, /signup_payments|joining_fee/);
  assert.match(adminSource, /query\.eq\('status'/);
} );

test('admins can delete users and businesses', async () => {
  const adminSource = await readFile(new URL('../src/routes/admin.js', import.meta.url), 'utf8');
  assert.match(adminSource, /r\.use\(requireAuth, requireAdmin\)/);
  assert.match(adminSource, /r\.delete\('\/users\/:id'/);
  assert.match(adminSource, /auth\.admin\.deleteUser\(userId\)/);
  assert.match(adminSource, /userId === req\.user\.id/);
  assert.match(adminSource, /r\.delete\('\/businesses\/:id'/);
  assert.match(adminSource, /from\('businesses'\)\s*\.delete\(\)\.eq\('id', businessId\)/);
});

test('public member directories are restricted to approved role categories', async () => {
  const directorySource = await readFile(new URL('../src/routes/directory.js', import.meta.url), 'utf8');
  const authSource = await readFile(new URL('../src/routes/auth.js', import.meta.url), 'utf8');
  assert.match(directorySource, /'\/founders'/);
  assert.match(directorySource, /\['founder', 'business'\]/);
  assert.match(directorySource, /\['investor', 'mentor'\]/);
  assert.match(directorySource, /eq\('approval_status', 'approved'\)/);
  assert.match(authSource, /member_type: memberType/);
});

test('yearly membership collects ₹2 through an order and caps autopay at ten annual cycles', async () => {
  const paymentsSource = await readFile(new URL('../src/routes/payments.js', import.meta.url), 'utf8');
  const envSource = await readFile(new URL('../src/config/env.js', import.meta.url), 'utf8');
  const yearlyMigrationSource = await readFile(new URL('../supabase/membership_listing_plans.sql', import.meta.url), 'utf8');
  assert.match(paymentsSource, /const isFirstTimeUser = !currentMembership/);
  assert.match(paymentsSource, /amount: 200/);
  assert.match(paymentsSource, /razorpay\.orders\.create/);
  assert.match(paymentsSource, /plan_id: razorpayPlanId, total_count: 10,/);
  assert.match(paymentsSource, /total_count:\s*100/);
  assert.doesNotMatch(paymentsSource, /rzpYearlyLaunchOfferId|RAZORPAY_YEARLY_LAUNCH_OFFER_ID|offer_id:/);
  assert.doesNotMatch(envSource, /rzpYearlyLaunchOfferId|RAZORPAY_YEARLY_LAUNCH_OFFER_ID/);
  assert.doesNotMatch(paymentsSource, /Launching Offer|launchOffer|bannerText|firstYearMinor/);
  assert.doesNotMatch(yearlyMigrationSource, /Launching Offer|launch_offer|1st year/);
  assert.match(yearlyMigrationSource, /yearly_recurring_minor":520000/);
});
