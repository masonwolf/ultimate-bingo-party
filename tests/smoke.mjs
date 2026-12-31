/**
 * Ultimate Bingo Party — Automated Post-Deploy API & Functional Smoke Suite
 * Zero external dependencies (Node 18+ built-in fetch).
 *
 * Usage:
 *   BASE_URL=https://stage.ultimatebingo.party SITE_URL=https://stage.ultimatebingoparty.com node tests/smoke.mjs
 *
 * Optional no-Pro (open-core / self-hosted) mode:
 *   EXPECT_PRO=false BASE_URL=https://spotlightbingo.com node tests/smoke.mjs
 *
 * Optional authenticated E2E (creates & cleans up throwaway libraries + game session):
 *   SMOKE_EMAIL=... SMOKE_PASSWORD=... node tests/smoke.mjs
 *
 * Optional admin API smoke (Bearer token for an admin/owner account without 2FA prompt):
 *   SMOKE_ADMIN_TOKEN=... node tests/smoke.mjs
 */

const BASE_URL = (process.env.BASE_URL || 'https://stage.ultimatebingo.party').replace(/\/+$/, '');
const SITE_URL = (process.env.SITE_URL || '').replace(/\/+$/, '');
const API = `${BASE_URL}/api/v1`;
const EXPECT_PRO = !['0', 'false', 'no'].includes(String(process.env.EXPECT_PRO ?? 'true').trim().toLowerCase());
const SMOKE_EMAIL = process.env.SMOKE_EMAIL || '';
const SMOKE_PASSWORD = process.env.SMOKE_PASSWORD || '';
const SMOKE_ADMIN_TOKEN = process.env.SMOKE_ADMIN_TOKEN || '';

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

const REQUEST_TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS || 20000);
const MAX_TRANSIENT_RETRIES = Number(process.env.SMOKE_RETRIES ?? 2);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientNetworkError(err) {
  if (!err) return false;
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
  const msg = String(err.message || err).toLowerCase();
  return (
    msg.includes('aborted') ||
    msg.includes('fetch failed') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('eai_again') ||
    msg.includes('socket hang up')
  );
}

async function req(url, opts = {}) {
  const method = String(opts.method || 'GET').toUpperCase();
  const canRetry = method === 'GET' || method === 'HEAD';
  const maxAttempts = canRetry ? (1 + MAX_TRANSIENT_RETRIES) : 1;

  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const started = Date.now();
    try {
      const res = await fetch(url, { ...opts, signal: controller.signal });
      const text = await res.text();
      const elapsed = Date.now() - started;
      if (elapsed > 3000) {
        console.warn(`  SLOW  ${method} ${url} (${elapsed}ms)`);
      }
      let json = null;
      try { json = JSON.parse(text); } catch {}
      return { status: res.status, text, json, headers: res.headers };
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isTransientNetworkError(err)) {
        const backoff = attempt * 750;
        console.warn(`  RETRY ${attempt}/${MAX_TRANSIENT_RETRIES} ${method} ${url} (${err.message}; waiting ${backoff}ms)`);
        await sleep(backoff);
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

async function expectStatus(name, url, expectedStatuses, opts = {}, checkFn = null) {
  const allowed = Array.isArray(expectedStatuses) ? expectedStatuses : [expectedStatuses];
  try {
    const r = await req(url, opts);
    if (!allowed.includes(r.status)) {
      return fail(name, `expected HTTP ${allowed.join('|')}, got ${r.status} (${r.text.slice(0, 140)})`);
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

function makeItems(count) {
  const items = [];
  for (let i = 1; i <= count; i++) {
    items.push({
      number: i,
      label: `Smoke Item ${i}`,
      column: ((i - 1) % 5) + 1,
    });
  }
  return items;
}

async function run() {
  console.log(`\n=== UBP API & Functional Smoke Suite against ${BASE_URL} (EXPECT_PRO=${EXPECT_PRO}) ===\n`);

  // 1. Static Frontend Routes
  console.log('[1] Static pages & assets');
  const staticPaths = [
    '/',
    '/login',
    '/studio/',
    '/admin/',
    '/delete-account.html',
    '/display/',
    '/display/display.css',
    '/display/display.js',
    '/cast-receiver/',
    '/cast-receiver/receiver.css',
    '/cast-receiver/receiver.js',
    '/play/play.js',
    '/shared/api-client.js',
    '/shared/branding.js',
    '/shared/prng.js',
    '/shared/card-renderer.js',
    '/shared/pdf-builder.js',
    '/shared/sync.js',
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

  if (EXPECT_PRO) {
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
  } else {
    await expectStatus('GET /api/v1/pro/public-catalog (no-Pro -> 404)', `${API}/pro/public-catalog`, 404, {}, requireJson);
    await expectStatus('GET /api/v1/pro/lifetime-availability (no-Pro -> 404)', `${API}/pro/lifetime-availability`, 404, {}, requireJson);
  }

  // 3. Signup, Auth Guardrails & Public Play Errors
  console.log('\n[3] Signup, auth guardrails & public error contracts');
  await expectStatus('POST /auth/register (bad email -> 400 JSON)', `${API}/auth/register`, [400, 429], {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'not-an-email', username: 'smokebad', password: 'StrongPassword123!' }),
  }, requireJson);

  await expectStatus('POST /auth/register (weak password -> 400 JSON)', `${API}/auth/register`, [400, 429], {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'smoke-weak@example.invalid', username: 'smokeweak1', password: '123' }),
  }, requireJson);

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

  await expectStatus('POST /auth/reset-password (bad token -> 400 JSON)', `${API}/auth/reset-password`, [400, 404], {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'invalid-reset-token-000', newPassword: 'StrongPassword123!' }),
  }, requireJson);

  await expectStatus('POST /auth/guest (empty name -> 400 JSON)', `${API}/auth/guest`, [400, 429], {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerName: '' }),
  }, requireJson);

  await expectStatus('GET /play/info (invalid code -> 400|404 JSON)', `${API}/play/info?code=ZZZ`, [400, 404], {}, requireJson);

  // 4. Protected Endpoint Auth Matrix
  console.log('\n[4] Protected endpoint auth checks');
  await expectStatus('GET /auth/me (unauth -> 200 user:null)', `${API}/auth/me`, 200, {}, (r) =>
    requireJson(r) || (r.json.user !== null && r.json.user !== undefined ? 'expected user: null when unauthenticated' : null)
  );
  const protectedGets = [
    '/auth/tokens',
    '/settings/display',
    '/catalog',
    '/libraries',
    '/libraries/quota',
    '/libraries/paper-seeds/bundles',
    '/libraries/paper-seeds/bundle-seeds',
    '/sessions',
    ...(EXPECT_PRO ? ['/pro/store', '/pro/subscription', '/pro/standalone/download', '/pro/admin/settings'] : []),
    '/admin/overview',
    '/admin/settings',
    '/admin/users',
    '/admin/sessions',
    '/admin/audit',
  ];
  for (const p of protectedGets) {
    await expectStatus(`GET ${p} (unauth -> 401)`, `${API}${p}`, 401, {}, requireJson);
  }
  const protectedPosts = [
    '/auth/marketing-opt-in',
    '/libraries/save',
    '/libraries/delete',
    '/libraries/paper-seeds/register',
    '/libraries/paper-seeds/bundle-label',
    '/libraries/paper-seeds/bundle-expire',
    '/sessions/publish',
    ...(EXPECT_PRO ? ['/pro/subscription/portal', '/pro/subscription/cancel'] : []),
  ];
  for (const p of protectedPosts) {
    await expectStatus(`POST ${p} (unauth -> 401)`, `${API}${p}`, 401, { method: 'POST' }, requireJson);
  }
  if (!EXPECT_PRO) {
    for (const p of ['/pro/store', '/pro/subscription', '/pro/standalone/download', '/pro/admin/settings']) {
      await expectStatus(`GET ${p} (no-Pro -> 404)`, `${API}${p}`, 404, {}, requireJson);
    }
    for (const p of ['/pro/subscription/portal', '/pro/subscription/cancel']) {
      await expectStatus(`POST ${p} (no-Pro -> 404)`, `${API}${p}`, 404, { method: 'POST' }, requireJson);
    }
  }

  // 5. Stripe Webhook Signature Check
  console.log('\n[5] Webhook security');
  await expectStatus('POST /webhooks/stripe (bad sig -> 400)', `${API}/webhooks/stripe`, 400, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=1,v1=deadbeef' },
    body: JSON.stringify({ type: 'checkout.session.completed' }),
  }, requireJson);

  // 6. Authenticated E2E Functional Tests (Library, Reveal, Seeds, Live Caller, Player Card, RBAC)
  if (SMOKE_EMAIL && SMOKE_PASSWORD) {
    console.log('\n[6] Authenticated E2E (account, libraries, live caller, player cards, RBAC)');
    const loginRes = await expectStatus('POST /auth/token-login (smoke user)', `${API}/auth/token-login`, 200, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login: SMOKE_EMAIL, password: SMOKE_PASSWORD, deviceName: 'CI Smoke Test' }),
    }, requireJson);

    if (loginRes?.json?.token) {
      const authHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginRes.json.token}`,
      };
      const createdLibIds = [];
      let liveCode = null;

      try {
        // Subscription & Pro Entitlement Consistency
        const meRes = await expectStatus('GET /auth/me (authed)', `${API}/auth/me`, 200, { headers: authHeaders }, requireJson);
        const loginIsPro = Boolean(loginRes.json.user?.isPro);
        if (EXPECT_PRO) {
          const [storeRes, subRes] = await Promise.all([
            expectStatus('GET /pro/store (authed)', `${API}/pro/store`, 200, { headers: authHeaders }, requireJson),
            expectStatus('GET /pro/subscription (authed)', `${API}/pro/subscription`, 200, { headers: authHeaders }, requireJson),
          ]);
          const meIsPro = Boolean(meRes?.json?.user?.isPro);
          const subIsPro = Boolean(subRes?.json?.isPro);
          const storeIsPro = Boolean(storeRes?.json?.proLifetime?.alreadyPro);
          if (loginIsPro === meIsPro && meIsPro === subIsPro && subIsPro === storeIsPro) {
            ok('Pro entitlement consistent across login/me/subscription/store', `isPro=${loginIsPro}`);
          } else {
            fail('Pro entitlement mismatch', `login=${loginIsPro} me=${meIsPro} sub=${subIsPro} store=${storeIsPro}`);
          }

          // Standalone download proxy smoke check (redirect: 'manual' verifies 302 signed URL without downloading 54MB)
          const ownsStandalone = Boolean(storeRes?.json?.standalone?.owned);
          const expectStandalone = ['1', 'true', 'yes'].includes(String(process.env.SMOKE_EXPECT_STANDALONE || '').toLowerCase());
          if (ownsStandalone || expectStandalone) {
            await expectStatus(
              'GET /pro/standalone/download (authed -> 302 signed URL, 0 bytes downloaded)',
              `${API}/pro/standalone/download`,
              302,
              { headers: authHeaders, redirect: 'manual' },
              (r) => {
                const loc = r.headers.get('location') || '';
                if (!loc.startsWith('https://')) {
                  return `expected https:// Location redirect header, got "${loc.slice(0, 80)}"`;
                }
                return null;
              }
            );
          } else {
            await expectStatus(
              'GET /pro/standalone/download (non-owner -> 403)',
              `${API}/pro/standalone/download`,
              403,
              { headers: authHeaders, redirect: 'manual' },
              requireJson
            );
          }
        } else {
          await expectStatus('GET /pro/store (authed no-Pro -> 404)', `${API}/pro/store`, 404, { headers: authHeaders }, requireJson);
          await expectStatus('GET /pro/subscription (authed no-Pro -> 404)', `${API}/pro/subscription`, 404, { headers: authHeaders }, requireJson);
        }

        // Marketing email opt-in persistence round-trip (toggle -> verify via /auth/me -> restore)
        const origOptIn = Boolean(meRes?.json?.user?.marketingOptIn);
        const flippedOptIn = !origOptIn;
        try {
          await expectStatus(`POST /auth/marketing-opt-in (${flippedOptIn})`, `${API}/auth/marketing-opt-in`, 200, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ marketingOptIn: flippedOptIn }),
          }, (r) => requireJson(r) || (Boolean(r.json.marketingOptIn) !== flippedOptIn ? `expected marketingOptIn=${flippedOptIn}` : null));
          await expectStatus(`GET /auth/me (verify marketingOptIn=${flippedOptIn} persisted)`, `${API}/auth/me`, 200, { headers: authHeaders }, (r) =>
            requireJson(r) || (Boolean(r.json?.user?.marketingOptIn) !== flippedOptIn ? `DB did not persist marketingOptIn=${flippedOptIn}` : null)
          );
        } finally {
          await expectStatus(`POST /auth/marketing-opt-in (restore ${origOptIn})`, `${API}/auth/marketing-opt-in`, 200, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ marketingOptIn: origOptIn }),
          }, requireJson);
          await expectStatus(`GET /auth/me (verify marketingOptIn=${origOptIn} restored)`, `${API}/auth/me`, 200, { headers: authHeaders }, (r) =>
            requireJson(r) || (Boolean(r.json?.user?.marketingOptIn) !== origOptIn ? `DB did not restore marketingOptIn=${origOptIn}` : null)
          );
        }

        // Display settings & catalog
        await expectStatus('GET /settings/display (authed)', `${API}/settings/display`, 200, { headers: authHeaders }, requireJson);
        await expectStatus('GET /catalog (authed)', `${API}/catalog`, 200, { headers: authHeaders }, requireJson);
        await expectStatus('GET /libraries (authed)', `${API}/libraries`, 200, { headers: authHeaders }, requireJson);
        const quotaRes = await expectStatus('GET /libraries/quota (authed)', `${API}/libraries/quota`, 200, { headers: authHeaders }, (r) => {
          const err = requireJson(r);
          if (err) return err;
          if (typeof r.json.librariesUsed !== 'number' || typeof r.json.librariesMax !== 'number') {
            return 'expected numeric librariesUsed and librariesMax';
          }
          if (typeof r.json.activePaperSeeds !== 'number') {
            return 'expected numeric activePaperSeeds';
          }
          return null;
        });

        // Library Management: create 25-item library
        const saved = await expectStatus('POST /libraries/save (create 25-item lib)', `${API}/libraries/save`, [200, 201], {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            name: `CI Smoke ${Date.now()}`,
            hasFreeSpace: true,
            columns: { labels: ['B', 'I', 'N', 'G', 'O'], fullNames: ['Blue', 'Indigo', 'Neon', 'Green', 'Orange'] },
            items: makeItems(25),
          }),
        }, (r) => requireJson(r) || (r.json.library?.itemCount !== 25 ? `expected 25 items, got ${r.json.library?.itemCount}` : null));

        const libId = saved?.json?.library?.id;
        if (libId) {
          createdLibIds.push(libId);

          // Read back
          await expectStatus(`GET /libraries/${libId}`, `${API}/libraries/${libId}`, 200, { headers: authHeaders }, requireJson);

          // Item limit guardrail (101 items -> 400)
          await expectStatus('POST /libraries/save (101 items -> 400 limit)', `${API}/libraries/save`, 400, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              name: 'CI Over Limit',
              hasFreeSpace: true,
              items: makeItems(101),
            }),
          }, requireJson);

          // Invalid image URL guardrail (javascript: -> 400)
          await expectStatus('POST /libraries/save (javascript: image -> 400)', `${API}/libraries/save`, 400, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              name: 'CI Bad Image',
              hasFreeSpace: true,
              items: [{ number: 1, label: 'Bad', column: 1, imageRef: 'javascript:alert(1)' }],
            }),
          }, requireJson);

          // Call-reveal options (delay column, hide label/number)
          await expectStatus('POST /libraries/call-reveal', `${API}/libraries/call-reveal`, 200, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              libraryId: libId,
              callReveal: { showColumn: true, waitToShowColumn: true, showLabel: false, waitToShowLabel: false, showNumber: false },
            }),
          }, (r) => requireJson(r) || (r.json.callReveal?.waitToShowColumn !== true ? 'waitToShowColumn not persisted' : null));

          // Duplicate library
          const dup = await expectStatus('POST /libraries/duplicate', `${API}/libraries/duplicate`, [200, 201], {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ libraryId: libId }),
          }, requireJson);
          if (dup?.json?.library?.id) createdLibIds.push(dup.json.library.id);

          // Paper seeds: Pro registers, lists/renames/reads/expires (permanent delete) bundles, verifies quota drop; Free gets 403
          if (loginIsPro) {
            const qActive = Number(quotaRes?.json?.activePaperSeeds ?? 0);
            const qMax = quotaRes?.json?.paperSeedsMax;
            const atFullQuota = typeof qMax === 'number' && qMax > 0 && (qActive + 2 > qMax);

            if (atFullQuota) {
              await expectStatus('POST /libraries/paper-seeds/register (Pro at full quota -> 403)', `${API}/libraries/paper-seeds/register`, 403, {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({ libraryId: libId, seeds: [100101, 100102], batchLabel: 'CI Smoke Batch', hasFreeSpace: true }),
              }, requireJson);
              ok('Paper seed bundle lifecycle skipped (account already at full quota)', `${qActive}/${qMax}`);
            } else {
              const regSeedRes = await expectStatus('POST /libraries/paper-seeds/register (Pro)', `${API}/libraries/paper-seeds/register`, 200, {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({ libraryId: libId, seeds: [100101, 100102], batchLabel: 'CI Smoke Batch', hasFreeSpace: true }),
              }, requireJson);
              const activeBeforeExpire = Number(regSeedRes?.json?.activePaperSeeds ?? -1);

              await expectStatus('GET /libraries/paper-seeds/bundles (Pro)', `${API}/libraries/paper-seeds/bundles?libraryId=${libId}`, 200, {
                headers: authHeaders,
              }, (r) => {
                const err = requireJson(r);
                if (err) return err;
                if (!Array.isArray(r.json.bundles) || r.json.bundles.length < 1) return 'expected at least 1 bundle';
                return null;
              });

              await expectStatus('POST /libraries/paper-seeds/bundle-label (Pro)', `${API}/libraries/paper-seeds/bundle-label`, 200, {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({ libraryId: libId, oldLabel: 'CI Smoke Batch', newLabel: 'CI Smoke Renamed' }),
              }, (r) => requireJson(r) || (Number(r.json.updated) < 1 ? 'expected updated >= 1' : null));

              await expectStatus('GET /libraries/paper-seeds/bundle-seeds (Pro)', `${API}/libraries/paper-seeds/bundle-seeds?libraryId=${libId}&batchLabel=${encodeURIComponent('CI Smoke Renamed')}`, 200, {
                headers: authHeaders,
              }, (r) => {
                const err = requireJson(r);
                if (err) return err;
                if (!Array.isArray(r.json.seeds) || r.json.seeds.length !== 2) return `expected 2 seeds, got ${JSON.stringify(r.json.seeds)}`;
                if (!r.json.seeds.includes(100101) || !r.json.seeds.includes(100102)) return `unexpected seed IDs: ${JSON.stringify(r.json.seeds)}`;
                return null;
              });

              const expRes = await expectStatus('POST /libraries/paper-seeds/bundle-expire (Pro permanent delete)', `${API}/libraries/paper-seeds/bundle-expire`, 200, {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({ libraryId: libId, batchLabel: 'CI Smoke Renamed', expired: true }),
              }, (r) => requireJson(r) || (Number(r.json.deletedCount) < 2 ? `expected deletedCount >= 2, got ${r.json.deletedCount}` : null));

              const activeAfterExpire = Number(expRes?.json?.activePaperSeeds ?? -1);
              if (activeBeforeExpire >= 2 && activeAfterExpire >= 0 && activeAfterExpire < activeBeforeExpire) {
                ok('activePaperSeeds dropped after permanent bundle delete', `${activeBeforeExpire} -> ${activeAfterExpire}`);
              } else {
                fail('activePaperSeeds did not drop after expire', `before=${activeBeforeExpire} after=${activeAfterExpire}`);
              }

              await expectStatus('GET /libraries/paper-seeds/bundles (deleted bundle gone)', `${API}/libraries/paper-seeds/bundles?libraryId=${libId}`, 200, {
                headers: authHeaders,
              }, (r) => {
                const err = requireJson(r);
                if (err) return err;
                const found = (r.json.bundles || []).some((b) => b.batchLabel === 'CI Smoke Renamed');
                return found ? 'deleted bundle still appears in bundles list' : null;
              });

              await expectStatus('POST /libraries/paper-seeds/bundle-expire (restore -> 400)', `${API}/libraries/paper-seeds/bundle-expire`, 400, {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({ libraryId: libId, batchLabel: 'CI Smoke Renamed', expired: false }),
              }, requireJson);

              await expectStatus('POST /libraries/paper-seeds/clear (Pro)', `${API}/libraries/paper-seeds/clear`, 200, {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({ libraryId: libId }),
              }, requireJson);
            }
          } else {
            await expectStatus('POST /libraries/paper-seeds/register (Free -> 403)', `${API}/libraries/paper-seeds/register`, 403, {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify({ libraryId: libId, seeds: [100101], hasFreeSpace: true }),
            }, requireJson);
          }

          // Live Caller & Player Card E2E
          const pub = await expectStatus('POST /sessions/publish (live game)', `${API}/sessions/publish`, 200, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ libraryId: libId, hasFreeSpace: true, forceNewCode: true }),
          }, (r) => requireJson(r) || (!r.json.session?.code ? 'missing game code' : null));

          liveCode = pub?.json?.session?.code || null;
          if (liveCode) {
            await expectStatus(`GET /play/info?code=${liveCode}`, `${API}/play/info?code=${liveCode}`, 200, {}, requireJson);

            const cardRes = await expectStatus('POST /play/issue-card (player join)', `${API}/play/issue-card`, 200, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ code: liveCode, displayName: 'CI Player' }),
            }, (r) => requireJson(r) || (!r.json.playerToken ? 'missing playerToken' : null));

            const playerToken = cardRes?.json?.playerToken || '';
            const drawRes = await expectStatus(`POST /sessions/${liveCode}/draw`, `${API}/sessions/${liveCode}/draw`, 200, {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify({ reason: 'manual' }),
            }, (r) => requireJson(r) || (Number(r.json.drawnCount ?? r.json.sessionState?.drawnCount ?? 0) < 1 ? 'draw did not increment drawnCount' : null));

            const drawnVer = drawRes?.json?.stateVersion ?? drawRes?.json?.sessionState?.stateVersion;
            await expectStatus(`POST /sessions/${liveCode}/undo`, `${API}/sessions/${liveCode}/undo`, 200, {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify(drawnVer ? { expectedVersion: drawnVer } : {}),
            }, requireJson);

            await expectStatus(`POST /sessions/${liveCode}/caller-state`, `${API}/sessions/${liveCode}/caller-state`, 200, {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify({ pauseState: { paused: true, showOverlay: true } }),
            }, requireJson);

            await expectStatus(`GET /sessions/${liveCode}/poll`, `${API}/sessions/${liveCode}/poll`, 200, { headers: authHeaders }, requireJson);
            await expectStatus(`GET /sessions/${liveCode}/ledger`, `${API}/sessions/${liveCode}/ledger`, 200, { headers: authHeaders }, requireJson);

            if (playerToken) {
              await expectStatus('POST /play/leave', `${API}/play/leave`, 200, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code: liveCode, playerToken }),
              }, requireJson);
            }
          }
        }

        // Non-admin RBAC checks (skip if smoke user is owner/admin)
        if (!loginRes.json.user?.isAdmin) {
          const rbacPaths = ['/admin/overview', '/admin/settings', '/admin/users', '/admin/audit', ...(EXPECT_PRO ? ['/pro/admin/settings'] : [])];
          for (const adminPath of rbacPaths) {
            await expectStatus(`GET ${adminPath} (non-admin -> 403)`, `${API}${adminPath}`, 403, { headers: authHeaders }, requireJson);
          }
        }
      } finally {
        if (liveCode) {
          await req(`${API}/sessions/end`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ code: liveCode }),
          }).catch(() => {});
        }
        for (const id of createdLibIds) {
          await req(`${API}/libraries/delete`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ libraryId: id }),
          }).catch(() => {});
        }
        if (loginRes.json.tokenId) {
          await req(`${API}/auth/token-revoke`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ tokenId: loginRes.json.tokenId }),
          }).catch(() => {});
        }
      }
    }
  } else {
    console.log('\n[6] Authenticated E2E skipped (SMOKE_EMAIL / SMOKE_PASSWORD not set)');
  }

  // 7. Optional Admin API Checks + Account Deletion Lifecycle
  if (SMOKE_ADMIN_TOKEN) {
    console.log('\n[7] Admin API, Users search/filter/pagination & Account Deletion');
    const adminHeaders = { Authorization: `Bearer ${SMOKE_ADMIN_TOKEN}` };
    const adminJsonHeaders = { ...adminHeaders, 'Content-Type': 'application/json' };
    const adminPaths = ['/admin/overview', '/admin/settings', '/admin/users', '/admin/sessions', '/admin/audit', ...(EXPECT_PRO ? ['/pro/admin/settings'] : [])];
    for (const p of adminPaths) {
      await expectStatus(`GET ${p} (admin -> 200)`, `${API}${p}`, 200, { headers: adminHeaders }, requireJson);
    }

    // Verify pagination & filters on /admin/users
    await expectStatus('GET /admin/users paginated', `${API}/admin/users?page=1&pageSize=10&filter=all`, 200, { headers: adminHeaders }, (r) => {
      const err = requireJson(r);
      if (err) return err;
      if (!Array.isArray(r.json.users)) return 'missing users array';
      const pg = r.json.pagination;
      if (!pg || typeof pg.total !== 'number' || typeof pg.page !== 'number' || typeof pg.totalPages !== 'number') {
        return 'missing pagination object';
      }
      return null;
    });
    for (const filter of ['admin', 'pro', 'free', 'card-authorized', 'live']) {
      await expectStatus(`GET /admin/users?filter=${filter}`, `${API}/admin/users?filter=${filter}&page=1&pageSize=10`, 200, { headers: adminHeaders }, requireJson);
    }

    // Standalone license grant -> 302 download redirect (0 bytes) -> revoke -> 403
    if (EXPECT_PRO) {
      const adminMe = await expectStatus('GET /auth/me (admin for standalone test)', `${API}/auth/me`, 200, { headers: adminHeaders }, requireJson);
      const adminStore = await expectStatus('GET /pro/store (admin for standalone test)', `${API}/pro/store`, 200, { headers: adminHeaders }, requireJson);
      const targetUserId = Number(adminMe?.json?.user?.id || 0);
      const hadStandalone = Boolean(adminStore?.json?.standalone?.owned);
      if (targetUserId > 0) {
        let grantedBySmoke = false;
        try {
          if (!hadStandalone) {
            const grantRes = await expectStatus('POST /pro/admin/standalone/grant (admin)', `${API}/pro/admin/standalone/grant`, 200, {
              method: 'POST',
              headers: adminJsonHeaders,
              body: JSON.stringify({ userId: targetUserId }),
            }, requireJson);
            grantedBySmoke = Boolean(grantRes?.json?.ok);
          }
          await expectStatus(
            'GET /pro/standalone/download (granted -> 302 signed URL, 0 bytes)',
            `${API}/pro/standalone/download`,
            302,
            { headers: adminHeaders, redirect: 'manual' },
            (r) => {
              const loc = r.headers.get('location') || '';
              if (!loc.startsWith('https://')) {
                return `expected https:// Location redirect header, got "${loc.slice(0, 80)}"`;
              }
              return null;
            }
          );
        } finally {
          if (grantedBySmoke && !hadStandalone) {
            await expectStatus('POST /pro/admin/standalone/revoke (cleanup)', `${API}/pro/admin/standalone/revoke`, 200, {
              method: 'POST',
              headers: adminJsonHeaders,
              body: JSON.stringify({ userId: targetUserId }),
            }, requireJson);
            await expectStatus(
              'GET /pro/standalone/download (revoked -> 403)',
              `${API}/pro/standalone/download`,
              403,
              { headers: adminHeaders, redirect: 'manual' },
              requireJson
            );
          }
        }
      }
    }

    // Guard check: POST /account/delete without password -> 400
    await expectStatus('POST /account/delete (empty -> 400)', `${API}/account/delete`, 400, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }, requireJson);

    // Helper: create a throwaway user, optionally populate library/items/session/seeds, and verify deletion
    async function populateUserData(userHeaders, label) {
      const saveLib = await expectStatus(`${label}: create library (25 items)`, `${API}/libraries/save`, 200, {
        method: 'POST',
        headers: userHeaders,
        body: JSON.stringify({ name: `Del Test Lib ${Date.now()}`, hasFreeSpace: true, items: makeItems(25) }),
      }, requireJson);
      const libId = saveLib?.json?.library?.id;
      if (!libId) return;
      const pub = await expectStatus(`${label}: publish live session`, `${API}/sessions/publish`, 200, {
        method: 'POST',
        headers: userHeaders,
        body: JSON.stringify({ libraryId: libId, forceNewCode: true, showQrLobby: true, playAlongEnabled: false, autoDrawSeconds: 15 }),
      }, requireJson);
      const code = pub?.json?.session?.code;
      if (code) {
        await expectStatus(`${label}: draw item in session`, `${API}/sessions/${encodeURIComponent(code)}/draw`, 200, {
          method: 'POST',
          headers: userHeaders,
          body: JSON.stringify({ reason: 'manual' }),
        }, requireJson);
      }
      // Best-effort paper seeds (Free accounts may be blocked depending on Pro config)
      await req(`${API}/libraries/bundle-seeds`, {
        method: 'POST',
        headers: userHeaders,
        body: JSON.stringify({ libraryId: libId, count: 2, label: 'Del Test Bundle' }),
      }).catch(() => {});
    }

    const isStage = BASE_URL.includes('stage.');
    if (isStage) {
      const ts = Date.now();
      const pw = `SmokeDel!${ts}`;
      const cases = [
        { mode: 'self', email: `smoke-del-self-${ts}@example.invalid`, username: `sdself${String(ts).slice(-6)}`, marketingOptIn: true },
        { mode: 'admin', email: `smoke-del-admin-${ts}@example.invalid`, username: `sdadm${String(ts).slice(-6)}`, marketingOptIn: false },
      ];

      for (const c of cases) {
        let userId = null;
        try {
          const reg = await expectStatus(`POST /auth/register (${c.mode} delete user, optIn=${c.marketingOptIn})`, `${API}/auth/register`, [200, 201], {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: c.email, username: c.username, password: pw, marketingOptIn: c.marketingOptIn, issueToken: true }),
          }, (r) => {
            const err = requireJson(r);
            if (err) return err;
            if (r.json?.user && Boolean(r.json.user.marketingOptIn) !== c.marketingOptIn) {
              return `expected user.marketingOptIn=${c.marketingOptIn}, got ${r.json.user.marketingOptIn}`;
            }
            return null;
          });
          if (!reg) continue;

          // Verify user appears via partial email search in /admin/users
          const found = await expectStatus(`GET /admin/users?q=${c.email} (${c.mode})`, `${API}/admin/users?q=${encodeURIComponent(c.email)}`, 200, { headers: adminHeaders }, (r) => {
            const err = requireJson(r);
            if (err) return err;
            const match = (r.json.users || []).find((u) => (u.email || '').toLowerCase() === c.email.toLowerCase());
            if (!match) return `registered user ${c.email} not found in admin search`;
            return null;
          });
          const matchUser = (found?.json?.users || []).find((u) => (u.email || '').toLowerCase() === c.email.toLowerCase());
          userId = matchUser?.id || null;

          // If registration issued a token (email confirmation disabled), populate full data tree
          if (reg.json?.token) {
            await populateUserData({ Authorization: `Bearer ${reg.json.token}`, 'Content-Type': 'application/json' }, c.mode);
          }

          if (c.mode === 'self') {
            await expectStatus('POST /account/delete (self-serve)', `${API}/account/delete`, 200, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ login: c.email, password: pw }),
            }, (r) => {
              const err = requireJson(r);
              if (err) return err;
              if (!r.json.deleted) return 'expected deleted=true';
              return null;
            });
          } else if (userId) {
            await expectStatus('POST /admin/users/delete (admin-side)', `${API}/admin/users/delete`, 200, {
              method: 'POST',
              headers: adminJsonHeaders,
              body: JSON.stringify({ userId }),
            }, requireJson);
          }

          // Confirm deleted user no longer appears in /admin/users
          await expectStatus(`Verify ${c.mode}-deleted user gone`, `${API}/admin/users?q=${encodeURIComponent(c.email)}`, 200, { headers: adminHeaders }, (r) => {
            const err = requireJson(r);
            if (err) return err;
            if ((r.json.users || []).length > 0) return `user ${c.email} still exists after deletion`;
            return null;
          });

          // Confirm login fails for deleted user
          await expectStatus(`Verify ${c.mode}-deleted user cannot login`, `${API}/auth/token-login`, [401, 403], {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ login: c.email, password: pw }),
          });
          userId = null;
        } finally {
          // Ensure no throwaway user is ever left behind
          if (userId) {
            await req(`${API}/admin/users/delete`, {
              method: 'POST',
              headers: adminJsonHeaders,
              body: JSON.stringify({ userId }),
            }).catch(() => {});
          }
        }
      }
    } else {
      console.log('  INFO  Account creation/deletion lifecycle test skipped on non-stage host');
    }
  } else {
    console.log('\n[7] Admin API checks skipped (SMOKE_ADMIN_TOKEN not set)');
  }

  // [8] Live feature & regression checks (read-only HTML/JS/settings assertions)
  console.log('\n[8] Feature & regression smoke checks');
  await expectStatus('GET /studio/ has Gameplay Settings & new toggles', `${BASE_URL}/studio/`, 200, {}, (r) => {
    const t = r.text || '';
    if (!t.includes('Gameplay Settings')) return 'missing "Gameplay Settings" heading';
    if (!t.includes('id="verifyBundlePicker"')) return 'missing #verifyBundlePicker';
    if (!t.includes('id="dispShowVerifiedCard"')) return 'missing #dispShowVerifiedCard';
    if (!t.includes('id="dispDisqualifyOnFalseBingo"')) return 'missing #dispDisqualifyOnFalseBingo';
    return null;
  });
  await expectStatus('GET /admin/ has guestMaxPlayers & freeMaxPlayers fields', `${BASE_URL}/admin/`, 200, {}, (r) => {
    const t = r.text || '';
    if (!t.includes('id="setGuestMaxPlayers"')) return 'missing #setGuestMaxPlayers';
    if (!t.includes('id="setFreeMaxPlayers"')) return 'missing #setFreeMaxPlayers';
    return null;
  });
  await expectStatus('GET /display/display.js has preloadedImageCache & verified card overlay', `${BASE_URL}/display/display.js`, 200, {}, (r) => {
    const t = r.text || '';
    if (!t.includes('preloadedImageCache')) return 'missing preloadedImageCache';
    if (!t.includes('renderOverlayVerifiedCard')) return 'missing renderOverlayVerifiedCard';
    return null;
  });
  await expectStatus('GET /play/play.js has round-ended & disqualify guards', `${BASE_URL}/play/play.js`, 200, {}, (r) => {
    const t = r.text || '';
    if (!t.includes('isRoundEnded')) return 'missing isRoundEnded';
    if (!t.includes('isDisqualified')) return 'missing isDisqualified';
    return null;
  });
  await expectStatus('GET /cast-receiver/receiver.js has verified card overlay', `${BASE_URL}/cast-receiver/receiver.js`, 200, {}, (r) => {
    const t = r.text || '';
    if (!t.includes('renderOverlayVerifiedCard')) return 'missing renderOverlayVerifiedCard';
    return null;
  });
  if (SMOKE_ADMIN_TOKEN) {
    await expectStatus('GET /admin/settings exposes guestMaxPlayers & freeMaxPlayers', `${API}/admin/settings`, 200, { headers: { Authorization: `Bearer ${SMOKE_ADMIN_TOKEN}` } }, (r) => {
      const err = requireJson(r);
      if (err) return err;
      const s = r.json.settings || {};
      if (!(Number(s.guestMaxPlayers) >= 1)) return `invalid guestMaxPlayers=${s.guestMaxPlayers}`;
      if (!(Number(s.freeMaxPlayers) >= 1)) return `invalid freeMaxPlayers=${s.freeMaxPlayers}`;
      return null;
    });
  }

  console.log(`\n=== API Smoke Results: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Fatal smoke test error:', err);
  process.exit(1);
});
