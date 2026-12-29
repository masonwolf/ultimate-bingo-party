/**
 * Ultimate Bingo Party — Subscription Lifecycle Smoke Test (Stage only!)
 * Exercises signed Stripe webhooks (including 2025+/2026 Basil/Endive invoice nesting):
 *   1. checkout.session.completed -> active + Pro visible on login / me / subscription / store
 *   2. invoice.paid -> extends current_period_end (non-null)
 *   3. invoice.payment_failed -> past_due status
 *   4. invoice.paid (recovery) -> back to active
 *   5. customer.subscription.updated (cancel_at_period_end: true) -> still Pro until period end
 *   6. customer.subscription.deleted -> canceled + downgraded back to Free on login / me / subscription
 *
 * Usage:
 *   BASE_URL=https://stage.ultimatebingo.party \
 *   STRIPE_WEBHOOK_SECRET=whsec_... \
 *   SUB_RECORD_ID=123 \
 *   SUB_TEST_LOGIN=test@example.com \
 *   SUB_TEST_PASSWORD=... \
 *   node tests/subscription-lifecycle.mjs
 */

import crypto from 'node:crypto';

const BASE_URL = (process.env.BASE_URL || 'https://stage.ultimatebingo.party').replace(/\/+$/, '');
const API = `${BASE_URL}/api/v1`;
const WH_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const SUB_RECORD_ID = Number(process.env.SUB_RECORD_ID || 0);
const LOGIN = process.env.SUB_TEST_LOGIN || '';
const PASSWORD = process.env.SUB_TEST_PASSWORD || '';

if (!BASE_URL.includes('stage.')) {
  console.error('Refusing to run destructive webhook lifecycle test against non-stage host:', BASE_URL);
  process.exit(1);
}
if (!WH_SECRET || !SUB_RECORD_ID || !LOGIN || !PASSWORD) {
  console.error('Required env vars: STRIPE_WEBHOOK_SECRET, SUB_RECORD_ID, SUB_TEST_LOGIN, SUB_TEST_PASSWORD');
  process.exit(1);
}

const subId = `sub_smoke_${Date.now()}`;
const custId = `cus_smoke_${Date.now()}`;
const futureEndTs = Math.floor(Date.now() / 1000) + 30 * 86400;

let passed = 0;
let failed = 0;

function assert(cond, name, detail = '') {
  if (cond) {
    passed++;
    console.log(`  PASS  ${name}${detail ? ` (${detail})` : ''}`);
  } else {
    failed++;
    console.error(`  FAIL  ${name}${detail ? ` (${detail})` : ''}`);
  }
}

async function sendWebhook(type, object) {
  const payload = JSON.stringify({
    id: `evt_smoke_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`,
    object: 'event',
    api_version: '2026-12-16.endive',
    type,
    data: { object },
  });
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto.createHmac('sha256', WH_SECRET).update(`${t}.${payload}`).digest('hex');
  const res = await fetch(`${API}/webhooks/stripe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Stripe-Signature': `t=${t},v1=${v1}`,
    },
    body: payload,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

async function checkEntitlement(label) {
  const loginRes = await fetch(`${API}/auth/token-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: LOGIN, password: PASSWORD, deviceName: `Sub Smoke ${label}` }),
  });
  const loginJson = await loginRes.json();
  const headers = { Authorization: `Bearer ${loginJson.token}`, 'Content-Type': 'application/json' };
  const [meR, subR, storeR] = await Promise.all([
    fetch(`${API}/auth/me`, { headers }).then((r) => r.json()),
    fetch(`${API}/pro/subscription`, { headers }).then((r) => r.json()),
    fetch(`${API}/pro/store`, { headers }).then((r) => r.json()),
  ]);
  if (loginJson.tokenId) {
    await fetch(`${API}/auth/token-revoke`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ tokenId: loginJson.tokenId }),
    });
  }
  return {
    loginIsPro: Boolean(loginJson?.user?.isPro),
    loginPlan: loginJson?.user?.plan,
    meIsPro: Boolean(meR?.user?.isPro),
    subIsPro: Boolean(subR?.isPro),
    storeIsPro: Boolean(storeR?.proLifetime?.alreadyPro),
    sub: subR?.subscription || null,
  };
}

async function run() {
  console.log(`\n=== Subscription Lifecycle Test (${BASE_URL}, record=${SUB_RECORD_ID}) ===\n`);

  // 1. checkout.session.completed
  const w1 = await sendWebhook('checkout.session.completed', {
    id: `cs_smoke_${Date.now()}`,
    mode: 'subscription',
    payment_status: 'paid',
    customer: custId,
    subscription: subId,
    metadata: {
      order_type: 'pro_subscription',
      pro_subscription_record_id: String(SUB_RECORD_ID),
    },
  });
  assert(w1.status === 200 && w1.json?.ok, 'webhook checkout.session.completed', `HTTP ${w1.status}`);

  // 2. invoice.paid (Endive/Basil nested parent.subscription_details.subscription)
  const w2 = await sendWebhook('invoice.paid', {
    parent: { subscription_details: { subscription: subId } },
    lines: { data: [{ period: { end: futureEndTs } }] },
  });
  assert(w2.status === 200 && w2.json?.ok, 'webhook invoice.paid (nested parent)', `HTTP ${w2.status}`);

  const sActive = await checkEntitlement('active');
  assert(sActive.loginIsPro && sActive.loginPlan === 'pro', 'login shows Pro when active', JSON.stringify(sActive));
  assert(sActive.meIsPro && sActive.subIsPro && sActive.storeIsPro, 'me/subscription/store all agree isPro=true');
  assert(Boolean(sActive.sub?.currentPeriodEnd), 'currentPeriodEnd populated on invoice.paid', String(sActive.sub?.currentPeriodEnd));

  // 3. invoice.payment_failed
  const w3 = await sendWebhook('invoice.payment_failed', {
    parent: { subscription_details: { subscription: subId } },
  });
  assert(w3.status === 200 && w3.json?.ok, 'webhook invoice.payment_failed', `HTTP ${w3.status}`);
  const sPastDue = await checkEntitlement('past_due');
  assert(sPastDue.sub?.status === 'past_due', 'subscription status is past_due', String(sPastDue.sub?.status));

  // 4. invoice.paid recovery
  const w4 = await sendWebhook('invoice.paid', {
    parent: { subscription_details: { subscription: subId } },
    lines: { data: [{ period: { end: futureEndTs + 30 * 86400 } }] },
  });
  assert(w4.status === 200 && w4.json?.ok, 'webhook invoice.paid (recovery)', `HTTP ${w4.status}`);
  const sRecovered = await checkEntitlement('recovered');
  assert(sRecovered.sub?.status === 'active' && sRecovered.loginIsPro, 'recovered to active + Pro');

  // 5. cancel_at_period_end
  const w5 = await sendWebhook('customer.subscription.updated', {
    id: subId,
    customer: custId,
    status: 'active',
    cancel_at_period_end: true,
    current_period_end: futureEndTs,
    metadata: { pro_subscription_record_id: String(SUB_RECORD_ID) },
  });
  assert(w5.status === 200 && w5.json?.ok, 'webhook customer.subscription.updated (cancel_at_period_end)', `HTTP ${w5.status}`);
  const sCanceling = await checkEntitlement('canceling');
  assert(sCanceling.sub?.cancelAtPeriodEnd === true && sCanceling.loginIsPro, 'cancelAtPeriodEnd=true keeps Pro until period end');

  // 6. customer.subscription.deleted -> revoked
  const w6 = await sendWebhook('customer.subscription.deleted', {
    id: subId,
    customer: custId,
    status: 'canceled',
    current_period_end: futureEndTs,
    metadata: { pro_subscription_record_id: String(SUB_RECORD_ID) },
  });
  assert(w6.status === 200 && w6.json?.ok, 'webhook customer.subscription.deleted', `HTTP ${w6.status}`);
  const sDeleted = await checkEntitlement('deleted');
  assert(sDeleted.sub?.status === 'canceled', 'subscription status is canceled', String(sDeleted.sub?.status));
  assert(!sDeleted.loginIsPro && !sDeleted.meIsPro && !sDeleted.subIsPro, 'downgraded back to Free across login/me/subscription', JSON.stringify(sDeleted));

  console.log(`\n=== Subscription Lifecycle: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

run().catch((e) => {
  console.error('Fatal error:', e);
  process.exit(1);
});
