import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  loadHtmlFixture,
  loadBrowserScript,
  installBrowserMocks,
  jsonResponse
} from './helpers/dom-env.mjs';

function makeItems(count = 25) {
  const items = [];
  for (let i = 1; i <= count; i++) {
    const col = ((i - 1) % 5) + 1;
    items.push({
      key: `${i}|item ${i}`,
      number: i,
      label: `Item ${i}`,
      column: col,
      imageDataUrl: i % 2 === 0 ? `https://example.com/img/${i}.png` : ''
    });
  }
  return items;
}

function makeReceiverItems(count = 25) {
  return makeItems(count).map((it) => ({
    ...it,
    imageUrl: it.imageDataUrl,
    imageDataUrl: it.imageDataUrl
  }));
}

/**
 * Installs a controllable Image constructor that lets tests decide whether
 * images load asynchronously on demand or immediately.
 */
function installControllableImageMock() {
  const created = [];
  let autoLoad = true;
  let nextMode = 'load'; // 'load' | 'error' | 'manual'

  class MockImage {
    constructor() {
      this._src = '';
      this.complete = false;
      this.naturalWidth = 0;
      this.naturalHeight = 0;
      this.decoding = 'auto';
      this.onload = null;
      this.onerror = null;
      this.mode = nextMode;
      created.push(this);
    }
    get src() {
      return this._src;
    }
    set src(val) {
      this._src = String(val || '');
      if (!this._src) return;
      if (this.mode === 'manual' || !autoLoad) return;
      const mode = this.mode;
      queueMicrotask(() => {
        if (mode === 'error') {
          this.triggerError();
        } else {
          this.triggerLoad();
        }
      });
    }
    triggerLoad() {
      this.complete = true;
      this.naturalWidth = 640;
      this.naturalHeight = 480;
      if (typeof this.onload === 'function') this.onload();
    }
    triggerError() {
      this.complete = true;
      this.naturalWidth = 0;
      this.naturalHeight = 0;
      if (typeof this.onerror === 'function') this.onerror();
    }
    decode() {
      return Promise.resolve();
    }
  }

  globalThis.Image = MockImage;
  window.Image = MockImage;

  return {
    created,
    setAutoLoad(v) { autoLoad = v; },
    setNextMode(m) { nextMode = m; },
    findBySrc(substr) {
      return created.filter((img) => img._src.includes(substr));
    },
    clear() { created.length = 0; }
  };
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(String(k)) ? map.get(String(k)) : null),
    setItem: (k, v) => { map.set(String(k), String(v)); },
    removeItem: (k) => { map.delete(String(k)); },
    clear: () => { map.clear(); }
  };
}

function setLocationUrl(pathWithQuery) {
  const url = pathWithQuery.startsWith('http')
    ? new URL(pathWithQuery)
    : new URL(pathWithQuery, window.location.origin);
  window.history.replaceState({}, '', url.pathname + url.search + url.hash);
}

function flushMicrotasks() {
  return Promise.resolve().then(() => Promise.resolve());
}

describe('web/display/display.js', () => {
  let imageMock;
  let mocks;
  let callerChannel;
  let receivedFromDisplay;

  beforeEach(() => {
    vi.useFakeTimers();
    const memStorage = createMemoryStorage();
    Object.defineProperty(window, 'localStorage', { value: memStorage, configurable: true });
    Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true });
    setLocationUrl('/display/index.html');
    loadHtmlFixture('web/display/index.html');
    mocks = installBrowserMocks();
    imageMock = installControllableImageMock();
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    window.cancelAnimationFrame = (id) => clearTimeout(id);
    window.scrollTo = () => {};
    globalThis.fetch = vi.fn(() => Promise.resolve(jsonResponse({ ok: false }, 404)));

    receivedFromDisplay = [];
    callerChannel = new mocks.MockBroadcastChannel('bingo-studio-v2-sync');
    callerChannel.onmessage = (ev) => {
      if (ev && ev.data) receivedFromDisplay.push(ev.data);
    };

    // Load shared dependencies in order
    loadBrowserScript('web/shared/prng.js');
    loadBrowserScript('web/shared/qr.js');
    loadBrowserScript('web/shared/sync.js');
  });

  afterEach(() => {
    if (callerChannel) callerChannel.close();
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete window.__bingoHandleDisplayMessage;
    delete window.__bingoRenderDisplayState;
    delete window.__bingoOpenVerifyModal;
  });

  function bootDisplay(url = '/display/index.html') {
    setLocationUrl(url);
    loadBrowserScript('web/display/display.js');
  }

  function makeStatePayload(overrides = {}) {
    const items = overrides.allItems || makeItems(25);
    return {
      libraryName: 'Space Bingo',
      gameCode: 'ABCD',
      joinUrlFull: 'https://spotlightbingo.com/?code=ABCD',
      joinUrlShort: 'spotlightbingo.com',
      freeSpace: true,
      showQrLobby: true,
      columnLabels: ['B', 'I', 'N', 'G', 'O'],
      columnFullNames: ['Planets', 'Stars', 'Moons', 'Galaxies', 'Comets'],
      columnColors: ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'],
      allItems: items,
      drawnItems: [],
      currentItem: null,
      totalLibraryCount: items.length,
      players: [{ displayName: 'Host', isHost: true }, { displayName: 'Alice' }],
      displayConfig: {
        title: 'Space Bingo',
        theme: 'dark',
        imageFit: 'contain',
        boardFontScale: 1.0,
        enableBingoFlash: true,
        showVerifiedCardOnDisplay: true,
        bingoMessage: 'BINGO',
        bingoColor: '#fbbf24',
        bingoFlashSpeed: 0.65,
        noBingoMessage: 'No Bingo',
        noBingoColor: '#f87171'
      },
      ...overrides
    };
  }

  it('boots in QR lobby mode, responds to PING with PONG, and shows join overlay if no caller', () => {
    bootDisplay();
    expect(receivedFromDisplay.some((m) => m.type === 'REQUEST_STATE')).toBe(true);
    expect(receivedFromDisplay.some((m) => m.type === 'PONG')).toBe(true);

    // Grace period shows join overlay when no state arrives
    vi.advanceTimersByTime(350);
    expect(document.getElementById('displayJoinOverlay').style.display).toBe('flex');

    // PING triggers PONG and clears disconnect state
    window.__bingoHandleDisplayMessage({ type: 'PING', payload: {} });
    const pongCount = receivedFromDisplay.filter((m) => m.type === 'PONG').length;
    expect(pongCount).toBeGreaterThanOrEqual(2);
  });

  it('handles STATE_UPDATE and STATE_SYNC via BroadcastChannel, renders QR lobby and players', () => {
    bootDisplay();
    vi.advanceTimersByTime(350);
    expect(document.getElementById('displayJoinOverlay').style.display).toBe('flex');

    const payload = makeStatePayload({
      players: [
        { displayName: 'Mason', isHost: true },
        { displayName: 'Dana' },
        { displayName: 'Kai' }
      ]
    });
    window.__bingoHandleDisplayMessage({ type: 'STATE_UPDATE', payload });

    expect(document.getElementById('displayJoinOverlay').style.display).toBe('none');
    expect(document.getElementById('displayTitle').textContent).toBe('Space Bingo');
    expect(document.getElementById('displayCounter').textContent).toBe('0 / 25 called');
    expect(document.getElementById('displayGameCodeBadge').style.display).toBe('inline-flex');
    expect(document.getElementById('displayGameCodeVal').textContent).toBe('ABCD');
    expect(document.getElementById('stageJoinQrWrap').style.display).toBe('flex');
    expect(document.getElementById('stageJoinQrBox').innerHTML).toContain('<svg');
    expect(document.getElementById('boardPlayersPanel').style.display).toBe('flex');
    expect(document.getElementById('boardPlayersHeading').textContent).toBe('Joined Players (3)');

    // STATE_SYNC with showQrLobby=false shows waiting default + board columns
    window.__bingoHandleDisplayMessage({
      type: 'STATE_SYNC',
      payload: makeStatePayload({ showQrLobby: false, gameCode: 'WXYZ', joinUrlShort: '127.0.0.1:8080' })
    });
    expect(document.getElementById('stageWaitingDefault').style.display).toBe('flex');
    expect(document.getElementById('stageJoinQrWrap').style.display).toBe('none');
    expect(document.getElementById('boardColumns').style.display).toBe('');
  });

  it('renders drawn items (text-only and image), theme switching, and call-reveal delay logic', () => {
    bootDisplay();
    const items = makeItems(25);
    const textItem = items[0]; // no imageDataUrl
    const imgItem = items[1]; // has imageDataUrl

    // Light theme + text-only draw
    window.__bingoHandleDisplayMessage({
      type: 'STATE_UPDATE',
      payload: makeStatePayload({
        allItems: items,
        drawnItems: [textItem],
        currentItem: textItem,
        displayConfig: { theme: 'light', showNumberOnOverlay: true, imageFit: 'cover', boardFontScale: 1.5 }
      })
    });
    expect(document.body.classList.contains('theme-light')).toBe(true);
    expect(document.getElementById('stageBox').classList.contains('text-only-draw')).toBe(true);
    expect(document.getElementById('stageNumberBadge').style.display).toBe('inline-flex');
    expect(document.getElementById('stageNumberBadge').textContent).toBe('#1');
    expect(document.getElementById('stageLabel').textContent).toBe('Item 1');
    expect(document.getElementById('displayCounter').textContent).toBe('1 / 25 called');

    // Hall theme + image draw with waitToShowLabel and waitToShowColumn
    window.__bingoHandleDisplayMessage({
      type: 'STATE_UPDATE',
      payload: makeStatePayload({
        allItems: items,
        drawnItems: [textItem, imgItem],
        currentItem: imgItem,
        showLabel: true,
        waitToShowLabel: true,
        showColumn: true,
        waitToShowColumn: true,
        includeCurrentInHistory: false,
        displayConfig: { theme: 'hall', imageFit: 'cover' }
      })
    });
    expect(document.body.classList.contains('theme-hall')).toBe(true);
    expect(document.getElementById('stageLabel').style.display).toBe('none');
    expect(document.getElementById('stageColumnBadge').style.display).toBe('none');
    expect(document.getElementById('stageImageWrap').style.display).toBe('flex');
    expect(document.getElementById('stageImage').getAttribute('src')).toBe(imgItem.imageDataUrl);

    // Advance past 3s reveal delay window -> label & column reveal
    vi.advanceTimersByTime(3250);
    expect(document.getElementById('stageLabel').style.display).toBe('');
    expect(document.getElementById('stageLabel').textContent).toBe('Item 2');
    expect(document.getElementById('stageColumnBadge').style.display).toBe('inline-flex');

    // Image onerror switches stage to text-only gradient
    document.getElementById('stageImage').onerror();
    expect(document.getElementById('stageBox').classList.contains('text-only-draw')).toBe(true);
  });

  it('defers auto-draw timer start until current image finishes loading in preloadedImageCache', async () => {
    imageMock.setAutoLoad(false);
    bootDisplay();
    const items = makeItems(25);
    const imgItem = items[1]; // has imageDataUrl

    window.__bingoHandleDisplayMessage({
      type: 'STATE_UPDATE',
      payload: makeStatePayload({
        allItems: items,
        drawnItems: [imgItem],
        currentItem: imgItem,
        autoDrawTimer: { active: true, paused: false, durationSec: 10, remainingSec: 8, nextAtMs: Date.now() + 8000 }
      })
    });

    // Wait for image load -> deferred loader resolves and timer restarts fresh
    const loaders = imageMock.findBySrc(imgItem.imageDataUrl);
    expect(loaders.length).toBeGreaterThan(0);
    loaders.forEach((img) => img.triggerLoad());
    await flushMicrotasks();

    expect(document.getElementById('autoDrawTimerWrap').style.display).toBe('block');
    expect(document.getElementById('autoDrawTimerFill').classList.contains('is-paused')).toBe(false);

    // Trigger rAF tick for timer animation
    vi.advanceTimersByTime(50);
    const widthPct = parseFloat(document.getElementById('autoDrawTimerFill').style.width);
    expect(widthPct).toBeGreaterThan(0);

    // Paused AUTO_DRAW_TIMER message adds is-paused class
    window.__bingoHandleDisplayMessage({
      type: 'AUTO_DRAW_TIMER',
      payload: { active: true, paused: true, durationSec: 10, remainingSec: 5 }
    });
    expect(document.getElementById('autoDrawTimerFill').classList.contains('is-paused')).toBe(true);
  });

  it('handles CLAIM_VERIFYING, CLAIM_FALSE_X, VERIFY_OVERLAY, CLEAR_OVERLAY, and VERIFY_RESULT', () => {
    bootDisplay();
    const items = makeItems(25);
    window.__bingoHandleDisplayMessage({
      type: 'STATE_UPDATE',
      payload: makeStatePayload({ allItems: items, drawnItems: [items[0]], currentItem: items[0] })
    });

    // CLAIM_VERIFYING
    window.__bingoHandleDisplayMessage({ type: 'CLAIM_VERIFYING', payload: { playerName: 'Sam' } });
    expect(document.getElementById('resultOverlay').classList.contains('is-verifying')).toBe(true);
    expect(document.getElementById('resultOverlayPlayer').textContent).toBe('SAM');
    expect(document.getElementById('resultOverlayTitle').textContent).toBe('Verifying...');

    // CLAIM_FALSE_X -> false_x -> no-bingo -> cleared
    window.__bingoHandleDisplayMessage({
      type: 'CLAIM_FALSE_X',
      payload: { playerName: 'Sam', xFlashMs: 300, noBingoMs: 600 }
    });
    expect(document.getElementById('resultOverlay').classList.contains('is-false-x')).toBe(true);
    expect(document.getElementById('resultOverlayTitle').textContent).toBe('✕');

    vi.advanceTimersByTime(350);
    expect(document.getElementById('resultOverlay').classList.contains('is-no-bingo')).toBe(true);

    vi.advanceTimersByTime(650);
    expect(document.getElementById('resultOverlay').style.display).toBe('none');

    // VERIFY_OVERLAY clear
    window.__bingoHandleDisplayMessage({
      type: 'VERIFY_OVERLAY',
      payload: { status: 'no-bingo', seed: 12345, detailText: 'No match' }
    });
    expect(document.getElementById('resultOverlay').style.display).toBe('flex');
    window.__bingoHandleDisplayMessage({ type: 'CLEAR_OVERLAY', payload: {} });
    expect(document.getElementById('resultOverlay').style.display).toBe('none');

    // VERIFY_RESULT error and success (flash enabled vs disabled)
    window.__bingoOpenVerifyModal();
    expect(document.getElementById('verifyModalBackdrop').style.display).toBe('flex');
    window.__bingoHandleDisplayMessage({ type: 'VERIFY_RESULT', payload: { ok: false, error: 'Invalid seed' } });
    expect(document.getElementById('modalInlineFeedback').textContent).toBe('Invalid seed');
    window.__bingoHandleDisplayMessage({ type: 'VERIFY_RESULT', payload: { ok: true, hasBingo: true, seed: 42 } });
    expect(document.getElementById('verifyModalBackdrop').style.display).toBe('none');
  });

  it('renderOverlayVerifiedCard builds 5x5 grid, highlights winning lines, and falls back to CARD #<seed>', () => {
    bootDisplay();
    const items = makeItems(25);
    const seed = 77777;
    // Find a card's row 0 items so we force a guaranteed BINGO
    const card = window.BingoCore.generateCardFromSeed(items, seed, { freeSpace: true, freeText: 'FREE' });
    const row0Keys = card.cells.slice(0, 5).map((c) => c.key).filter(Boolean);
    const winningItems = items.filter((it) => row0Keys.includes(it.key));

    window.__bingoHandleDisplayMessage({
      type: 'STATE_UPDATE',
      payload: makeStatePayload({
        allItems: items,
        drawnItems: winningItems,
        currentItem: winningItems[winningItems.length - 1],
        overlayState: {
          type: 'bingo',
          seed,
          playerName: '', // absent -> CARD #<seed> banner
          detailText: 'Row 1, Col 2'
        }
      })
    });

    const overlay = document.getElementById('resultOverlay');
    expect(overlay.classList.contains('is-bingo')).toBe(true);
    expect(document.getElementById('resultOverlayPlayer').textContent).toBe('CARD #77777');
    expect(document.getElementById('resultOverlayEndRoundBtn').style.display).toBe('inline-flex');
    const cardEl = overlay.querySelector('.verify-overlay-card');
    expect(cardEl).not.toBeNull();
    // Should render SVG winning line overlay
    expect(cardEl.querySelector('svg line')).not.toBeNull();
    // Winning cells have gold highlight background (#fbbf24 -> rgb(251, 191, 36))
    expect(cardEl.innerHTML).toMatch(/fbbf24|rgb\(251,\s*191,\s*36\)/i);

    // Multiple winning cards branch
    window.__bingoHandleDisplayMessage({
      type: 'STATE_UPDATE',
      payload: makeStatePayload({
        allItems: items,
        drawnItems: winningItems,
        currentItem: winningItems[winningItems.length - 1],
        overlayState: {
          type: 'bingo',
          seed,
          playerName: 'Jordan',
          winningCards: [
            { cardNumber: 1, linesText: 'Row 1' },
            { cardNumber: 2, linesText: 'Col 1, Diagonal' }
          ]
        }
      })
    });
    expect(document.getElementById('resultOverlayPlayer').textContent).toBe('JORDAN · 2 WINNING CARDS!');
    expect(document.getElementById('resultOverlayDetail').textContent).toContain('Multiple');

    // No-bingo card draws X SVG lines
    window.__bingoHandleDisplayMessage({
      type: 'VERIFY_OVERLAY',
      payload: { status: 'no-bingo', seed: 1001, playerName: '' }
    });
    expect(document.getElementById('resultOverlayPlayer').textContent).toBe('CARD #1001');
    const xLines = document.getElementById('resultOverlay').querySelectorAll('.verify-overlay-card svg line');
    expect(xLines.length).toBe(2);

    // End Round button sends CMD_END_ROUND
    document.getElementById('resultOverlayEndRoundBtn').click();
    expect(receivedFromDisplay.some((m) => m.type === 'CMD_END_ROUND')).toBe(true);
  });

  it('handles PAUSE_STATE, ROUND_SUMMARY (with/without winners), SESSION_ENDED, and all-drawn overlay', () => {
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    bootDisplay();
    const items = makeItems(25);
    window.__bingoHandleDisplayMessage({
      type: 'STATE_UPDATE',
      payload: makeStatePayload({ allItems: items, drawnItems: items, currentItem: items[24] })
    });

    // All-drawn overlay appears after 5s
    vi.advanceTimersByTime(5100);
    expect(document.getElementById('allDrawnOverlay').style.display).toBe('flex');

    // PAUSE_STATE shows pause overlay
    window.__bingoHandleDisplayMessage({
      type: 'PAUSE_STATE',
      payload: { paused: true, showOverlay: true, autoDrawTimer: { active: true, paused: true, durationSec: 10, remainingSec: 4 } }
    });
    expect(document.getElementById('pauseOverlay').style.display).toBe('flex');

    // ROUND_SUMMARY with winners
    window.__bingoHandleDisplayMessage({
      type: 'ROUND_SUMMARY',
      payload: {
        roundNumber: 2,
        winners: [
          { playerName: 'Alice', linesText: 'Row 1' },
          { playerName: 'Bob', linesText: 'Row 1, Col 2' }
        ]
      }
    });
    expect(document.getElementById('roundSummaryOverlay').style.display).toBe('flex');
    expect(document.getElementById('roundSummaryHeading').textContent).toBe('Round 2 Champions');
    expect(document.getElementById('roundSummaryList').children.length).toBe(2);
    expect(document.getElementById('roundSummaryList').children[1].textContent).toContain('Multiple');

    // ROUND_SUMMARY falls back to CARD #<seed> when playerName/displayName are omitted
    window.__bingoHandleDisplayMessage({
      type: 'ROUND_SUMMARY',
      payload: {
        roundNumber: 2,
        winners: [
          { winningSeed: 123456, linesText: 'Row 1' }
        ]
      }
    });
    expect(document.getElementById('roundSummaryList').children.length).toBe(1);
    expect(document.getElementById('roundSummaryList').children[0].textContent).toContain('1. CARD #123456');

    // ROUND_SUMMARY with no winners
    window.__bingoHandleDisplayMessage({
      type: 'ROUND_SUMMARY',
      payload: { roundNumber: 3, winners: [] }
    });
    expect(document.getElementById('roundSummaryHeading').textContent).toBe('Round Complete');

    // ROUND_SUMMARY with sessionEnded: true triggers outro
    window.__bingoHandleDisplayMessage({
      type: 'ROUND_SUMMARY',
      payload: { sessionEnded: true }
    });
    expect(document.getElementById('sessionOutroOverlay').style.display).toBe('flex');
    expect(document.getElementById('sessionOutroQrBox').innerHTML).toContain('<svg');

    // SESSION_ENDED message directly
    window.__bingoHandleDisplayMessage({ type: 'SESSION_ENDED', payload: {} });
    expect(document.getElementById('sessionOutroOverlay').style.display).toBe('flex');
  });

  it('guards localStudioActive against empty remoteState.items clobber and hydrates when Studio disconnects', async () => {
    const items = makeItems(25);
    let currentSnapshot = {
      eventSeq: 1,
      state: {
        libraryName: 'Remote Empty Lobby',
        gameCode: 'ABCD',
        items: [],
        drawnKeys: [],
        showQrLobby: true
      }
    };

    globalThis.fetch = vi.fn((url) => {
      if (String(url).includes('display_ABCD.json')) {
        return Promise.resolve(jsonResponse(currentSnapshot));
      }
      return Promise.resolve(jsonResponse({ ok: false }, 404));
    });

    bootDisplay('/display/index.html?code=ABCD');

    // Live BroadcastChannel draw arrives BEFORE remote poll resolves
    window.__bingoHandleDisplayMessage({
      type: 'STATE_UPDATE',
      payload: makeStatePayload({
        gameCode: 'ABCD',
        allItems: items,
        drawnItems: [items[0], items[2]],
        currentItem: items[2]
      })
    });
    expect(document.getElementById('displayCounter').textContent).toBe('2 / 25 called');
    expect(document.getElementById('stageJoinQrWrap').style.display).toBe('none');

    // Poll runs while localStudioActive is true -> MUST NOT clobber live draw back to QR lobby!
    await vi.advanceTimersByTimeAsync(750);
    expect(document.getElementById('displayCounter').textContent).toBe('2 / 25 called');
    expect(document.getElementById('stageJoinQrWrap').style.display).toBe('none');
    expect(document.getElementById('stageLabel').textContent).toBe('Item 3');

    // Now update remote snapshot with full items and disconnect local Studio
    currentSnapshot = {
      eventSeq: 5,
      state: {
        libraryName: 'Remote Rehydrated Game',
        gameCode: 'ABCD',
        items,
        drawnKeys: [items[0].key, items[2].key, items[4].key],
        showQrLobby: true
      }
    };
    window.__bingoHandleDisplayMessage({ type: 'HOST_DISCONNECTED', payload: {} });

    // Next remote poll MUST hydrate immediately because localStudioActive is now false
    await vi.advanceTimersByTimeAsync(750);
    expect(document.getElementById('displayTitle').textContent).toBe('Remote Rehydrated Game');
    expect(document.getElementById('displayCounter').textContent).toBe('3 / 25 called');
  });

  it('polls remote incremental events, handles 404/info fallback, and ended snapshot', async () => {
    const items = makeItems(25);
    let mode = 'info404';
    globalThis.fetch = vi.fn((url) => {
      const s = String(url);
      if (s.includes('display_RMT1.json')) {
        if (mode === 'info404') return Promise.resolve(jsonResponse({}, 404));
        if (mode === 'ended') return Promise.resolve(jsonResponse({ ended: true }));
        if (mode === 'event2') {
          return Promise.resolve(jsonResponse({
            eventSeq: 2,
            lastEvent: {
              type: 'DRAW_UPDATE',
              payload: { drawnKeys: [items[0].key], currentImageUrl: '' }
            }
          }));
        }
        if (mode === 'event3') {
          return Promise.resolve(jsonResponse({
            eventSeq: 3,
            lastEvent: {
              type: 'PAUSE_STATE',
              payload: { paused: true, showOverlay: true, autoDrawTimer: { active: true, paused: true, durationSec: 10, remainingSec: 5 } }
            }
          }));
        }
        if (mode === 'event4') {
          return Promise.resolve(jsonResponse({
            eventSeq: 4,
            lastEvent: {
              type: 'DISPLAY_SETTINGS',
              payload: { theme: 'light', showNumberOnOverlay: true }
            }
          }));
        }
        if (mode === 'event5') {
          return Promise.resolve(jsonResponse({
            eventSeq: 5,
            lastEvent: { type: 'STANDBY', payload: {} }
          }));
        }
        if (mode === 'event10') {
          return Promise.resolve(jsonResponse({
            eventSeq: 10,
            state: { libraryName: 'Rehydrated 10', gameCode: 'RMT1', items, drawnKeys: [items[0].key] }
          }));
        }
        return Promise.resolve(jsonResponse({
          eventSeq: 1,
          state: { libraryName: 'Remote Game', gameCode: 'RMT1', items, drawnKeys: [] }
        }));
      }
      if (s.includes('/api/v1/play/info')) {
        return Promise.resolve(jsonResponse({ ok: true, info: { libraryName: 'Lobby From Info' } }));
      }
      return Promise.resolve(jsonResponse({}, 404));
    });

    bootDisplay('/display/index.html?code=RMT1');
    await vi.advanceTimersByTimeAsync(100);
    expect(document.getElementById('displayTitle').textContent).toBe('Lobby From Info');

    mode = 'seq1';
    await vi.advanceTimersByTimeAsync(750);
    expect(document.getElementById('displayTitle').textContent).toBe('Remote Game');

    mode = 'event2';
    await vi.advanceTimersByTimeAsync(750);
    expect(document.getElementById('displayCounter').textContent).toBe('1 / 25 called');

    mode = 'event3';
    await vi.advanceTimersByTimeAsync(750);
    expect(document.getElementById('pauseOverlay').style.display).toBe('flex');

    mode = 'event4';
    await vi.advanceTimersByTimeAsync(750);
    expect(document.body.classList.contains('theme-light')).toBe(true);

    mode = 'event5';
    await vi.advanceTimersByTimeAsync(750);
    expect(document.getElementById('displayCounter').textContent).toBe('0 / 25 called');

    // Seq jump triggers full re-hydration
    mode = 'event10';
    await vi.advanceTimersByTimeAsync(750);
    expect(document.getElementById('displayTitle').textContent).toBe('Rehydrated 10');

    // Ended snapshot triggers outro
    mode = 'ended';
    await vi.advanceTimersByTimeAsync(750);
    expect(document.getElementById('sessionOutroOverlay').style.display).toBe('flex');
  });

  it('shows disconnect overlay on timeout and host_signed_out, reconnects on PING', () => {
    bootDisplay();
    window.__bingoHandleDisplayMessage({ type: 'STATE_UPDATE', payload: makeStatePayload() });
    expect(document.getElementById('disconnectOverlay').style.display).toBe('none');

    // Explicit host disconnect shows host_signed_out message
    window.__bingoHandleDisplayMessage({ type: 'HOST_DISCONNECTED', payload: {} });
    expect(document.getElementById('disconnectOverlay').style.display).toBe('flex');
    expect(document.getElementById('disconnectOverlayMsg').textContent).toContain('Host signed out');

    // Reconnects on PING and requests state
    window.__bingoHandleDisplayMessage({ type: 'PING', payload: {} });
    expect(document.getElementById('disconnectOverlay').style.display).toBe('none');

    // Timeout after 12s shows timeout message
    vi.advanceTimersByTime(15000);
    expect(document.getElementById('disconnectOverlay').style.display).toBe('flex');
    expect(document.getElementById('disconnectOverlayMsg').textContent).toContain('timed out');
  });

  it('handles keyboard shortcuts, verify modal, join form, split divider, and fullscreen button', () => {
    bootDisplay();

    // Join form input sanitization & invalid submit
    const codeInput = document.getElementById('displayCodeInput');
    codeInput.value = 'ab12!';
    codeInput.dispatchEvent(new Event('input'));
    expect(codeInput.value).toBe('AB');
    document.getElementById('displayJoinForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(document.getElementById('displayJoinError').style.display).toBe('block');

    // Keyboard shortcuts (ensure no input is focused)
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    const prevErr = document.getElementById('displayJoinError').style.display;
    expect(prevErr).toBe('block');
    document.getElementById('displayJoinOverlay').style.display = 'none';
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '+' }));
    expect(receivedFromDisplay.some((m) => m.type === 'CMD_DRAW_NEXT')).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }));
    expect(receivedFromDisplay.some((m) => m.type === 'CMD_RESET_GAME')).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'v' }));
    expect(document.getElementById('verifyModalBackdrop').style.display).toBe('flex');

    // Empty seed shows feedback
    document.getElementById('modalVerifyBtn').click();
    expect(document.getElementById('modalInlineFeedback').textContent).toContain('card seed');

    // Valid seed submits CMD_VERIFY_CARD
    document.getElementById('modalSeedInput').value = '12345';
    document.getElementById('modalSeedInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(receivedFromDisplay.some((m) => m.type === 'CMD_VERIFY_CARD' && m.payload.seed === '12345')).toBe(true);

    // Escape closes modal
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.getElementById('verifyModalBackdrop').style.display).toBe('none');

    // Escape outside modal dismisses overlay
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(receivedFromDisplay.some((m) => m.type === 'CMD_DISMISS_OVERLAY')).toBe(true);

    // Split divider dblclick resets to 50%
    const divider = document.getElementById('splitDivider');
    divider.dispatchEvent(new MouseEvent('dblclick'));
    expect(document.getElementById('displayGrid').style.getPropertyValue('--split-left')).toBe('50%');

    // Fullscreen button unavailable hint
    document.getElementById('fullscreenBtn').click();
    expect(document.getElementById('fullscreenBtn').textContent).toContain('F11');
  });

  it('handles 404 on remote info check and switches join overlay error', async () => {
    globalThis.fetch = vi.fn(() => Promise.resolve(jsonResponse({}, 404)));
    bootDisplay('/display/index.html?code=NOPE');
    await vi.advanceTimersByTimeAsync(100);
    expect(document.getElementById('displayJoinOverlay').style.display).toBe('flex');
    expect(document.getElementById('displayJoinError').textContent).toContain('NOPE');
  });

  it('handles split divider drag and fullscreen enter/exit API', () => {
    bootDisplay();
    const grid = document.getElementById('displayGrid');
    vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 1000, top: 0, height: 600, right: 1000, bottom: 600 });
    const divider = document.getElementById('splitDivider');
    divider.setPointerCapture = vi.fn();
    divider.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerId: 1 }));
    divider.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 650 }));
    divider.dispatchEvent(new Event('pointerup'));
    expect(grid.style.getPropertyValue('--split-left')).toBe('65%');

    // Fullscreen request success
    document.documentElement.requestFullscreen = vi.fn(() => Promise.resolve());
    Object.defineProperty(document, 'fullscreenEnabled', { value: true, configurable: true });
    document.getElementById('fullscreenBtn').click();
    expect(document.documentElement.requestFullscreen).toHaveBeenCalled();

    // Fullscreen change event updates button label
    Object.defineProperty(document, 'fullscreenElement', { value: document.documentElement, configurable: true });
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(document.getElementById('fullscreenBtn').textContent).toContain('Exit Fullscreen');
    Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true });
  });

  it('covers finalDrawExpiryTimer, inline verify feedback without flash, and remote overlay/event branches', async () => {
    let nowMs = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
    const items = makeItems(25);
    let seq = 1;
    let lastEvent = null;
    globalThis.fetch = vi.fn((url) => {
      if (String(url).includes('display_COV1.json')) {
        return Promise.resolve(jsonResponse({
          eventSeq: seq,
          state: {
            libraryName: 'Coverage Game',
            gameCode: 'COV1',
            items,
            drawnKeys: [items[0].key],
            overlayState: { status: 'no-bingo', seed: 101 },
            pauseState: { paused: false, showOverlay: false },
            roundSummary: null,
            autoDrawTimer: { active: true, paused: false, durationSec: 5, remainingSec: 4 },
            finalDrawCompleted: false,
            displaySettings: { theme: 'dark', showVerifiedCardOnDisplay: true, enableBingoFlash: false }
          },
          lastEvent
        }));
      }
      return Promise.resolve(jsonResponse({}, 404));
    });

    bootDisplay('/display/index.html?code=COV1');
    await vi.advanceTimersByTimeAsync(100);
    expect(document.getElementById('resultOverlay').classList.contains('is-no-bingo')).toBe(true);

    // Remote AUTO_DRAW_TIMER
    seq = 2;
    lastEvent = { type: 'AUTO_DRAW_TIMER', payload: { active: true, paused: false, durationSec: 8, remainingSec: 6 } };
    await vi.advanceTimersByTimeAsync(750);

    // Remote CLAIM_VERIFYING & CLAIM_FALSE_X & VERIFY_OVERLAY & CLEAR_OVERLAY
    seq = 3;
    lastEvent = { type: 'CLAIM_VERIFYING', payload: { playerName: 'Quinn' } };
    await vi.advanceTimersByTimeAsync(750);
    expect(document.getElementById('resultOverlay').classList.contains('is-verifying')).toBe(true);

    seq = 4;
    lastEvent = { type: 'VERIFY_OVERLAY', payload: { status: 'no-bingo', seed: 202 } };
    await vi.advanceTimersByTimeAsync(750);
    expect(document.getElementById('resultOverlayPlayer').textContent).toBe('CARD #202');

    seq = 5;
    lastEvent = { type: 'CLEAR_OVERLAY', payload: {} };
    await vi.advanceTimersByTimeAsync(750);
    expect(document.getElementById('resultOverlay').style.display).toBe('none');

    // Remote DRAW_UPDATE with empty items triggers full hydration path
    seq = 6;
    lastEvent = { type: 'DRAW_UPDATE', payload: { drawnKeys: [items[0].key, items[1].key], showColumn: true, showLabel: true, showNumber: true, includeCurrentInHistory: true, players: [] } };
    await vi.advanceTimersByTimeAsync(750);
    expect(document.getElementById('displayCounter').textContent).toBe('2 / 25 called');

    // Remote ROUND_SUMMARY
    seq = 7;
    lastEvent = { type: 'ROUND_SUMMARY', payload: { roundNumber: 1, winners: [{ playerName: 'Lee', linesText: 'Row 1' }] } };
    await vi.advanceTimersByTimeAsync(750);
    expect(document.getElementById('roundSummaryOverlay').style.display).toBe('flex');

    // Inline verify modal feedback when enableBingoFlash is false
    window.__bingoHandleDisplayMessage({
      type: 'STATE_UPDATE',
      payload: makeStatePayload({
        allItems: items,
        drawnItems: items,
        currentItem: items[24],
        autoDrawTimer: { active: true, paused: false, durationSec: 1, remainingSec: 0.5 },
        displayConfig: { enableBingoFlash: false, bingoMessage: 'YES', noBingoMessage: 'NOPE' }
      })
    });
    window.__bingoOpenVerifyModal();
    window.__bingoHandleDisplayMessage({ type: 'VERIFY_RESULT', payload: { ok: true, hasBingo: true, seed: 9, detailText: 'Row 1' } });
    expect(document.getElementById('modalInlineFeedback').textContent).toContain('YES');
    window.__bingoHandleDisplayMessage({ type: 'VERIFY_RESULT', payload: { ok: true, hasBingo: false, seed: 9 } });
    expect(document.getElementById('modalInlineFeedback').textContent).toContain('NOPE');

    // Advance performance.now() past autoDrawTimer remainingMs so finalDrawExpiryTimer fires
    nowMs = 3000;
    await vi.advanceTimersByTimeAsync(500);
    // Advance past 5s all-drawn delay
    nowMs = 9000;
    await vi.advanceTimersByTimeAsync(5200);
    expect(document.getElementById('allDrawnOverlay').style.display).toBe('flex');

    // Test board players overflow ("+ N more")
    const manyPlayers = Array.from({ length: 25 }, (_, i) => ({ displayName: `Player ${i + 1}`, isHost: i === 0 }));
    const listEl = document.getElementById('boardPlayersList');
    Object.defineProperty(listEl, 'clientHeight', { value: 100, configurable: true });
    let sh = 200;
    Object.defineProperty(listEl, 'scrollHeight', { get: () => (listEl.children.length > 5 ? sh : 80), configurable: true });
    window.__bingoHandleDisplayMessage({
      type: 'STATE_UPDATE',
      payload: makeStatePayload({ drawnItems: [], currentItem: null, players: manyPlayers })
    });
    expect(listEl.textContent).toContain('more');

    // Fullscreen exit branch
    Object.defineProperty(document, 'fullscreenElement', { value: document.documentElement, configurable: true });
    document.exitFullscreen = vi.fn(() => Promise.resolve());
    document.getElementById('fullscreenBtn').click();
    expect(document.exitFullscreen).toHaveBeenCalled();
    Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true });
  });

  it('covers saved split divider, image preload onerror, storage/resize events, modal backdrop/Esc, and 404 after hydration', async () => {
    localStorage.setItem('custom-bingo-display-split-pct', '60');
    imageMock.setNextMode('error');
    let return404 = false;
    const items = makeItems(25);
    globalThis.fetch = vi.fn((url) => {
      if (String(url).includes('display_HYD1.json')) {
        if (return404) return Promise.resolve(jsonResponse({}, 404));
        return Promise.resolve(jsonResponse({
          eventSeq: 1,
          state: { libraryName: 'Hydrated', gameCode: 'HYD1', items, drawnKeys: [] }
        }));
      }
      return Promise.resolve(jsonResponse({}, 404));
    });

    bootDisplay('/display/index.html?code=HYD1');
    expect(document.getElementById('displayGrid').style.getPropertyValue('--split-left')).toBe('60%');
    await vi.advanceTimersByTimeAsync(100);
    expect(document.getElementById('displayTitle').textContent).toBe('Hydrated');

    // Trigger image preload onerror
    await flushMicrotasks();

    // Window resize triggers fitBoardText
    window.dispatchEvent(new Event('resize'));
    vi.advanceTimersByTime(100);

    // Storage event updates game code
    window.dispatchEvent(new StorageEvent('storage', { key: 'custom-bingo-active-game-code' }));

    // Modal Escape & backdrop click close modal
    window.__bingoOpenVerifyModal();
    document.getElementById('modalSeedInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.getElementById('verifyModalBackdrop').style.display).toBe('none');
    window.__bingoOpenVerifyModal();
    document.getElementById('verifyModalBackdrop').click();
    expect(document.getElementById('verifyModalBackdrop').style.display).toBe('none');

    // 404 after remoteHydrated === true ends session when local Studio is disconnected
    return404 = true;
    await vi.advanceTimersByTimeAsync(750);
    expect(document.getElementById('sessionOutroOverlay').style.display).toBe('flex');
  });
});

describe('web/cast-receiver/receiver.js', () => {
  let imageMock;
  let sentMessages;
  let castListeners;
  let customMessageHandler;
  let castStartOpts;
  let videoExistedAtStart;
  let castStopCalls;
  let mockSenders;
  let docVisibilityListeners;
  let origDocAddEventListener;
  let origWakeLockDescriptor;
  let origPlay;

  beforeEach(() => {
    vi.useFakeTimers();
    setLocationUrl('/cast-receiver/index.html');
    loadHtmlFixture('web/cast-receiver/index.html');
    installBrowserMocks();
    imageMock = installControllableImageMock();
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    window.cancelAnimationFrame = (id) => clearTimeout(id);

    docVisibilityListeners = [];
    origDocAddEventListener = document.addEventListener.bind(document);
    document.addEventListener = function (type, listener, options) {
      if (type === 'visibilitychange') {
        docVisibilityListeners.push(listener);
      }
      return origDocAddEventListener(type, listener, options);
    };

    origWakeLockDescriptor = Object.getOwnPropertyDescriptor(navigator, 'wakeLock');
    Object.defineProperty(navigator, 'wakeLock', { value: undefined, configurable: true });
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });

    origPlay = window.HTMLMediaElement.prototype.play;
    window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());

    sentMessages = [];
    castListeners = {};
    customMessageHandler = null;
    castStartOpts = null;
    videoExistedAtStart = null;
    castStopCalls = 0;
    mockSenders = [];
    window.cast = {
      framework: {
        CastReceiverOptions: function CastReceiverOptions() {},
        system: {
          EventType: {
            READY: 'ready',
            SENDER_CONNECTED: 'sender_connected',
            SENDER_DISCONNECTED: 'sender_disconnected',
            VISIBILITY_CHANGED: 'visibility_changed'
          },
          DisconnectReason: {
            REQUESTED_BY_SENDER: 'requested_by_sender',
            APPLICATION_STOP: 'application_stop',
            ERROR: 'error'
          },
          MessageType: { JSON: 'JSON' }
        },
        CastReceiverContext: {
          getInstance() {
            return {
              addCustomMessageListener(ns, fn) {
                customMessageHandler = fn;
              },
              addEventListener(type, fn) {
                castListeners[type] = fn;
              },
              sendCustomMessage(ns, senderId, msg) {
                sentMessages.push({ ns, senderId, msg });
              },
              getSenders() {
                return mockSenders;
              },
              start(opts) {
                castStartOpts = opts;
                videoExistedAtStart = Boolean(document.getElementById('keepAwakeVideo'));
              },
              stop() {
                castStopCalls++;
              }
            };
          }
        }
      }
    };

    loadBrowserScript('web/shared/prng.js');
    loadBrowserScript('web/shared/qr.js');
  });

  afterEach(() => {
    docVisibilityListeners.forEach((fn) => document.removeEventListener('visibilitychange', fn));
    document.addEventListener = origDocAddEventListener;
    if (origWakeLockDescriptor) {
      Object.defineProperty(navigator, 'wakeLock', origWakeLockDescriptor);
    } else {
      delete navigator.wakeLock;
    }
    delete document.hidden;
    window.HTMLMediaElement.prototype.play = origPlay;
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete window.__castHandleMessage;
    delete window.cast;
  });

  function bootReceiver(url = '/cast-receiver/index.html') {
    setLocationUrl(url);
    loadBrowserScript('web/cast-receiver/receiver.js');
  }

  function sendCast(type, payload = {}, senderId = 'sender-1') {
    window.__castHandleMessage({ type, payload }, senderId);
  }

  it('boots CAF receiver, emits RECEIVER_READY, and replies PONG to PING', () => {
    bootReceiver();
    expect(typeof customMessageHandler).toBe('function');

    castListeners.ready();
    castListeners.sender_connected({ senderId: 's42' });
    expect(sentMessages.some((m) => m.msg.type === 'RECEIVER_READY')).toBe(true);
    expect(sentMessages.some((m) => m.senderId === 's42' && m.msg.type === 'RECEIVER_READY')).toBe(true);

    // String JSON message & invalid JSON safely ignored
    window.__castHandleMessage('not-json', 'sender-1');
    window.__castHandleMessage(JSON.stringify({ type: 'PING', payload: {} }), 'sender-1');
    expect(sentMessages.some((m) => m.msg.type === 'PONG' && m.senderId === 'sender-1')).toBe(true);
  });

  it('handles STATE_SYNC, DRAW_UPDATE (incremental board cache), STANDBY, and DISPLAY_SETTINGS', () => {
    bootReceiver();
    const items = makeReceiverItems(25);

    sendCast('STATE_SYNC', {
      libraryName: 'Cast Party',
      hasFreeSpace: true,
      columnLabels: ['B', 'I', 'N', 'G', 'O'],
      columnFullNames: ['One', 'Two', 'Three', 'Four', 'Five'],
      columnColors: ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'],
      items,
      drawnKeys: [],
      gameCode: 'TV99',
      joinUrl: 'https://spotlightbingo.com/?code=TV99',
      joinUrlShort: 'spotlightbingo.com',
      players: [{ displayName: 'Host', isHost: true }, { displayName: 'Eve' }]
    });

    expect(document.getElementById('standbyScreen').style.display).toBe('none');
    expect(document.getElementById('tvShell').style.display).toBe('grid');
    expect(document.getElementById('tvTitle').textContent).toBe('Cast Party');
    expect(document.getElementById('stageJoinQrBox').innerHTML).toContain('<svg');
    expect(document.getElementById('boardPlayersPanel').style.display).toBe('flex');

    // First DRAW_UPDATE builds board
    sendCast('DRAW_UPDATE', {
      drawnKeys: [items[0].key],
      currentImageUrl: ''
    });
    expect(document.getElementById('tvCounter').textContent).toBe('1 / 25 called');
    expect(document.getElementById('stageBox').classList.contains('text-only-draw')).toBe(true);

    // Second DRAW_UPDATE uses incremental board cache (toggles classes)
    sendCast('DRAW_UPDATE', {
      drawnKeys: [items[0].key, items[2].key],
      currentImageUrl: ''
    });
    expect(document.getElementById('tvCounter').textContent).toBe('2 / 25 called');

    // DISPLAY_SETTINGS changes theme & reveal flags
    sendCast('DISPLAY_SETTINGS', {
      theme: 'light',
      showNumber: true,
      includeCurrentInHistory: false,
      boardFontScale: 1.4
    });
    expect(document.body.classList.contains('theme-light')).toBe(true);
    expect(document.getElementById('stageNumberBadge').style.display).toBe('inline-flex');

    // STANDBY returns to splash screen
    sendCast('STANDBY', {
      title: 'Next Up',
      subtitle: 'Hold tight',
      pill: 'Standby'
    });
    expect(document.getElementById('standbyScreen').style.display).toBe('flex');
    expect(document.getElementById('tvShell').style.display).toBe('none');
    expect(document.getElementById('standbyTitle').textContent).toBe('Next Up');
  });

  it('starts deferredTimer fresh from now on image load (no stale _receivedAt)', async () => {
    imageMock.setAutoLoad(false);
    bootReceiver();
    const items = makeReceiverItems(25);
    const imgItem = items[1]; // has imageUrl

    sendCast('STATE_SYNC', {
      libraryName: 'Timer Test',
      items,
      drawnKeys: [items[0].key],
      gameCode: 'TMR1'
    });

    const staleReceivedAt = performance.now() - 8000;
    sendCast('DRAW_UPDATE', {
      drawnKeys: [items[0].key, imgItem.key],
      currentImageUrl: imgItem.imageUrl,
      autoDrawTimer: {
        active: true,
        paused: false,
        durationSec: 12,
        remainingSec: 12,
        _receivedAt: staleReceivedAt,
        nextAtMs: Date.now() + 4000
      }
    });

    // Image still downloading -> timer held at -100%
    expect(document.getElementById('autoDrawTimerFill').style.transform).toBe('translate3d(-100%, 0, 0)');

    // Complete image load -> commitSwap deletes _receivedAt & starts fresh full duration
    const loaders = imageMock.findBySrc(imgItem.imageUrl);
    expect(loaders.length).toBeGreaterThan(0);
    loaders.forEach((img) => img.triggerLoad());
    await flushMicrotasks();

    // Advance double rAF
    vi.advanceTimersByTime(50);
    const transition = document.getElementById('autoDrawTimerFill').style.transition;
    // Should be ~11650ms (12000 - 350ms margin - tiny rAF delay), NOT ~3650ms from stale _receivedAt!
    const match = transition.match(/(\d+)ms/);
    expect(match).not.toBeNull();
    expect(Number(match[1])).toBeGreaterThan(10000);
  });

  it('handles PRELOAD_IMAGES overlay progress, completion, and image errors', async () => {
    imageMock.setAutoLoad(false);
    bootReceiver();
    sendCast('STATE_SYNC', { libraryName: 'Preload Game', items: [], drawnKeys: [] });

    sendCast('PRELOAD_IMAGES', {
      urls: ['https://example.com/a.png', 'https://example.com/b.png']
    });
    expect(document.getElementById('preloadOverlay').style.display).toBe('flex');
    expect(document.getElementById('preloadOverlaySub').textContent).toContain('0 / 2');

    imageMock.findBySrc('a.png')[0].triggerLoad();
    await flushMicrotasks();
    expect(document.getElementById('preloadOverlaySub').textContent).toContain('1 / 2');

    imageMock.findBySrc('b.png')[0].triggerError();
    await flushMicrotasks();
    expect(document.getElementById('preloadOverlay').style.display).toBe('none');
  });

  it('handles VERIFY_OVERLAY, renderOverlayVerifiedCard, CARD #<seed> fallback, and CLEAR_OVERLAY', () => {
    bootReceiver();
    const items = makeReceiverItems(25);
    const seed = 55555;
    const card = window.BingoCore.generateCardFromSeed(items, seed, { freeSpace: true, freeText: 'FREE' });
    const row0Keys = card.cells.slice(0, 5).map((c) => c.key).filter(Boolean);

    sendCast('STATE_SYNC', {
      libraryName: 'Verify Cast',
      hasFreeSpace: true,
      items,
      drawnKeys: row0Keys
    });

    // Absent playerName -> CARD #<seed> fallback + winning card grid
    sendCast('VERIFY_OVERLAY', {
      status: 'bingo',
      seed,
      playerName: '',
      linesText: 'Row 1, Col 2'
    });
    expect(document.getElementById('resultOverlay').classList.contains('is-bingo')).toBe(true);
    expect(document.getElementById('resultOverlayPlayer').textContent).toBe('CARD #55555');
    expect(document.getElementById('resultOverlayDetail').textContent).toContain('Multiple');
    const cardEl = document.getElementById('resultOverlay').querySelector('.verify-overlay-card');
    expect(cardEl).not.toBeNull();
    expect(cardEl.querySelector('svg line')).not.toBeNull();

    // Multiple winning cards
    sendCast('VERIFY_OVERLAY', {
      status: 'bingo',
      seed,
      playerName: 'Taylor',
      winningCards: [
        { cardNumber: 1, linesText: 'Row 1' },
        { cardNumber: 2, linesText: 'Row 2, Col 3' }
      ]
    });
    expect(document.getElementById('resultOverlayPlayer').textContent).toBe('TAYLOR · 2 WINNING CARDS!');
    expect(document.getElementById('resultOverlayDetail').textContent).toContain('Multiple');

    // No-bingo card draws X lines
    sendCast('VERIFY_OVERLAY', { status: 'no-bingo', seed: 1002 });
    expect(document.getElementById('resultOverlayPlayer').textContent).toBe('CARD #1002');
    expect(document.getElementById('resultOverlay').querySelectorAll('.verify-overlay-card svg line').length).toBe(2);

    // CLEAR_OVERLAY removes overlay & card
    sendCast('CLEAR_OVERLAY', {});
    expect(document.getElementById('resultOverlay').style.display).toBe('none');
    expect(document.getElementById('resultOverlay').querySelector('.verify-overlay-card')).toBeNull();
  });

  it('handles CLAIM_VERIFYING, CLAIM_FALSE_X, PAUSE_STATE, AUTO_DRAW_TIMER, ROUND_SUMMARY, and SESSION_ENDED', () => {
    bootReceiver();
    const items = makeReceiverItems(25);
    sendCast('STATE_SYNC', { libraryName: 'Flow', items, drawnKeys: [items[0].key] });

    sendCast('CLAIM_VERIFYING', { playerName: 'Riley' });
    expect(document.getElementById('resultOverlay').classList.contains('is-verifying')).toBe(true);
    expect(document.getElementById('resultOverlayPlayer').textContent).toBe('RILEY');

    sendCast('CLAIM_FALSE_X', { playerName: 'Riley', xFlashMs: 250, noBingoMs: 500 });
    expect(document.getElementById('resultOverlay').classList.contains('is-false-x')).toBe(true);
    vi.advanceTimersByTime(300);
    expect(document.getElementById('resultOverlay').classList.contains('is-no-bingo')).toBe(true);
    vi.advanceTimersByTime(550);
    expect(document.getElementById('resultOverlay').style.display).toBe('none');

    sendCast('PAUSE_STATE', {
      paused: true,
      showOverlay: true,
      autoDrawTimer: { active: true, paused: true, durationSec: 10, remainingSec: 4 }
    });
    expect(document.getElementById('pauseOverlay').style.display).toBe('flex');
    expect(document.getElementById('autoDrawTimerFill').classList.contains('is-paused')).toBe(true);

    sendCast('AUTO_DRAW_TIMER', { active: true, paused: false, durationSec: 10, remainingSec: 8 });
    expect(document.getElementById('autoDrawTimerWrap').style.display).toBe('block');

    sendCast('ROUND_SUMMARY', {
      roundNumber: 4,
      winners: [{ playerName: 'Alex', linesText: 'Diagonal' }]
    });
    expect(document.getElementById('roundSummaryOverlay').style.display).toBe('flex');
    expect(document.getElementById('roundSummaryHeading').textContent).toBe('Round 4 Champions');

    sendCast('ROUND_SUMMARY', {
      roundNumber: 4,
      winners: [{ winningSeed: 123456, linesText: 'Row 1' }]
    });
    expect(document.getElementById('roundSummaryList').children.length).toBe(1);
    expect(document.getElementById('roundSummaryList').children[0].textContent).toContain('1. CARD #123456');

    sendCast('ROUND_SUMMARY', { roundNumber: 5, winners: [] });
    expect(document.getElementById('roundSummaryHeading').textContent).toBe('Round Complete');

    sendCast('SESSION_ENDED', {});
    expect(document.getElementById('sessionOutroOverlay').style.display).toBe('flex');
    expect(document.getElementById('sessionOutroQrBox').innerHTML).toContain('<svg');
  });

  it('queues next draw until timer transition finishes on transitionend', () => {
    bootReceiver();
    const items = makeReceiverItems(25);

    sendCast('STATE_SYNC', {
      libraryName: 'Queue Test',
      items,
      drawnKeys: [items[0].key],
      autoDrawTimer: { active: true, paused: false, durationSec: 2, remainingSec: 1.5 }
    });
    // Advance double rAF so timerTransitionRunning becomes true
    vi.advanceTimersByTime(50);

    // Send next draw while remaining time is within (40, 2500]ms
    sendCast('DRAW_UPDATE', {
      drawnKeys: [items[0].key, items[2].key],
      currentImageUrl: '',
      autoDrawTimer: { active: true, paused: false, durationSec: 10, remainingSec: 10 }
    });
    // Still showing draw 1 until transitionend
    expect(document.getElementById('tvCounter').textContent).toBe('1 / 25 called');

    // Fire transitionend -> queued draw applies immediately
    document.getElementById('autoDrawTimerFill').dispatchEvent(
      Object.assign(new Event('transitionend'), { propertyName: 'transform' })
    );
    expect(document.getElementById('tvCounter').textContent).toBe('2 / 25 called');
  });

  it('runs preview mode (?preview=1 and ?preview=qr)', () => {
    bootReceiver('/cast-receiver/index.html?preview=1');
    expect(document.getElementById('tvTitle').textContent).toContain('Preview');
    expect(document.getElementById('tvCounter').textContent).toBe('4 / 30 called');
    expect(document.getElementById('keepAwakeVideo')).toBeNull();

    loadHtmlFixture('web/cast-receiver/index.html');
    bootReceiver('/cast-receiver/index.html?preview=qr');
    expect(document.getElementById('tvCounter').textContent).toBe('0 / 30 called');
    expect(document.getElementById('stageJoinQrWrap').style.display).toBe('flex');
    expect(document.getElementById('keepAwakeVideo')).toBeNull();
  });

  it('starts universal keep-awake video after castContext.start() and configures CAF options', () => {
    bootReceiver();
    expect(castStartOpts.disableIdleTimeout).toBe(true);
    expect(castStartOpts.maxInactivity).toBe(3600);
    expect(videoExistedAtStart).toBe(false);

    const video = document.getElementById('keepAwakeVideo');
    expect(video).not.toBeNull();
    expect(video.className).toBe('keep-awake-video');
    expect(video.getAttribute('src')).toBe('keepalive.mp4');
    expect(video.muted).toBe(true);
    expect(video.defaultMuted).toBe(true);
    expect(video.volume).toBe(0);
    expect(video.loop).toBe(true);
    expect(video.autoplay).toBe(true);
    expect(video.playsInline).toBe(true);
    expect(video.disableRemotePlayback).toBe(true);
    expect(video.getAttribute('aria-hidden')).toBe('true');
    expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
  });

  it('acquires Screen Wake Lock non-blockingly, re-acquires on release/visibility, and resumes video', async () => {
    const releaseHandlers = [];
    const requestMock = vi.fn(() => {
      const sentinel = {
        addEventListener(type, fn) {
          if (type === 'release') releaseHandlers.push(fn);
        }
      };
      return Promise.resolve(sentinel);
    });
    Object.defineProperty(navigator, 'wakeLock', {
      value: { request: requestMock },
      configurable: true
    });

    bootReceiver();
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith('screen');
    await flushMicrotasks();

    const video = document.getElementById('keepAwakeVideo');
    Object.defineProperty(video, 'paused', { value: true, configurable: true });
    Object.defineProperty(video, 'ended', { value: false, configurable: true });

    // Immediate pause inside retry window does not spin-loop play()
    video.dispatchEvent(new Event('pause'));
    expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);

    // After retry window, pause & ended replay video and release re-acquires wakeLock
    vi.advanceTimersByTime(6000);
    video.dispatchEvent(new Event('pause'));
    expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(6000);
    video.dispatchEvent(new Event('ended'));
    expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(3);

    releaseHandlers[0]();
    expect(requestMock).toHaveBeenCalledTimes(2);
    await flushMicrotasks();

    // Hidden state suppresses keep-awake retries
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    vi.advanceTimersByTime(30000);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(3);

    // Becoming visible again via visibilitychange resumes video
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(4);

    // Cast VISIBILITY_CHANGED (isVisible: true) and throttled PING also recover keep-awake
    vi.advanceTimersByTime(6000);
    castListeners.visibility_changed({ isVisible: false });
    expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(4);
    castListeners.visibility_changed({ isVisible: true });
    expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(5);

    vi.advanceTimersByTime(26000);
    sendCast('PING', {});
    expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(6);
  });

  it('prevents duplicate pending wakeLock requests and swallows rejections/throws gracefully', async () => {
    let rejectFn;
    const requestMock = vi.fn(() => new Promise((_, reject) => { rejectFn = reject; }));
    Object.defineProperty(navigator, 'wakeLock', {
      value: { request: requestMock },
      configurable: true
    });
    window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(new Error('autoplay blocked')));

    bootReceiver();
    expect(requestMock).toHaveBeenCalledTimes(1);

    // Even after retry window, pending wakeLock promise (e.g. LG webOS hang) prevents duplicate request
    vi.advanceTimersByTime(30000);
    sendCast('PING', {});
    expect(requestMock).toHaveBeenCalledTimes(1);

    // Once rejected, a later heartbeat retries cleanly
    rejectFn(new Error('not allowed'));
    await flushMicrotasks();
    vi.advanceTimersByTime(30000);
    sendCast('PING', {});
    expect(requestMock).toHaveBeenCalledTimes(2);
  });

  it('shuts down receiver and tears down keep-awake on EXIT message', async () => {
    const releaseSpy = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'wakeLock', {
      value: { request: vi.fn(() => Promise.resolve({ addEventListener: () => {}, release: releaseSpy })) },
      configurable: true
    });

    bootReceiver();
    await flushMicrotasks();
    const video = document.getElementById('keepAwakeVideo');
    expect(video).not.toBeNull();
    video.pause = vi.fn();
    video.load = vi.fn();

    sendCast('EXIT', {});
    expect(castStopCalls).toBe(1);
    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(video.pause).toHaveBeenCalledTimes(1);
    expect(document.getElementById('keepAwakeVideo')).toBeNull();
  });

  it('skips keep-awake video on Gen 1 / legacy low-memory Chromecast while keeping it on LG webOS', () => {
    const origUa = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
    const origMem = Object.getOwnPropertyDescriptor(navigator, 'deviceMemory');
    const origCores = Object.getOwnPropertyDescriptor(navigator, 'hardwareConcurrency');
    try {
      // Gen 1 Chromecast (armv7l, Chrome 70, CrKey 1.36, 1 core, 0.5 GB)
      Object.defineProperty(navigator, 'userAgent', {
        value: 'Mozilla/5.0 (X11; Linux armv7l) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/70.0.3538.102 Safari/537.36 CrKey/1.36.159268',
        configurable: true
      });
      Object.defineProperty(navigator, 'deviceMemory', { value: 0.5, configurable: true });
      Object.defineProperty(navigator, 'hardwareConcurrency', { value: 1, configurable: true });

      bootReceiver();
      expect(document.getElementById('keepAwakeVideo')).toBeNull();

      // LG webOS Smart TV (even with CrKey and 2 cores) MUST still mount keep-awake video
      loadHtmlFixture('web/cast-receiver/index.html');
      Object.defineProperty(navigator, 'userAgent', {
        value: 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.128 Safari/537.36 CrKey/1.56.500000',
        configurable: true
      });
      Object.defineProperty(navigator, 'deviceMemory', { value: 1, configurable: true });
      Object.defineProperty(navigator, 'hardwareConcurrency', { value: 2, configurable: true });

      bootReceiver();
      expect(document.getElementById('keepAwakeVideo')).not.toBeNull();
    } finally {
      if (origUa) Object.defineProperty(navigator, 'userAgent', origUa);
      if (origMem) Object.defineProperty(navigator, 'deviceMemory', origMem);
      else delete navigator.deviceMemory;
      if (origCores) Object.defineProperty(navigator, 'hardwareConcurrency', origCores);
      else delete navigator.hardwareConcurrency;
    }
  });

  it('disables and removes keep-awake video cleanly on hardware decoder error', () => {
    bootReceiver();
    const video = document.getElementById('keepAwakeVideo');
    expect(video).not.toBeNull();
    video.pause = vi.fn();
    video.load = vi.fn();

    video.dispatchEvent(new Event('error'));
    expect(document.getElementById('keepAwakeVideo')).toBeNull();

    // Subsequent PING heartbeat does not recreate the failed video element
    vi.advanceTimersByTime(30000);
    sendCast('PING', {});
    expect(document.getElementById('keepAwakeVideo')).toBeNull();
  });

  it('exits immediately on explicit SENDER_DISCONNECTED and after 60s grace period on abrupt drop', () => {
    bootReceiver();

    // Still has another sender -> stays alive
    mockSenders = [{ id: 'other-sender' }];
    castListeners.sender_disconnected({ reason: 'requested_by_sender' });
    expect(castStopCalls).toBe(0);

    // Abrupt drop with 0 senders -> waits 60s, cancelled if sender reconnects
    mockSenders = [];
    castListeners.sender_disconnected({ reason: 'error' });
    vi.advanceTimersByTime(30000);
    expect(castStopCalls).toBe(0);
    castListeners.sender_connected({ senderId: 'reconnected-1' });
    vi.advanceTimersByTime(45000);
    expect(castStopCalls).toBe(0);

    // Abrupt drop without reconnect -> stops after 60s
    castListeners.sender_disconnected({ reason: 'error' });
    vi.advanceTimersByTime(60000);
    expect(castStopCalls).toBe(1);

    // Explicit disconnect by last sender -> stops immediately
    castListeners.sender_disconnected({ reason: 'requested_by_sender' });
    expect(castStopCalls).toBe(2);
  });

  it('preserves waitToShowLabel across pause/resume and subsequent draws after timer expiry', async () => {
    bootReceiver();
    const items = makeReceiverItems(25);
    const labelEl = document.getElementById('stageLabel');
    const imgItem1 = items[1]; // even index + 1 => has imageDataUrl
    const imgItem2 = items[3];
    const imgItem3 = items[5];

    // Draw 1 starts with waitToShowLabel: true and 10s timer (flush image preload/decode)
    sendCast('STATE_SYNC', {
      libraryName: 'Delay Test',
      items,
      drawnKeys: [imgItem1.key],
      currentImageUrl: imgItem1.imageUrl,
      showLabel: true,
      waitToShowLabel: true,
      includeCurrentInHistory: false,
      autoDrawTimer: { active: true, paused: false, durationSec: 10, remainingSec: 10 }
    });
    await flushMicrotasks();
    expect(labelEl.style.display).toBe('none');

    // Pause at 8s left, then resume at 8s left -> label must stay hidden
    sendCast('PAUSE_STATE', {
      paused: true,
      showOverlay: true,
      autoDrawTimer: { active: true, paused: true, durationSec: 10, remainingSec: 8 }
    });
    expect(labelEl.style.display).toBe('none');

    sendCast('PAUSE_STATE', {
      paused: false,
      showOverlay: false,
      autoDrawTimer: { active: true, paused: false, durationSec: 10, remainingSec: 8 }
    });
    expect(labelEl.style.display).toBe('none');

    // Advance until remaining <= 3s -> label reveals
    vi.advanceTimersByTime(5500);
    expect(labelEl.style.display).toBe('');

    // Let Draw 1 timer expire completely
    vi.advanceTimersByTime(5000);

    // Draw 2 arrives via DRAW_UPDATE with fresh 10s timer while previous timer is expired
    sendCast('DRAW_UPDATE', {
      drawnKeys: [imgItem1.key, imgItem2.key],
      currentImageUrl: imgItem2.imageUrl,
      waitToShowLabel: true,
      includeCurrentInHistory: false,
      autoDrawTimer: { active: true, paused: false, durationSec: 10, remainingSec: 10 }
    });
    await flushMicrotasks();
    expect(labelEl.style.display).toBe('none');

    // Let Draw 2 timer expire completely
    vi.advanceTimersByTime(11000);
    expect(labelEl.style.display).toBe('');

    // Draw 3 arrives via STATE_SYNC with fresh 10s timer while previous timer is expired
    sendCast('STATE_SYNC', {
      libraryName: 'Delay Test',
      items,
      drawnKeys: [imgItem1.key, imgItem2.key, imgItem3.key],
      currentImageUrl: imgItem3.imageUrl,
      showLabel: true,
      waitToShowLabel: true,
      includeCurrentInHistory: false,
      autoDrawTimer: { active: true, paused: false, durationSec: 10, remainingSec: 10 }
    });
    await flushMicrotasks();
    expect(labelEl.style.display).toBe('none');

    // Pause then resume inside final 3s window -> reveals immediately
    sendCast('PAUSE_STATE', {
      paused: true,
      showOverlay: true,
      autoDrawTimer: { active: true, paused: true, durationSec: 10, remainingSec: 2 }
    });
    sendCast('PAUSE_STATE', {
      paused: false,
      showOverlay: false,
      autoDrawTimer: { active: true, paused: false, durationSec: 10, remainingSec: 2 }
    });
    expect(labelEl.style.display).toBe('');
  });

  it('does not cancel the pending timer rAF when a redundant AUTO_DRAW_TIMER tick arrives for the same draw', async () => {
    bootReceiver();
    const items = makeReceiverItems(25);
    const fillEl = document.getElementById('autoDrawTimerFill');

    // Start a draw with an active 10s timer
    sendCast('STATE_SYNC', {
      libraryName: 'iPad Cast Timer Test',
      items,
      drawnKeys: [items[0].key],
      autoDrawTimer: { active: true, paused: false, durationSec: 10, remainingSec: 10 }
    });

    // Before the double-rAF completes, a redundant per-second AUTO_DRAW_TIMER arrives (as iPad sends)
    sendCast('AUTO_DRAW_TIMER', {
      active: true,
      paused: false,
      durationSec: 10,
      remainingSec: 9
    });

    // Flush animation frames so the CSS transition arms
    vi.advanceTimersByTime(60);

    // Bar must have armed its linear CSS transition to -100% instead of staying frozen at 0% (100% width)
    expect(fillEl.style.transition).toMatch(/transform \d+ms linear/);
    expect(fillEl.style.transform).toBe('translate3d(-100%, 0, 0)');
  });

  it('provides Chrome 70 (Gen 1 Chromecast) vw font-size fallbacks before clamp() for BINGO overlay text', () => {
    const css = fs.readFileSync(path.resolve('web/cast-receiver/receiver.css'), 'utf8');
    expect(css).toMatch(/\.result-overlay-title\s*\{[^}]*font-size:\s*[\d.]+vw;\s*font-size:\s*clamp\(/s);
    expect(css).toMatch(/\.result-overlay-player\s*\{[^}]*font-size:\s*[\d.]+vw;\s*font-size:\s*clamp\(/s);
    expect(css).toMatch(/\.result-overlay\.is-bingo:not\(\.has-verified-card\)\s+\.result-overlay-title\s*\{[^}]*font-size:\s*[\d.]+vw;/s);
  });
});
