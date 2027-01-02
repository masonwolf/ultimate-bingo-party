/**
 * Spotlight Bingo — Headless Browser UI & Functional E2E Suite (Playwright)
 * Covers:
 *   1. Studio / Login & Signup tabs (zero runtime errors)
 *   2. Deterministic PRNG & card verification (with & without FREE space)
 *   3. Card Designer & real PDF 1.4 card generation (BingoPDF.generateCardsPdf)
 *   4. Audience Display: Fire TV Silk landscape (960x540), phone portrait (390x844),
 *      non-collapsed flashboard height, default imageFit='contain', delayed reveal overlay hidden
 *   5. Cast Receiver: ?preview=1 (board & drawn items) and ?preview=qr (QR lobby)
 *   6. Admin Console login shell
 *   7. Sales Landing Page (stage.spotlightbingo.com): live packs stay on-page (#pricing),
 *      no stale open-core / github / first-25 copy
 *   8. Admin Catalog UI (mocked API): column short & full names render/save,
 *      curated image upload reads backend `imageRef` field
 *
 * Usage:
 *   BASE_URL=https://stage.spotlightbingo.com SITE_URL=https://stage.spotlightbingo.com node tests/ui-smoke.mjs
 */

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE_URL = (process.env.BASE_URL || 'https://stage.spotlightbingo.com').replace(/\/+$/, '');
const SITE_URL = (process.env.SITE_URL || '').replace(/\/+$/, '');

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

function makeSampleItems(count = 30) {
  const items = [];
  for (let i = 1; i <= count; i++) {
    items.push({
      number: i,
      label: `Test Item ${i}`,
      column: ((i - 1) % 5) + 1,
      imageDataUrl: '',
    });
  }
  return items;
}

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}

async function run() {
  console.log(`\n=== Spotlight Bingo Browser UI & E2E Suite against ${BASE_URL} ===\n`);
  const browser = await chromium.launch({ headless: true });

  try {
    // 1. Studio / Login & Signup UI
    console.log('[1] Studio / Login & Signup UI');
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const errs = collectErrors(page);
      await page.goto(`${BASE_URL}/studio/`, { waitUntil: 'networkidle' });

      const hasLoginForm = await page.locator('#loginForm').isVisible();
      if (!hasLoginForm) fail('Studio login form visible', 'loginForm not visible');
      else ok('Studio login form visible');

      await page.click('#tabAuthRegister');
      const regVisible = await page.locator('#registerForm').isVisible();
      if (!regVisible) fail('Signup form switches cleanly', 'registerForm not visible');
      else ok('Signup form switches cleanly');

      if (errs.length > 0) fail('Studio zero uncaught JS errors', errs.join(' | '));
      else ok('Studio zero uncaught JS errors');
      await ctx.close();
    }

    // 2. Card PRNG Determinism + 3. Card Design & Real PDF Generation
    console.log('\n[2] Card PRNG determinism & [3] Real PDF generation');
    {
      const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
      const page = await ctx.newPage();
      const errs = collectErrors(page);
      await page.setContent('<!DOCTYPE html><html><head></head><body></body></html>');
      await page.addScriptTag({ url: `${BASE_URL}/shared/prng.js` });
      await page.addScriptTag({ url: `${BASE_URL}/shared/themes.js` });
      await page.addScriptTag({ url: `${BASE_URL}/shared/card-renderer.js` });
      await page.addScriptTag({ url: `${BASE_URL}/shared/pdf-builder.js` });

      const result = await page.evaluate(async () => {
        const items = [];
        for (let i = 1; i <= 30; i++) {
          items.push({ number: i, label: 'Card Item ' + i, column: ((i - 1) % 5) + 1 });
        }
        const norm = window.BingoCore.normalizeLibrary(items);
        const c1 = window.BingoCore.generateCardFromSeed(norm, 123456, { freeSpace: true });
        const c2 = window.BingoCore.generateCardFromSeed(norm, 123456, { freeSpace: true });
        const cNoFree = window.BingoCore.generateCardFromSeed(norm, 123456, { freeSpace: false });

        const deterministic = c1.signature === c2.signature && c1.cells.length === 25;
        const centerFree = Boolean(c1.cells[12] && c1.cells[12].isFree);
        const centerNotFree = Boolean(cNoFree.cells[12] && !cNoFree.cells[12].isFree);

        const baseTpl = (window.BingoRenderer && typeof window.BingoRenderer.createDefaultTemplate === 'function')
          ? window.BingoRenderer.createDefaultTemplate()
          : (window.BingoRenderer && window.BingoRenderer.DEFAULT_TEMPLATE ? Object.assign({}, window.BingoRenderer.DEFAULT_TEMPLATE) : {});
        const tpl = Object.assign({}, baseTpl, {
          headerTitle: 'CI Smoke Bingo',
          pageSize: 'letter',
          cardsPerPage: 1,
          dpi: 120,
          showCutMarks: false,
          freeSpace: true,
          columnLabels: ['B', 'I', 'N', 'G', 'O'],
          columnColors: ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'],
        });
        const pdfRes = await window.BingoPDF.generateCardsPdf([c1], tpl);
        const buf = new Uint8Array(await pdfRes.blob.arrayBuffer());
        const head = new TextDecoder().decode(buf.slice(0, 8));
        const tail = new TextDecoder().decode(buf.slice(-16));
        return {
          deterministic,
          centerFree,
          centerNotFree,
          pageCount: pdfRes.pageCount,
          byteLen: buf.length,
          head,
          hasEof: tail.includes('%%EOF'),
        };
      });

      if (result.deterministic) ok('PRNG card generation is deterministic');
      else fail('PRNG determinism', 'two cards with same seed differed');

      if (result.centerFree && result.centerNotFree) ok('PRNG honors hasFreeSpace true & false');
      else fail('PRNG hasFreeSpace', JSON.stringify(result));

      if (result.head.startsWith('%PDF-1.4') && result.hasEof && result.byteLen > 5000 && result.pageCount === 1) {
        ok('PDF generator builds valid PDF 1.4', `${result.byteLen} bytes, ${result.pageCount} page`);
      } else {
        fail('PDF generator output', JSON.stringify(result));
      }

      if (errs.length > 0) fail('Card/PDF zero uncaught JS errors', errs.join(' | '));
      else ok('Card/PDF zero uncaught JS errors');
      await ctx.close();
    }

    // 4. Audience Display (Landscape Fire TV Silk 960x540 + Portrait Phone 390x844 + Delayed Reveal Overlay)
    console.log('\n[4] Audience Display (orientation layout & delayed-reveal overlay)');
    {
      // Landscape 960x540 (Amazon Fire TV Silk viewport)
      const lCtx = await browser.newContext({ viewport: { width: 960, height: 540 } });
      const lPage = await lCtx.newPage();
      const lErrs = collectErrors(lPage);
      await lPage.goto(`${BASE_URL}/display/`, { waitUntil: 'networkidle' });

      const sampleItems = makeSampleItems(30);
      await lPage.evaluate((items) => {
        const ch = new BroadcastChannel('bingo-studio-v2-sync');
        const currentItem = {
          number: 1,
          label: 'Hidden Delayed Movie',
          column: 1,
          imageDataUrl: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyMDAiIGhlaWdodD0iMzAwIj48cmVjdCB3aWR0aD0iMjAwIiBoZWlnaHQ9IjMwMCIgZmlsbD0iIzI1NjNlYiIvPjwvc3ZnPg==',
        };
        ch.postMessage({
          __bingoSync: true,
          id: 'ci-disp-1',
          sender: 'studio',
          type: 'STATE_UPDATE',
          payload: {
            libraryName: 'CI Silk Test',
            allItems: items,
            currentItem,
            drawnItems: [currentItem],
            showQrLobby: false,
            showColumn: true,
            waitToShowColumn: true,
            showLabel: false,
            waitToShowLabel: false,
            showNumber: false,
            includeCurrentInHistory: false,
            displayConfig: { theme: 'dark' },
          },
          ts: Date.now(),
        });
      }, sampleItems);

      await lPage.waitForTimeout(350);
      const lStats = await lPage.evaluate(() => {
        const grid = document.getElementById('displayGrid');
        const board = document.querySelector('.board-panel');
        const overlay = document.getElementById('stageOverlay');
        const img = document.getElementById('stageImage');
        return {
          cols: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
          boardH: board ? board.getBoundingClientRect().height : 0,
          overlayDisplay: overlay ? getComputedStyle(overlay).display : 'missing',
          hasContain: img ? img.classList.contains('fit-contain') : false,
        };
      });

      if (lStats.cols === 3 && lStats.boardH > 150) {
        ok('Display landscape 960x540 (Fire TV Silk) 50/50 split', `cols=${lStats.cols}, boardH=${Math.round(lStats.boardH)}px`);
      } else {
        fail('Display landscape 960x540', JSON.stringify(lStats));
      }

      if (lStats.overlayDisplay === 'none') {
        ok('Display hides dark overlay bar during delayed reveal');
      } else {
        fail('Display delayed reveal overlay', `expected display:none, got ${lStats.overlayDisplay}`);
      }

      if (lStats.hasContain) {
        ok('Display defaults imageFit to contain');
      } else {
        fail('Display default imageFit', 'stageImage missing .fit-contain');
      }

      if (lErrs.length > 0) fail('Display landscape zero uncaught JS errors', lErrs.join(' | '));
      else ok('Display landscape zero uncaught JS errors');
      await lCtx.close();

      // Portrait 390x844 (Phone)
      const pCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const pPage = await pCtx.newPage();
      await pPage.goto(`${BASE_URL}/display/`, { waitUntil: 'networkidle' });
      const pStats = await pPage.evaluate(() => {
        const grid = document.getElementById('displayGrid');
        const board = document.querySelector('.board-panel');
        return {
          cols: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
          boardH: board ? board.getBoundingClientRect().height : 0,
        };
      });
      if (pStats.cols === 1 && pStats.boardH > 200) {
        ok('Display portrait 390x844 stacked with full flashboard', `cols=${pStats.cols}, boardH=${Math.round(pStats.boardH)}px`);
      } else {
        fail('Display portrait 390x844', JSON.stringify(pStats));
      }
      await pCtx.close();
    }

    // 5. Cast Receiver Rendering (?preview=1 and ?preview=qr)
    console.log('\n[5] Cast Receiver rendering');
    for (const mode of ['1', 'qr']) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      const errs = collectErrors(page);
      await page.goto(`${BASE_URL}/cast-receiver/?preview=${mode}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(300);

      const check = await page.evaluate((m) => {
        const shell = document.getElementById('tvShell');
        const qr = document.getElementById('stageJoinQrWrap');
        const board = document.getElementById('boardColumns');
        return {
          shellVisible: shell ? getComputedStyle(shell).display !== 'none' : false,
          qrVisible: qr ? getComputedStyle(qr).display !== 'none' : false,
          boardVisible: board ? getComputedStyle(board).display !== 'none' : false,
          mode: m,
        };
      }, mode);

      if (mode === '1' && check.shellVisible && check.boardVisible) {
        ok('Cast Receiver ?preview=1 renders game board');
      } else if (mode === 'qr' && check.shellVisible && check.qrVisible) {
        ok('Cast Receiver ?preview=qr renders QR lobby');
      } else {
        fail(`Cast Receiver ?preview=${mode}`, JSON.stringify(check));
      }

      if (errs.length > 0) fail(`Cast Receiver ?preview=${mode} zero JS errors`, errs.join(' | '));
      else ok(`Cast Receiver ?preview=${mode} zero JS errors`);
      await ctx.close();
    }

    // 6. Admin Console UI Shell
    console.log('\n[6] Admin Console shell');
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const errs = collectErrors(page);
      await page.goto(`${BASE_URL}/admin/`, { waitUntil: 'networkidle' });
      const hasInput = (await page.locator('input[type="password"]').count()) > 0;
      if (hasInput) ok('Admin login form renders');
      else fail('Admin login form renders', 'no password input found');
      if (errs.length > 0) fail('Admin shell zero uncaught JS errors', errs.join(' | '));
      else ok('Admin shell zero uncaught JS errors');
      await ctx.close();
    }

    // 7. Sales Landing Page (stage.spotlightbingo.com)
    if (SITE_URL) {
      console.log('\n[7] Sales Landing Page funnel & copy guardrails');
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const errs = collectErrors(page);
      await page.goto(`${SITE_URL}/`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(800);

      const audit = await page.evaluate(() => {
        const text = (document.body.innerText || '').toLowerCase();
        const packLinks = Array.from(document.querySelectorAll('#packShowcase a.pack-card')).map((a) => a.getAttribute('href') || '');
        const badPackLinks = packLinks.filter((h) => h !== '#pricing');
        return {
          packCount: packLinks.length,
          badPackLinks,
          hasOpenCore: text.includes('open-core') || text.includes('open source'),
          hasGithub: Boolean(document.querySelector('a[href*="github.com"]')),
          hasFirst25: text.includes('first 25'),
        };
      });

      if (audit.badPackLinks.length === 0) ok('Sales page pack cards all stay on-page (#pricing)', `${audit.packCount} packs`);
      else fail('Sales page pack card links', `off-page links found: ${audit.badPackLinks.join(', ')}`);

      if (!audit.hasOpenCore && !audit.hasGithub && !audit.hasFirst25) {
        ok('Sales page has no stale open-core / github / first-25 copy');
      } else {
        fail('Sales page stale copy', JSON.stringify(audit));
      }

      if (errs.length > 0) fail('Sales page zero uncaught JS errors', errs.join(' | '));
      else ok('Sales page zero uncaught JS errors');
      await ctx.close();
    }

    // 8. Admin Catalog UI (mocked API — no credentials/2FA required)
    console.log('\n[8] Admin Catalog UI (column names, short names & image upload)');
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await ctx.newPage();
      const errs = collectErrors(page);

      const mockPack = {
        id: 101,
        slug: 'ci-smoke-pack',
        name: 'CI Smoke Pack',
        description: 'Smoke test catalog pack',
        accessTier: 'draft',
        isPublished: false,
        uniqueUserCount: 0,
        libraryCount: 0,
        defaultColumns: {
          labels: ['B', 'I', 'N', 'G', 'O'],
          fullNames: ['Blue', 'Indigo', 'Neon', 'Green', 'Orange'],
          colors: ['#2563eb', '#7c3aed', '#db2777', '#ea580c', '#059669'],
        },
        defaultCallReveal: {
          showColumn: true,
          waitToShowColumn: false,
          showLabel: true,
          waitToShowLabel: false,
          showNumber: false,
        },
        items: [
          { number: 1, label: 'Sample Item', column: 1, imageRef: '' },
        ],
      };

      let savedPayload = null;
      const uploadedImageRef = 'assets/curated/ci-smoke-pack/test-upload.png';

      await page.route('**/api/v1/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const path = url.pathname.replace(/^.*\/api\/v1/, '');

        const respond = (status, body) =>
          route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

        if (path === '/branding') {
          return respond(200, { ok: true, siteName: 'Spotlight Bingo', colors: {} });
        }
        if (path === '/auth/me') {
          return respond(200, {
            ok: true,
            authenticated: true,
            authMode: 'session',
            csrfToken: 'ci-csrf-token',
            user: {
              id: 1,
              email: 'admin@example.com',
              username: 'admin',
              role: 'owner',
              isAdmin: true,
              totpEnabled: true,
              requires2faSetup: false,
              status: 'active',
            },
          });
        }
        if (path === '/admin/overview' || path === '/admin/users' || path === '/admin/audit-logs') {
          return respond(200, { ok: true, users: [], logs: [], stats: {} });
        }
        if (path === '/admin/settings') {
          return respond(200, { ok: true, settings: {} });
        }
        if (path === '/catalog' || path === '/admin/catalogs') {
          return respond(200, { ok: true, packs: [mockPack] });
        }
        if (path === `/catalog/${mockPack.id}` || path === `/admin/catalogs/${mockPack.id}`) {
          return respond(200, { ok: true, pack: mockPack });
        }
        if (path === '/catalog/save') {
          savedPayload = req.postDataJSON();
          Object.assign(mockPack, {
            name: savedPayload.name,
            description: savedPayload.description,
            defaultColumns: savedPayload.defaultColumns,
          });
          return respond(200, { ok: true, pack: mockPack });
        }
        if (path === '/curated/upload') {
          return respond(201, {
            ok: true,
            uploaded: [
              {
                filename: 'test-upload.png',
                originalName: 'test-upload.png',
                imageRef: uploadedImageRef,
                size: 67,
              },
            ],
          });
        }
        return respond(200, { ok: true });
      });

      await page.goto(`${BASE_URL}/admin/`, { waitUntil: 'networkidle' });
      await page.click('.tab[data-tab="catalogs"]');
      await page.waitForSelector('.cat-pack-row, #catPackList tr, #catPackList .pack-row, #catColumnsGrid .cat-col-lbl', { timeout: 5000 }).catch(() => {});

      // Click the mock pack row if the editor isn't already showing it
      const lblCountBefore = await page.locator('#catColumnsGrid .cat-col-lbl').count();
      if (lblCountBefore === 0) {
        await page.locator('text=CI Smoke Pack').first().click();
        await page.waitForSelector('#catColumnsGrid .cat-col-lbl', { timeout: 5000 });
      }

      const shortCount = await page.locator('#catColumnsGrid .cat-col-lbl').count();
      const fullCount = await page.locator('#catColumnsGrid .cat-col-fullname').count();
      if (shortCount === 5 && fullCount === 5) {
        ok('Catalog editor renders 5 short-name and 5 full-name inputs');
      } else {
        fail('Catalog editor column inputs', `expected 5 short & 5 full, got short=${shortCount}, full=${fullCount}`);
      }

      const firstShort = await page.locator('#catColumnsGrid .cat-col-lbl').nth(0).inputValue();
      const firstFull = await page.locator('#catColumnsGrid .cat-col-fullname').nth(0).inputValue();
      if (firstShort === 'B' && firstFull === 'Blue') {
        ok('Catalog editor populates initial short and full column names');
      } else {
        fail('Catalog editor initial column values', `got short="${firstShort}", full="${firstFull}"`);
      }

      // Edit column 1 short + full names (editor auto-saves on change)
      await page.locator('#catColumnsGrid .cat-col-lbl').nth(0).fill('S');
      await page.locator('#catColumnsGrid .cat-col-fullname').nth(0).fill('Sapphire');
      await page.locator('#catColumnsGrid .cat-col-fullname').nth(0).dispatchEvent('change');
      await page.waitForTimeout(500);

      if (
        savedPayload &&
        savedPayload.defaultColumns &&
        savedPayload.defaultColumns.labels &&
        savedPayload.defaultColumns.labels[0] === 'S' &&
        savedPayload.defaultColumns.fullNames &&
        savedPayload.defaultColumns.fullNames[0] === 'Sapphire'
      ) {
        ok('Catalog Save Pack sends updated labels & fullNames');
      } else {
        fail('Catalog Save Pack payload', JSON.stringify(savedPayload));
      }

      // Upload image via file input and verify backend imageRef is populated
      const tinyPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      );
      await page.setInputFiles('#catAddImgFile', {
        name: 'test-upload.png',
        mimeType: 'image/png',
        buffer: tinyPng,
      });
      await page.waitForTimeout(400);

      const imgInputVal = await page.locator('#catItemImg').inputValue();
      if (imgInputVal === uploadedImageRef) {
        ok('Catalog image upload populates imageRef into item input');
      } else {
        fail('Catalog image upload', `expected "${uploadedImageRef}", got "${imgInputVal}"`);
      }

      if (errs.length > 0) fail('Admin Catalog UI zero uncaught JS errors', errs.join(' | '));
      else ok('Admin Catalog UI zero uncaught JS errors');
      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  console.log(`\n=== UI E2E Results: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Fatal UI smoke error:', err);
  process.exit(1);
});
