import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  loadHtmlFixture,
  loadBrowserScript,
  installBrowserMocks,
  jsonResponse
} from './helpers/dom-env.mjs';

function flush(ms = 0) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function flushMicrotasks(turns = 6) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

const DEFAULT_SETTINGS = {
  siteName: 'Bingo Test',
  tagline: 'Test Tagline',
  primaryDomain: 'bingo.example.com',
  logoUrl: 'assets/branding/logo.png',
  faviconUrl: 'assets/branding/favicon.png',
  themePreset: 'midnight',
  colors: {
    primary: '#3b82f6',
    bg: '#0b1020',
    card: '#121a2f',
    elev: '#192440',
    text: '#f1f5f9',
    muted: '#94a3b8'
  },
  encryptionKeyConfigured: false,
  emailProvider: 'smtp',
  emailHost: 'smtp.example.com',
  emailPort: 587,
  emailEncryption: 'tls',
  emailFromName: 'Bingo',
  emailFromAddress: 'noreply@bingo.example.com',
  emailUsername: 'mailer',
  emailPasswordConfigured: true,
  emailConfigured: true,
  stripeMode: 'test',
  stripeConfigured: true,
  stripeTestPublishableKey: 'pk_test_123',
  stripeTestSecretKeyConfigured: true,
  stripeTestWebhookSecretConfigured: false,
  stripeLivePublishableKey: 'pk_live_456',
  stripeLiveSecretKeyConfigured: false,
  stripeLiveWebhookSecretConfigured: false,
  minCardPriceCents: 150,
  allowPublicSignups: true,
  requireEmailConfirmation: false,
  maxLibrariesPerUser: 12,
  maxItemsPerLibrary: 90,
  maxPlayersPerGame: 250,
  catalogMaxImageResolution: 1080,
  googlePlayUrl: 'https://play.google.com/store/apps/details?id=party.test',
  appleAppStoreUrl: 'https://apps.apple.com/app/test',
  androidPackageName: 'party.test.caller',
  castAppId: 'A1B2C3D4',
  proTiersEnabled: true
};

const DEFAULT_OVERVIEW = {
  usersTotal: 15,
  usersActive: 13,
  usersSuspended: 2,
  usersPro: 5,
  activeSessionsTotal: 2,
  activeApiTokens: 4,
  totalGamesPlayed: 42,
  librariesTotal: 28
};

const DEFAULT_USERS = [
  {
    id: 1,
    username: 'owner1',
    email: 'owner@example.com',
    role: 'owner',
    plan: 'pro',
    canSellCards: true,
    status: 'active',
    gamesPlayed: 10,
    activeSession: { code: 'OWN1', libraryName: 'Main Hall' }
  },
  {
    id: 2,
    username: 'alice',
    email: 'alice@example.com',
    role: 'user',
    plan: 'free',
    canSellCards: false,
    status: 'active',
    gamesPlayed: 5,
    activeSession: null
  },
  {
    id: 3,
    username: 'bobadmin',
    email: 'bob@example.com',
    role: 'admin',
    plan: 'pro',
    canSellCards: true,
    status: 'suspended',
    gamesPlayed: 2,
    activeSession: { code: 'BOB9', libraryName: 'Party Pack' }
  }
];

const DEFAULT_PACKS = [
  {
    id: 10,
    name: 'Classic 75',
    slug: 'classic-75',
    description: 'Traditional 75-ball bingo',
    accessTier: 'published',
    isPublished: true,
    itemCount: 2,
    uniqueUserCount: 4,
    libraryCount: 5,
    defaultColumns: {
      labels: ['B', 'I', 'N', 'G', 'O'],
      colors: ['#2563eb', '#7c3aed', '#db2777', '#ea580c', '#059669'],
      fullNames: ['Beta', 'Iota', 'Nu', 'Gamma', 'Omega']
    },
    defaultCallReveal: {
      showColumn: true,
      waitToShowColumn: false,
      showLabel: true,
      waitToShowLabel: false,
      showNumber: true,
      includeCurrentInHistory: true
    },
    items: [
      { number: 1, label: 'Alpha', column: 1, imageRef: 'assets/curated/classic-75/alpha.png' },
      { number: 2, label: 'Bravo', column: 2, imageRef: '' }
    ]
  },
  {
    id: 11,
    name: 'Pro Hits',
    slug: 'pro-hits',
    description: 'Premium music bingo',
    accessTier: 'pro',
    isPublished: true,
    itemCount: 1,
    uniqueUserCount: 1,
    libraryCount: 1,
    items: [{ number: 1, label: 'Song 1', column: null, imageRef: 'https://example.com/1.png' }]
  },
  {
    id: 12,
    name: 'Draft Deck',
    slug: 'draft-deck',
    description: 'Work in progress',
    accessTier: 'draft',
    isPublished: false,
    itemCount: 0,
    uniqueUserCount: 0,
    libraryCount: 0,
    items: []
  }
];

function createDefaultRouter(overrides = {}) {
  const routes = [];
  const calls = [];

  const handler = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || 'GET').toUpperCase();
    calls.push({ url, method, init });

    for (const r of routes) {
      const match = r.match(url, method, init);
      if (match) return r.respond(url, method, init, match);
    }

    if (typeof overrides.onRequest === 'function') {
      const custom = await overrides.onRequest(url, method, init);
      if (custom) return custom;
    }

    const cleanUrl = url.replace(/^\.\.\/api\/v1/, '').split('?')[0];

    if (cleanUrl === '/auth/me') {
      return jsonResponse(
        overrides.authMe ?? {
          ok: true,
          authenticated: true,
          csrfToken: 'csrf-123',
          user: {
            id: 1,
            username: 'owner1',
            email: 'owner@example.com',
            role: 'owner',
            isAdmin: true,
            proTiersEnabled: true,
            requires2faSetup: false
          }
        }
      );
    }
    if (cleanUrl === '/admin/overview') {
      return jsonResponse({ ok: true, overview: overrides.overview ?? DEFAULT_OVERVIEW });
    }
    if (cleanUrl === '/admin/users' && method === 'GET') {
      const users = overrides.users ?? DEFAULT_USERS;
      return jsonResponse({
        ok: true,
        users,
        pagination: overrides.userPagination ?? {
          page: 1,
          pageSize: 25,
          total: users.length,
          totalPages: 1
        }
      });
    }
    if (/^\/admin\/users\/\d+$/.test(cleanUrl) && method === 'GET') {
      const id = Number(cleanUrl.split('/').pop());
      const u = (overrides.users ?? DEFAULT_USERS).find((x) => x.id === id) || DEFAULT_USERS[1];
      return jsonResponse({
        ok: true,
        user: u,
        stats: { gamesPlayed: u.gamesPlayed || 0, totalRounds: 12, libraryCount: 1, lastLoginAt: '2026-01-02 10:20:30' },
        activeSession: u.activeSession
          ? { code: u.activeSession.code, libraryName: u.activeSession.libraryName, roundNumber: 2, drawnCount: 5, playerCount: 8 }
          : null,
        libraries: [
          {
            id: 101,
            name: 'User Lib',
            itemCount: 2,
            hasFreeSpace: true,
            paperSeedCount: 3,
            sourceCatalogPackId: 10,
            updatedAt: '2026-01-02 11:00:00'
          }
        ]
      });
    }
    if (/^\/admin\/users\/\d+$/.test(cleanUrl) && method === 'PATCH') {
      return jsonResponse({ ok: true });
    }
    if (/^\/admin\/users\/\d+\/seller$/.test(cleanUrl) && method === 'POST') {
      return jsonResponse({ ok: true });
    }
    if (/^\/admin\/users\/\d+\/send-reset$/.test(cleanUrl) && method === 'POST') {
      return jsonResponse({ ok: true, sentTo: 'alice@example.com' });
    }
    if (cleanUrl === '/admin/users/delete' && method === 'POST') {
      return jsonResponse({ ok: true });
    }
    if (/^\/admin\/sessions\/[^/]+\/end$/.test(cleanUrl) && method === 'POST') {
      return jsonResponse({ ok: true });
    }
    if (/^\/admin\/users\/\d+\/libraries\/\d+$/.test(cleanUrl) && method === 'GET') {
      return jsonResponse({
        ok: true,
        library: {
          id: 101,
          name: 'User Lib',
          hasFreeSpace: true,
          paperSeedCount: 3,
          hasActiveSession: true,
          activeSessionCode: 'OWN1',
          columns: {
            labels: ['B', 'I', 'N', 'G', 'O'],
            colors: ['#2563eb', '#7c3aed', '#db2777', '#ea580c', '#059669'],
            fullNames: ['', '', '', '', '']
          },
          items: [
            { number: 1, label: 'Item 1', column: 1, imageRef: 'assets/curated/a.png' },
            { number: 2, label: 'Item 2', column: null, imageRef: '' }
          ]
        }
      });
    }
    if (/^\/admin\/users\/\d+\/libraries\/\d+$/.test(cleanUrl) && method === 'PUT') {
      const body = init.body ? JSON.parse(init.body) : {};
      return jsonResponse({
        ok: true,
        library: {
          id: 101,
          name: body.name || 'User Lib',
          hasFreeSpace: Boolean(body.hasFreeSpace),
          paperSeedCount: 3,
          columns: body.columns || { labels: ['B', 'I', 'N', 'G', 'O'], colors: ['#000000', '#000000', '#000000', '#000000', '#000000'], fullNames: ['', '', '', '', ''] },
          items: body.items || []
        }
      });
    }
    if (cleanUrl === '/catalog' && method === 'GET') {
      const packs = overrides.packs ?? DEFAULT_PACKS;
      return jsonResponse({ ok: true, packs: JSON.parse(JSON.stringify(packs)) });
    }
    if (/^\/catalog\/\d+$/.test(cleanUrl) && method === 'GET') {
      const id = Number(cleanUrl.split('/').pop());
      const packs = overrides.packs ?? DEFAULT_PACKS;
      const found = packs.find((p) => Number(p.id) === id) || packs[0];
      return jsonResponse({ ok: true, pack: JSON.parse(JSON.stringify(found)) });
    }
    if (cleanUrl === '/catalog/save' && method === 'POST') {
      const body = init.body ? JSON.parse(init.body) : {};
      return jsonResponse({
        ok: true,
        pack: {
          id: body.id || 99,
          slug: 'saved-pack',
          name: body.name || 'Saved Pack',
          description: body.description || '',
          accessTier: body.accessTier || 'draft',
          isPublished: body.isPublished ?? false,
          defaultColumns: body.defaultColumns,
          defaultCallReveal: body.defaultCallReveal,
          items: body.items || []
        }
      });
    }
    if (cleanUrl === '/admin/catalog/limits') {
      return jsonResponse({ ok: true, effectiveMaxUploadBytes: 5 * 1024 * 1024 });
    }
    if (cleanUrl === '/admin/catalog/delete-preview' && method === 'POST') {
      const body = init.body ? JSON.parse(init.body) : {};
      return jsonResponse({
        ok: true,
        packCount: (body.packIds || []).length,
        affectedLibraryCount: 2,
        affectedActiveSessionCount: 1
      });
    }
    if (cleanUrl === '/admin/catalog/bulk-delete' && method === 'POST') {
      return jsonResponse({ ok: true, deletedPacks: 1, deletedLibraries: 2, endedSessions: 1 });
    }
    if (cleanUrl === '/admin/catalog/bulk-tier' && method === 'POST') {
      const body = init.body ? JSON.parse(init.body) : {};
      return jsonResponse({ ok: true, updatedCount: (body.packIds || []).length });
    }
    if (cleanUrl === '/admin/catalog/export' && method === 'POST') {
      const body = init.body ? JSON.parse(init.body) : {};
      if (body.dryRun) {
        return jsonResponse({ ok: true, packCount: (body.packIds || []).length, totalBytes: overrides.exportBytes ?? 1024 * 1024 });
      }
      return {
        ok: true,
        status: 200,
        headers: { get: (k) => (k.toLowerCase() === 'content-disposition' ? 'attachment; filename="packs.zip"' : null) },
        blob: async () => new Blob(['zipdata'], { type: 'application/zip' })
      };
    }
    if (cleanUrl === '/admin/catalog/import-zip' && method === 'POST') {
      return jsonResponse({ ok: true, imported: [{ id: 10, name: 'Classic 75' }], skipped: [] });
    }
    if (cleanUrl === '/curated/upload' && method === 'POST') {
      return jsonResponse({
        ok: true,
        uploaded: [{ originalName: 'alpha.png', filename: 'alpha.png', imageRef: 'assets/curated/classic-75/alpha.png' }]
      });
    }
    if (cleanUrl === '/admin/settings' && method === 'GET') {
      return jsonResponse({ ok: true, settings: Object.assign({}, DEFAULT_SETTINGS, overrides.settings) });
    }
    if (cleanUrl === '/admin/settings' && method === 'PUT') {
      const body = init.body ? JSON.parse(init.body) : {};
      return jsonResponse({ ok: true, settings: Object.assign({}, DEFAULT_SETTINGS, overrides.settings, body) });
    }
    if (cleanUrl === '/admin/settings/logo' && method === 'POST') {
      return jsonResponse({ ok: true });
    }
    if (cleanUrl === '/admin/settings/favicon' && method === 'POST') {
      return jsonResponse({ ok: true });
    }
    if (cleanUrl === '/admin/settings/generate-encryption-key' && method === 'POST') {
      return jsonResponse({ ok: true, snippet: "define('APP_ENCRYPTION_KEY', 'base64:abc123');" });
    }
    if (cleanUrl === '/admin/settings/test-email' && method === 'POST') {
      return jsonResponse({ ok: true, sentTo: 'test@example.com' });
    }
    if (cleanUrl === '/auth/logout' && method === 'POST') {
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ ok: true });
  };

  return { fetchMock: vi.fn(handler), calls, routes };
}

async function bootAdmin(overrides = {}) {
  loadHtmlFixture('web/admin/index.html');
  installBrowserMocks();

  // Mock browser APIs missing or noisy in jsdom
  window.prompt = vi.fn(() => 'New Pack');
  if (!globalThis.URL.createObjectURL) {
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:mock-url');
  } else {
    vi.spyOn(globalThis.URL, 'createObjectURL').mockReturnValue('blob:mock-url');
  }
  if (!globalThis.URL.revokeObjectURL) {
    globalThis.URL.revokeObjectURL = vi.fn();
  } else {
    vi.spyOn(globalThis.URL, 'revokeObjectURL').mockImplementation(() => {});
  }
  HTMLAnchorElement.prototype.click = vi.fn();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(() => Promise.resolve()) }
  });

  const router = createDefaultRouter(overrides);
  globalThis.fetch = router.fetchMock;
  window.fetch = router.fetchMock;

  loadBrowserScript('web/shared/api-client.js');
  loadBrowserScript('web/shared/branding.js');
  loadBrowserScript('web/shared/qr.js');
  loadBrowserScript('web/admin/admin.js');

  await flushMicrotasks(12);
  await flush(10);
  return router;
}

describe('admin.js', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.BingoBranding = undefined;
    window.BingoQR = undefined;
    window.__UBP_ADMIN_HOOK__ = undefined;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('Auth gate & boot flows', () => {
    it('shows owner setup form when needsOwnerSetup is true, checks mismatch, and registers owner', async () => {
      const router = await bootAdmin({
        authMe: { ok: true, authenticated: false, needsOwnerSetup: true, csrfToken: 'c1' },
        onRequest: (url, method) => {
          if (url.endsWith('/auth/register') && method === 'POST') {
            return jsonResponse({
              ok: true,
              csrfToken: 'c2',
              user: { id: 1, username: 'mason', email: 'm@example.com', role: 'owner', isAdmin: true }
            });
          }
        }
      });

      expect(document.getElementById('ownerSetupForm').style.display).toBe('flex');
      document.getElementById('setupEmail').value = 'm@example.com';
      document.getElementById('setupUsername').value = 'mason';
      document.getElementById('setupPassword').value = 'password123';
      document.getElementById('setupPasswordConfirm').value = 'different123';
      document.getElementById('ownerSetupForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushMicrotasks();
      expect(document.getElementById('authError').textContent).toContain('do not match');

      document.getElementById('setupPasswordConfirm').value = 'password123';
      document.getElementById('ownerSetupForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushMicrotasks(10);
      await flush(10);
      expect(document.getElementById('dashboardApp').style.display).toBe('block');
      expect(router.calls.some((c) => c.url.endsWith('/auth/register'))).toBe(true);
    });

    it('shows not-admin gate for authenticated standard user and handles sign out', async () => {
      await bootAdmin({
        authMe: {
          ok: true,
          authenticated: true,
          csrfToken: 'c1',
          user: { id: 9, username: 'regular', role: 'user', isAdmin: false }
        }
      });
      expect(document.getElementById('notAdminBox').style.display).toBe('block');
      expect(document.getElementById('notAdminUser').textContent).toBe('regular');
      document.getElementById('btnNotAdminLogout').click();
      await flushMicrotasks(8);
    });

    it('handles login -> 2FA verify -> recovery code toast -> dashboard', async () => {
      await bootAdmin({
        authMe: { ok: true, authenticated: false, needsOwnerSetup: false, csrfToken: 'c1' },
        onRequest: (url, method) => {
          if (url.endsWith('/auth/login') && method === 'POST') {
            return jsonResponse({ ok: true, requires2fa: true, challengeToken: 'chal-1' });
          }
          if (url.endsWith('/auth/2fa/verify') && method === 'POST') {
            return jsonResponse({
              ok: true,
              usedRecoveryCode: true,
              csrfToken: 'c3',
              user: { id: 1, username: 'owner1', email: 'o@example.com', role: 'owner', isAdmin: true }
            });
          }
        }
      });

      expect(document.getElementById('adminLoginForm').style.display).toBe('flex');
      document.getElementById('loginIdentifier').value = 'owner1';
      document.getElementById('loginPassword').value = 'secret123';
      document.getElementById('adminLoginForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushMicrotasks();
      await flush(10);

      expect(document.getElementById('admin2faVerifyForm').style.display).toBe('flex');
      document.getElementById('admin2faCodeInput').value = 'ABCD-EFGH';
      document.getElementById('admin2faVerifyForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushMicrotasks(12);
      await flush(10);

      expect(document.getElementById('dashboardApp').style.display).toBe('block');
      expect(document.getElementById('toastStack').textContent).toContain('recovery code');
    });

    it('handles 2FA setup flow, copy secret, confirm, recovery codes, download, and continue', async () => {
      await bootAdmin({
        authMe: {
          ok: true,
          authenticated: true,
          csrfToken: 'c1',
          user: { id: 1, username: 'owner1', email: 'o@example.com', role: 'owner', isAdmin: true, requires2faSetup: true }
        },
        onRequest: (url, method) => {
          if (url.endsWith('/auth/2fa/setup/start') && method === 'POST') {
            return jsonResponse({ ok: true, secret: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/Bingo:owner1?secret=JBSWY3DPEHPK3PXP' });
          }
          if (url.endsWith('/auth/2fa/setup/confirm') && method === 'POST') {
            return jsonResponse({
              ok: true,
              recoveryCodes: ['CODE-1111', 'CODE-2222'],
              user: { id: 1, username: 'owner1', email: 'o@example.com', role: 'owner', isAdmin: true, requires2faSetup: false }
            });
          }
        }
      });

      expect(document.getElementById('admin2faSetupCard').style.display).toBe('block');
      expect(document.getElementById('admin2faSecretText').textContent).toBe('JBSWY3DPEHPK3PXP');

      document.getElementById('btnAdmin2faCopySecret').click();
      await flushMicrotasks();
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith('JBSWY3DPEHPK3PXP');

      document.getElementById('admin2faSetupCode').value = '123456';
      document.getElementById('admin2faSetupForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushMicrotasks();

      expect(document.getElementById('admin2faRecoveryStep').style.display).toBe('block');
      expect(document.getElementById('admin2faRecoveryGrid').textContent).toContain('CODE-1111');

      document.getElementById('btnAdmin2faCopyCodes').click();
      document.getElementById('btnAdmin2faDownloadCodes').click();
      expect(URL.createObjectURL).toHaveBeenCalled();

      const contBtn = document.getElementById('btnAdmin2faContinue');
      expect(contBtn.disabled).toBe(true);
      const chk = document.getElementById('chkAdmin2faSaved');
      chk.checked = true;
      chk.dispatchEvent(new Event('change', { bubbles: true }));
      expect(contBtn.disabled).toBe(false);

      contBtn.click();
      await flushMicrotasks(12);
      await flush(10);
      expect(document.getElementById('dashboardApp').style.display).toBe('block');
    });

    it('handles login failure and back button from 2FA verify', async () => {
      await bootAdmin({
        authMe: { ok: true, authenticated: false, needsOwnerSetup: false, csrfToken: 'c1' },
        onRequest: (url, method) => {
          if (url.endsWith('/auth/login') && method === 'POST') {
            return jsonResponse({ ok: false, error: 'Bad credentials' }, 401);
          }
        }
      });

      document.getElementById('loginIdentifier').value = 'owner1';
      document.getElementById('loginPassword').value = 'wrong';
      document.getElementById('adminLoginForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushMicrotasks();
      expect(document.getElementById('authError').textContent).toContain('Bad credentials');

      document.getElementById('btnAdmin2faBack').click();
      expect(document.getElementById('adminLoginForm').style.display).toBe('flex');
    });

    it('shows login gate with error when /auth/me fails', async () => {
      await bootAdmin({
        authMe: { ok: false, error: 'Server offline' }
      });
      expect(document.getElementById('adminLoginForm').style.display).toBe('flex');
      expect(document.getElementById('authError').textContent).toContain('Server offline');
    });
  });

  describe('Users tab & dashboard metrics', () => {
    it('renders overview metrics and users table with search, filter, and pagination', async () => {
      const router = await bootAdmin({
        userPagination: { page: 1, pageSize: 10, total: 30, totalPages: 3 }
      });

      expect(document.getElementById('statUsers').textContent).toBe('15');
      expect(document.getElementById('statUsersSub').textContent).toBe('13 active · 2 suspended');
      expect(document.getElementById('statPro').textContent).toBe('5');
      expect(document.getElementById('statLiveNow').textContent).toBe('2');
      expect(document.getElementById('statTotalGames').textContent).toBe('42');
      expect(document.getElementById('usersPageSummary').textContent).toContain('Showing 1–3 of 30 users');
      expect(document.getElementById('usersPageIndicator').textContent).toBe('Page 1 of 3');

      const rows = document.querySelectorAll('#usersTableBody tr');
      expect(rows.length).toBe(3);

      // Filter chip
      document.querySelector('.chip[data-filter="admin"]').click();
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.includes('filter=admin'))).toBe(true);

      // Pagination next/prev & page size
      document.getElementById('btnUsersNextPage').click();
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.includes('page=2'))).toBe(true);

      document.getElementById('usersPageSizeSelect').value = '50';
      document.getElementById('usersPageSizeSelect').dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.includes('pageSize=50'))).toBe(true);

      // Refresh
      document.getElementById('btnRefreshUsers').click();
      await flushMicrotasks();

      // Search debounce
      document.getElementById('userSearchInput').value = 'alice';
      document.getElementById('userSearchInput').dispatchEvent(new Event('input', { bubbles: true }));
      await flush(280);
      expect(router.calls.some((c) => c.url.includes('q=alice'))).toBe(true);
    });

    it('supports user row plan toggle, seller toggle, send reset, and delete confirmations', async () => {
      const router = await bootAdmin();
      const aliceRow = document.querySelectorAll('#usersTableBody tr')[1];

      // Plan toggle
      const planToggle = aliceRow.querySelector('.plan-toggle');
      planToggle.checked = true;
      planToggle.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.endsWith('/admin/users/2') && c.method === 'PATCH')).toBe(true);

      // Seller toggle
      const sellerToggle = aliceRow.querySelector('.seller-toggle');
      sellerToggle.checked = true;
      sellerToggle.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.endsWith('/admin/users/2/seller') && c.method === 'POST')).toBe(true);

      // Send reset confirm
      aliceRow.querySelector('.btn-send-reset').click();
      expect(document.getElementById('confirmModal').style.display).toBe('flex');
      document.getElementById('btnConfirmOk').click();
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.endsWith('/admin/users/2/send-reset'))).toBe(true);

      // Delete user confirm
      aliceRow.querySelector('.btn-delete-user').click();
      expect(document.getElementById('confirmModal').style.display).toBe('flex');
      document.getElementById('btnConfirmOk').click();
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.endsWith('/admin/users/delete'))).toBe(true);
    });

    it('opens user detail view, handles role/status/plan/seller/reset/delete/force-end session, and library inspector', async () => {
      const router = await bootAdmin();
      // Open bobadmin (has active session, admin role, suspended status)
      const bobRow = document.querySelectorAll('#usersTableBody tr')[2];
      bobRow.querySelector('.btn-details').click();
      await flushMicrotasks(8);

      expect(document.getElementById('userDetailView').style.display).toBe('block');
      expect(document.getElementById('detailUsername').textContent).toBe('bobadmin');
      expect(document.getElementById('detailActiveSessionCard').style.display).toBe('block');
      expect(document.getElementById('detailSessionCode').textContent).toBe('BOB9');

      // Plan toggle
      document.getElementById('detailPlanToggle').checked = false;
      document.getElementById('detailPlanToggle').dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();

      // Seller toggle
      document.getElementById('detailSellerToggle').checked = false;
      document.getElementById('detailSellerToggle').dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();

      // Role toggle confirm
      document.getElementById('btnDetailRoleToggle').click();
      document.getElementById('btnConfirmOk').click();
      await flushMicrotasks();

      // Suspend/Unsuspend toggle confirm
      document.getElementById('btnDetailSuspendToggle').click();
      document.getElementById('btnConfirmOk').click();
      await flushMicrotasks();

      // Send reset confirm
      document.getElementById('btnDetailResetPw').click();
      document.getElementById('btnConfirmOk').click();
      await flushMicrotasks();

      // End live session confirm
      document.getElementById('btnDetailEndSession').click();
      document.getElementById('btnConfirmOk').click();
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.endsWith('/admin/sessions/BOB9/end'))).toBe(true);

      // Library inspector: open read-only -> unlock editing -> save
      document.querySelector('#detailLibrariesBody .btn-inspect').click();
      await flushMicrotasks();
      expect(document.getElementById('libraryInspectorModal').style.display).toBe('flex');
      expect(document.getElementById('inspLibName').readOnly).toBe(true);

      document.getElementById('btnInspEnableEdit').click();
      document.getElementById('btnConfirmOk').click();
      await flushMicrotasks();
      expect(document.getElementById('inspLibName').readOnly).toBe(false);

      document.getElementById('inspLibName').value = 'Updated Lib';
      document.getElementById('btnInspSaveEdit').click();
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.endsWith('/admin/users/3/libraries/101') && c.method === 'PUT')).toBe(true);

      document.getElementById('btnInspCancelEdit').click();
      document.getElementById('btnInspClose').click();
      expect(document.getElementById('libraryInspectorModal').style.display).toBe('none');

      // Delete from detail view returns to list
      document.getElementById('btnDetailDeleteUser').click();
      document.getElementById('btnConfirmOk').click();
      await flushMicrotasks();
      expect(document.getElementById('usersListView').style.display).toBe('block');
    });

    it('renders empty state when no users returned', async () => {
      await bootAdmin({ users: [] });
      expect(document.getElementById('usersTableBody').textContent).toContain('No matching users.');
      expect(document.getElementById('usersPageSummary').textContent).toBe('Showing 0 users');
    });

    it('hides pro UI when proTiersEnabled is false', async () => {
      await bootAdmin({
        authMe: {
          ok: true,
          authenticated: true,
          csrfToken: 'c1',
          user: { id: 1, username: 'owner1', email: 'o@example.com', role: 'owner', isAdmin: true, proTiersEnabled: false }
        },
        settings: { proTiersEnabled: false }
      });
      expect(document.getElementById('statPro').closest('.stat-card').style.display).toBe('none');
    });
  });

  describe('Catalogs tab', () => {
    it('lists, filters, searches, selects, creates, edits, saves, and bulk-updates catalog packs', async () => {
      const router = await bootAdmin();
      document.querySelector('.tab[data-tab="catalogs"]').click();
      await flushMicrotasks();

      expect(document.querySelectorAll('#catPacksTableBody tr').length).toBe(3);
      expect(document.getElementById('catEditorShell').style.display).toBe('block');

      // Filter & search
      document.querySelector('.cat-filter-chip[data-cat-filter="draft"]').click();
      expect(document.querySelectorAll('#catPacksTableBody tr').length).toBe(1);
      document.querySelector('.cat-filter-chip[data-cat-filter="all"]').click();
      document.getElementById('catSearchInput').value = 'pro';
      document.getElementById('catSearchInput').dispatchEvent(new Event('input', { bubbles: true }));
      expect(document.querySelectorAll('#catPacksTableBody tr').length).toBe(1);
      document.getElementById('catSearchInput').value = '';
      document.getElementById('catSearchInput').dispatchEvent(new Event('input', { bubbles: true }));

      // Select all enables bulk buttons
      const selAll = document.getElementById('catSelectAll');
      selAll.checked = true;
      selAll.dispatchEvent(new Event('change', { bubbles: true }));
      expect(document.getElementById('btnCatBulkPublish').disabled).toBe(false);

      // Bulk publish & unpublish
      document.getElementById('btnCatBulkPublish').click();
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.endsWith('/admin/catalog/bulk-tier'))).toBe(true);

      document.getElementById('btnCatBulkUnpublish').click();
      await flushMicrotasks();

      // Bulk delete
      document.getElementById('btnCatBulkDelete').click();
      await flushMicrotasks();
      document.getElementById('btnConfirmOk').click();
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.endsWith('/admin/catalog/bulk-delete'))).toBe(true);

      // New pack
      document.getElementById('btnCatNewPack').click();
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.endsWith('/catalog/save'))).toBe(true);

      // Manual Save Pack button and Unsaved/Saved pill are removed
      expect(document.getElementById('catSaveStatus')).toBeNull();
      expect(document.getElementById('btnCatSavePack')).toBeNull();

      // Edit pack fields & call reveal -> auto-saves immediately on change/blur
      const savesBefore = router.calls.filter((c) => c.url.endsWith('/catalog/save')).length;
      document.getElementById('catPackName').value = 'Renamed Pack';
      document.getElementById('catPackName').dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
      expect(router.calls.filter((c) => c.url.endsWith('/catalog/save')).length).toBe(savesBefore + 1);

      document.getElementById('catShowCallColumn').checked = false;
      document.getElementById('catCallRevealSection').dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
      expect(document.getElementById('catWaitShowCallColumn').disabled).toBe(true);
      const lastSave = router.calls.filter((c) => c.url.endsWith('/catalog/save')).pop();
      expect(JSON.parse(lastSave.init.body).name).toBe('Renamed Pack');
      expect(JSON.parse(lastSave.init.body).defaultCallReveal.showColumn).toBe(false);
    });

    it('handles catalog items: add, inline edit, search, delete, clear, CSV import/export, template, and image upload', async () => {
      const router = await bootAdmin();
      document.querySelector('.tab[data-tab="catalogs"]').click();
      await flushMicrotasks();

      // Invalid imageRef rejected
      document.getElementById('catItemNum').value = '3';
      document.getElementById('catItemLabel').value = 'Charlie';
      document.getElementById('catItemImg').value = 'http://insecure.example.com/a.png';
      document.getElementById('catAddItemForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      expect(document.getElementById('toastStack').textContent).toContain('https://');

      // Valid item added -> auto-saves immediately
      const savesBeforeAdd = router.calls.filter((c) => c.url.endsWith('/catalog/save')).length;
      document.getElementById('catItemImg').value = 'https://example.com/charlie.png';
      document.getElementById('catAddItemForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushMicrotasks();
      expect(document.querySelectorAll('#catItemsBody tr').length).toBe(3);
      expect(router.calls.filter((c) => c.url.endsWith('/catalog/save')).length).toBe(savesBeforeAdd + 1);
      expect(JSON.parse(router.calls.filter((c) => c.url.endsWith('/catalog/save')).pop().init.body).items.length).toBe(3);

      // Inline edit item fields -> auto-saves on change/blur
      const firstRow = document.querySelector('#catItemsBody tr');
      const numInp = firstRow.querySelector('.cat-row-num');
      numInp.value = '99';
      numInp.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
      const lblInp = firstRow.querySelector('.cat-row-label');
      lblInp.value = 'Alpha Edited';
      lblInp.dispatchEvent(new Event('input', { bubbles: true }));
      lblInp.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
      const colSel = firstRow.querySelector('.cat-row-col');
      colSel.value = '3';
      colSel.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
      const imgInp = firstRow.querySelector('.cat-row-img');
      imgInp.value = 'bad://url';
      imgInp.dispatchEvent(new Event('change', { bubbles: true }));
      const editedSave = JSON.parse(router.calls.filter((c) => c.url.endsWith('/catalog/save')).pop().init.body);
      expect(editedSave.items[0].number).toBe(99);
      expect(editedSave.items[0].label).toBe('Alpha Edited');
      expect(editedSave.items[0].column).toBe(3);

      // Upload single item image
      const addImgInput = document.getElementById('catAddImgFile');
      const mockFile = new File(['imgbytes'], 'alpha.png', { type: 'image/png' });
      Object.defineProperty(addImgInput, 'files', { configurable: true, value: [mockFile] });
      addImgInput.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.endsWith('/curated/upload'))).toBe(true);

      // Row image upload
      firstRow.querySelector('.btn-row-upload').click();
      const rowImgInput = document.getElementById('catRowImgFile');
      Object.defineProperty(rowImgInput, 'files', { configurable: true, value: [mockFile] });
      rowImgInput.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();

      // Batch image upload
      const batchInput = document.getElementById('catBatchImgInput');
      Object.defineProperty(batchInput, 'files', { configurable: true, value: [mockFile] });
      batchInput.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();

      // CSV import
      const csvFile = {
        text: async () => 'number,label,image_url,column\n10,"Delta","",4\n11,"Echo","https://example.com/e.png",5\n'
      };
      const csvInput = document.getElementById('catCsvInput');
      Object.defineProperty(csvInput, 'files', { configurable: true, value: [csvFile] });
      csvInput.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
      expect(document.getElementById('catItemsCount').textContent).toBe('5');

      // CSV export & template
      document.getElementById('btnCatExportCsv').click();
      document.getElementById('btnCatCsvTemplate').click();
      expect(URL.createObjectURL).toHaveBeenCalled();

      // Bulk data help modal
      document.getElementById('btnBulkDataHelp').click();
      expect(document.getElementById('bulkDataHelpModal').style.display).toBe('flex');
      document.getElementById('btnBulkHelpOk').click();
      expect(document.getElementById('bulkDataHelpModal').style.display).toBe('none');

      // Delete single item & clear all items
      document.querySelector('#catItemsBody .btn-del-item').click();
      expect(document.getElementById('catItemsCount').textContent).toBe('4');
      document.getElementById('btnCatClearItems').click();
      document.getElementById('btnConfirmOk').click();
      expect(document.getElementById('catItemsCount').textContent).toBe('0');
    });

    it('handles ZIP export (small & large dryRun confirm) and ZIP import (limit & 409 conflict)', async () => {
      const router = await bootAdmin({
        exportBytes: 150 * 1024 * 1024,
        onRequest: (url, method, init) => {
          if (url.endsWith('/admin/catalog/import-zip') && method === 'POST') {
            const mode = init.body instanceof FormData ? init.body.get('conflictMode') : 'ask';
            if (mode === 'ask') {
              return jsonResponse(
                {
                  ok: false,
                  needsConflictResolution: true,
                  conflicts: [{ name: 'Classic 75', slug: 'classic-75', existingName: 'Classic 75', uniqueUserCount: 4 }]
                },
                409
              );
            }
            return jsonResponse({ ok: true, imported: [{ id: 10, name: 'Classic 75' }], skipped: [] });
          }
        }
      });

      document.querySelector('.tab[data-tab="catalogs"]').click();
      await flushMicrotasks();

      // Select first pack & export (>100 MB shows confirm)
      const firstChk = document.querySelector('#catPacksTableBody .cat-row-chk');
      firstChk.checked = true;
      firstChk.dispatchEvent(new Event('click', { bubbles: true }));
      document.getElementById('btnCatExportZip').click();
      await flushMicrotasks();
      expect(document.getElementById('confirmModal').style.display).toBe('flex');
      document.getElementById('btnConfirmOk').click();
      await flushMicrotasks(8);
      expect(URL.createObjectURL).toHaveBeenCalled();

      // Import ZIP exceeding upload limit
      const zipInput = document.getElementById('catZipImportInput');
      Object.defineProperty(zipInput, 'files', {
        configurable: true,
        value: [{ size: 10 * 1024 * 1024, name: 'huge.zip' }]
      });
      zipInput.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
      expect(document.getElementById('toastStack').textContent).toContain('exceeds host PHP upload limit');

      // Import ZIP triggering 409 conflict -> resolve with Overwrite
      Object.defineProperty(zipInput, 'files', {
        configurable: true,
        value: [new File(['zip'], 'pack.zip', { type: 'application/zip' })]
      });
      zipInput.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
      expect(document.getElementById('zipConflictModal').style.display).toBe('flex');
      document.getElementById('btnConflictOverwrite').click();
      await flushMicrotasks();
      expect(router.calls.filter((c) => c.url.endsWith('/admin/catalog/import-zip')).length).toBe(2);
    });

    it('renders empty state when catalog has no packs', async () => {
      await bootAdmin({ packs: [] });
      document.querySelector('.tab[data-tab="catalogs"]').click();
      await flushMicrotasks();
      expect(document.getElementById('catEmptyState').style.display).toBe('block');
    });
  });

  describe('Settings tab', () => {
    it('loads and saves branding, logo, favicon, theme presets, and custom colors', async () => {
      const router = await bootAdmin();
      document.querySelector('.tab[data-tab="settings"]').click();
      await flushMicrotasks();

      expect(document.getElementById('setSiteName').value).toBe('Bingo Test');
      expect(document.getElementById('setMaxLibrariesPerUser').value).toBe('12');
      expect(document.getElementById('setMaxItemsPerLibrary').value).toBe('90');
      expect(document.getElementById('setMaxPlayersPerGame').value).toBe('250');
      expect(document.getElementById('topbarStripePill').textContent).toBe('sandbox');

      // Select preset & save branding
      document.querySelectorAll('.preset-btn')[1].click();
      const hexInp = document.querySelector('#colorPickersGrid input[type="text"]');
      hexInp.value = '#112233';
      hexInp.dispatchEvent(new Event('input', { bubbles: true }));

      document.getElementById('btnSaveBranding').click();
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.endsWith('/admin/settings') && c.method === 'PUT')).toBe(true);

      // Upload & clear logo
      const logoInput = document.getElementById('setLogoFileInput');
      Object.defineProperty(logoInput, 'files', { configurable: true, value: [new File(['l'], 'logo.png', { type: 'image/png' })] });
      logoInput.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
      document.getElementById('btnClearLogo').click();
      await flushMicrotasks();

      // Upload & clear favicon
      const favInput = document.getElementById('setFaviconFile');
      Object.defineProperty(favInput, 'files', { configurable: true, value: [new File(['f'], 'fav.png', { type: 'image/png' })] });
      favInput.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();
      document.getElementById('btnClearFavicon').click();
      await flushMicrotasks();
    });

    it('handles encryption key generation, email/SMTP, Stripe modes, platform defaults, site limits, and Cast settings', async () => {
      const router = await bootAdmin();
      document.querySelector('.tab[data-tab="settings"]').click();
      await flushMicrotasks();

      // Encryption key generation + copy
      document.getElementById('btnGenerateEncKey').click();
      await flushMicrotasks();
      expect(document.getElementById('encKeyOutputBox').style.display).toBe('block');
      document.getElementById('btnCopyEncKey').click();
      await flushMicrotasks();
      expect(navigator.clipboard.writeText).toHaveBeenCalled();

      // Email save & test email
      document.getElementById('setEmailHost').value = 'mail.new.com';
      document.getElementById('btnSaveEmail').click();
      await flushMicrotasks();
      window.prompt.mockReturnValueOnce('admin@test.com');
      document.getElementById('btnTestEmail').click();
      await flushMicrotasks();
      expect(router.calls.some((c) => c.url.endsWith('/admin/settings/test-email'))).toBe(true);

      // Password eye toggle
      const eyeBtn = document.querySelector('.btn-eye[data-target="setEmailPassword"]');
      eyeBtn.click();
      expect(document.getElementById('setEmailPassword').type).toBe('text');
      eyeBtn.click();
      expect(document.getElementById('setEmailPassword').type).toBe('password');

      // Stripe mode switch (test -> live) & save
      document.getElementById('setStripeMode').value = 'live';
      document.getElementById('setStripeMode').dispatchEvent(new Event('change', { bubbles: true }));
      expect(document.getElementById('setStripePubKey').value).toBe('pk_live_456');
      document.getElementById('btnSaveStripe').click();
      await flushMicrotasks();

      // Platform defaults
      document.getElementById('setAllowSignups').checked = false;
      document.getElementById('btnSavePlatform').click();
      await flushMicrotasks();

      // Site limits
      document.getElementById('setMaxLibrariesPerUser').value = '20';
      document.getElementById('setMaxItemsPerLibrary').value = '150';
      document.getElementById('setMaxPlayersPerGame').value = '500';
      document.getElementById('btnSaveSiteLimits').click();
      await flushMicrotasks();
      const lastLimitPut = router.calls
        .filter((c) => c.url.endsWith('/admin/settings') && c.method === 'PUT')
        .pop();
      expect(JSON.parse(lastLimitPut.init.body)).toEqual({
        maxLibrariesPerUser: 20,
        maxItemsPerLibrary: 150,
        maxPlayersPerGame: 500
      });

      // Cast settings normalization & save
      document.getElementById('setCastAppId').value = 'ab-12!cd';
      document.getElementById('setCastAppId').dispatchEvent(new Event('change', { bubbles: true }));
      expect(document.getElementById('setCastAppId').value).toBe('AB12CD');
      document.getElementById('btnSaveCast').click();
      await flushMicrotasks();
    });

    it('renders disconnected and live stripe topbar pills', async () => {
      await bootAdmin({ settings: { stripeConfigured: false, stripeMode: 'test' } });
      expect(document.getElementById('topbarStripePill').textContent).toBe('not connected');

      await bootAdmin({ settings: { stripeConfigured: true, stripeMode: 'live' } });
      expect(document.getElementById('topbarStripePill').textContent).toBe('live');
    });

    it('hydrates and persists the catalog max image resolution dropdown', async () => {
      const router = await bootAdmin({ settings: { catalogMaxImageResolution: 720 } });
      const sel = document.getElementById('catMaxImageRes');
      expect(sel).toBeTruthy();
      expect(sel.value).toBe('720');

      sel.value = '1440';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();

      const putCall = router.calls
        .filter((c) => c.url.endsWith('/admin/settings') && c.method === 'PUT')
        .pop();
      expect(putCall).toBeTruthy();
      expect(JSON.parse(putCall.init.body)).toEqual({ catalogMaxImageResolution: 1440 });
    });

    it('shuffles catalog pack items into sequential numbers and auto columns', async () => {
      const router = await bootAdmin();
      document.querySelector('.tab[data-tab="catalogs"]').click();
      await flushMicrotasks();

      const allowShuffleChk = document.getElementById('catAllowShuffle');
      expect(allowShuffleChk).toBeTruthy();
      expect(allowShuffleChk.checked).toBe(false);

      const btnShuffle = document.getElementById('btnCatShuffleItems');
      expect(btnShuffle).toBeTruthy();
      expect(btnShuffle.disabled).toBe(false);

      const savesBeforeShuffle = router.calls.filter((c) => c.url.endsWith('/catalog/save')).length;
      btnShuffle.click();
      await flushMicrotasks();

      expect(router.calls.filter((c) => c.url.endsWith('/catalog/save')).length).toBe(savesBeforeShuffle + 1);
      const numInputs = Array.from(document.querySelectorAll('#catItemsBody .cat-row-num')).map((el) => Number(el.value));
      const colSelects = Array.from(document.querySelectorAll('#catItemsBody .cat-row-col')).map((el) => el.value);
      expect(numInputs).toEqual([1, 2]);
      expect(colSelects).toEqual(['', '']);

      allowShuffleChk.checked = true;
      allowShuffleChk.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks();

      const saveCall = router.calls
        .filter((c) => c.url.endsWith('/catalog/save') && c.method === 'POST')
        .pop();
      expect(saveCall).toBeTruthy();
      expect(JSON.parse(saveCall.init.body).allowShuffle).toBe(true);
    });
  });
});
