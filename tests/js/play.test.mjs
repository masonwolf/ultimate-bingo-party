import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  loadHtmlFixture,
  loadBrowserScript,
  installBrowserMocks,
  jsonResponse
} from './helpers/dom-env.mjs';

const SAMPLE_ITEMS = Array.from({ length: 30 }, (_, i) => ({
  id: `item-${i + 1}`,
  number: i + 1,
  label: `Bingo Item ${i + 1}`,
  imageDataUrl: ''
}));

function makeGame(overrides = {}) {
  return {
    code: 'ABCD',
    gameTitle: 'Friday Fun Bingo',
    libraryName: 'Friday Library',
    roundNumber: 1,
    boardResetSeq: 0,
    started: false,
    drawnCount: 0,
    minDrawsForBingo: 4,
    hasFreeSpace: true,
    cardPriceCents: 0,
    maxCardsPerPlayer: 4,
    columns: {
      labels: ['B', 'I', 'N', 'G', 'O'],
      colors: ['#1e3a8a', '#2563eb', '#3b82f6', '#60a5fa', '#93c5fd']
    },
    template: {
      headerTitle: 'FRIDAY BINGO',
      showHeader: true,
      showColumnHeaders: true,
      freeSpace: true,
      freeText: 'FREE'
    },
    items: SAMPLE_ITEMS,
    ...overrides
  };
}

function makeInfo(overrides = {}) {
  return {
    code: 'ABCD',
    gameTitle: 'Friday Fun Bingo',
    libraryName: 'Friday Library',
    started: false,
    cardPriceCents: 0,
    maxCardsPerPlayer: 4,
    ...overrides
  };
}

function makeHeartbeat(overrides = {}) {
  return {
    d: 5,
    min: 4,
    r: 1,
    br: 0,
    p: 0,
    ps: false,
    re: false,
    ...overrides
  };
}

function flushPromises(ticks = 6) {
  let p = Promise.resolve();
  for (let i = 0; i < ticks; i++) {
    p = p.then(() => new Promise((r) => setTimeout(r, 0)));
  }
  return p;
}

async function flushAsync(ticks = 8) {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(1);
  }
}

function setUrl(urlStr) {
  const u = new URL(urlStr);
  window.history.replaceState({}, '', u.pathname + u.search + u.hash);
}

function createMemoryStorage() {
  const store = new Map();
  return {
    get length() { return store.size; },
    key(i) { return Array.from(store.keys())[i] ?? null; },
    getItem(k) { return store.has(String(k)) ? store.get(String(k)) : null; },
    setItem(k, v) { store.set(String(k), String(v)); },
    removeItem(k) { store.delete(String(k)); },
    clear() { store.clear(); }
  };
}

function setupEnvironment(url = 'http://localhost/play.html') {
  if (!globalThis.localStorage || typeof globalThis.localStorage.clear !== 'function') {
    const mem = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: mem });
    Object.defineProperty(window, 'localStorage', { configurable: true, writable: true, value: mem });
  }
  localStorage.clear();
  document.body.className = '';
  setUrl(url);
  loadHtmlFixture('web/play/play.html');
  const mocks = installBrowserMocks();

  // Make canvas context methods spyable
  const ctx = mocks.ctx2d;
  const ctxSpies = {
    fillRect: vi.spyOn(ctx, 'fillRect'),
    strokeRect: vi.spyOn(ctx, 'strokeRect'),
    fillText: vi.spyOn(ctx, 'fillText'),
    stroke: vi.spyOn(ctx, 'stroke'),
    drawImage: vi.spyOn(ctx, 'drawImage'),
    beginPath: vi.spyOn(ctx, 'beginPath'),
    moveTo: vi.spyOn(ctx, 'moveTo'),
    lineTo: vi.spyOn(ctx, 'lineTo'),
    arc: vi.spyOn(ctx, 'arc'),
    setLineDash: vi.fn(),
    fillStyles: [],
    strokeStyles: []
  };
  ctx.setLineDash = ctxSpies.setLineDash;

  let _fillStyle = '#000';
  Object.defineProperty(ctx, 'fillStyle', {
    configurable: true,
    get() { return _fillStyle; },
    set(v) { _fillStyle = v; ctxSpies.fillStyles.push(v); }
  });
  let _strokeStyle = '#000';
  Object.defineProperty(ctx, 'strokeStyle', {
    configurable: true,
    get() { return _strokeStyle; },
    set(v) { _strokeStyle = v; ctxSpies.strokeStyles.push(v); }
  });

  // Realistic bounding rects for viewport layout math
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 420,
    bottom: 700,
    width: 420,
    height: 700,
    toJSON: () => ({})
  }));

  window.requestAnimationFrame = (cb) => {
    cb(performance.now());
    return 1;
  };
  window.cancelAnimationFrame = () => {};
  window.confirm = vi.fn(() => true);

  loadBrowserScript('web/shared/prng.js');
  loadBrowserScript('web/shared/themes.js');
  loadBrowserScript('web/shared/card-renderer.js');

  return { ctx, ctxSpies, mocks };
}

function loadPlayScript() {
  loadBrowserScript('web/play/play.js');
}

function mockFetchRoutes(routes) {
  const fetchMock = vi.fn(async (rawUrl, init) => {
    const url = String(rawUrl);
    for (const [matcher, handler] of routes) {
      const matched = typeof matcher === 'string' ? url.includes(matcher) : matcher.test(url);
      if (matched) {
        return typeof handler === 'function' ? handler(url, init) : handler;
      }
    }
    return jsonResponse({ ok: false, error: `Unmocked URL: ${url}` }, 500);
  });
  globalThis.fetch = fetchMock;
  window.fetch = fetchMock;
  return fetchMock;
}

describe('card-renderer.js', () => {
  let env;

  beforeEach(() => {
    env = setupEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exposes PAGE_PRESETS and getDefaultTemplate', () => {
    const R = window.BingoRenderer;
    expect(R.PAGE_PRESETS.letter.wIn).toBe(8.5);
    expect(R.PAGE_PRESETS.a4.hIn).toBeCloseTo(297 / 25.4, 4);
    const tpl = R.getDefaultTemplate();
    expect(tpl.pagePreset).toBe('letter');
    expect(tpl.freeSpace).toBe(true);
    expect(tpl.columnLabels).toEqual(['B', 'I', 'N', 'G', 'O']);
  });

  it('computes page layouts for presets, custom sizes, orientations, and cardsPerPage', () => {
    const R = window.BingoRenderer;
    const base = R.getDefaultTemplate();

    const p1 = R.computePageLayout({ ...base, pagePreset: 'letter', orientation: 'portrait', cardsPerPage: 1 });
    expect(p1.cols).toBe(1);
    expect(p1.rows).toBe(1);
    expect(p1.slots).toHaveLength(1);

    const p2p = R.computePageLayout({ ...base, pagePreset: 'letter', orientation: 'portrait', cardsPerPage: 2 });
    expect(p2p.cols).toBe(1);
    expect(p2p.rows).toBe(2);

    const p2l = R.computePageLayout({ ...base, pagePreset: 'letter', orientation: 'landscape', cardsPerPage: 2 });
    expect(p2l.cols).toBe(2);
    expect(p2l.rows).toBe(1);
    expect(p2l.pageWIn).toBe(11);
    expect(p2l.pageHIn).toBe(8.5);

    const p4 = R.computePageLayout({ ...base, pagePreset: 'a4', orientation: 'landscape', cardsPerPage: 4 });
    expect(p4.cols).toBe(2);
    expect(p4.rows).toBe(2);
    expect(p4.slots).toHaveLength(4);

    const p6p = R.computePageLayout({ ...base, pagePreset: 'legal', orientation: 'portrait', cardsPerPage: 6 });
    expect(p6p.cols).toBe(2);
    expect(p6p.rows).toBe(3);

    const p6l = R.computePageLayout({ ...base, pagePreset: 'legal', orientation: 'landscape', cardsPerPage: 6 });
    expect(p6l.cols).toBe(3);
    expect(p6l.rows).toBe(2);

    const customMm = R.computePageLayout({
      ...base,
      pagePreset: 'custom',
      customUnit: 'mm',
      customWidth: 200,
      customHeight: 100,
      orientation: 'portrait',
      cardsPerPage: 1
    });
    expect(customMm.pageWIn).toBeLessThan(customMm.pageHIn);

    const customInClamped = R.computePageLayout({
      ...base,
      pagePreset: 'custom',
      customUnit: 'in',
      customWidth: 1,
      customHeight: 50,
      orientation: 'landscape',
      pageMarginIn: 5,
      cardGapIn: 5,
      cardsPerPage: 2
    });
    expect(customInClamped.pageWIn).toBe(36);
    expect(customInClamped.pageHIn).toBe(2);
  });

  it('resolves column labels from array, legacy string, and defaults', () => {
    const R = window.BingoRenderer;
    expect(R.getColumnLabels({ columnLabels: ['22', '', '24', '25', '26'] })).toEqual(['22', 'I', '24', '25', '26']);
    expect(R.getColumnLabels({ columnLetters: 'PARTY' })).toEqual(['P', 'A', 'R', 'T', 'Y']);
    expect(R.getColumnLabels({ columnLetters: '12345' })).toEqual(['B', 'I', 'N', 'G', 'O']);
    expect(R.getColumnLabels({})).toEqual(['B', 'I', 'N', 'G', 'O']);
  });

  it('computes gridRect, cellsRect, templateImageRect, and remove button center', () => {
    const R = window.BingoRenderer;
    const tpl = R.getDefaultTemplate();
    const grid = R.getGridRect(500, 700, tpl);
    expect(grid.x).toBeCloseTo(30, 1);
    expect(grid.w).toBeCloseTo(440, 1);

    const cellsWithHdr = R.getCellsRect(500, 700, { ...tpl, showColumnHeaders: true });
    const cellsNoHdr = R.getCellsRect(500, 700, { ...tpl, showColumnHeaders: false });
    expect(cellsWithHdr.y).toBeGreaterThan(grid.y);
    expect(cellsWithHdr.h).toBeLessThan(cellsNoHdr.h);
    expect(cellsNoHdr.y).toBe(grid.y);

    expect(R.getTemplateImageRect(400, 500, { fit: 'cover' })).toEqual({ x: 0, y: 0, w: 400, h: 500 });
    expect(R.getTemplateImageRect(400, 500, { fit: 'custom', xPct: 10, yPct: 20, wPct: 50, hPct: 40 }))
      .toEqual({ x: 40, y: 100, w: 200, h: 200 });

    const btn = R.getImageRemoveButtonCenter({ x: 395, y: 2, w: 10, h: 10 }, 400, 500);
    expect(btn.x).toBe(388);
    expect(btn.y).toBe(12);
    expect(btn.r).toBe(10);
  });

  it('normalizes legacy backgroundImageDataUrl into templateImages', () => {
    const R = window.BingoRenderer;
    const tpl = {
      backgroundImageDataUrl: 'data:image/png;base64,AAA=',
      backgroundImageName: 'Legacy BG',
      backgroundFit: 'custom',
      bgLayer: 'front',
      backgroundOpacity: 0.7,
      bgXPct: 5,
      bgYPct: 10,
      bgWPct: 50,
      bgHPct: 30
    };
    const imgs = R.normalizeTemplateImages(tpl);
    expect(imgs).toHaveLength(1);
    expect(imgs[0].name).toBe('Legacy BG');
    expect(imgs[0].layer).toBe('front');
    expect(tpl.backgroundImageDataUrl).toBe('');
    expect(R.normalizeTemplateImages(null)).toEqual([]);
  });

  it('renders a card with freeSpace on/off, themes, header/subtitle, and attribution options', async () => {
    const R = window.BingoRenderer;
    const tpl = {
      ...R.getDefaultTemplate(),
      cardBgColor: '#abc',
      headerTitle: 'Holiday Bingo Night',
      headerSubtitle: 'Round 1 Special',
      cellBgColor: '#123456',
      freeBgColor: '#fde047',
      freeTextColor: '#713f12',
      fontFamily: 'Georgia, serif',
      showCardBorder: true,
      cardBorderWidth: 3,
      showColumnHeaders: true
    };
    const cardFree = window.BingoCore.generateCardFromSeed(SAMPLE_ITEMS, 123456, { freeSpace: true, freeText: 'FREE' });
    await R.renderCard(env.ctx, cardFree, tpl, 0, 0, 400, 560, { hideAttribution: false });

    const texts = env.ctxSpies.fillText.mock.calls.map((c) => c[0]);
    expect(texts).toContain('FREE');
    expect(texts).toContain('Powered by Spotlight Bingo');
    expect(texts.some((t) => String(t).includes('Card #123456'))).toBe(true);

    env.ctxSpies.fillText.mockClear();
    const cardNoFree = window.BingoCore.generateCardFromSeed(SAMPLE_ITEMS, 654321, { freeSpace: false });
    await R.renderCard(env.ctx, cardNoFree, {
      ...tpl,
      freeSpace: false,
      showHeader: false,
      showColumnHeaders: false,
      gridBorderWidth: 0,
      showCardBorder: false,
      cellContentMode: 'number-label'
    }, 10, 10, 400, 560, { hideAttribution: true });

    const texts2 = env.ctxSpies.fillText.mock.calls.map((c) => c[0]);
    expect(texts2).not.toContain('FREE');
    expect(texts2).not.toContain('Powered by Spotlight Bingo');
    expect(texts2.some((t) => String(t).startsWith('#'))).toBe(true);
  });

  it('renders image-label cells, template images (behind/front, fit modes), and design guides', async () => {
    const R = window.BingoRenderer;
    const itemsWithImgs = SAMPLE_ITEMS.map((it, i) => ({
      ...it,
      label: i === 0 ? 'Supercalifragilisticexpialidocious Bingo Phrase' : it.label,
      imageDataUrl: i < 5 ? `data:image/png;base64,CELL${i}` : ''
    }));
    const card = window.BingoCore.generateCardFromSeed(itemsWithImgs, 777777, { freeSpace: true });
    const tpl = {
      ...R.getDefaultTemplate(),
      cellContentMode: 'image-label',
      templateImages: [
        { id: 'img-bg', dataUrl: 'data:image/png;base64,BG1', fit: 'cover', layer: 'behind', opacity: 0.8 },
        { id: 'img-stretch', dataUrl: 'data:image/png;base64,BG2', fit: 'stretch', layer: 'behind', opacity: 1 },
        { id: 'img-front', dataUrl: 'data:image/png;base64,FG1', fit: 'custom', layer: 'front', opacity: 0.9, xPct: 20, yPct: 20, wPct: 30, hPct: 20 },
        { id: 'img-contain', dataUrl: 'https://example.com/logo.png', fit: 'contain', layer: 'front', opacity: 0.5 }
      ]
    };

    await R.renderCard(env.ctx, card, tpl, 0, 0, 420, 580, {
      showDesignGuides: true,
      dragTarget: 'grid',
      selectedImageId: 'img-front'
    });
    expect(env.ctxSpies.drawImage).toHaveBeenCalled();
    expect(env.ctxSpies.setLineDash).toHaveBeenCalled();

    // Also cover dragTarget: 'image' with selected custom image resize handles
    env.ctxSpies.fillRect.mockClear();
    await R.renderCard(env.ctx, card, tpl, 0, 0, 420, 580, {
      showDesignGuides: true,
      dragTarget: 'image',
      selectedImageId: 'img-front'
    });
    expect(env.ctxSpies.arc).toHaveBeenCalled();
  });

  it('draws cut marks for multi-card sheets', () => {
    const R = window.BingoRenderer;
    const layout = R.computePageLayout({ ...R.getDefaultTemplate(), cardsPerPage: 4 });
    R.drawCutMarks(env.ctx, layout, 200);
    // 4 slots * 8 lines = 32 moveTo/lineTo calls
    expect(env.ctxSpies.moveTo).toHaveBeenCalledTimes(32);
    expect(env.ctxSpies.lineTo).toHaveBeenCalledTimes(32);
    expect(env.ctxSpies.stroke).toHaveBeenCalled();
  });
});

describe('play.js — join flow & validation', () => {
  let env;

  beforeEach(() => {
    vi.useFakeTimers();
    env = setupEnvironment();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('validates player name and game code before joining', async () => {
    mockFetchRoutes([]);
    loadPlayScript();
    await flushAsync();

    const nameInput = document.getElementById('playerNameInput');
    const codeInput = document.getElementById('joinCodeInput');
    const form = document.getElementById('joinForm');
    const err = document.getElementById('joinError');

    // Code sanitization
    codeInput.value = 'ab12cd';
    codeInput.dispatchEvent(new Event('input'));
    expect(codeInput.value).toBe('ABCD');

    // Missing name
    nameInput.value = '   ';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync();
    expect(nameInput.classList.contains('is-required')).toBe(true);
    expect(nameInput.getAttribute('aria-invalid')).toBe('true');
    expect(err.textContent).toMatch(/enter your name/i);

    // Typing name clears validation error
    nameInput.value = 'Alice';
    nameInput.dispatchEvent(new Event('input'));
    expect(nameInput.classList.contains('is-required')).toBe(false);
    expect(err.style.display).toBe('none');

    // Short code
    codeInput.value = 'AB';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync();
    expect(err.textContent).toMatch(/Game Code/i);
  });

  it('joins a free game and renders card with daubing & localStorage persistence', async () => {
    const game = makeGame({ code: 'FREE', drawnCount: 0, minDrawsForBingo: 4 });
    const fetchMock = mockFetchRoutes([
      ['/api/v1/play/info', jsonResponse({ ok: true, info: makeInfo({ code: 'FREE' }) })],
      ['/api/v1/play/issue-card', jsonResponse({
        ok: true,
        game,
        seed: 112233,
        seeds: [112233],
        playerToken: 'tok-1234567890abcdef',
        displayName: 'Alice',
        roundNumber: 1,
        boardResetSeq: 0,
        drawnCount: 0,
        minDrawsForBingo: 4,
        wonSeeds: []
      })],
      ['assets/live/FREE.json', jsonResponse(makeHeartbeat({ d: 0, min: 4 }))]
    ]);
    loadPlayScript();
    await flushAsync();

    document.getElementById('playerNameInput').value = 'Alice';
    document.getElementById('joinCodeInput').value = 'FREE';
    document.getElementById('joinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync(10);

    expect(document.getElementById('playView').style.display).toBe('grid');
    expect(document.getElementById('playCodePill').textContent).toBe('GAME FREE');
    expect(document.getElementById('playNamePill').textContent).toBe('Alice');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/play/issue-card'), expect.any(Object));

    const daubCells = document.querySelectorAll('.daub-cell');
    expect(daubCells).toHaveLength(25);
    // FREE center space (index 12) pre-marked
    expect(daubCells[12].classList.contains('marked')).toBe(true);
    expect(daubCells[0].classList.contains('marked')).toBe(false);

    // Click to daub cell 0, then un-daub
    daubCells[0].click();
    expect(daubCells[0].classList.contains('marked')).toBe(true);
    expect(daubCells[0].getAttribute('aria-pressed')).toBe('true');

    let saved = JSON.parse(localStorage.getItem('bingo-studio-v2-player:FREE'));
    expect(saved.cards[0].seed).toBe(112233);
    expect(saved.cards[0].marked).toContain(0);
    expect(saved.cards[0].marked).toContain(12);

    daubCells[0].click();
    expect(daubCells[0].classList.contains('marked')).toBe(false);
    saved = JSON.parse(localStorage.getItem('bingo-studio-v2-player:FREE'));
    expect(saved.cards[0].marked).not.toContain(0);
  });

  it('handles paid game join, buyView quantity controls, checkout responses, and back button', async () => {
    const info = makeInfo({ code: 'PAID', cardPriceCents: 250, maxCardsPerPlayer: 3 });
    mockFetchRoutes([
      ['/api/v1/play/info', jsonResponse({ ok: true, info })],
      ['/api/v1/play/checkout', async () => jsonResponse({ ok: false, stripeNotConfigured: true, error: 'Stripe not configured yet.' })]
    ]);
    loadPlayScript();
    await flushAsync();

    document.getElementById('playerNameInput').value = 'Bob';
    document.getElementById('joinCodeInput').value = 'PAID';
    document.getElementById('joinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync(8);

    expect(document.getElementById('buyView').style.display).toBe('flex');
    expect(document.getElementById('buyPricePill').textContent).toBe('$2.50 / card');
    expect(document.getElementById('buyTotalAmount').textContent).toBe('$2.50');
    expect(document.getElementById('btnQtyMinus').disabled).toBe(true);

    document.getElementById('btnQtyPlus').click();
    expect(document.getElementById('buyQtyValue').textContent).toBe('2');
    expect(document.getElementById('buyQtyUnit').textContent).toBe('cards');
    expect(document.getElementById('buyTotalAmount').textContent).toBe('$5.00');

    document.getElementById('btnQtyPlus').click();
    expect(document.getElementById('btnQtyPlus').disabled).toBe(true);
    document.getElementById('btnQtyMinus').click();
    expect(document.getElementById('buyQtyValue').textContent).toBe('2');

    document.getElementById('btnPayCheckout').click();
    await flushAsync(6);
    expect(document.getElementById('buyPaymentNotice').textContent).toMatch(/Stripe not configured/i);
    expect(document.getElementById('buyPaymentNotice').classList.contains('highlighted')).toBe(true);

    // Back returns to joinView
    document.getElementById('btnBuyBack').click();
    await flushAsync();
    expect(document.getElementById('joinView').style.display).toBe('flex');
  });

  it('handles game-already-started (info.started & 409), 403 playerLimitReached, and 404/410 ended', async () => {
    // 1) info.started === true
    mockFetchRoutes([
      ['/api/v1/play/info', jsonResponse({ ok: true, info: makeInfo({ code: 'STRT', started: true }) })]
    ]);
    loadPlayScript();
    await flushAsync();

    document.getElementById('playerNameInput').value = 'Cara';
    document.getElementById('joinCodeInput').value = 'STRT';
    document.getElementById('joinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync(8);

    expect(document.getElementById('joinStartedBox').style.display).toBe('flex');

    // 2) Retry hits issue-card 409 started via saved session
    localStorage.setItem('bingo-studio-v2-player:STRT', JSON.stringify({
      code: 'STRT',
      cards: [{ seed: 101010, marked: [12] }],
      viewMode: 'single',
      activeCardIdx: 0
    }));
    mockFetchRoutes([
      ['/api/v1/play/issue-card', jsonResponse({ ok: false, started: true, error: 'Game already started.' }, 409)]
    ]);
    document.getElementById('btnRetryJoin').click();
    await flushAsync(8);
    expect(document.getElementById('joinStartedText').textContent).toBe('Game already started.');

    // 3) 403 player limit reached
    localStorage.clear();
    mockFetchRoutes([
      ['/api/v1/play/info', jsonResponse({ ok: true, info: makeInfo({ code: 'FULL' }) })],
      ['/api/v1/play/issue-card', jsonResponse({ ok: false, playerLimitReached: true, error: 'Player limit reached for this game.' }, 403)]
    ]);
    document.getElementById('joinCodeInput').value = 'FULL';
    document.getElementById('joinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync(8);
    expect(document.getElementById('joinError').textContent).toBe('Player limit reached for this game.');

    // 4) 404/410 session ended
    mockFetchRoutes([
      ['/api/v1/play/info', jsonResponse({ ok: false, error: 'Game not found' }, 410)]
    ]);
    document.getElementById('joinCodeInput').value = 'GONE';
    document.getElementById('joinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync(8);
    expect(document.getElementById('sessionEndedView').style.display).toBe('flex');

    document.getElementById('btnJoinAnotherGame').click();
    await flushAsync();
    expect(document.getElementById('joinView').style.display).toBe('flex');
    expect(document.getElementById('joinCodeInput').value).toBe('');
  });

  it('handles paymentRequired fallback from issue-card', async () => {
    localStorage.setItem('bingo-studio-v2-player:PARE', JSON.stringify({
      code: 'PARE',
      cards: [{ seed: 222222, marked: [] }],
      viewMode: 'single',
      activeCardIdx: 0
    }));
    mockFetchRoutes([
      ['/api/v1/play/issue-card', jsonResponse({ ok: false, paymentRequired: true }, 402)],
      ['/api/v1/play/info', jsonResponse({ ok: true, info: makeInfo({ code: 'PARE', cardPriceCents: 300, maxCardsPerPlayer: 2 }) })]
    ]);
    loadPlayScript();
    await flushAsync();

    document.getElementById('playerNameInput').value = 'Dana';
    document.getElementById('joinCodeInput').value = 'PARE';
    document.getElementById('joinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync(8);

    expect(document.getElementById('buyView').style.display).toBe('flex');
    expect(document.getElementById('buyPricePill').textContent).toBe('$3.00 / card');
  });

  it('shows resume prompt for saved multi-card session and clears when heartbeat is 404', async () => {
    localStorage.setItem('bingo-studio-v2-last-code', 'RSMG');
    localStorage.setItem('bingo-studio-v2-player:RSMG', JSON.stringify({
      code: 'RSMG',
      cards: [{ seed: 111111, marked: [12] }, { seed: 222222, marked: [12] }],
      viewMode: 'stacked',
      activeCardIdx: 0
    }));
    mockFetchRoutes([
      ['/api/v1/play/info', jsonResponse({ ok: true, info: makeInfo({ code: 'RSMG' }) })],
      ['assets/live/RSMG.json', jsonResponse(makeHeartbeat({ d: 2 }))],
      ['/api/v1/play/issue-card', jsonResponse({
        ok: true,
        game: makeGame({ code: 'RSMG', drawnCount: 2 }),
        seeds: [111111, 222222],
        playerToken: 'tok-resume-1234567890',
        displayName: 'Eve',
        roundNumber: 1,
        boardResetSeq: 0,
        drawnCount: 2,
        minDrawsForBingo: 4
      })]
    ]);
    loadPlayScript();
    await flushAsync(10);

    expect(document.getElementById('resumeBox').style.display).toBe('block');
    expect(document.getElementById('btnResumeCard').textContent).toContain('Resume 2 Cards');

    document.getElementById('playerNameInput').value = 'Eve';
    document.getElementById('btnResumeCard').click();
    await flushAsync(10);
    expect(document.getElementById('playView').style.display).toBe('grid');
  });

  it('clears resume prompt and shows sessionEndedView if URL code heartbeat returns 404', async () => {
    env = setupEnvironment('http://localhost/play.html?code=OLDG');
    localStorage.setItem('bingo-studio-v2-last-code', 'OLDG');
    localStorage.setItem('bingo-studio-v2-player:OLDG', JSON.stringify({
      code: 'OLDG',
      cards: [{ seed: 333333, marked: [12] }],
      viewMode: 'single',
      activeCardIdx: 0
    }));
    mockFetchRoutes([
      ['/api/v1/play/info', jsonResponse({ ok: true, info: makeInfo({ code: 'OLDG' }) })],
      ['assets/live/OLDG.json', jsonResponse({}, 404)]
    ]);
    loadPlayScript();
    await flushAsync(10);

    expect(document.getElementById('sessionEndedView').style.display).toBe('flex');
    expect(localStorage.getItem('bingo-studio-v2-player:OLDG')).toBeNull();
  });
});

describe('play.js — multi-card navigation, heartbeat, claims & disqualification', () => {
  let env;

  beforeEach(() => {
    vi.useFakeTimers();
    env = setupEnvironment();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function joinTwoCardGame({ cardPriceCents = 0, drawnCount = 5, template = undefined } = {}) {
    const game = makeGame({
      code: 'MULT',
      cardPriceCents,
      drawnCount,
      minDrawsForBingo: 4,
      maxCardsPerPlayer: 4,
      template: template || { themeId: 'classic-hall' }
    });
    const fetchMock = mockFetchRoutes([
      ['/api/v1/play/info', jsonResponse({ ok: true, info: makeInfo({ code: 'MULT', cardPriceCents }) })],
      ['/api/v1/play/issue-card', jsonResponse({
        ok: true,
        game,
        seeds: [111111, 222222],
        playerToken: 'tok-multi-1234567890',
        displayName: 'Frank',
        roundNumber: 1,
        boardResetSeq: 0,
        drawnCount,
        minDrawsForBingo: 4,
        wonSeeds: []
      })],
      ['assets/live/MULT.json', jsonResponse(makeHeartbeat({ d: drawnCount, min: 4, p: cardPriceCents }))]
    ]);
    loadPlayScript();
    await flushAsync();

    document.getElementById('playerNameInput').value = 'Frank';
    document.getElementById('joinCodeInput').value = 'MULT';
    document.getElementById('joinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync(10);
    return fetchMock;
  }

  it('supports stacked vs single-card toggle, prev/next buttons, and arrow key navigation', async () => {
    await joinTwoCardGame();

    const bingoBtns = document.querySelectorAll('.btn-card-bingo-vertical');
    expect(bingoBtns).toHaveLength(2);
    expect(bingoBtns[0].dataset.seed).toBe('111111');
    expect(bingoBtns[1].dataset.seed).toBe('222222');
    expect(bingoBtns[0].textContent).toBe('BINGO');
    expect(document.getElementById('btnClaimBingo').style.display).toBe('none');
    expect(document.getElementById('cardPagerGroup').style.display).toBe('none');

    // Toggle to single-card mode
    document.getElementById('btnToggleMultiCardView').click();
    await flushAsync(6);
    expect(document.getElementById('cardPagerGroup').style.display).toBe('');
    expect(document.getElementById('cardPagerText').textContent).toBe('1 / 2');

    // Step next & prev
    document.getElementById('btnNextCard').click();
    await flushAsync(4);
    expect(document.getElementById('cardPagerText').textContent).toBe('2 / 2');
    document.getElementById('btnPrevCard').click();
    await flushAsync(4);
    expect(document.getElementById('cardPagerText').textContent).toBe('1 / 2');

    // Keyboard ArrowRight / ArrowLeft
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await flushAsync(4);
    expect(document.getElementById('cardPagerText').textContent).toBe('2 / 2');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    await flushAsync(4);
    expect(document.getElementById('cardPagerText').textContent).toBe('1 / 2');

    // Landscape rotate fallback button
    document.getElementById('btnLockLandscape').click();
    await flushAsync(4);
    expect(document.getElementById('btnLockLandscape').classList.contains('active')).toBe(true);

    // Toggle back to stacked
    document.getElementById('btnToggleMultiCardView').click();
    await flushAsync(6);
    expect(document.getElementById('cardPagerGroup').style.display).toBe('none');
  });

  it('handles heartbeat live updates: paused, round ended, board reset keep cards, and free new round', async () => {
    let hb = makeHeartbeat({ d: 2, min: 4, ps: false, re: false, r: 1, br: 0 });
    let issueCalls = 0;
    const game = makeGame({ code: 'LIVE', drawnCount: 2, minDrawsForBingo: 4 });

    mockFetchRoutes([
      ['/api/v1/play/info', jsonResponse({ ok: true, info: makeInfo({ code: 'LIVE' }) })],
      ['/api/v1/play/issue-card', () => {
        issueCalls += 1;
        return jsonResponse({
          ok: true,
          game: { ...game, roundNumber: issueCalls > 1 ? 2 : 1 },
          seeds: issueCalls > 1 ? [999999] : [111111],
          playerToken: 'tok-live-1234567890',
          displayName: 'Grace',
          roundNumber: issueCalls > 1 ? 2 : 1,
          boardResetSeq: 0,
          drawnCount: issueCalls > 1 ? 0 : 2,
          minDrawsForBingo: 4
        });
      }],
      ['assets/live/LIVE.json', () => jsonResponse(hb)]
    ]);
    loadPlayScript();
    await flushAsync();

    document.getElementById('playerNameInput').value = 'Grace';
    document.getElementById('joinCodeInput').value = 'LIVE';
    document.getElementById('joinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync(10);

    // Initially draw 2 < min 4 -> disabled
    expect(document.getElementById('btnClaimBingo').disabled).toBe(true);
    expect(document.querySelector('.btn-card-bingo-vertical').disabled).toBe(true);

    // Draw advances to 5 -> enabled
    hb = makeHeartbeat({ d: 5, min: 4 });
    await vi.advanceTimersByTimeAsync(2600);
    await flushAsync(4);
    expect(document.querySelector('.btn-card-bingo-vertical').disabled).toBe(false);

    // Paused
    hb = makeHeartbeat({ d: 5, min: 4, ps: true });
    await vi.advanceTimersByTimeAsync(2600);
    await flushAsync(4);
    expect(document.getElementById('btnClaimBingo').textContent).toBe('Game Paused');
    expect(document.querySelector('.btn-card-bingo-vertical').disabled).toBe(true);

    // Round ended
    hb = makeHeartbeat({ d: 5, min: 4, ps: false, re: true });
    await vi.advanceTimersByTimeAsync(2600);
    await flushAsync(4);
    expect(document.getElementById('btnClaimBingo').textContent).toBe('Round Ended');

    // Daub cell 0, then trigger board reset (br: 1) -> keeps card seed, clears daub 0, keeps FREE 12
    const cellsBefore = document.querySelectorAll('.daub-cell');
    cellsBefore[0].click();
    expect(cellsBefore[0].classList.contains('marked')).toBe(true);

    hb = makeHeartbeat({ d: 0, min: 4, ps: false, re: false, br: 1 });
    await vi.advanceTimersByTimeAsync(2600);
    await flushAsync(6);
    const cellsAfterReset = document.querySelectorAll('.daub-cell');
    expect(cellsAfterReset[0].classList.contains('marked')).toBe(false);
    expect(cellsAfterReset[12].classList.contains('marked')).toBe(true);
    expect(document.querySelector('.btn-card-bingo-vertical').dataset.seed).toBe('111111');
    expect(document.getElementById('playToast').textContent).toMatch(/Board reset/i);

    // New round (r: 2) on free game -> auto-deals fresh card seed 999999
    hb = makeHeartbeat({ d: 0, min: 4, r: 2, br: 1, p: 0 });
    await vi.advanceTimersByTimeAsync(2600);
    await flushAsync(10);
    expect(issueCalls).toBe(2);
    expect(document.querySelector('.btn-card-bingo-vertical').dataset.seed).toBe('999999');
  });

  it('shows newRoundView on paid game round change and supports Buy New Cards', async () => {
    let hb = makeHeartbeat({ d: 5, min: 4, r: 1, p: 200 });
    mockFetchRoutes([
      ['/api/v1/play/info', jsonResponse({ ok: true, info: makeInfo({ code: 'PDNR', cardPriceCents: 200, maxCardsPerPlayer: 2 }) })],
      ['/api/v1/play/issue-card', jsonResponse({
        ok: true,
        game: makeGame({ code: 'PDNR', cardPriceCents: 200, drawnCount: 5 }),
        seeds: [444444],
        playerToken: 'tok-pdnr-1234567890',
        displayName: 'Hank',
        roundNumber: 1,
        boardResetSeq: 0,
        drawnCount: 5,
        minDrawsForBingo: 4
      })],
      ['assets/live/PDNR.json', () => jsonResponse(hb)]
    ]);
    loadPlayScript();
    await flushAsync();

    // Pre-save session to enter paid game directly
    localStorage.setItem('bingo-studio-v2-player:PDNR', JSON.stringify({
      code: 'PDNR',
      cards: [{ seed: 444444, marked: [12] }],
      viewMode: 'single',
      activeCardIdx: 0
    }));
    document.getElementById('playerNameInput').value = 'Hank';
    document.getElementById('joinCodeInput').value = 'PDNR';
    document.getElementById('joinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync(10);

    hb = makeHeartbeat({ d: 0, min: 4, r: 2, p: 200 });
    await vi.advanceTimersByTimeAsync(2600);
    await flushAsync(8);

    expect(document.getElementById('newRoundView').style.display).toBe('flex');
    expect(document.getElementById('newRoundTitle').textContent).toContain('Round 2');

    document.getElementById('btnNewRoundBuy').click();
    await flushAsync(8);
    expect(document.getElementById('buyView').style.display).toBe('flex');
  });

  it('submits per-card BINGO claim, polls verifying -> bingo (single & multi-card), superseded', async () => {
    let claimStatusResp = { ok: true, claim: { status: 'verifying' } };
    let lastClaimBody = null;
    const game = makeGame({ code: 'CLMG', drawnCount: 6, minDrawsForBingo: 4 });

    mockFetchRoutes([
      ['/api/v1/play/info', jsonResponse({ ok: true, info: makeInfo({ code: 'CLMG' }) })],
      ['/api/v1/play/issue-card', jsonResponse({
        ok: true,
        game,
        seeds: [111111, 222222],
        playerToken: 'tok-clmg-1234567890',
        displayName: 'Ivy',
        roundNumber: 1,
        boardResetSeq: 0,
        drawnCount: 6,
        minDrawsForBingo: 4
      })],
      ['assets/live/CLMG.json', jsonResponse(makeHeartbeat({ d: 6, min: 4 }))],
      ['/api/v1/play/claim-bingo', (_url, init) => {
        lastClaimBody = JSON.parse(init.body);
        return jsonResponse({ ok: true, claim: { id: 77, drawnCountAtClaim: 6, queuePosition: 2 } });
      }],
      ['/api/v1/play/claim-status', () => jsonResponse(claimStatusResp)]
    ]);
    loadPlayScript();
    await flushAsync();

    document.getElementById('playerNameInput').value = 'Ivy';
    document.getElementById('joinCodeInput').value = 'CLMG';
    document.getElementById('joinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync(10);

    const btns = document.querySelectorAll('.btn-card-bingo-vertical');
    btns[0].click();
    await flushAsync(6);

    expect(lastClaimBody).toEqual({
      code: 'CLMG',
      playerToken: 'tok-clmg-1234567890',
      seed: 111111
    });
    expect(document.getElementById('claimStatusBanner').textContent).toMatch(/Verifying/i);

    // Multi-card bingo confirmed
    claimStatusResp = {
      ok: true,
      wonSeeds: [111111, 222222],
      claim: {
        status: 'bingo',
        winningSeed: 111111,
        winningCards: [{ seed: 111111 }, { seed: 222222 }],
        wonSeeds: [111111, 222222]
      }
    };
    await vi.advanceTimersByTimeAsync(1100);
    await flushAsync(6);

    expect(document.getElementById('claimStatusBanner').textContent).toMatch(/Confirmed on 2 cards/i);
    expect(document.getElementById('btnClaimBingo').textContent).toMatch(/All Cards Won/i);
    expect(btns[0].classList.contains('is-won')).toBe(true);
    expect(btns[0].disabled).toBe(true);
    expect(btns[1].classList.contains('is-won')).toBe(true);
    expect(btns[1].disabled).toBe(true);
  });

  it('handles no_bingo with per-card disqualifiedSeeds: draws red X & disables ONLY that card button', async () => {
    let claimStatusResp = null;
    let hbDraw = 6;
    const game = makeGame({ code: 'DQCD', drawnCount: 6, minDrawsForBingo: 4 });

    mockFetchRoutes([
      ['/api/v1/play/info', jsonResponse({ ok: true, info: makeInfo({ code: 'DQCD' }) })],
      ['/api/v1/play/issue-card', jsonResponse({
        ok: true,
        game,
        seeds: [111111, 222222],
        playerToken: 'tok-dqcd-1234567890',
        displayName: 'Jack',
        roundNumber: 1,
        boardResetSeq: 0,
        drawnCount: 6,
        minDrawsForBingo: 4
      })],
      ['assets/live/DQCD.json', () => jsonResponse(makeHeartbeat({ d: hbDraw, min: 4 }))],
      ['/api/v1/play/claim-bingo', () => jsonResponse({ ok: true, claim: { id: 88, drawnCountAtClaim: hbDraw, queuePosition: 1 } })],
      ['/api/v1/play/claim-status', () => jsonResponse(claimStatusResp)]
    ]);
    loadPlayScript();
    await flushAsync();

    document.getElementById('playerNameInput').value = 'Jack';
    document.getElementById('joinCodeInput').value = 'DQCD';
    document.getElementById('joinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync(10);

    // Clear spies right before DQ re-render
    env.ctxSpies.fillStyles.length = 0;
    env.ctxSpies.strokeStyles.length = 0;

    claimStatusResp = {
      ok: true,
      disqualified: true,
      disqualifiedSeed: 111111,
      disqualifiedSeeds: [111111],
      claim: { status: 'no_bingo', disqualified: true, disqualifiedSeed: 111111 }
    };

    const btnsBefore = document.querySelectorAll('.btn-card-bingo-vertical');
    btnsBefore[0].click();
    await flushAsync(8);

    // Red X overlay drawn on canvas for disqualified card
    expect(env.ctxSpies.fillStyles).toContain('rgba(127, 29, 29, 0.22)');
    expect(env.ctxSpies.strokeStyles).toContain('#dc2626');
    expect(document.getElementById('claimStatusBanner').textContent).toMatch(/False Bingo — Card #111111 disqualified/i);

    // Advance draw so non-disqualified card unlocks
    hbDraw = 7;
    await vi.advanceTimersByTimeAsync(2600);
    await flushAsync(6);

    const btnsAfter = document.querySelectorAll('.btn-card-bingo-vertical');
    expect(btnsAfter[0].classList.contains('is-disqualified')).toBe(true);
    expect(btnsAfter[0].disabled).toBe(true);
    expect(btnsAfter[1].classList.contains('is-disqualified')).toBe(false);
    expect(btnsAfter[1].disabled).toBe(false);
  });

  it('handles superseded claim-status and plain no_bingo', async () => {
    let claimStatusResp = { ok: true, claim: { status: 'superseded' } };
    let hbDraw = 6;
    const game = makeGame({ code: 'SUPD', drawnCount: 6, minDrawsForBingo: 4 });

    mockFetchRoutes([
      ['/api/v1/play/info', jsonResponse({ ok: true, info: makeInfo({ code: 'SUPD' }) })],
      ['/api/v1/play/issue-card', jsonResponse({
        ok: true,
        game,
        seeds: [555555],
        playerToken: 'tok-supd-1234567890',
        displayName: 'Kim',
        roundNumber: 1,
        boardResetSeq: 0,
        drawnCount: 6,
        minDrawsForBingo: 4
      })],
      ['assets/live/SUPD.json', () => jsonResponse(makeHeartbeat({ d: hbDraw, min: 4 }))],
      ['/api/v1/play/claim-bingo', () => jsonResponse({ ok: true, claim: { id: 91, drawnCountAtClaim: hbDraw } })],
      ['/api/v1/play/claim-status', () => jsonResponse(claimStatusResp)]
    ]);
    loadPlayScript();
    await flushAsync();

    document.getElementById('playerNameInput').value = 'Kim';
    document.getElementById('joinCodeInput').value = 'SUPD';
    document.getElementById('joinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync(10);

    document.querySelector('.btn-card-bingo-vertical').click();
    await flushAsync(8);
    expect(document.getElementById('claimStatusBanner').textContent).toMatch(/superseded/i);

    // Since superseded reset lastClaimedDraw = -1, can claim again on same draw
    claimStatusResp = { ok: true, claim: { status: 'no_bingo' } };
    document.querySelector('.btn-card-bingo-vertical').click();
    await flushAsync(8);
    expect(document.getElementById('claimStatusBanner').textContent).toMatch(/No Bingo/i);
  });

  it('sends leave/away/back beacons and handles explicit exit confirm/cancel', async () => {
    const sendBeacon = vi.fn(() => true);
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: sendBeacon });

    const fetchMock = await joinTwoCardGame({ cardPriceCents: 0, drawnCount: 3 });

    // Visibility hidden -> away beacon via sendBeacon
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(sendBeacon).toHaveBeenCalledWith(expect.stringContaining('/api/v1/play/leave'), expect.anything());

    // Visibility visible -> back
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    await flushAsync(4);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/v1/play/leave'), expect.objectContaining({ method: 'POST' }));

    // Cancel exit
    window.confirm = vi.fn(() => false);
    document.getElementById('btnLeaveGame').click();
    expect(document.getElementById('playView').style.display).toBe('grid');

    // Confirm exit
    window.confirm = vi.fn(() => true);
    document.getElementById('btnLeaveGame').click();
    await flushAsync(4);
    expect(document.getElementById('joinView').style.display).toBe('flex');
    expect(localStorage.getItem('bingo-studio-v2-player:MULT')).toBeNull();
  });

  it('supports embedded host WebView bridge hooks (__setHostPaused, __syncHostWonSeeds)', async () => {
    env = setupEnvironment('http://localhost/play.html?embedded=1&code=HOST&hostName=HostUser&hostSeeds=100001,100002#hostToken=host-token-9876543210');
    mockFetchRoutes([
      ['/api/v1/play/issue-card', jsonResponse({
        ok: true,
        game: makeGame({ code: 'HOST', drawnCount: 6, minDrawsForBingo: 4 }),
        seeds: [100001, 100002],
        playerToken: 'host-token-9876543210',
        displayName: 'HostUser',
        roundNumber: 1,
        boardResetSeq: 0,
        drawnCount: 6,
        minDrawsForBingo: 4
      })],
      ['assets/live/HOST.json', jsonResponse(makeHeartbeat({ d: 6, min: 4 }))]
    ]);
    loadPlayScript();
    await flushAsync(10);

    expect(document.body.classList.contains('embedded-host')).toBe(true);
    expect(window.location.hash).toBe('');
    expect(document.getElementById('playView').style.display).toBe('grid');
    expect(document.getElementById('btnLockLandscape').style.display).toBe('none');

    // Bridge: pause / resume
    window.__setHostPaused(true);
    expect(document.getElementById('btnClaimBingo').textContent).toBe('Game Paused');
    expect(document.querySelector('.btn-card-bingo-vertical').disabled).toBe(true);

    window.__setHostPaused(false);
    expect(document.querySelector('.btn-card-bingo-vertical').disabled).toBe(false);

    // Bridge: sync won seeds
    window.__syncHostWonSeeds([100001]);
    const btns = document.querySelectorAll('.btn-card-bingo-vertical');
    expect(btns[0].classList.contains('is-won')).toBe(true);
    expect(btns[0].disabled).toBe(true);
    expect(btns[1].classList.contains('is-won')).toBe(false);
    expect(btns[1].disabled).toBe(false);
  });

  it('polls order-status on checkoutSuccess redirect and opens paid cards', async () => {
    env = setupEnvironment('http://localhost/play.html?code=PAYS&checkoutSuccess=1&orderId=42');
    mockFetchRoutes([
      ['/api/v1/play/order-status', jsonResponse({ ok: true, status: 'paid', seeds: [888888] })],
      ['/api/v1/play/issue-card', jsonResponse({
        ok: true,
        game: makeGame({ code: 'PAYS', cardPriceCents: 500, drawnCount: 0 }),
        seeds: [888888],
        playerToken: 'tok-pays-1234567890',
        displayName: 'PaidPlayer',
        roundNumber: 1,
        boardResetSeq: 0,
        drawnCount: 0,
        minDrawsForBingo: 4
      })],
      ['assets/live/PAYS.json', jsonResponse(makeHeartbeat({ d: 0, min: 4, p: 500 }))]
    ]);
    loadPlayScript();
    await flushAsync(12);

    expect(document.getElementById('playView').style.display).toBe('grid');
    expect(document.querySelector('.btn-card-bingo-vertical').dataset.seed).toBe('888888');
  });

  it('covers buy-more returnToPlay, 3-card scrollable stack, claim error handling, pagehide, and native fullscreen lock', async () => {
    let claimResp = () => jsonResponse({ ok: false, error: 'Too early' }, 400);
    const reqFs = vi.fn(() => {
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: document.documentElement });
      return Promise.resolve();
    });
    const exitFs = vi.fn(() => {
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
      return Promise.resolve();
    });
    const oriLock = vi.fn(() => Promise.resolve());
    const oriUnlock = vi.fn();
    document.documentElement.requestFullscreen = reqFs;
    document.exitFullscreen = exitFs;
    Object.defineProperty(window, 'screen', {
      configurable: true,
      value: { orientation: { lock: oriLock, unlock: oriUnlock, addEventListener: vi.fn() } }
    });

    const game = makeGame({ code: 'EDGE', cardPriceCents: 150, maxCardsPerPlayer: 5, drawnCount: 6, minDrawsForBingo: 4, started: false });
    localStorage.setItem('bingo-studio-v2-player:EDGE', JSON.stringify({
      code: 'EDGE',
      cards: [{ seed: 111, marked: [12] }, { seed: 222, marked: [12] }, { seed: 333, marked: [12] }],
      viewMode: 'stacked',
      activeCardIdx: 0
    }));
    const sendBeacon = vi.fn(() => true);
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: sendBeacon });

    let hbEdge = makeHeartbeat({ d: 6, min: 4, p: 150 });
    mockFetchRoutes([
      ['/api/v1/play/issue-card', jsonResponse({
        ok: true,
        game,
        seeds: [111, 222, 333],
        playerToken: 'tok-edge-1234567890',
        displayName: 'Liam',
        roundNumber: 1,
        boardResetSeq: 0,
        drawnCount: 6,
        minDrawsForBingo: 4
      })],
      ['assets/live/EDGE.json', () => jsonResponse(hbEdge)],
      ['/api/v1/play/claim-bingo', () => claimResp()]
    ]);
    loadPlayScript();
    await flushAsync();

    document.getElementById('playerNameInput').value = 'Liam';
    document.getElementById('joinCodeInput').value = 'EDGE';
    document.getElementById('joinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync(10);

    // 3 cards stacked => scrollable
    expect(document.getElementById('cardViewport').classList.contains('allow-scroll')).toBe(true);
    expect(document.getElementById('btnBuyMoreCards').style.display).toBe('');

    // Buy More -> Back returns to playView
    document.getElementById('btnBuyMoreCards').click();
    await flushAsync(4);
    expect(document.getElementById('buyView').style.display).toBe('flex');
    expect(document.getElementById('buyExistingNote').style.display).toBe('block');
    document.getElementById('btnBuyBack').click();
    await flushAsync(4);
    expect(document.getElementById('playView').style.display).toBe('grid');

    // Toggle to single-card mode and test native fullscreen lock + fullscreenchange + resize/orientationchange
    document.getElementById('btnToggleMultiCardView').click();
    await flushAsync(6);
    document.getElementById('btnLockLandscape').click();
    await flushAsync(6);
    expect(reqFs).toHaveBeenCalled();
    document.dispatchEvent(new Event('fullscreenchange'));
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('orientationchange'));
    await vi.advanceTimersByTimeAsync(400);
    await flushAsync(4);

    // Claim error 400 resets lastClaimedDraw so we can retry
    document.querySelector('.btn-card-bingo-vertical').click();
    await flushAsync(6);
    expect(document.getElementById('claimStatusBanner').textContent).toBe('Too early');

    // Claim error with disqualified seed
    let edgeDraw = 6;
    claimResp = () => jsonResponse({ ok: false, disqualified: true, disqualifiedSeed: 111, error: 'Already disqualified' }, 403);
    document.querySelector('.btn-card-bingo-vertical').click();
    await flushAsync(6);
    expect(document.querySelector('.btn-card-bingo-vertical').classList.contains('is-disqualified')).toBe(true);

    // Network error on claim (advance draw to unlock next card)
    edgeDraw = 7;
    hbEdge = makeHeartbeat({ d: edgeDraw, min: 4, p: 150 });
    await vi.advanceTimersByTimeAsync(2600);
    await flushAsync(6);
    claimResp = () => Promise.reject(new Error('offline'));
    document.getElementById('btnNextCard').click();
    await flushAsync(4);
    document.querySelector('.btn-card-bingo-vertical').click();
    await flushAsync(6);
    expect(document.getElementById('claimStatusBanner').textContent).toMatch(/Network error/i);

    // pagehide on paid game does NOT send 'away' beacon for EDGE
    window.dispatchEvent(new Event('pagehide'));
    const edgeBeacons = await Promise.all(
      sendBeacon.mock.calls.map(async ([, blob]) => (blob && blob.text ? await blob.text() : ''))
    );
    expect(edgeBeacons.some((t) => t.includes('"code":"EDGE"'))).toBe(false);

    // New round exit button
    document.getElementById('btnNewRoundExit').click();
    await flushAsync(4);
    expect(document.getElementById('joinView').style.display).toBe('flex');
  });

  it('covers btnJoinAsDisplay, resume prompt 3+ cards, and checkout network/generic error', async () => {
    localStorage.setItem('bingo-studio-v2-last-code', 'THRE');
    localStorage.setItem('bingo-studio-v2-player:THRE', JSON.stringify({
      code: 'THRE',
      cards: [{ seed: 1, marked: [] }, { seed: 2, marked: [] }, { seed: 3, marked: [] }],
      viewMode: 'stacked',
      activeCardIdx: 0
    }));
    mockFetchRoutes([
      ['/api/v1/play/info', jsonResponse({ ok: true, info: makeInfo({ code: 'THRE', cardPriceCents: 100 }) })],
      ['assets/live/THRE.json', jsonResponse(makeHeartbeat({ d: 0 }))],
      ['/api/v1/play/checkout', () => Promise.reject(new Error('boom'))]
    ]);
    loadPlayScript();
    await flushAsync(8);
    expect(document.getElementById('btnResumeCard').textContent).toContain('Resume 3 Cards');

    // Clear saved session so joinForm opens buyView via /play/info
    localStorage.clear();
    document.getElementById('playerNameInput').value = 'Mia';
    document.getElementById('joinCodeInput').value = 'THRE';
    document.getElementById('joinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushAsync(8);
    expect(document.getElementById('buyView').style.display).toBe('flex');
    document.getElementById('btnPayCheckout').click();
    await flushAsync(6);
    expect(document.getElementById('buyPaymentNotice').textContent).toMatch(/Network error/i);
  });

  it('clears previous-round daubs when embedded host reloads after New Round (Keep Cards) + added card, while preserving mid-round daubs', async () => {
    env = setupEnvironment('http://localhost/play/?code=HOST&embedded=1&hostName=Host&hostSeeds=111111,222222#hostToken=host-tok-1234567890');
    // Seed Round 1 localStorage with daubs on seed 111111
    localStorage.setItem('bingo-studio-v2-player:HOST', JSON.stringify({
      code: 'HOST',
      cards: [{ seed: 111111, marked: [0, 1, 2, 12] }],
      viewMode: 'single',
      activeCardIdx: 0,
      roundNumber: 1,
      boardResetSeq: 0
    }));

    const game = makeGame({ code: 'HOST', roundNumber: 2, boardResetSeq: 1, drawnCount: 0 });
    mockFetchRoutes([
      ['/api/v1/play/issue-card', jsonResponse({
        ok: true,
        game,
        seeds: [111111, 222222],
        playerToken: 'host-tok-1234567890',
        displayName: 'Host',
        roundNumber: 2,
        boardResetSeq: 1,
        drawnCount: 0,
        minDrawsForBingo: 4
      })],
      ['assets/live/HOST.json', jsonResponse(makeHeartbeat({ d: 0, r: 2, br: 1 }))]
    ]);

    loadPlayScript();
    await flushAsync(12);

    // Round 1 daubs (0, 1, 2) must be cleared; only FREE space (12) remains on each card
    const storedAfterReset = JSON.parse(localStorage.getItem('bingo-studio-v2-player:HOST'));
    expect(storedAfterReset.roundNumber).toBe(2);
    expect(storedAfterReset.boardResetSeq).toBe(1);
    expect(storedAfterReset.cards).toEqual([
      { seed: 111111, marked: [12] },
      { seed: 222222, marked: [12] }
    ]);

    // Now simulate a mid-round daub on Round 2 / br=1 and reload within the SAME round
    env = setupEnvironment('http://localhost/play/?code=HOST&embedded=1&hostName=Host&hostSeeds=111111,222222#hostToken=host-tok-1234567890');
    localStorage.setItem('bingo-studio-v2-player:HOST', JSON.stringify({
      code: 'HOST',
      cards: [
        { seed: 111111, marked: [4, 12] },
        { seed: 222222, marked: [7, 12] }
      ],
      viewMode: 'stacked',
      activeCardIdx: 0,
      roundNumber: 2,
      boardResetSeq: 1
    }));
    mockFetchRoutes([
      ['/api/v1/play/issue-card', jsonResponse({
        ok: true,
        game,
        seeds: [111111, 222222],
        playerToken: 'host-tok-1234567890',
        displayName: 'Host',
        roundNumber: 2,
        boardResetSeq: 1,
        drawnCount: 0,
        minDrawsForBingo: 4
      })],
      ['assets/live/HOST.json', jsonResponse(makeHeartbeat({ d: 0, r: 2, br: 1 }))]
    ]);
    loadPlayScript();
    await flushAsync(12);

    const storedSameRound = JSON.parse(localStorage.getItem('bingo-studio-v2-player:HOST'));
    expect(storedSameRound.cards).toEqual([
      { seed: 111111, marked: [4, 12] },
      { seed: 222222, marked: [7, 12] }
    ]);
  });
});
