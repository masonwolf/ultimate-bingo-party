/**
 * Ultimate Bingo Party — Automated Post-Deploy Smoke Test Suite
 * Zero external dependencies (Node 18+ built-in fetch).
 *
 * Usage:
 *   BASE_URL=https://stage.ultimatebingo.party SITE_URL=https://stage.ultimatebingoparty.com node tests/smoke.mjs
 *
 * Optional authenticated E2E (creates & deletes a throwaway library):
 *   SMOKE_EMAIL=... SMOKE_PASSWORD=... node tests/smoke.mjs
 */

const BASE_URL = (process.env.BASE_URL || 'https://stage.ultimatebingo.party').replace(/\/+$/, '');
const SITE_URL = (process.env.SITE_URL || '').replace(/\/+$/, '');
const API = `${BASE_URL}/api/v1`;
const SMOKE_EMAIL = process.env.SMOKE_EMAIL || '';
const SMOKE_PASSWORD = process.env.SMOKE_PASSWORD || '';

let passed = 0;
let failed = 0;

function ok(name, detail = '') {
  passed++;
  console.log(`  PASS  ${name}${detail ? ` (${detail})` : ''}`);
}

function fail(name, err) {
  failed++;
  console.error(`  FAIL  ${name}: ${err}`);
}

async function req(url, opts = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, text, json, headers: res.headers };
  } finally {
    clearTimeout(timer);
  }
}

async function expectStatus(name, url, expectedStatuses, opts = {}, checkFn = null) {
  const allowed = Array.isArray(expectedStatuses) ? expectedStatuses : [expectedStatuses];
  try {
    const r = await req(url, opts);
    if (!allowed.includes(r.status)) {
      return fail(name, `expected HTTP ${allowed.join('|')}, got ${r.status}`);
    }
    if (checkFn) {
      const msg = checkFn(r);
      if (msg) return fail(name, msg);
    }
    ok(name, `HTTP ${r.status}`);
    return r;
  } catch (e) {
    fail(name, e.message);
    return null;
  }
}

function requireJson(r) {
  if (!r.json || typeof r.json !== 'object') {
    return `expected JSON body, got non-JSON (${r.text.slice(0, 80)})`;
  }
  return null;
}

async function run() {
  console.log(`\n=== UBP Smoke Suite against ${BASE_URL} ===\n`);

  // 1. Static Frontend Routes
  console.log('[1] Static pages & assets');
  const staticPaths = [
    '/',
    '/login',
    '/studio/',
    '/admin/',
    '/display/',
    '/cast-receiver/',
    '/play/play.js',
    '/shared/api-client.js',
    '/shared/branding.js',
  ];
  for (const p of staticPaths) {
    await expectStatus(`GET ${p}`, `${BASE_URL}${p}`, 200);
  }
  if (SITE_URL) {
    await expectStatus(`GET ${SITE_URL}/`, `${SITE_URL}/`, 200);
  }

  // 2. Public API & Health
  console.log('\n[2] Health & public API endpoints');
  await expectStatus('GET /api/v1/health.php', `${API}/health.php`, 200, {}, (r) =>
    requireJson(r) || (!r.json.ok ? 'ok !== true' : null) || (r.json.database !== 'connected' ? `database=${r.json.database}` : null)
  );
  await expectStatus('GET /api/v1/health', `${API}/health`, 200, {}, (r) =>
    requireJson(r) || (!r.json.ok ? 'ok !== true' : null)
  );
  await expectStatus('GET /api/v1/branding', `${API}/branding`, 200, {}, requireJson);

  await expectStatus('GET /api/v1/pro/public-catalog', `${API}/pro/public-catalog`, 200, {}, (r) => {
    const err = requireJson(r);
    if (err) return err;
    if (!r.json.ok) return 'ok !== true';
    if (typeof r.json.subscriptionsEnabled !== 'boolean') return 'missing subscriptionsEnabled boolean';
    if ('soldCount' in r.json || 'maxSales' in r.json || 'remaining' in r.json) {
      return 'leaked internal seat count fields in public-catalog';
    }
    return null;
  });

  await expectStatus('GET /api/v1/pro/lifetime-availability', `${API}/pro/lifetime-availability`, 200, {}, (r) => {
    const err = requireJson(r);
    if (err) return err;
    if (!r.json.ok) return 'ok !== true';
    if (typeof r.json.lifetimeAvailable !== 'boolean') return 'missing lifetimeAvailable boolean';
    if ('soldCount' in r.json || 'maxSales' in r.json || 'remaining' in r.json) {
      return 'leaked internal seat count fields in lifetime-availability';
    }
    return null;
  });

  // 3. Auth Guardrails & Error Handling (No 404/500/HTML)
  console.log('\n[3] Auth guardrails & error contracts');
  await expectStatus('POST /auth/login (invalid creds -> 401 JSON)', `${API}/auth/login`, [401, 429], {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: 'nonexistent-smoke-user@example.invalid', password: 'wrong-password-123' }),
  }, requireJson);

  await expectStatus('POST /auth/resend-verification (empty -> 400 JSON)', `${API}/auth/resend-verification`, [400, 429], {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: '' }),
  }, requireJson);

  await expectStatus('POST /auth/resend-verification (unknown -> 200 no leak)', `${API}/auth/resend-verification`, [200, 429], {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: 'nobody-smoke-test@example.invalid' }),
  }, requireJson);

  await expectStatus('POST /auth/verify-email (bad token -> 400 JSON)', `${API}/auth/verify-email`, [400, 404], {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'invalid-smoke-token-000' }),
  }, requireJson);

  // 4. Protected Endpoints Must Reject Unauthenticated Requests
  console.log('\n[4] Protected endpoint auth checks');
  await expectStatus('GET /auth/me (unauth -> 200 user:null)', `${API}/auth/me`, 200, {}, (r) =>
    requireJson(r) || (r.json.user !== null && r.json.user !== undefined ? 'expected user: null when unauthenticated' : null)
  );
  const protectedGets = [
    '/auth/tokens',
    '/settings/display',
    '/catalog',
    '/libraries',
    '/sessions',
    '/pro/store',
    '/pro/subscription',
    '/admin/overview',
    '/admin/settings',
    '/admin/users',
    '/admin/sessions',
    '/admin/audit',
  ];
  for (const p of protectedGets) {
    await expectStatus(`GET ${p} (unauth -> 401)`, `${API}${p}`, 401, {}, requireJson);
  }
  await expectStatus('POST /pro/subscription/portal (unauth -> 401)', `${API}/pro/subscription/portal`, 401, { method: 'POST' }, requireJson);
  await expectStatus('POST /pro/subscription/cancel (unauth -> 401)', `${API}/pro/subscription/cancel`, 401, { method: 'POST' }, requireJson);

  // 5. Stripe Webhook Signature Check
  console.log('\n[5] Webhook security');
  await expectStatus('POST /webhooks/stripe (bad sig -> 400)', `${API}/webhooks/stripe`, 400, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=1,v1=deadbeef' },
    body: JSON.stringify({ type: 'checkout.session.completed' }),
  }, requireJson);

  // 6. Optional Authenticated E2E Smoke (only when SMOKE_EMAIL & SMOKE_PASSWORD are set)
  if (SMOKE_EMAIL && SMOKE_PASSWORD) {
    console.log('\n[6] Authenticated E2E smoke');
    const loginRes = await expectStatus('POST /auth/token-login (smoke user)', `${API}/auth/token-login`, 200, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login: SMOKE_EMAIL, password: SMOKE_PASSWORD, deviceName: 'CI Smoke Test' }),
    }, requireJson);

    if (loginRes && loginRes.json && loginRes.json.token) {
      const authHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginRes.json.token}`,
      };
      await expectStatus('GET /libraries (authed)', `${API}/libraries`, 200, { headers: authHeaders }, requireJson);
      await expectStatus('GET /catalog (authed)', `${API}/catalog`, 200, { headers: authHeaders }, requireJson);
      const storeRes = await expectStatus('GET /pro/store (authed)', `${API}/pro/store`, 200, { headers: authHeaders }, requireJson);
      const subRes = await expectStatus('GET /pro/subscription (authed)', `${API}/pro/subscription`, 200, { headers: authHeaders }, requireJson);
      const meRes = await expectStatus('GET /auth/me (authed)', `${API}/auth/me`, 200, { headers: authHeaders }, requireJson);

      const loginIsPro = Boolean(loginRes.json.user && loginRes.json.user.isPro);
      const meIsPro = Boolean(meRes?.json?.user?.isPro);
      const subIsPro = Boolean(subRes?.json?.isPro);
      const storeIsPro = Boolean(storeRes?.json?.proLifetime?.alreadyPro);
      if (loginIsPro === meIsPro && meIsPro === subIsPro && subIsPro === storeIsPro) {
        ok('Pro entitlement consistent across login/me/subscription/store', `isPro=${loginIsPro}`);
      } else {
        fail('Pro entitlement mismatch', `login=${loginIsPro} me=${meIsPro} sub=${subIsPro} store=${storeIsPro}`);
      }

      const saved = await expectStatus('POST /libraries/save (create smoke lib)', `${API}/libraries/save`, [200, 201], {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: `CI Smoke ${Date.now()}`,
          hasFreeSpace: true,
          columns: [{ name: 'B' }, { name: 'I' }, { name: 'N' }, { name: 'G' }, { name: 'O' }],
          items: [
            { number: 1, label: 'Smoke 1', column: 1 },
            { number: 2, label: 'Smoke 2', column: 2 },
          ],
        }),
      }, requireJson);

      const libId = saved?.json?.library?.id;
      if (libId) {
        await expectStatus('POST /libraries/delete (cleanup smoke lib)', `${API}/libraries/delete`, 200, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ libraryId: libId }),
        }, requireJson);
      }

      if (loginRes.json.tokenId) {
        await expectStatus('POST /auth/token-revoke (cleanup token)', `${API}/auth/token-revoke`, 200, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ tokenId: loginRes.json.tokenId }),
        }, requireJson);
      }
    }
  } else {
    console.log('\n[6] Authenticated E2E smoke skipped (SMOKE_EMAIL / SMOKE_PASSWORD not set)');
  }

  console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Fatal smoke test error:', err);
  process.exit(1);
});
