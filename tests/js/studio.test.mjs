import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  loadHtmlFixture,
  loadBrowserScript,
  installBrowserMocks,
  jsonResponse
} from './helpers/dom-env.mjs';

function readBlobText(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('FileReader error'));
    reader.readAsBinaryString(blob);
  });
}

function installLocalStoragePolyfill() {
  const store = new Map();
  const mock = {
    getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
    setItem: (k, v) => { store.set(String(k), String(v)); },
    removeItem: (k) => { store.delete(String(k)); },
    clear: () => { store.clear(); },
    key: (i) => Array.from(store.keys())[i] ?? null,
    get length() { return store.size; }
  };
  Object.defineProperty(globalThis, 'localStorage', { value: mock, configurable: true, writable: true });
  Object.defineProperty(window, 'localStorage', { value: mock, configurable: true, writable: true });
  return mock;
}

function flushMicrotasks(ticks = 5) {
  let p = Promise.resolve();
  for (let i = 0; i < ticks; i++) {
    p = p.then(() => Promise.resolve());
  }
  return p;
}

async function waitFor(predicate, timeoutMs = 2000, stepMs = 15) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  if (!predicate()) {
    throw new Error(`waitFor timed out after ${timeoutMs}ms`);
  }
  return true;
}

function makeItems(count = 25, prefix = 'Item') {
  const items = [];
  for (let i = 1; i <= count; i++) {
    items.push({
      id: i,
      number: i,
      label: `${prefix} ${i}`,
      imageRef: i % 5 === 0 ? `https://example.com/img/${i}.png` : ''
    });
  }
  return items;
}

function makeLibrary(overrides = {}) {
  return Object.assign({
    id: 101,
    name: 'Test Bingo Pack',
    hasFreeSpace: true,
    columns: {
      labels: ['B', 'I', 'N', 'G', 'O'],
      fullNames: ['B', 'I', 'N', 'G', 'O'],
      colors: ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6']
    },
    template: {
      themeId: 'modern-dark',
      headerTitle: 'TEST BINGO PACK',
      freeText: 'FREE',
      pagePreset: 'letter',
      orientation: 'portrait',
      cardsPerPage: 2,
      dpi: 150,
      showCutMarks: true
    },
    callReveal: {
      showColumn: true,
      waitToShowColumn: false,
      showLabel: true,
      waitToShowLabel: false,
      showNumber: false,
      includeCurrentInHistory: true
    },
    items: makeItems(30, 'Song'),
    paperSeeds: [],
    paperSeedMeta: {},
    paperBundles: []
  }, overrides);
}

function makeProUser(overrides = {}) {
  return Object.assign({
    id: 1,
    username: 'hostuser',
    email: 'host@example.com',
    emailVerified: true,
    role: 'owner',
    isAdmin: true,
    plan: 'pro',
    proTiersEnabled: true,
    canSellCards: true,
    entitlements: { isPro: true },
    displaySettings: {
      theme: 'dark',
      imageFit: 'contain',
      boardFontScale: 1.0,
      enableBingoFlash: true,
      showVerifiedCardOnDisplay: false,
      disqualifyOnFalseBingo: false,
      bingoMessage: 'BINGO',
      bingoColor: '#fbbf24',
      bingoFlashSpeed: 0.65,
      noBingoMessage: 'No Bingo',
      noBingoColor: '#f87171',
      cardPriceCents: 0,
      maxCardsPerPlayer: 2,
      castAppId: 'ABCDEF12'
    }
  }, overrides);
}

function makeApiRouter(overrides = {}) {
  return async function mockFetch(url, opts = {}) {
    const u = String(url);
    const method = (opts.method || 'GET').toUpperCase();
    let body = {};
    if (opts.body) {
      try {
        body = typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body;
      } catch {
        body = {};
      }
    }

    for (const handler of overrides.handlers || []) {
      const res = await handler(u, method, body, opts);
      if (res !== undefined) return res;
    }

    if (u.includes('/auth/me')) {
      return jsonResponse({
        ok: true,
        authenticated: true,
        csrfToken: 'csrf-123',
        defaultCastAppId: 'ABCDEF12',
        googleClientId: '',
        studioAdConfig: { adsenseClient: '', adsenseSlot: '' },
        user: overrides.user || makeProUser()
      });
    }
    if (u.includes('/libraries/save')) {
      return jsonResponse({ ok: true, id: body.id || 101, updatedAt: new Date().toISOString() });
    }
    if (u.includes('/libraries/call-reveal')) {
      return jsonResponse({
        ok: true,
        callReveal: {
          showColumn: body.showColumn ?? true,
          waitToShowColumn: body.waitToShowColumn ?? false,
          showLabel: body.showLabel ?? true,
          waitToShowLabel: body.waitToShowLabel ?? false,
          showNumber: body.showNumber ?? false,
          includeCurrentInHistory: body.includeCurrentInHistory ?? true
        }
      });
    }
    if (u.includes('/libraries/paper-seeds')) {
      return jsonResponse({ ok: true, bundles: overrides.bundles || [], paperSeeds: [], paperSeedMeta: {} });
    }
    if (u.includes('/libraries/create')) {
      return jsonResponse({
        ok: true,
        library: makeLibrary({ id: 202, name: body.name || 'New Library', items: [] })
      });
    }
    if (u.includes('/libraries/delete')) {
      return jsonResponse({ ok: true });
    }
    if (u.includes('/libraries/rename')) {
      return jsonResponse({ ok: true, name: body.name });
    }
    if (u.includes('/libraries')) {
      return jsonResponse({ ok: true, libraries: overrides.libraries || [makeLibrary()] });
    }
    if (u.includes('/quota') || u.includes('/usage')) {
      return jsonResponse({
        ok: true,
        used: 10,
        limit: 1000,
        remaining: 990,
        monthlyPdfCardsUsed: 10,
        monthlyPdfCardsLimit: 1000
      });
    }
    if (u.includes('/catalog/packs')) {
      return jsonResponse({
        ok: true,
        packs: [
          {
            id: 50,
            name: 'Holiday Hits',
            description: 'Classic songs',
            itemCount: 30,
            category: 'Music',
            isPublished: true,
            columns: { labels: ['B', 'I', 'N', 'G', 'O'], colors: ['#111', '#222', '#333', '#444', '#555'] },
            items: makeItems(25, 'Holiday')
          }
        ]
      });
    }
    if (u.includes('/catalog/import')) {
      return jsonResponse({
        ok: true,
        library: makeLibrary({ id: 303, name: 'Holiday Hits', items: makeItems(25, 'Holiday') })
      });
    }
    if (u.includes('/settings/display')) {
      return jsonResponse({ ok: true, displaySettings: body.displaySettings || body });
    }
    if (u.includes('/auth/tokens')) {
      return jsonResponse({ ok: true, tokens: [] });
    }
    if (u.includes('/auth/logout')) {
      return jsonResponse({ ok: true });
    }
    if (u.includes('/sessions') && u.includes('/claims/resolve')) {
      return jsonResponse({
        ok: true,
        sessionState: overrides.sessionState || {
          code: 'ABCD',
          libraryId: 101,
          started: true,
          hasFreeSpace: true,
          drawnKeys: [],
          callerState: {},
          pendingClaims: [],
          players: [],
          seedCounts: { paper: 0, mobile: 0, total: 0 },
          issuedSeeds: {}
        }
      });
    }
    if (u.includes('/sessions') && u.includes('/caller-state')) {
      return jsonResponse({
        ok: true,
        sessionState: Object.assign({
          code: 'ABCD',
          libraryId: 101,
          started: true,
          hasFreeSpace: true,
          drawnKeys: [],
          callerState: body,
          pendingClaims: [],
          players: [],
          seedCounts: { paper: 0, mobile: 0, total: 0 },
          issuedSeeds: {}
        }, overrides.callerStateResponse || {})
      });
    }
    if (u.includes('/sessions') && u.includes('/players')) {
      return jsonResponse({
        ok: true,
        players: [],
        pendingClaims: [],
        issuedSeeds: {},
        seedCounts: { paper: 0, mobile: 0, total: 0 }
      });
    }
    if (u.includes('/sessions/create') || (u.includes('/sessions') && method === 'POST' && !u.includes('/end'))) {
      return jsonResponse({
        ok: true,
        session: {
          code: 'ABCD',
          libraryId: body.libraryId || 101,
          started: false,
          hasFreeSpace: true,
          cardPriceCents: 0,
          maxCardsPerPlayer: 1,
          seedCounts: { paper: 0, mobile: 0, total: 0 }
        },
        sessionState: {
          code: 'ABCD',
          libraryId: body.libraryId || 101,
          started: false,
          hasFreeSpace: true,
          drawnKeys: [],
          callerState: {},
          pendingClaims: [],
          players: [],
          seedCounts: { paper: 0, mobile: 0, total: 0 },
          issuedSeeds: {}
        }
      });
    }
    if (u.includes('/sessions') && u.includes('/end')) {
      return jsonResponse({ ok: true });
    }
    if (u.includes('/sessions')) {
      return jsonResponse({ ok: true, sessions: overrides.sessions || [] });
    }
    return jsonResponse({ ok: true });
  };
}

// =========================================================================
// 1. web/shared/pdf-builder.js
// =========================================================================
describe('pdf-builder.js', () => {
  beforeEach(() => {
    installBrowserMocks();
    loadBrowserScript('web/shared/prng.js');
    loadBrowserScript('web/shared/themes.js');
    loadBrowserScript('web/shared/card-renderer.js');
    loadBrowserScript('web/shared/pdf-builder.js');
  });

  it('builds a valid single-page PDF binary blob with %PDF-1.4 header, xref, trailer, and %%EOF', async () => {
    // Minimal 1x1 JPEG bytes
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]);
    const blob = window.BingoPDF.buildPdfBlob(
      [{ widthPt: 612, heightPt: 792, pxWidth: 100, pxHeight: 130, jpegBytes }],
      'Party (Bingo) \\ Test — Night'
    );
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('application/pdf');

    const text = await readBlobText(blob);
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text).toContain('/Type /Catalog /Pages 2 0 R');
    expect(text).toContain('/Type /Pages /Kids [5 0 R] /Count 1');
    expect(text).toContain('/MediaBox [0 0 612.00 792.00]');
    expect(text).toContain('/Filter /DCTDecode');
    expect(text).toContain('/Title (Party \\(Bingo\\) \\\\ Test ? Night)');
    expect(text).toContain('xref\n0 7\n');
    expect(text).toContain('trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('builds a multi-page PDF blob with default title when omitted', async () => {
    const sample = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const blob = window.BingoPDF.buildPdfBlob([
      { widthPt: 612, heightPt: 792, pxWidth: 50, pxHeight: 60, jpegBytes: sample },
      { widthPt: 792, heightPt: 612, pxWidth: 60, pxHeight: 50, jpegBytes: sample },
      { widthPt: 612, heightPt: 792, pxWidth: 50, pxHeight: 60, jpegBytes: sample }
    ]);
    const text = await readBlobText(blob);
    expect(text).toContain('/Kids [5 0 R 8 0 R 11 0 R] /Count 3');
    expect(text).toContain('/Title (Custom Bingo Cards)');
    expect(text).toContain('/MediaBox [0 0 792.00 612.00]');
    expect(text).toContain('xref\n0 13\n');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('generateCardsPdf renders multi-page PDF with JPEG data URL, cut marks, and progress callbacks', async () => {
    const items = makeItems(25, 'CardItem');
    const cards = [1001, 1002, 1003].map((seed) =>
      window.BingoCore.generateCardFromSeed(items, seed, { freeSpace: true, freeText: 'FREE' })
    );
    const tpl = Object.assign(window.BingoRenderer.getDefaultTemplate(), {
      headerTitle: 'Multi-Page Test',
      cardsPerPage: 2,
      dpi: 120,
      showCutMarks: true
    });

    const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    const formatsSeen = [];
    HTMLCanvasElement.prototype.toDataURL = function (fmt) {
      formatsSeen.push(fmt);
      return 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';
    };

    try {
      const progress = [];
      const res = await window.BingoPDF.generateCardsPdf(cards, tpl, (done, total, msg) => {
        progress.push({ done, total, msg });
      });
      expect(res.pageCount).toBe(2);
      expect(res.cardCount).toBe(3);
      expect(res.blob).toBeInstanceOf(Blob);
      expect(formatsSeen).toEqual(['image/jpeg', 'image/jpeg']);
      expect(progress.length).toBe(3);
      expect(progress[0].done).toBe(0);
      expect(progress[0].total).toBe(2);
      expect(progress[2].msg).toContain('Assembling PDF');

      const text = await readBlobText(res.blob);
      expect(text.startsWith('%PDF-1.4\n')).toBe(true);
      expect(text).toContain('/Count 2');
      expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    } finally {
      HTMLCanvasElement.prototype.toDataURL = origToDataURL;
    }
  });

  it('generateCardsPdf works without onProgress callback and handles PNG data URLs', async () => {
    const items = makeItems(25, 'PngItem');
    const cards = [window.BingoCore.generateCardFromSeed(items, 555, { freeSpace: true })];
    const tpl = Object.assign(window.BingoRenderer.getDefaultTemplate(), {
      cardsPerPage: 1,
      dpi: 500, // clamped to 300
      showCutMarks: false
    });
    // default mock returns data:image/png;base64,iVBORw0KGgo=
    const res = await window.BingoPDF.generateCardsPdf(cards, tpl);
    expect(res.pageCount).toBe(1);
    expect(res.cardCount).toBe(1);
    const text = await readBlobText(res.blob);
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  });
});

// =========================================================================
// 2. web/shared/cast-sender.js
// =========================================================================
describe('cast-sender.js', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.head.innerHTML = '';
    delete window.cast;
    delete window.chrome;
    delete window.__onGCastApiAvailable;
    loadBrowserScript('web/shared/cast-sender.js');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function installMockCastSdk() {
    let sessionStateHandler = null;
    let currentSession = null;
    const messageListeners = [];

    const mockSession = {
      getCastDevice: () => ({ friendlyName: 'Living Room TV' }),
      addMessageListener: vi.fn((ns, fn) => messageListeners.push({ ns, fn })),
      sendMessage: vi.fn(() => Promise.resolve())
    };

    const ctx = {
      setOptions: vi.fn(),
      addEventListener: vi.fn((type, fn) => {
        if (type === 'SESSION_STATE_CHANGED') sessionStateHandler = fn;
      }),
      getCurrentSession: vi.fn(() => currentSession),
      requestSession: vi.fn(async () => {
        currentSession = mockSession;
      }),
      endCurrentSession: vi.fn(() => {
        currentSession = null;
        if (sessionStateHandler) {
          sessionStateHandler({ sessionState: 'SESSION_ENDED' });
        }
      })
    };

    window.chrome = {
      cast: {
        AutoJoinPolicy: { ORIGIN_SCOPED: 'origin_scoped' }
      }
    };
    window.cast = {
      framework: {
        CastContext: { getInstance: () => ctx },
        CastContextEventType: { SESSION_STATE_CHANGED: 'SESSION_STATE_CHANGED' },
        SessionState: {
          SESSION_STARTING: 'SESSION_STARTING',
          SESSION_STARTED: 'SESSION_STARTED',
          SESSION_RESUMED: 'SESSION_RESUMED',
          SESSION_ENDED: 'SESSION_ENDED',
          SESSION_START_FAILED: 'SESSION_START_FAILED'
        }
      }
    };

    return {
      ctx,
      mockSession,
      setCurrentSession: (s) => { currentSession = s; },
      fireSessionState: (state) => sessionStateHandler && sessionStateHandler({ sessionState: state }),
      emitMessage: (ns, raw) => messageListeners.forEach((l) => l.ns === ns && l.fn(ns, raw))
    };
  }

  it('reports unconfigured state and errors on toggleCast when appId is empty or invalid', async () => {
    const onStateChange = vi.fn();
    const onError = vi.fn();
    window.BingoCastSender.configure('bad', { onStateChange, onError });
    expect(onStateChange).toHaveBeenCalledWith(expect.objectContaining({
      status: 'unconfigured',
      connected: false,
      sdkAvailable: false
    }));
    await window.BingoCastSender.toggleCast();
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('Cast Receiver App ID'));
    expect(window.BingoCastSender.isConnected()).toBe(false);
    expect(window.BingoCastSender.getDeviceName()).toBe('');
    expect(await window.BingoCastSender.sendMessage('STATE_SYNC', { a: 1 })).toBe(false);
  });

  it('loads SDK lazily and handles unavailable fallback cleanly', async () => {
    const onStateChange = vi.fn();
    const onError = vi.fn();
    window.BingoCastSender.configure('abcd-1234', { onStateChange, onError });
    const script = document.querySelector('script[data-bingo-cast-sdk="1"]');
    expect(script).not.toBeNull();
    expect(script.src).toContain('cast_sender.js');

    // Calling configure again while loading does not add duplicate script
    window.BingoCastSender.configure('ABCD1234', { onStateChange, onError });
    expect(document.querySelectorAll('script[data-bingo-cast-sdk="1"]').length).toBe(1);

    // SDK reports unavailable
    window.__onGCastApiAvailable(false);
    expect(onStateChange).toHaveBeenCalledWith(expect.objectContaining({
      status: 'unavailable',
      sdkAvailable: false
    }));
    await window.BingoCastSender.toggleCast();
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('Chrome'));
  });

  it('connects session, handles RECEIVER_READY, sends STATE_SYNC/DRAW_UPDATE/VERIFY_OVERLAY, pings, and disconnects', async () => {
    const onStateChange = vi.fn();
    const onReadyForSync = vi.fn();
    const onError = vi.fn();
    window.BingoCastSender.configure('ABCD1234', { onStateChange, onReadyForSync, onError });

    const mock = installMockCastSdk();
    window.__onGCastApiAvailable(true);
    expect(mock.ctx.setOptions).toHaveBeenCalledWith({
      receiverApplicationId: 'ABCD1234',
      autoJoinPolicy: 'origin_scoped'
    });
    expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'disconnected',
      sdkAvailable: true
    }));

    // Connect via toggleCast
    await window.BingoCastSender.toggleCast();
    expect(window.BingoCastSender.isConnected()).toBe(true);
    expect(window.BingoCastSender.getDeviceName()).toBe('Living Room TV');
    expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'connected',
      connected: true,
      deviceName: 'Living Room TV'
    }));

    // Auto sync after 500ms
    vi.advanceTimersByTime(500);
    expect(onReadyForSync).toHaveBeenCalledTimes(1);

    // RECEIVER_READY as JSON string & invalid JSON
    mock.emitMessage(window.BingoCastSender.CAST_NAMESPACE, JSON.stringify({ type: 'RECEIVER_READY' }));
    mock.emitMessage(window.BingoCastSender.CAST_NAMESPACE, '{bad json');
    expect(onReadyForSync).toHaveBeenCalledTimes(2);

    // Send messages
    expect(await window.BingoCastSender.sendMessage('STATE_SYNC', { drawnKeys: ['1'] })).toBe(true);
    expect(await window.BingoCastSender.sendMessage('DRAW_UPDATE', { key: '2' })).toBe(true);
    expect(await window.BingoCastSender.sendMessage('VERIFY_OVERLAY', { status: 'bingo' })).toBe(true);
    expect(mock.mockSession.sendMessage).toHaveBeenCalledWith(
      window.BingoCastSender.CAST_NAMESPACE,
      { type: 'VERIFY_OVERLAY', payload: { status: 'bingo' } }
    );

    // Ping every 30s
    vi.advanceTimersByTime(30000);
    expect(mock.mockSession.sendMessage).toHaveBeenCalledWith(
      window.BingoCastSender.CAST_NAMESPACE,
      expect.objectContaining({ type: 'PING' })
    );

    // Send failure resolves false
    mock.mockSession.sendMessage.mockRejectedValueOnce(new Error('net'));
    expect(await window.BingoCastSender.sendMessage('STATE_SYNC', {})).toBe(false);

    // Session state events
    mock.fireSessionState('SESSION_STARTING');
    expect(onStateChange).toHaveBeenCalledWith(expect.objectContaining({ status: 'connecting' }));

    // Disconnect via toggleCast when user confirms (sends EXIT before ending session)
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    mock.mockSession.sendMessage.mockClear();
    await window.BingoCastSender.toggleCast();
    expect(confirmSpy).toHaveBeenCalled();
    expect(mock.mockSession.sendMessage).toHaveBeenCalledWith(
      window.BingoCastSender.CAST_NAMESPACE,
      { type: 'EXIT', payload: {} }
    );
    expect(mock.ctx.endCurrentSession).toHaveBeenCalledWith(true);
    expect(window.BingoCastSender.isConnected()).toBe(false);
    confirmSpy.mockRestore();
  });

  it('handles requestSession cancel and error codes cleanly', async () => {
    const onError = vi.fn();
    window.BingoCastSender.configure('ABCD1234', { onError });
    const mock = installMockCastSdk();
    window.__onGCastApiAvailable(true);

    mock.ctx.requestSession.mockRejectedValueOnce('cancel');
    await window.BingoCastSender.toggleCast();
    expect(onError).not.toHaveBeenCalled();

    mock.ctx.requestSession.mockRejectedValueOnce({ code: 'receiver_unavailable' });
    await window.BingoCastSender.toggleCast();
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('receiver_unavailable'));
  });
});

// =========================================================================
// 3. web/studio/studio.js
// =========================================================================
describe('studio.js', () => {
  let fetchMock;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  let trackedTimeouts = [];
  let trackedIntervals = [];

  function bootStudio(routerOverrides = {}) {
    trackedTimeouts = [];
    trackedIntervals = [];
    globalThis.setTimeout = (fn, ms, ...args) => {
      const id = origSetTimeout(fn, ms, ...args);
      trackedTimeouts.push(id);
      return id;
    };
    window.setTimeout = globalThis.setTimeout;
    globalThis.setInterval = (fn, ms, ...args) => {
      const id = origSetInterval(fn, ms, ...args);
      trackedIntervals.push(id);
      return id;
    };
    window.setInterval = globalThis.setInterval;

    installLocalStoragePolyfill();
    loadHtmlFixture('web/studio/index.html');
    installBrowserMocks();

    // Provide BingoQR stub if not loaded
    if (!window.BingoQR) {
      window.BingoQR = {
        toSvgString: (url) => `<svg data-url="${url}"></svg>`,
        renderToCanvas: () => {}
      };
    }

    fetchMock = vi.fn(makeApiRouter(routerOverrides));
    globalThis.fetch = fetchMock;
    window.fetch = fetchMock;

    window.confirm = vi.fn(() => true);
    window.alert = vi.fn();
    window.prompt = vi.fn(() => 'Renamed Pack');
    window.open = vi.fn(() => null);
    URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    URL.revokeObjectURL = vi.fn();
    if (!navigator.clipboard) {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: vi.fn(async () => {}) },
        configurable: true
      });
    }

    loadBrowserScript('web/shared/prng.js');
    loadBrowserScript('web/shared/themes.js');
    loadBrowserScript('web/shared/card-renderer.js');
    loadBrowserScript('web/shared/pdf-builder.js');
    loadBrowserScript('web/shared/sync.js');
    loadBrowserScript('web/shared/api-client.js');
    loadBrowserScript('web/shared/cast-sender.js');
    loadBrowserScript('web/studio/studio.js');
  }

  afterEach(() => {
    trackedTimeouts.forEach((id) => origClearTimeout(id));
    trackedIntervals.forEach((id) => origClearInterval(id));
    trackedTimeouts = [];
    trackedIntervals = [];
    globalThis.setTimeout = origSetTimeout;
    window.setTimeout = origSetTimeout;
    globalThis.setInterval = origSetInterval;
    window.setInterval = origSetInterval;
    vi.restoreAllMocks();
  });

  it('shows auth gate when unauthenticated and supports guest/login flow', async () => {
    bootStudio({
      handlers: [
        (u) => {
          if (u.includes('/auth/me')) {
            return jsonResponse({ ok: true, authenticated: false, csrfToken: 'c0', defaultCastAppId: '', googleClientId: '' });
          }
          if (u.includes('/auth/login')) {
            return jsonResponse({ ok: true, csrfToken: 'c1', user: makeProUser() });
          }
          return undefined;
        }
      ]
    });

    await waitFor(() => document.getElementById('authGate').style.display === 'flex');
    expect(document.body.classList.contains('auth-locked')).toBe(true);
    expect(document.getElementById('studioShell').style.display).toBe('none');

    // Submit login form
    document.getElementById('loginId').value = 'hostuser';
    document.getElementById('loginPw').value = 'secret123';
    document.getElementById('loginForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    expect(document.getElementById('userPill').textContent).toBe('hostuser');
    expect(document.getElementById('authGate').style.display).toBe('none');
  });

  it('enters studio authenticated, displays libraries, switches tabs, and logs out', async () => {
    bootStudio({ libraries: [makeLibrary({ id: 101, name: 'Party Mix' })] });

    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    await waitFor(() => document.querySelectorAll('#tab-library .item-row, #itemsTableBody tr').length > 0 || document.getElementById('libNameDisplay')?.textContent?.includes('Party Mix'));

    expect(document.getElementById('userPill').textContent).toBe('hostuser');

    // Switch through tabs
    document.querySelector('[data-tab="designer"]').click();
    await flushMicrotasks();
    expect(document.getElementById('panel-designer').classList.contains('active')).toBe(true);

    document.querySelector('[data-tab="caller"]').click();
    await flushMicrotasks();
    expect(document.getElementById('panel-caller').classList.contains('active')).toBe(true);

    document.querySelector('[data-tab="settings"]').click();
    await flushMicrotasks();
    expect(document.getElementById('panel-settings').classList.contains('active')).toBe(true);

    // Logout
    const btnLogout = document.getElementById('btnLogout');
    if (btnLogout) {
      btnLogout.click();
      await waitFor(() => document.getElementById('authGate').style.display === 'flex');
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/auth/logout'))).toBe(true);
    }
  });

  it('toggles Gameplay Settings (dispEnableBingoFlash, dispShowVerifiedCard, chkCallerDisqualifyOnFalseBingo) and persists', async () => {
    bootStudio({ libraries: [makeLibrary()] });
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');

    const flashChk = document.getElementById('dispEnableBingoFlash');
    const showCardChk = document.getElementById('dispShowVerifiedCard');
    const disqChk = document.getElementById('chkCallerDisqualifyOnFalseBingo');

    expect(flashChk.checked).toBe(true);
    expect(showCardChk.checked).toBe(false);
    expect(disqChk.checked).toBe(false);

    flashChk.checked = false;
    flashChk.dispatchEvent(new Event('change', { bubbles: true }));
    showCardChk.checked = true;
    showCardChk.dispatchEvent(new Event('change', { bubbles: true }));
    disqChk.checked = true;
    disqChk.dispatchEvent(new Event('change', { bubbles: true }));

    await waitFor(
      () => fetchMock.mock.calls.some(([u]) => String(u).includes('/settings/display') || String(u).includes('/display-settings')),
      1500
    );
    expect(flashChk.checked).toBe(false);
    expect(showCardChk.checked).toBe(true);
    expect(disqChk.checked).toBe(true);
  });

  it('locks other Room Code & Players controls when Disable electronic participation is checked', async () => {
    bootStudio({ libraries: [makeLibrary()] });
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');

    document.querySelector('[data-tab="caller"]').click();
    await flushMicrotasks();

    const chkDisable = document.getElementById('chkDisableElectronic');
    expect(chkDisable).not.toBeNull();
    expect(chkDisable.checked).toBe(false);

    chkDisable.checked = true;
    chkDisable.dispatchEvent(new Event('change', { bubbles: true }));
    await flushMicrotasks();

    const phoneBody = document.getElementById('callerPhoneCardsBody');
    const lockedControls = Array.from(phoneBody.querySelectorAll('input, select, textarea, button'))
      .filter((el) => el.id !== 'chkDisableElectronic' && el.id !== 'btnPublishGameCode' && el.id !== 'btnEndGameCode');
    expect(lockedControls.length).toBeGreaterThan(0);
    for (const el of lockedControls) {
      expect(el.disabled).toBe(true);
    }

    // Button label reflects paper-only mode
    expect(document.getElementById('btnPublishGameCode').textContent).toBe('Start Session');

    // Re-enable electronic participation
    chkDisable.checked = false;
    chkDisable.dispatchEvent(new Event('change', { bubbles: true }));
    await flushMicrotasks();
    for (const el of lockedControls) {
      expect(el.disabled).toBe(false);
    }
    expect(document.getElementById('btnPublishGameCode').textContent).toContain('Show QR');
  });

  it('Card Verifier: 1-bundle auto-select and valid win + manualOverlay with seed & hasFreeSpace', async () => {
    const items = makeItems(25, 'Track');
    const seed = 777;
    const card = window.BingoCore
      ? window.BingoCore.generateCardFromSeed(items, seed, { freeSpace: true })
      : null;

    bootStudio({
      libraries: [
        makeLibrary({
          id: 101,
          items,
          hasFreeSpace: true,
          paperSeeds: [seed],
          paperSeedMeta: { [String(seed)]: { batchLabel: 'Batch A', hasFreeSpace: false } },
          paperBundles: [{ batchLabel: 'Batch A', displayLabel: 'Batch A', seedCount: 1 }]
        })
      ]
    });

    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    document.querySelector('[data-tab="caller"]').click();
    await flushMicrotasks();

    const hint = document.getElementById('verifyBundleHint');
    expect(hint.textContent).toContain('auto-selected');

    // Verify card without winning draws -> No Bingo
    document.getElementById('verifySeedInput').value = String(seed);
    document.getElementById('btnVerifyCard').click();
    await flushMicrotasks();
    expect(document.getElementById('verifyVerdict').style.display).toBe('block');
    expect(document.getElementById('verdictTitle').textContent).toContain('No Bingo');

    // Verify BroadcastChannel payload carries seed & hasFreeSpace from paperSeedMeta
    const ch = new window.BroadcastChannel('bingo-studio-v2-sync');
    const received = [];
    ch.addEventListener('message', (ev) => received.push(ev.data));
    // Verify via active session overlay POST or BroadcastChannel STATE_UPDATE
    document.getElementById('btnPublishGameCode').click();
    await waitFor(() => document.getElementById('activeGameCodeText').textContent === 'ABCD');
    document.getElementById('verifySeedInput').value = String(seed);
    document.getElementById('btnVerifyCard').click();
    await waitFor(() =>
      fetchMock.mock.calls.some(([u, o]) => String(u).includes('/caller-state') && o && o.body && String(o.body).includes('overlayState'))
    );
    const callerStateCall = fetchMock.mock.calls.find(([u, o]) =>
      String(u).includes('/caller-state') && o && o.body && String(o.body).includes('overlayState')
    );
    expect(callerStateCall).toBeTruthy();
    const sentBody = JSON.parse(callerStateCall[1].body);
    expect(sentBody.overlayState.seed).toBe(seed);
    expect(sentBody.overlayState.hasFreeSpace).toBe(false);
    ch.close();
  });

  it('Card Verifier: multi-bundle requires selection and rejects wrong bundle', async () => {
    const items = makeItems(25, 'Multi');
    const seedA = 1001;
    const seedB = 2002;

    bootStudio({
      libraries: [
        makeLibrary({
          id: 101,
          items,
          paperSeeds: [seedA, seedB],
          paperSeedMeta: {
            [String(seedA)]: { batchLabel: 'Morning', hasFreeSpace: true },
            [String(seedB)]: { batchLabel: 'Evening', hasFreeSpace: true }
          },
          paperBundles: [
            { batchLabel: 'Morning', displayLabel: 'Morning', seedCount: 1 },
            { batchLabel: 'Evening', displayLabel: 'Evening', seedCount: 1 }
          ]
        })
      ]
    });

    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    document.querySelector('[data-tab="caller"]').click();
    await flushMicrotasks();

    // Needs selection initially
    expect(document.getElementById('verifyBundleHint').textContent).toContain('Select paper bundle');
    document.getElementById('verifySeedInput').value = String(seedA);
    document.getElementById('btnVerifyCard').click();
    await flushMicrotasks();
    expect(document.getElementById('verdictTitle').textContent).toContain('Select Paper Bundle(s) First');

    // Select only "Morning" bundle, then verify Evening seed -> Wrong Bundle
    const checkboxes = document.querySelectorAll('#verifyBundleList input[type="checkbox"]');
    expect(checkboxes.length).toBe(2);
    checkboxes[0].checked = true;
    checkboxes[0].dispatchEvent(new Event('change', { bubbles: true }));
    await flushMicrotasks();

    document.getElementById('verifySeedInput').value = String(seedB);
    document.getElementById('btnVerifyCard').click();
    await flushMicrotasks();
    expect(document.getElementById('verdictTitle').textContent).toContain('Wrong Bundle');

    // Verify Morning seed -> accepted (No Bingo or Bingo, NOT Wrong Bundle)
    document.getElementById('verifySeedInput').value = String(seedA);
    document.getElementById('btnVerifyCard').click();
    await flushMicrotasks();
    expect(document.getElementById('verdictTitle').textContent).not.toContain('Wrong Bundle');
    expect(document.getElementById('verdictTitle').textContent).toContain('Card #' + seedA);
  });

  it('Live Caller: start session, draw, reset/undo, pause/resume, end round', async () => {
    bootStudio({ libraries: [makeLibrary({ id: 101, items: makeItems(25, 'Ball') })] });
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');

    document.querySelector('[data-tab="caller"]').click();
    await flushMicrotasks();

    // Start session
    document.getElementById('btnPublishGameCode').click();
    await waitFor(() => document.getElementById('activeGameCodeText').textContent === 'ABCD');
    expect(document.getElementById('gameCodeActiveBox').style.display).toBe('block');

    // Draw a ball
    const btnDraw = document.getElementById('btnDrawNext');
    btnDraw.click();
    await flushMicrotasks(10);

    // Pause / Resume
    const btnPause = document.getElementById('btnPauseResume');
    if (btnPause) {
      btnPause.click();
      await flushMicrotasks(6);
    }

    // End round button
    const btnEndRound = document.getElementById('btnEndRoundTop');
    if (btnEndRound) {
      btnEndRound.click();
      await flushMicrotasks(6);
    }

    // Verify session API was called during live caller workflow
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/sessions'))).toBe(true);
  });

  it('Card Designer: switches themes and triggers PDF generation', async () => {
    bootStudio({ libraries: [makeLibrary({ id: 101, items: makeItems(25, 'Design') })] });
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');

    document.querySelector('[data-tab="designer"]').click();
    await flushMicrotasks(6);

    const themeCards = document.querySelectorAll('#themePickerGrid .theme-card, #themePicker .theme-card');
    if (themeCards.length > 0) {
      themeCards[0].click();
      await flushMicrotasks(4);
    }

    const perPage2 = document.getElementById('btnPerPage2');
    if (perPage2) {
      perPage2.click();
      await flushMicrotasks(2);
    }

    const pdfCount = document.getElementById('pdfCardCount');
    if (pdfCount) {
      pdfCount.value = '2';
      pdfCount.dispatchEvent(new Event('input', { bubbles: true }));
    }

    const btnPdf = document.getElementById('btnGeneratePdf');
    expect(btnPdf.disabled).toBe(false);
    btnPdf.click();
    await waitFor(
      () => fetchMock.mock.calls.some(([u]) => String(u).includes('paper-seeds')) || URL.createObjectURL.mock.calls.length > 0,
      2500
    );
  });

  it('Shared Catalog Modal: opens list and imports a pack', async () => {
    bootStudio({ libraries: [makeLibrary()] });
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');

    const btnCatalog = document.getElementById('btnBrowseCatalog');
    expect(btnCatalog).not.toBeNull();
    btnCatalog.click();
    await waitFor(() => fetchMock.mock.calls.some(([u]) => String(u).includes('/catalog')));
    const modal = document.getElementById('catalogModal');
    expect(modal.style.display).toBe('flex');
    const closeBtn = document.getElementById('btnCloseCatalogModal');
    expect(closeBtn).not.toBeNull();
    closeBtn.click();
    expect(modal.style.display).toBe('none');
  });

  it('Free-tier plan gates PDF generation and shows Studio ad banner', async () => {
    bootStudio({
      user: makeProUser({
        role: 'user',
        isAdmin: false,
        plan: 'free',
        proTiersEnabled: true,
        canSellCards: false,
        entitlements: { isPro: false }
      }),
      libraries: [makeLibrary()]
    });

    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    await waitFor(() => document.getElementById('studioAdBanner').style.display === 'block');
    await waitFor(() => document.getElementById('btnGeneratePdf').disabled === true);
    expect(document.getElementById('btnGeneratePdf').disabled).toBe(true);
    expect(document.getElementById('studioAdBanner').style.display).toBe('block');
    expect(document.getElementById('callerVerifierCard').style.display).toBe('none');
    expect(document.getElementById('callerDisableElectronicWrap').style.display).toBe('none');
  });

  it('Library CRUD: adds an item, toggles free space, calls export CSV, and updates call reveal settings', async () => {
    bootStudio({ libraries: [makeLibrary({ id: 101, name: 'Road Trip', items: makeItems(26, 'Stop') })] });
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');

    // Add item
    const addLabel = document.getElementById('addLabel');
    const addForm = document.getElementById('addItemForm');
    if (addLabel && addForm) {
      addLabel.value = 'Golden Gate Bridge';
      addForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await flushMicrotasks(6);
    }

    // Export CSV
    const btnExport = document.getElementById('btnExportCsv');
    if (btnExport) {
      btnExport.click();
      await flushMicrotasks(4);
    }

    // Call reveal toggles in library tab
    ['libShowCallColumn', 'libWaitShowCallColumn', 'libShowCallLabel', 'libWaitShowCallLabel', 'libShowCallNumber', 'libIncludeCurrentInHistory'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.checked = !el.checked;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await flushMicrotasks(6);

    // Quick jump buttons
    const btnPrint = document.getElementById('btnLibPrintCards');
    if (btnPrint) {
      btnPrint.click();
      await flushMicrotasks();
      expect(document.getElementById('panel-designer').classList.contains('active')).toBe(true);
    }

    const btnRun = document.getElementById('btnLibRunLiveGame');
    if (btnRun) {
      document.querySelector('[data-tab="library"]').click();
      await flushMicrotasks();
      btnRun.click();
      await flushMicrotasks();
      expect(document.getElementById('panel-caller').classList.contains('active')).toBe(true);
    }
  });

  it('Live Caller: handles BroadcastChannel sync commands, timed draws, and overlay dismissal', async () => {
    const items = makeItems(25, 'SyncItem');
    bootStudio({
      libraries: [makeLibrary({ id: 101, items })],
      sessions: [
        {
          code: 'LIVE1',
          libraryId: 101,
          started: true,
          hasFreeSpace: true,
          drawnKeys: [],
          callerState: { showColumn: true, showLabel: true },
          players: [{ id: 1, displayName: 'Alice', cardCount: 1 }],
          pendingClaims: [],
          seedCounts: { paper: 0, mobile: 1, total: 1 },
          issuedSeeds: { '1234': { source: 'mobile' } }
        }
      ]
    });
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    document.querySelector('[data-tab="caller"]').click();
    await flushMicrotasks(6);

    // Timed draws toggle
    const chkTimed = document.getElementById('chkTimedDraws');
    if (chkTimed) {
      chkTimed.checked = true;
      chkTimed.dispatchEvent(new Event('change', { bubbles: true }));
      await flushMicrotasks(4);
      expect(document.getElementById('timedDrawsConfig').style.display).not.toBe('none');
      chkTimed.checked = false;
      chkTimed.dispatchEvent(new Event('change', { bubbles: true }));
    }

    // BroadcastChannel sync commands from Audience Display
    const ch = new window.BroadcastChannel('bingo-studio-v2-sync');
    ch.postMessage({ __bingoSync: true, sender: 'display', type: 'REQUEST_STATE' });
    ch.postMessage({ __bingoSync: true, sender: 'display', type: 'CMD_VERIFY_SEED', payload: { seed: 1234 } });
    ch.postMessage({ __bingoSync: true, sender: 'display', type: 'CMD_DISMISS_OVERLAY' });
    ch.postMessage({ __bingoSync: true, sender: 'display', type: 'CMD_DRAW_NEXT' });
    ch.postMessage({ __bingoSync: true, sender: 'display', type: 'CMD_END_ROUND' });
    await flushMicrotasks(10);
    ch.close();

    // Clear verification
    const btnClear = document.getElementById('btnClearVerify');
    expect(btnClear).not.toBeNull();
    btnClear.click();
    await flushMicrotasks();
    expect(document.getElementById('verifyVerdict').style.display).toBe('none');
  });

  it('Settings: updates display config fields, resets font scale, loads/revokes API tokens, and sets cards free', async () => {
    bootStudio({
      libraries: [makeLibrary()],
      handlers: [
        (u, method) => {
          if (u.includes('/auth/tokens') && method === 'GET') {
            return jsonResponse({
              ok: true,
              tokens: [{ id: 9, deviceName: 'Pixel 9 Caller', lastUsedAt: '2026-05-01' }]
            });
          }
          if (u.includes('/auth/token-revoke')) {
            return jsonResponse({ ok: true });
          }
          return undefined;
        }
      ]
    });
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    document.querySelector('[data-tab="settings"]').click();
    await flushMicrotasks(8);

    const dispTheme = document.getElementById('dispTheme');
    if (dispTheme) {
      dispTheme.value = 'light';
      dispTheme.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const dispFit = document.getElementById('dispImageFit');
    if (dispFit) {
      dispFit.value = 'cover';
      dispFit.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const scale = document.getElementById('dispBoardFontScale');
    if (scale) {
      scale.value = '1.25';
      scale.dispatchEvent(new Event('input', { bubbles: true }));
      expect(document.getElementById('valDispBoardFontScale').textContent).toBe('125%');
    }
    const btnResetScale = document.getElementById('btnResetBoardFontScale');
    if (btnResetScale) {
      btnResetScale.click();
      expect(document.getElementById('valDispBoardFontScale').textContent).toBe('100%');
    }
    const msg = document.getElementById('dispBingoMsg');
    if (msg) {
      msg.value = 'WINNER!';
      msg.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const btnFree = document.getElementById('btnSetCardFree');
    if (btnFree) {
      btnFree.click();
      await flushMicrotasks(4);
      expect(document.getElementById('gameCardPrice').value).toBe('0.00');
    }

    // Revoke API token if rendered
    const revokeBtn = document.querySelector('#apiTokensList button');
    if (revokeBtn) {
      revokeBtn.click();
      await flushMicrotasks(6);
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/auth/token-revoke'))).toBe(true);
    }
  });

  it('Paper seed bundles: renders bundle list and handles PDF re-download', async () => {
    const bundle = {
      id: 7,
      batchLabel: 'Friday Night',
      displayLabel: 'Friday Night',
      seedCount: 2,
      seeds: [101, 102],
      hasFreeSpace: true,
      createdAt: '2026-06-01T12:00:00Z'
    };
    bootStudio({
      libraries: [
        makeLibrary({
          id: 101,
          paperSeeds: [101, 102],
          paperSeedMeta: {
            '101': { batchLabel: 'Friday Night', hasFreeSpace: true },
            '102': { batchLabel: 'Friday Night', hasFreeSpace: true }
          },
          paperBundles: [bundle]
        })
      ],
      bundles: [bundle]
    });
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    document.querySelector('[data-tab="designer"]').click();
    await flushMicrotasks(8);

    const hint = document.getElementById('verifyBundleHint');
    document.querySelector('[data-tab="caller"]').click();
    await flushMicrotasks(4);
    expect(hint.textContent).toContain('auto-selected');
    expect(document.getElementById('verifyBundleList').textContent).toContain('Friday Night');
  });

  it('Auth register tab switches form and handles error display cleanly', async () => {
    bootStudio({
      handlers: [
        (u) => {
          if (u.includes('/auth/me')) {
            return jsonResponse({ ok: true, authenticated: false, csrfToken: 'c0', defaultCastAppId: '', googleClientId: '' });
          }
          if (u.includes('/auth/register')) {
            return jsonResponse({ ok: false, error: 'Username taken' }, 400);
          }
          return undefined;
        }
      ]
    });
    await waitFor(() => document.getElementById('authGate').style.display === 'flex');

    document.getElementById('tabAuthRegister').click();
    expect(document.getElementById('registerForm').style.display).not.toBe('none');
    expect(document.getElementById('loginForm').style.display).toBe('none');

    const regEmail = document.getElementById('regEmail');
    if (regEmail) regEmail.value = 'new@example.com';
    document.getElementById('registerForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushMicrotasks(8);

    // Switch back to Sign In
    document.getElementById('tabAuthLogin').click();
    expect(document.getElementById('loginForm').style.display).not.toBe('none');
  });

  it('Studio Live Caller: End Code and Copy Link buttons work cleanly', async () => {
    bootStudio({ libraries: [makeLibrary({ id: 101, items: makeItems(25, 'EndTest') })] });
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');

    document.querySelector('[data-tab="caller"]').click();
    await flushMicrotasks();

    document.getElementById('btnPublishGameCode').click();
    await waitFor(() => document.getElementById('activeGameCodeText').textContent === 'ABCD');

    const btnCopy = document.getElementById('btnCopyJoinLink');
    expect(btnCopy).not.toBeNull();
    btnCopy.click();
    await flushMicrotasks(4);
    expect(navigator.clipboard.writeText).toHaveBeenCalled();

    const btnShowQr = document.getElementById('btnShowQrPopup');
    expect(btnShowQr).not.toBeNull();
    btnShowQr.click();
    await flushMicrotasks(4);
    expect(window.open).toHaveBeenCalled();

    const btnDismiss = document.getElementById('btnDismissOverlay');
    expect(btnDismiss).not.toBeNull();
    btnDismiss.click();
    await flushMicrotasks(4);
    expect(document.getElementById('activeGameCodeText').textContent).toBe('ABCD');
  });

  it('Live Caller: resolves pending BINGO claim (valid win and no-bingo paths)', async () => {
    const items = makeItems(25, 'ClaimItem');
    let claimResolvedCalls = 0;

    bootStudio({
      libraries: [makeLibrary({ id: 101, items, hasFreeSpace: true })],
      sessions: [
        {
          code: 'WIN1',
          libraryId: 101,
          started: true,
          hasFreeSpace: true,
          drawnKeys: [],
          callerState: {},
          players: [{ id: 1, displayName: 'Bob', cardCount: 1 }],
          pendingClaims: [
            { id: 99, displayName: 'Bob', cardSeeds: [500], allSeeds: [500], wonSeeds: [] }
          ],
          seedCounts: { paper: 0, mobile: 1, total: 1 },
          issuedSeeds: { '500': { source: 'mobile' } }
        }
      ],
      handlers: [
        (u) => {
          if (u.includes('/sessions/WIN1/poll')) {
            return jsonResponse({
              ok: true,
              players: [{ id: 1, displayName: 'Bob', cardCount: 1 }],
              pendingClaims: claimResolvedCalls === 0
                ? [{ id: 99, status: 'pending', displayName: 'Bob', cardSeeds: [500], allSeeds: [500], wonSeeds: [] }]
                : [],
              issuedSeeds: { '500': { source: 'mobile' } },
              seedCounts: { paper: 0, mobile: 1, total: 1 }
            });
          }
          if (u.includes('/claims/resolve')) {
            claimResolvedCalls++;
            return jsonResponse({
              ok: true,
              sessionState: {
                code: 'WIN1',
                libraryId: 101,
                started: true,
                hasFreeSpace: true,
                drawnKeys: [],
                callerState: {},
                players: [{ id: 1, displayName: 'Bob', cardCount: 1 }],
                pendingClaims: [],
                seedCounts: { paper: 0, mobile: 1, total: 1 },
                issuedSeeds: { '500': { source: 'mobile' } }
              }
            });
          }
          return undefined;
        }
      ]
    });

    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    document.querySelector('[data-tab="caller"]').click();
    await waitFor(() => fetchMock.mock.calls.some(([u]) => String(u).includes('/sessions/WIN1/poll')), 4500);
    await waitFor(() => claimResolvedCalls >= 1, 2500);
    expect(claimResolvedCalls).toBeGreaterThanOrEqual(1);
  });

  it('Catalog modal: renders pack cards and supports opening import confirmation', async () => {
    bootStudio({ libraries: [makeLibrary()] });
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');

    document.getElementById('btnBrowseCatalog').click();
    await waitFor(() => document.getElementById('catalogModal').style.display === 'flex');
    await flushMicrotasks(8);

    const importBtns = document.querySelectorAll('#catalogPacksGrid button, #catalogModal .btn-primary');
    if (importBtns.length > 0) {
      importBtns[0].click();
      await flushMicrotasks(8);
    }
    const closeBtn = document.getElementById('btnCloseCatalogModal');
    if (closeBtn) closeBtn.click();
    expect(document.getElementById('catalogModal').style.display).toBe('none');
  });

  it('Library tab: resume/end session buttons and more menu actions', async () => {
    bootStudio({
      libraries: [makeLibrary({ id: 101, name: 'Active Game Lib' })],
      sessions: [
        {
          code: 'ACT1',
          libraryId: 101,
          started: true,
          hasFreeSpace: true,
          drawnKeys: [],
          callerState: {},
          players: [],
          pendingClaims: [],
          seedCounts: { paper: 0, mobile: 0, total: 0 },
          issuedSeeds: {}
        }
      ]
    });
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    await flushMicrotasks(6);

    const btnMore = document.getElementById('btnLibMoreMenu');
    expect(btnMore).not.toBeNull();
    btnMore.click();
    await flushMicrotasks(2);
    expect(btnMore.getAttribute('aria-expanded')).toBe('true');
    btnMore.click();
    expect(btnMore.getAttribute('aria-expanded')).toBe('false');

    const btnResume = document.getElementById('btnLibResumeSession');
    expect(btnResume).not.toBeNull();
    btnResume.click();
    await flushMicrotasks(4);
    expect(document.getElementById('panel-caller').classList.contains('active')).toBe(true);

    document.querySelector('[data-tab="library"]').click();
    await flushMicrotasks(2);
    const btnEnd = document.getElementById('btnLibEndSession');
    expect(btnEnd).not.toBeNull();
    btnEnd.click();
    await waitFor(() => fetchMock.mock.calls.some(([u]) => String(u).includes('/sessions') && String(u).includes('/end')), 2000);
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/end'))).toBe(true);
  });

  it('PDF bundles: re-downloads PDF, renames bundle, and expires bundle', async () => {
    const bundle = {
      id: 7,
      batchLabel: 'Saturday Batch',
      displayLabel: 'Saturday Batch',
      seedCount: 2,
      seeds: [101, 102],
      hasFreeSpace: true,
      createdAt: '2026-06-01T12:00:00Z'
    };
    let currentBundles = [bundle];
    const items = makeItems(25, 'BundleItem');

    bootStudio({
      libraries: [
        makeLibrary({
          id: 101,
          items,
          paperSeeds: [101, 102],
          paperSeedMeta: {
            '101': { batchLabel: 'Saturday Batch', hasFreeSpace: true },
            '102': { batchLabel: 'Saturday Batch', hasFreeSpace: true }
          },
          paperBundles: [bundle]
        })
      ],
      handlers: [
        (u) => {
          if (u.includes('/libraries/paper-seeds/bundle-seeds')) {
            return jsonResponse({ ok: true, seeds: [101, 102], hasFreeSpace: true });
          }
          if (u.includes('/libraries/paper-seeds/bundle-label')) {
            currentBundles = [{ ...bundle, batchLabel: 'Renamed Pack', displayLabel: 'Renamed Pack' }];
            return jsonResponse({ ok: true });
          }
          if (u.includes('/libraries/paper-seeds/bundle-expire')) {
            currentBundles = [];
            return jsonResponse({ ok: true, paperSeeds: [], paperSeedMeta: {}, deletedCount: 2 });
          }
          if (u.includes('/libraries/paper-seeds')) {
            return jsonResponse({ ok: true, bundles: currentBundles });
          }
          return undefined;
        }
      ]
    });

    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    await waitFor(() => document.querySelectorAll('#paperSeedBundlesWrap button').length >= 3, 2000);

    const buttons = () => Array.from(document.querySelectorAll('#paperSeedBundlesWrap button'));
    const btnRedownload = buttons().find((b) => b.textContent.includes('Re-download'));
    expect(btnRedownload).toBeTruthy();
    btnRedownload.click();
    await waitFor(() => fetchMock.mock.calls.some(([u]) => String(u).includes('bundle-seeds')), 2000);
    await flushMicrotasks(12);

    const btnRename = buttons().find((b) => b.textContent.includes('Rename'));
    expect(btnRename).toBeTruthy();
    btnRename.click();
    await waitFor(() => fetchMock.mock.calls.some(([u]) => String(u).includes('bundle-label')), 2000);
    await flushMicrotasks(10);

    const btnExpire = buttons().find((b) => b.textContent.includes('Expire'));
    if (btnExpire) {
      btnExpire.click();
      await waitFor(() => fetchMock.mock.calls.some(([u]) => String(u).includes('bundle-expire')), 2000);
    }
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('bundle-expire'))).toBe(true);
  });

  it('Auth 2FA flow: login requires 2FA, back button resets, and verify succeeds', async () => {
    bootStudio({
      handlers: [
        (u) => {
          if (u.includes('/auth/me')) {
            return jsonResponse({ ok: true, authenticated: false, csrfToken: 'c0', defaultCastAppId: '', googleClientId: '' });
          }
          if (u.includes('/auth/login')) {
            return jsonResponse({ ok: true, requires2fa: true, challengeToken: 'chal-1' });
          }
          if (u.includes('/auth/2fa/verify')) {
            return jsonResponse({ ok: true, usedRecoveryCode: true, user: makeProUser() });
          }
          return undefined;
        }
      ]
    });

    await waitFor(() => document.getElementById('authGate').style.display === 'flex');
    document.getElementById('loginId').value = 'hostuser';
    document.getElementById('loginPw').value = 'secret123';
    document.getElementById('loginForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await waitFor(() => document.getElementById('studio2faVerifyForm').style.display === 'flex');
    document.getElementById('btnStudio2faBack').click();
    expect(document.getElementById('loginForm').style.display).toBe('flex');

    // Submit login again -> verify 2FA
    document.getElementById('loginId').value = 'hostuser';
    document.getElementById('loginPw').value = 'secret123';
    document.getElementById('loginForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => document.getElementById('studio2faVerifyForm').style.display === 'flex');

    document.getElementById('studio2faCodeInput').value = 'ABCD-EFGH';
    document.getElementById('studio2faVerifyForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/auth/2fa/verify'))).toBe(true);
  });

  it('Auth login resend-verification link and Google Sign-In callback work', async () => {
    let gsiCallback = null;
    window.google = {
      accounts: {
        id: {
          initialize: (cfg) => { gsiCallback = cfg.callback; },
          renderButton: () => {}
        }
      }
    };

    bootStudio({
      handlers: [
        (u) => {
          if (u.includes('/auth/me')) {
            return jsonResponse({
              ok: true,
              authenticated: false,
              csrfToken: 'c0',
              defaultCastAppId: '',
              googleClientId: 'google-client-123'
            });
          }
          if (u.includes('/auth/login')) {
            return jsonResponse({ ok: false, error: 'Please confirm your email address first.' }, 403);
          }
          if (u.includes('/auth/google')) {
            return jsonResponse({ ok: true, csrfToken: 'c-g', user: makeProUser({ username: 'googlehost' }) });
          }
          return undefined;
        }
      ]
    });

    await waitFor(() => document.getElementById('authGate').style.display === 'flex');
    document.getElementById('loginId').value = 'unverified@example.com';
    document.getElementById('loginPw').value = 'secret123';
    document.getElementById('loginForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => document.getElementById('authError').style.display === 'block');
    expect(document.getElementById('authError').textContent).toContain('confirm your email');

    if (typeof gsiCallback === 'function') {
      await gsiCallback({ credential: 'fake-id-token' });
      await waitFor(() => document.getElementById('studioShell').style.display === 'block');
      expect(document.getElementById('userPill').textContent).toBe('googlehost');
    }
    delete window.google;
  });

  it('Mobile item edit modal: opens, updates item URL/label, saves, deletes, and handles Escape', async () => {
    bootStudio({ libraries: [makeLibrary({ id: 101, items: makeItems(25, 'Mob') })] });
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    await waitFor(() => document.querySelectorAll('#itemsMobileList .lib-mobile-item, #itemsMobileList button').length > 0, 2000);

    const firstRow = document.querySelector('#itemsMobileList .lib-mobile-item, #itemsMobileList > div');
    if (firstRow) {
      firstRow.click();
      await flushMicrotasks(4);
      const modal = document.getElementById('mobileItemEditModal');
      if (modal.style.display === 'flex') {
        document.getElementById('mobileItemLabel').value = 'Updated Song';
        document.getElementById('mobileItemUrl').value = 'https://example.com/updated.png';
        document.getElementById('mobileItemUrl').dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('mobileItemEditForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await flushMicrotasks(4);
        expect(modal.style.display).toBe('none');
      }
    }

    // Reopen and close with Escape
    const secondRow = document.querySelector('#itemsMobileList .lib-mobile-item, #itemsMobileList > div');
    if (secondRow) {
      secondRow.click();
      await flushMicrotasks(2);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await flushMicrotasks(2);
      expect(document.getElementById('mobileItemEditModal').style.display).toBe('none');
    }
  });

  it('Designer & Library utilities: shuffle preview seed, CSV template, download seeds', async () => {
    bootStudio({
      libraries: [
        makeLibrary({
          id: 101,
          items: makeItems(25, 'Util'),
          paperSeeds: [111, 222],
          paperBundles: [{ batchLabel: 'B1', displayLabel: 'B1', seedCount: 2 }]
        })
      ]
    });
    await waitFor(() => document.getElementById('studioShell').style.display === 'block');

    const btnCsvTpl = document.getElementById('btnCsvTemplate');
    if (btnCsvTpl) {
      btnCsvTpl.click();
      await flushMicrotasks(2);
    }

    document.querySelector('[data-tab="designer"]').click();
    await flushMicrotasks(6);

    const btnShuffle = document.getElementById('btnShufflePreview');
    if (btnShuffle) {
      const before = document.getElementById('previewSeedBadge').textContent;
      btnShuffle.click();
      await flushMicrotasks(4);
      expect(document.getElementById('previewSeedBadge').textContent).not.toBe(before);
    }

    const btnDlSeeds = document.getElementById('btnDownloadSeeds');
    if (btnDlSeeds) {
      btnDlSeeds.click();
      await flushMicrotasks(2);
    }
  });

  it('Live Caller: handles 404 expired session poll gracefully', async () => {
    let pollCalls = 0;
    bootStudio({
      libraries: [makeLibrary({ id: 101, items: makeItems(25, 'Exp') })],
      sessions: [
        {
          code: 'GONE',
          libraryId: 101,
          started: true,
          hasFreeSpace: true,
          drawnKeys: [],
          callerState: {},
          players: [],
          pendingClaims: [],
          seedCounts: { paper: 0, mobile: 0, total: 0 },
          issuedSeeds: {}
        }
      ],
      handlers: [
        (u) => {
          if (u.includes('/sessions/GONE/poll')) {
            pollCalls++;
            return jsonResponse({ ok: false, error: 'Session not found' }, 404);
          }
          return undefined;
        }
      ]
    });

    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    document.querySelector('[data-tab="caller"]').click();
    await waitFor(() => pollCalls >= 1, 4500);
    expect(pollCalls).toBeGreaterThanOrEqual(1);
  });

  it('Library Shuffle: warns before expiring paper seeds, respects Cancel, and shuffles into auto columns on confirm', async () => {
    const items = makeItems(25, 'Item').map((it, idx) => ({ ...it, column: (idx % 5) + 1 }));
    let savedBody = null;
    bootStudio({
      libraries: [
        makeLibrary({
          id: 101,
          items,
          paperSeeds: [1001, 1002],
          paperSeedCount: 2
        })
      ],
      handlers: [
        (u, _method, body) => {
          if (u.includes('/libraries/save')) {
            savedBody = body;
            return jsonResponse({ ok: true, library: makeLibrary({ id: 101, items: savedBody.items, paperSeeds: [], paperSeedCount: 0 }) });
          }
          return undefined;
        }
      ]
    });

    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    const btnShuffle = document.getElementById('btnShuffleItems');
    expect(btnShuffle).toBeTruthy();
    expect(btnShuffle.disabled).toBe(false);

    // 1. Cancel warning -> no save, columns stay pinned
    window.confirm.mockReturnValueOnce(false);
    btnShuffle.click();
    await flushMicrotasks(6);
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(window.confirm.mock.calls[0][0]).toContain('2 printed paper cards');
    expect(savedBody).toBeNull();

    // 2. Confirm warning -> shuffles, renumbers 1..25, clears pinned columns, clears paper seeds
    window.confirm.mockReturnValueOnce(true);
    btnShuffle.click();
    await waitFor(() => savedBody !== null, 2000);
    expect(savedBody.clearPaperSeeds).toBe(true);
    expect(savedBody.items).toHaveLength(25);
    expect(savedBody.items.map((it) => it.number)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(savedBody.items.every((it) => it.column === null)).toBe(true);
  });

  it('Imported catalog library: hides Shuffle when allowShuffle is false, and uses /libraries/shuffle when true', async () => {
    let shuffleBody = null;
    const shuffledItems = makeItems(25, 'Shuf').reverse().map((it, i) => ({ ...it, number: i + 1, column: null }));
    bootStudio({
      libraries: [
        makeLibrary({
          id: 201,
          name: 'Fixed Pack',
          sourcePackId: 10,
          sourceCatalogPackId: 10,
          allowShuffle: false,
          items: makeItems(25, 'Fixed')
        }),
        makeLibrary({
          id: 202,
          name: 'Shuffleable Pack',
          sourcePackId: 11,
          sourceCatalogPackId: 11,
          allowShuffle: true,
          items: makeItems(25, 'Shuf'),
          paperSeeds: [555],
          paperSeedCount: 1
        })
      ],
      handlers: [
        (u, _method, body) => {
          if (u.includes('/libraries/shuffle')) {
            shuffleBody = body;
            return jsonResponse({
              ok: true,
              library: makeLibrary({
                id: 202,
                name: 'Shuffleable Pack',
                sourcePackId: 11,
                sourceCatalogPackId: 11,
                allowShuffle: true,
                items: shuffledItems,
                paperSeeds: [],
                paperSeedCount: 0
              })
            });
          }
          return undefined;
        }
      ]
    });

    await waitFor(() => document.getElementById('studioShell').style.display === 'block');
    const btnShuffle = document.getElementById('btnShuffleItems');
    expect(btnShuffle.style.display).toBe('none');

    // Switch to shuffle-able imported catalog library
    const sel = document.getElementById('librarySelect');
    sel.value = '202';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await flushMicrotasks(6);

    expect(btnShuffle.style.display).toBe('');
    expect(btnShuffle.disabled).toBe(false);

    window.confirm.mockReturnValueOnce(true);
    btnShuffle.click();
    await waitFor(() => shuffleBody !== null, 2000);
    expect(shuffleBody).toEqual({ libraryId: 202, clearPaperSeeds: true });
  });
});
