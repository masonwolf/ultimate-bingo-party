/**
 * Custom Bingo Studio — Second-Screen Audience Display Controller
 *
 * Renders:
 *  - Left stage (default 50%): Most recently drawn picture with label overlaid on top + Column 1-5 badge
 *  - Draggable divider (20%-80%, double-click to reset to 50/50)
 *  - Right board (default 50%): All library labels across 5 columns (black = uncalled, rainbow pastel = called)
 *  - Bottom bar: 5 most recent calls, ordered most-recent on the furthest left
 *  - Full-screen configurable flashing BINGO / No-Bingo overlay + single-screen Verify modal
 *
 * Keyboard Shortcuts (works in both 2-screen synced mode & 1-screen standalone mode):
 *  - "+" (or "=" / Numpad +): Draw Next (and dismiss any active BINGO/No-Bingo overlay)
 *  - "v": Open Verify Card modal
 *  - "x": Reset game (clears drawn calls & overlay)
 *  - "Esc": Close Verify modal or dismiss overlay
 */
(function () {
  'use strict';

  const dom = {
    title: document.getElementById('displayTitle'),
    counter: document.getElementById('displayCounter'),
    gameCodeBadge: document.getElementById('displayGameCodeBadge'),
    gameCodeUrl: document.getElementById('displayJoinUrl'),
    gameCodeVal: document.getElementById('displayGameCodeVal'),
    displayGrid: document.getElementById('displayGrid'),
    splitDivider: document.getElementById('splitDivider'),
    stageBox: document.getElementById('stageBox'),
    stageWaiting: document.getElementById('stageWaiting'),
    stageWaitingDefault: document.getElementById('stageWaitingDefault'),
    stageWaitingTitle: document.getElementById('stageWaitingTitle'),
    stageWaitingSubtitle: document.getElementById('stageWaitingSubtitle'),
    stageJoinQrWrap: document.getElementById('stageJoinQrWrap'),
    stageJoinQrBox: document.getElementById('stageJoinQrBox'),
    stageJoinQrUrl: document.getElementById('stageJoinQrUrl'),
    stageJoinQrCode: document.getElementById('stageJoinQrCode'),
    stageLobbyPlayersWrap: document.getElementById('stageLobbyPlayersWrap'),
    stageLobbyPlayersHeading: document.getElementById('stageLobbyPlayersHeading'),
    stageLobbyPlayersList: document.getElementById('stageLobbyPlayersList'),
    stageBackdrop: document.getElementById('stageBackdrop'),
    stageImageWrap: document.getElementById('stageImageWrap'),
    stageImage: document.getElementById('stageImage'),
    stageOverlay: document.getElementById('stageOverlay'),
    stageColumnBadge: document.getElementById('stageColumnBadge'),
    stageNumberBadge: document.getElementById('stageNumberBadge'),
    stageLabel: document.getElementById('stageLabel'),
    boardColumns: document.getElementById('boardColumns'),
    boardPlayersPanel: document.getElementById('boardPlayersPanel'),
    boardPlayersHeading: document.getElementById('boardPlayersHeading'),
    boardPlayersList: document.getElementById('boardPlayersList'),
    boardPlayersEmpty: document.getElementById('boardPlayersEmpty'),
    recentCallsTrack: document.getElementById('recentCallsTrack'),
    fullscreenBtn: document.getElementById('fullscreenBtn'),
    resultOverlay: document.getElementById('resultOverlay'),
    resultOverlayPlayer: document.getElementById('resultOverlayPlayer'),
    resultOverlayTitle: document.getElementById('resultOverlayTitle'),
    resultOverlayDetail: document.getElementById('resultOverlayDetail'),
    resultOverlayEndRoundBtn: document.getElementById('resultOverlayEndRoundBtn'),
    resultOverlayHints: document.getElementById('resultOverlayHints'),
    roundSummaryOverlay: document.getElementById('roundSummaryOverlay'),
    roundSummaryHeading: document.getElementById('roundSummaryHeading'),
    roundSummaryList: document.getElementById('roundSummaryList'),
    sessionOutroOverlay: document.getElementById('sessionOutroOverlay'),
    sessionOutroQrBox: document.getElementById('sessionOutroQrBox'),
    pauseOverlay: document.getElementById('pauseOverlay'),
    verifyModalBackdrop: document.getElementById('verifyModalBackdrop'),
    modalCloseBtn: document.getElementById('modalCloseBtn'),
    modalSeedInput: document.getElementById('modalSeedInput'),
    modalVerifyBtn: document.getElementById('modalVerifyBtn'),
    modalInlineFeedback: document.getElementById('modalInlineFeedback'),
    autoDrawTimerWrap: document.getElementById('autoDrawTimerWrap'),
    autoDrawTimerFill: document.getElementById('autoDrawTimerFill'),
    allDrawnOverlay: document.getElementById('allDrawnOverlay'),
    displayJoinOverlay: document.getElementById('displayJoinOverlay'),
    displayJoinForm: document.getElementById('displayJoinForm'),
    displayCodeInput: document.getElementById('displayCodeInput'),
    displayJoinBtn: document.getElementById('displayJoinBtn'),
    displayJoinError: document.getElementById('displayJoinError'),
    disconnectOverlay: document.getElementById('disconnectOverlay'),
    disconnectOverlayMsg: document.getElementById('disconnectOverlayMsg')
  };

  let lastRenderedDrawKey = null;
  let lastSeenCallKey = null;
  let currentCallShownAtMs = 0;
  let labelRevealCheckTimer = null;
  let finalDrawExpiryCheckTimer = null;
  let allDrawnOverlayTimer = null;
  let allDrawnCompletedPerfMs = 0;
  let autoDrawTimerMeta = { active: false, paused: false, durationMs: 0, remainingMs: 0, startPerfMs: 0, nextAtMs: 0 };
  let lastRenderedQrUrl = null;
  let lastState = null;
  const preloadedImageUrls = new Set();
  let receivedCallerState = false;
  let lastCallerContactTs = 0;
  let lastStudioPingAt = 0;
  let lastRemoteSuccessAt = 0;
  let hostExplicitlyDisconnected = false;
  let remoteSessionEnded = false;
  let sessionOutroQrRendered = false;
  let hasEverConnected = false;
  let isDisconnectOverlayShown = false;
  let remotePollIntervalMs = 700;
  let remotePollFailedCount = 0;
  let overlayTimerA = null;
  let overlayTimerB = null;
  let currentRoundSummary = null;
  let currentCustomOverlay = null;
  let currentPauseState = { paused: false, showOverlay: false };

  function clearOverlayTimers() {
    if (overlayTimerA !== null) {
      clearTimeout(overlayTimerA);
      overlayTimerA = null;
    }
    if (overlayTimerB !== null) {
      clearTimeout(overlayTimerB);
      overlayTimerB = null;
    }
  }

  function safeCssImageUrl(rawUrl) {
    const url = String(rawUrl || '').trim();
    if (!url || /["'\\()\r\n]/.test(url)) return '';
    if (!/^(https:\/\/|(\.\.\/)?assets\/curated\/|(\.\.\/)?assets\/branding\/)/i.test(url)) return '';
    return url;
  }

  // Read optional ?code=XXXX directly from the display URL (works even across devices/browsers)
  const urlGameCode = (function () {
    try {
      const p = new URLSearchParams(window.location.search);
      const raw = (p.get('code') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      return (raw.length >= 3 && raw.length <= 10) ? raw : null;
    } catch (e) {
      return null;
    }
  })();

  function readLocalStorageGameCode() {
    return null;
  }

  // Standalone 1-screen local cache (loaded from IndexedDB)
  let localLib = null;
  let localGameState = { libraryId: null, drawnKeys: [] };
  let localDisplayConfig = {};
  let localFreeSpace = true;
  let localOverlayState = null;
  let localPublishedGame = null;

  function isLocalStudioConnected() {
    return lastStudioPingAt > 0 && (Date.now() - lastStudioPingAt) < 12000 && !hostExplicitlyDisconnected;
  }

  function isRemoteSessionConnected() {
    return Boolean(activeRemoteCode) && lastRemoteSuccessAt > 0 && (Date.now() - lastRemoteSuccessAt) < 12000 && !remoteSessionEnded;
  }

  function isCallerConnected() {
    return isLocalStudioConnected() || isRemoteSessionConnected();
  }

  function showDisconnectOverlay(reason) {
    if (!dom.disconnectOverlay) return;
    if (dom.disconnectOverlayMsg) {
      if (reason === 'ended') {
        dom.disconnectOverlayMsg.textContent = 'This game session has ended or expired. Close this window or start a new session in Studio to reconnect.';
      } else if (reason === 'host_signed_out') {
        dom.disconnectOverlayMsg.textContent = 'Host signed out or session timed out. Sign back in to Studio to reconnect automatically, or close this window and relaunch Audience Display.';
      } else {
        dom.disconnectOverlayMsg.textContent = 'Host session timed out or disconnected. Waiting to reconnect automatically — if you signed out, sign back in to Studio or close this window and relaunch Audience Display.';
      }
    }
    dom.disconnectOverlay.hidden = false;
    dom.disconnectOverlay.style.display = 'flex';
    isDisconnectOverlayShown = true;
  }

  function hideDisconnectOverlay() {
    if (!dom.disconnectOverlay) return;
    dom.disconnectOverlay.style.display = 'none';
    dom.disconnectOverlay.hidden = true;
    isDisconnectOverlayShown = false;
  }

  function setRemotePollInterval(ms) {
    if (!activeRemoteCode || remoteSessionEnded) return;
    const nextMs = Number(ms) || 700;
    if (remotePollTimer !== null && remotePollIntervalMs === nextMs) return;
    stopRemotePolling();
    remotePollIntervalMs = nextMs;
    remotePollTimer = setInterval(pollRemoteDisplayOnce, nextMs);
  }

  function checkConnectionWatchdog() {
    if (dom.displayJoinOverlay && dom.displayJoinOverlay.style.display === 'flex') {
      if (isDisconnectOverlayShown) hideDisconnectOverlay();
      return;
    }
    if (remoteSessionEnded || currentRoundSummary) {
      if (isDisconnectOverlayShown) hideDisconnectOverlay();
      return;
    }
    const localOk = isLocalStudioConnected();
    const remoteOk = isRemoteSessionConnected();
    if (localOk || remoteOk) {
      if (isDisconnectOverlayShown) {
        hideDisconnectOverlay();
        sync.send('REQUEST_STATE', { ts: Date.now() });
        if (activeRemoteCode && !remoteSessionEnded) {
          setRemotePollInterval(700);
        }
      }
      return;
    }
    if (!hasEverConnected && !urlGameCode) return;
    if (!hasEverConnected && urlGameCode && !remoteSessionEnded && remotePollFailedCount < 2) return;

    const reason = (hostExplicitlyDisconnected && !remoteOk) ? 'host_signed_out' : 'timeout';
    showDisconnectOverlay(reason);
    if (activeRemoteCode && !remoteSessionEnded) {
      setRemotePollInterval(3000);
    }
  }

  let autoDrawRafId = null;

  function stopAutoDrawRaf() {
    if (autoDrawRafId !== null) {
      cancelAnimationFrame(autoDrawRafId);
      autoDrawRafId = null;
    }
  }

  function stopLabelRevealTimer() {
    if (labelRevealCheckTimer !== null) {
      clearInterval(labelRevealCheckTimer);
      labelRevealCheckTimer = null;
    }
  }

  function stopFinalDrawExpiryTimer() {
    if (finalDrawExpiryCheckTimer !== null) {
      clearInterval(finalDrawExpiryCheckTimer);
      finalDrawExpiryCheckTimer = null;
    }
  }

  function hideAllDrawnOverlay() {
    if (!dom.allDrawnOverlay) return;
    dom.allDrawnOverlay.style.display = 'none';
    dom.allDrawnOverlay.hidden = true;
  }

  function clearAllDrawnOverlayState() {
    if (allDrawnOverlayTimer !== null) {
      clearTimeout(allDrawnOverlayTimer);
      allDrawnOverlayTimer = null;
    }
    allDrawnCompletedPerfMs = 0;
    hideAllDrawnOverlay();
  }

  function syncAllDrawnOverlay(isFinalDrawCompleted) {
    if (!isFinalDrawCompleted) {
      clearAllDrawnOverlayState();
      return;
    }
    if (allDrawnCompletedPerfMs <= 0) {
      allDrawnCompletedPerfMs = performance.now();
    }
    const elapsed = performance.now() - allDrawnCompletedPerfMs;
    const waitMs = Math.max(0, 5000 - elapsed);
    if (waitMs <= 0) {
      if (allDrawnOverlayTimer !== null) {
        clearTimeout(allDrawnOverlayTimer);
        allDrawnOverlayTimer = null;
      }
      if (dom.allDrawnOverlay) {
        dom.allDrawnOverlay.hidden = false;
        dom.allDrawnOverlay.style.display = 'flex';
      }
      return;
    }
    hideAllDrawnOverlay();
    if (allDrawnOverlayTimer === null) {
      allDrawnOverlayTimer = setTimeout(function () {
        allDrawnOverlayTimer = null;
        if (allDrawnCompletedPerfMs > 0 && dom.allDrawnOverlay) {
          dom.allDrawnOverlay.hidden = false;
          dom.allDrawnOverlay.style.display = 'flex';
        }
      }, waitMs);
    }
  }

  function getAutoDrawRemainingMs() {
    if (!autoDrawTimerMeta.active) return 0;
    if (autoDrawTimerMeta.paused || (currentPauseState && currentPauseState.paused)) {
      return Math.max(0, autoDrawTimerMeta.remainingMs);
    }
    return Math.max(0, autoDrawTimerMeta.remainingMs - (performance.now() - autoDrawTimerMeta.startPerfMs));
  }

  function ensureFinalDrawExpiryTimer(shouldWatch) {
    if (!shouldWatch) {
      stopFinalDrawExpiryTimer();
      return;
    }
    if (finalDrawExpiryCheckTimer !== null) return;
    finalDrawExpiryCheckTimer = setInterval(function () {
      if (!lastState) {
        stopFinalDrawExpiryTimer();
        return;
      }
      const dItems = Array.isArray(lastState.drawnItems) ? lastState.drawnItems : [];
      const aItems = Array.isArray(lastState.allItems) ? lastState.allItems : [];
      const allDrawnNow = aItems.length > 0 && dItems.length >= aItems.length;
      if (!allDrawnNow || !autoDrawTimerMeta.active) {
        stopFinalDrawExpiryTimer();
        return;
      }
      if (autoDrawTimerMeta.paused || (currentPauseState && currentPauseState.paused)) {
        return;
      }
      if (getAutoDrawRemainingMs() <= 0) {
        stopFinalDrawExpiryTimer();
        renderState(lastState, { keepTimer: true });
      }
    }, 250);
  }

  function resolveLabelRevealFlags(st) {
    const cfg = (st && st.displayConfig) || localDisplayConfig || {};
    const showColumn = (st && typeof st.showColumn === 'boolean')
      ? st.showColumn
      : (typeof cfg.showColumn === 'boolean' ? cfg.showColumn : true);
    const waitToShowColumn = (st && typeof st.waitToShowColumn === 'boolean')
      ? st.waitToShowColumn
      : (typeof cfg.waitToShowColumn === 'boolean' ? cfg.waitToShowColumn : false);
    const showLabel = (st && typeof st.showLabel === 'boolean')
      ? st.showLabel
      : (typeof cfg.showLabel === 'boolean' ? cfg.showLabel : true);
    const waitToShowLabel = (st && typeof st.waitToShowLabel === 'boolean')
      ? st.waitToShowLabel
      : (typeof cfg.waitToShowLabel === 'boolean' ? cfg.waitToShowLabel : false);
    const showNumber = (st && typeof st.showNumber === 'boolean')
      ? st.showNumber
      : (typeof cfg.showNumberOnOverlay === 'boolean' ? cfg.showNumberOnOverlay : false);
    const includeCurrentInHistory = (st && typeof st.includeCurrentInHistory === 'boolean')
      ? st.includeCurrentInHistory
      : (typeof cfg.includeCurrentInHistory === 'boolean' ? cfg.includeCurrentInHistory : true);
    return {
      showColumn: showColumn,
      waitToShowColumn: waitToShowColumn,
      showLabel: showLabel,
      waitToShowLabel: waitToShowLabel,
      showNumber: showNumber,
      includeCurrentInHistory: includeCurrentInHistory
    };
  }

  function isWithinWaitRevealWindow(st) {
    const explicitNextAt = Number((st && st.autoDrawNextAtMs) || autoDrawTimerMeta.nextAtMs || 0);
    if (autoDrawTimerMeta.active || explicitNextAt > 0) {
      if (autoDrawTimerMeta.paused || (currentPauseState && currentPauseState.paused)) return true;
      const remainingMs = autoDrawTimerMeta.active
        ? (autoDrawTimerMeta.remainingMs - (performance.now() - autoDrawTimerMeta.startPerfMs))
        : (explicitNextAt - Date.now());
      return remainingMs > 3000;
    }
    if (currentPauseState && currentPauseState.paused) return true;
    if (currentCallShownAtMs <= 0) return false;
    return (Date.now() - currentCallShownAtMs) < 3000;
  }

  function shouldHideCurrentColumn(st, currentItem, forceRevealFinal) {
    if (!currentItem) return false;
    const flags = resolveLabelRevealFlags(st);
    if (!flags.showColumn) return true;
    if (forceRevealFinal) return false;
    if (!flags.waitToShowColumn) return false;
    return isWithinWaitRevealWindow(st);
  }

  function shouldHideCurrentLabel(st, currentItem, forceRevealFinal) {
    if (!currentItem) return false;
    if (forceRevealFinal) return false;
    const hasImage = Boolean(currentItem.imageDataUrl && String(currentItem.imageDataUrl).trim() !== '');
    if (!hasImage) return false; // Text-only items always show their label
    const flags = resolveLabelRevealFlags(st);
    if (!flags.showLabel) return true;
    if (!flags.waitToShowLabel) return false;
    return isWithinWaitRevealWindow(st);
  }

  function ensureLabelRevealTimer(shouldWait) {
    if (!shouldWait) {
      stopLabelRevealTimer();
      return;
    }
    if (labelRevealCheckTimer !== null) return;
    labelRevealCheckTimer = setInterval(function () {
      if (!lastState) {
        stopLabelRevealTimer();
        return;
      }
      const dItems = Array.isArray(lastState.drawnItems) ? lastState.drawnItems : [];
      const cur = lastState.currentItem || (dItems.length ? dItems[dItems.length - 1] : null);
      if (!cur) {
        stopLabelRevealTimer();
        return;
      }
      const flags = resolveLabelRevealFlags(lastState);
      const waitingForLabel = flags.showLabel && flags.waitToShowLabel && shouldHideCurrentLabel(lastState, cur);
      const waitingForColumn = flags.showColumn && flags.waitToShowColumn && shouldHideCurrentColumn(lastState, cur);
      if (!waitingForLabel && !waitingForColumn) {
        stopLabelRevealTimer();
        renderState(lastState, { keepTimer: true });
      }
    }, 250);
  }

  function applyAutoDrawTimer(timer) {
    if (!dom.autoDrawTimerWrap || !dom.autoDrawTimerFill) return;
    stopAutoDrawRaf();
    if (!timer || !timer.active || !(Number(timer.durationSec) > 0)) {
      autoDrawTimerMeta = { active: false, paused: false, durationMs: 0, remainingMs: 0, startPerfMs: 0, nextAtMs: 0 };
      dom.autoDrawTimerWrap.style.display = 'none';
      dom.autoDrawTimerFill.classList.remove('is-paused');
      dom.autoDrawTimerFill.style.width = '0%';
      return;
    }
    const durationMs = Number(timer.durationSec) * 1000;
    const remainingMs = Math.max(0, (Number(timer.remainingSec) || 0) * 1000);
    const startFrac = Math.max(0, Math.min(1, remainingMs / durationMs));
    const startedAt = performance.now();
    autoDrawTimerMeta = {
      active: true,
      paused: Boolean(timer.paused),
      durationMs: durationMs,
      remainingMs: remainingMs,
      startPerfMs: startedAt,
      nextAtMs: Number(timer.nextAtMs) || 0
    };
    dom.autoDrawTimerWrap.style.display = 'block';
    dom.autoDrawTimerFill.style.width = (startFrac * 100).toFixed(3) + '%';

    if (timer.paused || remainingMs <= 0) {
      dom.autoDrawTimerFill.classList.add('is-paused');
      return;
    }

    dom.autoDrawTimerFill.classList.remove('is-paused');
    function tick(now) {
      const elapsed = now - startedAt;
      const leftMs = Math.max(0, remainingMs - elapsed);
      const frac = Math.max(0, Math.min(1, leftMs / durationMs));
      dom.autoDrawTimerFill.style.width = (frac * 100).toFixed(3) + '%';
      if (leftMs > 0) {
        autoDrawRafId = requestAnimationFrame(tick);
      } else {
        autoDrawRafId = null;
      }
    }
    autoDrawRafId = requestAnimationFrame(tick);
  }

  function applyTheme(theme) {
    document.body.classList.remove('theme-dark', 'theme-light', 'theme-hall');
    if (theme === 'light') document.body.classList.add('theme-light');
    else if (theme === 'hall') document.body.classList.add('theme-hall');
    else document.body.classList.add('theme-dark');
  }

  function itemKey(it) {
    if (!it) return '';
    if (it.key) return it.key;
    return String(Number(it.number)) + '|' + String(it.label || '').trim().toLowerCase();
  }

  const preloadedImageCache = new Map();
  let pendingDisplayTimer = null;

  function preloadImages(items) {
    if (!Array.isArray(items)) return;
    items.forEach(function (item) {
      const imageUrl = String((item && item.imageDataUrl) || '').trim();
      if (!imageUrl || preloadedImageUrls.has(imageUrl)) return;
      preloadedImageUrls.add(imageUrl);
      const image = new Image();
      image.decoding = 'async';
      preloadedImageCache.set(imageUrl, image);
      image.onload = function () {
        if (typeof image.decode === 'function') {
          image.decode().catch(function () {});
        }
      };
      image.onerror = function () {
        preloadedImageUrls.delete(imageUrl);
        preloadedImageCache.delete(imageUrl);
      };
      image.src = imageUrl;
    });
  }

  /**
   * Compute one uniform font size for ALL cells on the 5-column flashboard
   * based on available cell height. Labels longer than their cell cleanly clip
   * at the right boundary via CSS overflow: hidden / text-overflow: clip.
   */
  function fitBoardText() {
    const sampleCell = dom.boardColumns.querySelector('.board-cell:not(.filler)');
    if (!sampleCell) return;

    const cellH = sampleCell.getBoundingClientRect().height;
    if (cellH <= 0) return;

    const scale = Math.max(0.5, Math.min(2.0, parseFloat(localDisplayConfig.boardFontScale) || 1.0));
    // Calibrated so 100% equals the previous 75% size (compact, readable baseline; scales 50%–200% from here)
    const basePx = Math.max(7.1, Math.min(16.5, cellH * 0.39));
    const maxAllowed = Math.max(8, cellH * 0.9);
    const uniformPx = Math.max(5.5, Math.min(maxAllowed, Math.min(36, basePx * scale)));
    dom.boardColumns.style.setProperty('--board-font-size', uniformPx.toFixed(1) + 'px');
  }

  /**
   * Draggable 50/50 split divider between current call picture (left)
   * and labels flashboard (right). Persists preference in localStorage;
   * double-click resets cleanly to 50%.
   */
  function setupSplitDivider() {
    const SPLIT_STORAGE_KEY = 'custom-bingo-display-split-pct';
    let currentPct = 50;

    function applySplit(pct, save) {
      currentPct = Math.max(20, Math.min(80, Math.round(pct * 10) / 10));
      dom.displayGrid.style.setProperty('--split-left', currentPct + '%');
      if (save) {
        try { localStorage.setItem(SPLIT_STORAGE_KEY, String(currentPct)); } catch (e) {}
      }
    }

    try {
      const saved = parseFloat(localStorage.getItem(SPLIT_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 20 && saved <= 80) {
        applySplit(saved, false);
      } else {
        applySplit(50, false);
      }
    } catch (e) {
      applySplit(50, false);
    }

    let dragging = false;

    dom.splitDivider.addEventListener('pointerdown', function (evt) {
      dragging = true;
      document.body.classList.add('is-resizing');
      dom.splitDivider.setPointerCapture(evt.pointerId);
      evt.preventDefault();
    });

    dom.splitDivider.addEventListener('pointermove', function (evt) {
      if (!dragging) return;
      const rect = dom.displayGrid.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((evt.clientX - rect.left) / rect.width) * 100;
      applySplit(pct, false);
    });

    function stopDrag() {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('is-resizing');
      applySplit(currentPct, true);
    }

    dom.splitDivider.addEventListener('pointerup', stopDrag);
    dom.splitDivider.addEventListener('pointercancel', stopDrag);

    dom.splitDivider.addEventListener('dblclick', function () {
      applySplit(50, true);
    });
  }

  setupSplitDivider();

  function resolveColumnLabels(arr) {
    if (window.BingoCore && window.BingoCore.resolveColumnShortCodes) {
      return window.BingoCore.resolveColumnShortCodes(arr);
    }
    const defaults = ['B', 'I', 'N', 'G', 'O'];
    const out = [];
    for (let i = 0; i < 5; i++) {
      const raw = (Array.isArray(arr) && arr[i] !== undefined && arr[i] !== null) ? String(arr[i]).trim() : '';
      out.push(raw || defaults[i]);
    }
    return out;
  }

  function resolveColumnFullNames(arr) {
    if (window.BingoCore && window.BingoCore.resolveColumnFullNames) {
      return window.BingoCore.resolveColumnFullNames(arr);
    }
    const out = [];
    for (let i = 0; i < 5; i++) {
      const raw = (Array.isArray(arr) && arr[i] !== undefined && arr[i] !== null) ? String(arr[i]).trim() : '';
      out.push(raw);
    }
    return out;
  }

  function resolveColumnColors(arr) {
    if (window.BingoCore && window.BingoCore.resolveColumnColors) {
      return window.BingoCore.resolveColumnColors(arr);
    }
    const defaults = ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'];
    const out = [];
    for (let i = 0; i < 5; i++) {
      const raw = (Array.isArray(arr) && arr[i] !== undefined && arr[i] !== null) ? String(arr[i]).trim() : '';
      out.push(/^#[0-9a-fA-F]{6}$/.test(raw) ? raw : defaults[i]);
    }
    return out;
  }

  function applyColumnColorsToRoot(colors) {
    const resolved = resolveColumnColors(colors);
    const root = document.documentElement;
    for (let i = 0; i < 5; i++) {
      const hex = resolved[i];
      const text = (window.BingoCore && window.BingoCore.getContrastTextColor)
        ? window.BingoCore.getContrastTextColor(hex)
        : '#111827';
      root.style.setProperty('--col' + (i + 1) + '-bg', hex);
      root.style.setProperty('--col' + (i + 1) + '-text', text);
    }
    return resolved;
  }

  function renderBoard(allItems, calledKeySet, currentKey, columnLabels, columnFullNames) {
    if (!Array.isArray(allItems) || allItems.length === 0) {
      dom.boardColumns.innerHTML = '<div class="board-empty">Load a library in the Caller Console to show all labels here.</div>';
      return;
    }

    const colNames = resolveColumnLabels(columnLabels);
    const colFull = resolveColumnFullNames(columnFullNames);
    const cols = [[], [], [], [], []];
    for (let i = 0; i < allItems.length; i++) {
      const it = allItems[i];
      const cIdx = Math.max(0, Math.min(4, (Number(it.column) || 1) - 1));
      cols[cIdx].push(it);
    }

    let maxRows = 1;
    for (let c = 0; c < 5; c++) {
      cols[c].sort(function (a, b) {
        const diff = Number(a.number) - Number(b.number);
        if (diff !== 0) return diff;
        return String(a.label || '').localeCompare(String(b.label || ''));
      });
      if (cols[c].length > maxRows) maxRows = cols[c].length;
    }

    const frag = document.createDocumentFragment();
    for (let c = 0; c < 5; c++) {
      const colNum = c + 1;
      const colWrap = document.createElement('div');
      colWrap.className = 'board-col';

      const hdr = document.createElement('div');
      hdr.className = 'board-col-header col-' + colNum;
      hdr.textContent = colNames[c];
      hdr.title = colFull[c] ? (colNames[c] + ' — ' + colFull[c]) : colNames[c];
      colWrap.appendChild(hdr);

      const cellsWrap = document.createElement('div');
      cellsWrap.className = 'board-col-cells';
      cellsWrap.style.gridTemplateRows = 'repeat(' + maxRows + ', minmax(0, 1fr))';

      for (let r = 0; r < maxRows; r++) {
        const cell = document.createElement('div');
        if (r < cols[c].length) {
          const it = cols[c][r];
          const k = itemKey(it);
          const isCalled = calledKeySet.has(k);
          const isLatest = currentKey && k === currentKey;

          cell.className = 'board-cell col-' + colNum +
            (isCalled ? ' called' : '') +
            (isLatest ? ' latest' : '');
          cell.title = '#' + it.number + ' — ' + it.label;

          const span = document.createElement('span');
          span.className = 'board-cell-text';
          span.textContent = it.label;
          cell.appendChild(span);
        } else {
          cell.className = 'board-cell filler';
        }
        cellsWrap.appendChild(cell);
      }

      colWrap.appendChild(cellsWrap);
      frag.appendChild(colWrap);
    }

    dom.boardColumns.innerHTML = '';
    dom.boardColumns.appendChild(frag);

    fitBoardText();
    requestAnimationFrame(fitBoardText);
  }

  function renderRecentCallsBar(drawnItems, includeCurrent, columnLabels) {
    const colNames = resolveColumnLabels(columnLabels);
    const allDrawn = Array.isArray(drawnItems) ? drawnItems : [];
    const pool = (includeCurrent === false && allDrawn.length > 0)
      ? allDrawn.slice(0, -1)
      : allDrawn;
    const recent = pool.slice(-5).reverse();
    const frag = document.createDocumentFragment();

    for (let i = 0; i < 5; i++) {
      const slot = document.createElement('div');
      if (i < recent.length) {
        const it = recent[i];
        const colNum = Math.max(1, Math.min(5, Number(it.column) || 1));
        slot.className = 'recent-slot col-' + colNum + (i === 0 && includeCurrent !== false ? ' most-recent' : '');

        const tag = document.createElement('span');
        tag.className = 'recent-col-tag';
        tag.textContent = colNames[colNum - 1];

        const lbl = document.createElement('span');
        lbl.className = 'recent-label';
        lbl.textContent = it.label;

        slot.appendChild(tag);
        slot.appendChild(lbl);
      } else {
        slot.className = 'recent-slot empty';
        slot.innerHTML = '<span class="recent-empty-dash">—</span>';
      }
      frag.appendChild(slot);
    }

    dom.recentCallsTrack.innerHTML = '';
    dom.recentCallsTrack.appendChild(frag);
  }

  function renderPauseOverlay() {
    if (!dom.pauseOverlay) return;
    const ps = currentPauseState;
    const visible = Boolean(ps && ps.paused && ps.showOverlay && !currentRoundSummary);
    if (!visible) {
      dom.pauseOverlay.style.display = 'none';
      dom.pauseOverlay.style.visibility = 'hidden';
      dom.pauseOverlay.hidden = true;
      return;
    }
    dom.pauseOverlay.hidden = false;
    dom.pauseOverlay.style.visibility = 'visible';
    dom.pauseOverlay.style.display = 'flex';
  }

  function renderRoundSummaryOverlay(rs) {
    if (!dom.roundSummaryOverlay) return;
    if (!rs) {
      dom.roundSummaryOverlay.style.display = 'none';
      dom.roundSummaryOverlay.style.visibility = 'hidden';
      dom.roundSummaryOverlay.hidden = true;
      dom.roundSummaryList.innerHTML = '';
      return;
    }
    const rnd = Number(rs.roundNumber) || 1;
    const winners = Array.isArray(rs.winners) ? rs.winners : [];
    const trophyEl = dom.roundSummaryOverlay.querySelector('.trophy-wrap');
    if (trophyEl) trophyEl.style.display = winners.length === 0 ? 'none' : '';
    dom.roundSummaryHeading.textContent = winners.length === 0 ? 'Round Complete' : ('Round ' + rnd + ' Champions');
    const frag = document.createDocumentFragment();
    if (winners.length === 0) {
      // No winner: just the Round Complete message (no trophy, no list)
    } else {
      winners.forEach(function (w, idx) {
        const li = document.createElement('li');
        li.className = 'round-summary-item';
        const left = document.createElement('span');
        left.className = 'round-summary-rank-name';
        const rawName = String((w && (w.playerName || w.displayName)) || '').trim();
        const pName = (rawName || (w && w.winningSeed ? ('Card #' + Number(w.winningSeed)) : 'Player')).toUpperCase();
        left.textContent = (idx + 1) + '. ' + pName;
        li.appendChild(left);
        if (w && w.linesText) {
          const right = document.createElement('span');
          right.className = 'round-summary-meta';
          const rawLt = String(w.linesText).trim();
          right.textContent = rawLt.indexOf(',') !== -1 ? 'Multiple' : rawLt;
          li.appendChild(right);
        }
        frag.appendChild(li);
      });
    }
    dom.roundSummaryList.innerHTML = '';
    dom.roundSummaryList.appendChild(frag);
    dom.roundSummaryOverlay.hidden = false;
    dom.roundSummaryOverlay.style.visibility = 'visible';
    dom.roundSummaryOverlay.style.display = 'flex';
  }

  function renderSessionOutroOverlay(visible) {
    if (!dom.sessionOutroOverlay) return;
    if (!visible) {
      dom.sessionOutroOverlay.style.display = 'none';
      dom.sessionOutroOverlay.style.visibility = 'hidden';
      dom.sessionOutroOverlay.hidden = true;
      return;
    }
    if (dom.roundSummaryOverlay) {
      dom.roundSummaryOverlay.style.display = 'none';
      dom.roundSummaryOverlay.style.visibility = 'hidden';
      dom.roundSummaryOverlay.hidden = true;
    }
    if (dom.pauseOverlay) {
      dom.pauseOverlay.style.display = 'none';
      dom.pauseOverlay.style.visibility = 'hidden';
      dom.pauseOverlay.hidden = true;
    }
    if (dom.resultOverlay) {
      dom.resultOverlay.style.display = 'none';
      dom.resultOverlay.style.visibility = 'hidden';
      dom.resultOverlay.hidden = true;
      dom.resultOverlay.classList.remove('is-bingo', 'is-no-bingo', 'is-verifying', 'is-false-x');
    }
    if (!sessionOutroQrRendered && dom.sessionOutroQrBox && window.BingoQR) {
      try {
        dom.sessionOutroQrBox.innerHTML = window.BingoQR.toSvgString('https://spotlightbingo.com', { quietZone: 4 });
        sessionOutroQrRendered = true;
      } catch (e) {
        dom.sessionOutroQrBox.innerHTML = '';
      }
    }
    dom.sessionOutroOverlay.hidden = false;
    dom.sessionOutroOverlay.style.visibility = 'visible';
    dom.sessionOutroOverlay.style.display = 'flex';
  }

  function renderOverlayVerifiedCard(overlayState, cfg) {
    try {
    const existing = dom.resultOverlay ? dom.resultOverlay.querySelector('.verify-overlay-card') : null;
    const st = overlayState ? String(overlayState.type || overlayState.status || '').toLowerCase() : '';
    const seed = overlayState && Number(overlayState.seed) > 0 ? Number(overlayState.seed) : 0;
    const cardEnabled = !(cfg && cfg.showVerifiedCardOnDisplay === false);
    const shouldShow = Boolean(
      dom.resultOverlay &&
      cardEnabled &&
      (st === 'bingo' || st === 'no-bingo') &&
      seed > 0 &&
      window.BingoCore && typeof window.BingoCore.verifyCardBingo === 'function' &&
      lastState && Array.isArray(lastState.allItems) && lastState.allItems.length >= 24
    );
    if (!shouldShow) {
      if (existing) existing.remove();
      return;
    }

    const drawnKeys = new Set();
    (lastState.drawnItems || []).forEach(function (it) {
      if (it) drawnKeys.add(it.key || itemKey(it));
    });
    const freeSpace = (typeof overlayState.hasFreeSpace === 'boolean')
      ? overlayState.hasFreeSpace
      : (lastState.freeSpace !== false);
    const check = window.BingoCore.verifyCardBingo(lastState.allItems, seed, drawnKeys, {
      freeSpace: freeSpace,
      freeText: 'FREE'
    });
    const cells = (check && check.card && Array.isArray(check.card.cells)) ? check.card.cells : [];
    if (cells.length === 0) {
      if (existing) existing.remove();
      return;
    }
    const colLabels = resolveColumnLabels(lastState.columnLabels);
    const colColors = resolveColumnColors(lastState.columnColors);
    const winSet = new Set();
    if (check.hasBingo && Array.isArray(check.winningLines)) {
      check.winningLines.forEach(function (line) {
        if (line && Array.isArray(line.indices)) {
          line.indices.forEach(function (idx) { winSet.add(idx); });
        }
      });
    }

    const wrap = existing || document.createElement('div');
    wrap.className = 'verify-overlay-card';
    wrap.style.cssText = 'margin-top: 4px; flex: 0 0 auto; width: min(760px, 90vw); max-width: min(760px, 90vw); background: rgba(15,23,42,0.94); border: 2px solid rgba(255,255,255,0.22); border-radius: 14px; padding: 10px; box-shadow: 0 16px 40px rgba(0,0,0,0.45);';
    wrap.innerHTML = '';

    const hdrGrid = document.createElement('div');
    hdrGrid.style.cssText = 'display:grid; grid-template-columns:repeat(5, minmax(0, 1fr)); gap:6px; margin-bottom:6px;';
    for (let c = 0; c < 5; c++) {
      const hdr = document.createElement('div');
      hdr.style.cssText = 'text-align:center; font-weight:900; font-size:15px; padding:5px 4px; border-radius:7px; background:' + colColors[c] + '; color:#0f172a; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
      hdr.textContent = colLabels[c];
      hdrGrid.appendChild(hdr);
    }
    wrap.appendChild(hdrGrid);

    const cellsWrap = document.createElement('div');
    cellsWrap.style.cssText = 'position:relative; display:grid; grid-template-columns:repeat(5, minmax(0, 1fr)); gap:6px;';
    cells.forEach(function (cell, idx) {
      const d = document.createElement('div');
      const isWin = winSet.has(idx);
      const isMatched = Boolean(cell.isFree || cell.matched);
      let bg = 'rgba(255,255,255,0.08)';
      let fg = '#f8fafc';
      let border = '1px solid rgba(255,255,255,0.14)';
      if (isWin) {
        bg = '#fbbf24';
        fg = '#0f172a';
        border = '2px solid #fef08a';
      } else if (isMatched) {
        bg = 'rgba(34,197,94,0.28)';
        fg = '#dcfce7';
        border = '1px solid rgba(74,222,128,0.65)';
      }
      d.style.cssText = 'min-height: clamp(38px, 6.2vh, 58px); display: flex; align-items: center; justify-content: center; text-align: center; padding: 4px 6px; border-radius: 7px; font-weight: 800; font-size: clamp(11px, 1.55vh, 16px); line-height: 1.15; word-break: break-word; overflow: hidden; background:' + bg + '; color:' + fg + '; border:' + border + ';';
      d.textContent = cell.isFree ? 'FREE' : (cell.label || String(cell.number || ''));
      cellsWrap.appendChild(d);
    });

    const SVG_NS = 'http://www.w3.org/2000/svg';
    const addLine = function (svg, x1, y1, x2, y2, stroke, width) {
      const el = document.createElementNS(SVG_NS, 'line');
      el.setAttribute('x1', String(x1));
      el.setAttribute('y1', String(y1));
      el.setAttribute('x2', String(x2));
      el.setAttribute('y2', String(y2));
      el.setAttribute('stroke', stroke);
      el.setAttribute('stroke-width', String(width));
      el.setAttribute('stroke-linecap', 'round');
      el.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.appendChild(el);
    };

    if (st === 'bingo' && Array.isArray(check.winningLines) && check.winningLines.length > 0) {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('viewBox', '0 0 100 100');
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.style.cssText = 'position:absolute; inset:0; width:100%; height:100%; pointer-events:none; z-index:1;';
      let drewLine = false;
      check.winningLines.forEach(function (line) {
        if (!line || !Array.isArray(line.indices) || line.indices.length !== 5) return;
        const rows = new Set(line.indices.map(function (idx) { return Math.floor(idx / 5); }));
        const cols = new Set(line.indices.map(function (idx) { return idx % 5; }));
        const isMainDiag = line.indices.every(function (idx) { return idx % 6 === 0; });
        const isAntiDiag = line.indices.every(function (idx) { return idx % 4 === 0 && idx > 0 && idx < 24; });
        if (rows.size !== 1 && cols.size !== 1 && !isMainDiag && !isAntiDiag) return;
        const i0 = Math.min.apply(null, line.indices);
        const i1 = Math.max.apply(null, line.indices);
        const x1 = ((i0 % 5) + 0.5) * 20;
        const y1 = (Math.floor(i0 / 5) + 0.5) * 20;
        const x2 = ((i1 % 5) + 0.5) * 20;
        const y2 = (Math.floor(i1 / 5) + 0.5) * 20;
        addLine(svg, x1, y1, x2, y2, 'rgba(220, 38, 38, 0.55)', 6);
        drewLine = true;
      });
      if (drewLine) cellsWrap.appendChild(svg);
    } else if (st === 'no-bingo') {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('viewBox', '0 0 100 100');
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.style.cssText = 'position:absolute; inset:0; width:100%; height:100%; pointer-events:none; z-index:1;';
      addLine(svg, 8, 8, 92, 92, 'rgba(239, 68, 68, 0.72)', 10);
      addLine(svg, 92, 8, 8, 92, 'rgba(239, 68, 68, 0.72)', 10);
      cellsWrap.appendChild(svg);
    }

    wrap.appendChild(cellsWrap);
    if (!existing) {
      dom.resultOverlay.appendChild(wrap);
    }
    } catch (err) {
      console.error('[OverlayCard]', err);
    }
  }

  function renderResultOverlay(overlayState, cfg) {
    const flashEnabled = cfg.enableBingoFlash !== false;
    const cardEnabled = cfg.showVerifiedCardOnDisplay !== false;
    const st = overlayState ? String(overlayState.type || overlayState.status || '').toLowerCase() : '';
    if (!overlayState || (!flashEnabled && !cardEnabled && st !== 'verifying' && st !== 'false_x')) {
      renderOverlayVerifiedCard(null, cfg);
      dom.resultOverlay.style.display = 'none';
      dom.resultOverlay.style.visibility = 'hidden';
      dom.resultOverlay.hidden = true;
      dom.resultOverlay.classList.remove('is-bingo', 'is-no-bingo', 'is-verifying', 'is-false-x', 'no-flash');
      dom.resultOverlayTitle.textContent = '';
      dom.resultOverlayTitle.style.display = '';
      dom.resultOverlayDetail.textContent = '';
      if (dom.resultOverlayPlayer) {
        dom.resultOverlayPlayer.textContent = '';
        dom.resultOverlayPlayer.style.display = 'none';
      }
      if (dom.resultOverlayEndRoundBtn) {
        dom.resultOverlayEndRoundBtn.style.display = 'none';
      }
      return;
    }

    const isVerifying = st === 'verifying';
    const isFalseX = st === 'false_x';
    const isBingo = st === 'bingo';
    if (dom.resultOverlayEndRoundBtn) {
      dom.resultOverlayEndRoundBtn.style.display = isBingo ? 'inline-flex' : 'none';
    }
    const speedSec = Math.max(0.15, Math.min(3, parseFloat(cfg.bingoFlashSpeed) || 0.65));

    dom.resultOverlay.hidden = false;
    dom.resultOverlay.style.visibility = 'visible';
    dom.resultOverlay.style.display = 'flex';
    dom.resultOverlay.classList.remove('is-bingo', 'is-no-bingo', 'is-verifying', 'is-false-x');
    dom.resultOverlay.classList.toggle('no-flash', !flashEnabled && !isVerifying && !isFalseX);
    void dom.resultOverlay.offsetWidth;

    if (dom.resultOverlayPlayer) {
      const pName = String(overlayState.playerName || '').trim();
      const winCards = Array.isArray(overlayState.winningCards) ? overlayState.winningCards : [];
      if (pName && !isFalseX) {
        dom.resultOverlayPlayer.textContent = (isBingo && winCards.length > 1)
          ? (pName.toUpperCase() + ' · ' + winCards.length + ' WINNING CARDS!')
          : pName.toUpperCase();
        dom.resultOverlayPlayer.style.display = 'block';
      } else if (!isFalseX && Number(overlayState.seed) > 0) {
        dom.resultOverlayPlayer.textContent = 'CARD #' + Number(overlayState.seed);
        dom.resultOverlayPlayer.style.display = 'block';
      } else {
        dom.resultOverlayPlayer.textContent = '';
        dom.resultOverlayPlayer.style.display = 'none';
      }
    }

    if (isVerifying) {
      dom.resultOverlay.classList.add('is-verifying');
      dom.resultOverlay.style.setProperty('--overlay-color', '#93c5fd');
      dom.resultOverlayTitle.style.display = '';
      dom.resultOverlayTitle.textContent = 'Verifying...';
      dom.resultOverlayDetail.textContent = '';
      dom.resultOverlayHints.innerHTML = '';
    } else if (isFalseX) {
      dom.resultOverlay.classList.add('is-false-x');
      dom.resultOverlay.style.setProperty('--overlay-color', '#ef4444');
      dom.resultOverlayTitle.style.display = '';
      dom.resultOverlayTitle.textContent = '✕';
      dom.resultOverlayDetail.textContent = '';
      dom.resultOverlayHints.innerHTML = '';
    } else if (isBingo) {
      const winCards = Array.isArray(overlayState.winningCards) ? overlayState.winningCards : [];
      dom.resultOverlay.classList.add('is-bingo');
      const msg = (cfg.bingoMessage !== undefined && String(cfg.bingoMessage).trim() !== '')
        ? String(cfg.bingoMessage).trim()
        : 'BINGO';
      const color = cfg.bingoColor || '#fbbf24';
      dom.resultOverlay.style.setProperty('--overlay-color', color);
      dom.resultOverlay.style.setProperty('--flash-speed', speedSec + 's');
      dom.resultOverlayTitle.style.display = flashEnabled ? '' : 'none';
      dom.resultOverlayTitle.textContent = msg;
      const formatLineLabel = function (raw) {
        const s = String(raw || '').trim();
        if (!s) return '';
        return s.indexOf(',') !== -1 ? 'Multiple' : s;
      };
      if (winCards.length > 1) {
        dom.resultOverlayDetail.textContent = winCards.map(function (wc, i) {
          const num = wc && wc.cardNumber ? wc.cardNumber : (i + 1);
          const lt = wc && wc.linesText ? formatLineLabel(wc.linesText) : '';
          return 'Card ' + num + (lt ? (': ' + lt) : '');
        }).join(' · ');
      } else {
        const rawDetail = overlayState.detailText ? String(overlayState.detailText) : '';
        const cleanDetail = rawDetail ? rawDetail.replace(/:\s*[^·]+,[^·]+/g, ': Multiple').replace(/·\s*[^·]+,[^·]+/g, '· Multiple') : '';
        dom.resultOverlayDetail.textContent = cleanDetail || (overlayState.seed ? ('Card #' + overlayState.seed) : '');
      }
      dom.resultOverlayHints.innerHTML =
        'Press <kbd>+</kbd> to continue current game · Press <kbd>X</kbd> to reset game · <kbd>Esc</kbd> to dismiss';
    } else {
      dom.resultOverlay.classList.add('is-no-bingo');
      const msg = (cfg.noBingoMessage !== undefined && String(cfg.noBingoMessage).trim() !== '')
        ? String(cfg.noBingoMessage).trim()
        : 'No Bingo';
      const color = cfg.noBingoColor || '#f87171';
      dom.resultOverlay.style.setProperty('--overlay-color', color);
      dom.resultOverlayTitle.style.display = flashEnabled ? '' : 'none';
      dom.resultOverlayTitle.textContent = msg;
      dom.resultOverlayDetail.textContent = overlayState.detailText || (overlayState.playerName ? String(overlayState.playerName).toUpperCase() : (overlayState.seed ? ('Card #' + overlayState.seed) : ''));
      dom.resultOverlayHints.innerHTML =
        'Press <kbd>+</kbd> to draw next · Press <kbd>V</kbd> to verify another · <kbd>Esc</kbd> to dismiss';
    }
    renderOverlayVerifiedCard(overlayState, cfg);
  }

  function buildFallbackJoinUrl(code) {
    try {
      const base = new URL('../play/', window.location.href);
      if (base.protocol === 'http:' || base.protocol === 'https:') {
        if (code) base.searchParams.set('code', code);
        return base.toString();
      }
      const u = new URL('../play/', window.location.href);
      if (code) u.searchParams.set('code', code);
      return u.toString();
    } catch (e) {
      return code ? ('../play/?code=' + encodeURIComponent(code)) : '../play/';
    }
  }

  function renderBoardPlayersPanel(list) {
    if (!dom.boardPlayersPanel || !dom.boardPlayersList) return;
    const players = Array.isArray(list) ? list : [];
    if (dom.boardPlayersHeading) {
      dom.boardPlayersHeading.textContent = 'Joined Players (' + players.length + ')';
    }
    dom.boardPlayersList.classList.toggle('is-compact', players.length > 20);
    const frag = document.createDocumentFragment();
    players.forEach(function (pl) {
      const pill = document.createElement('span');
      const isHost = Boolean(pl && pl.isHost);
      pill.className = 'board-player-pill' + (isHost ? ' is-host' : '');
      const nameSpan = document.createElement('span');
      nameSpan.textContent = String((pl && (pl.displayName || pl.name)) || 'Player');
      pill.appendChild(nameSpan);
      if (isHost) {
        const badge = document.createElement('span');
        badge.className = 'board-player-host-badge';
        badge.textContent = 'Host';
        pill.appendChild(badge);
      }
      frag.appendChild(pill);
    });
    dom.boardPlayersList.innerHTML = '';
    dom.boardPlayersList.appendChild(frag);
    if (dom.boardPlayersEmpty) {
      dom.boardPlayersEmpty.style.display = players.length === 0 ? 'flex' : 'none';
    }
    dom.boardPlayersList.style.display = players.length === 0 ? 'none' : 'flex';
    if (players.length > 0 && dom.boardPlayersList.clientHeight > 0 && dom.boardPlayersList.scrollHeight > dom.boardPlayersList.clientHeight + 2) {
      const morePill = document.createElement('span');
      morePill.className = 'board-player-pill is-more';
      let hiddenCount = 0;
      dom.boardPlayersList.appendChild(morePill);
      while (dom.boardPlayersList.children.length > 1) {
        const toRemove = dom.boardPlayersList.children[dom.boardPlayersList.children.length - 2];
        if (!toRemove) break;
        dom.boardPlayersList.removeChild(toRemove);
        hiddenCount += 1;
        morePill.textContent = '+ ' + hiddenCount + ' more';
        if (dom.boardPlayersList.scrollHeight <= dom.boardPlayersList.clientHeight + 2) break;
      }
    }
  }

  function renderLobbyPlayers() {
    if (dom.stageLobbyPlayersWrap) {
      dom.stageLobbyPlayersWrap.style.display = 'none';
    }
    if (dom.stageLobbyPlayersList) {
      dom.stageLobbyPlayersList.innerHTML = '';
    }
  }

  function renderPreGameQr(showCode, gameCode, joinUrlFull, joinUrlShort, showQrLobby, players) {
    if (!dom.stageJoinQrWrap || !dom.stageWaitingDefault) return;
    const allowQr = showQrLobby !== false;
    if (allowQr && showCode && gameCode && window.BingoQR) {
      const targetUrl = joinUrlFull || buildFallbackJoinUrl(gameCode);
      dom.stageWaitingDefault.style.display = 'none';
      dom.stageJoinQrWrap.style.display = 'flex';
      dom.stageJoinQrCode.textContent = String(gameCode);
      dom.stageJoinQrUrl.textContent = targetUrl.replace(/^https?:\/\//i, '');
      if (targetUrl !== lastRenderedQrUrl) {
        try {
          dom.stageJoinQrBox.innerHTML = window.BingoQR.toSvgString(targetUrl, { quietZone: 4 });
          lastRenderedQrUrl = targetUrl;
        } catch (e) {
          dom.stageJoinQrBox.innerHTML = '';
          lastRenderedQrUrl = null;
        }
      }
    } else {
      dom.stageJoinQrWrap.style.display = 'none';
      dom.stageWaitingDefault.style.display = 'flex';
    }
    renderLobbyPlayers(players);
  }

  function renderState(state, opts) {
    if (!state) return;
    const keepTimer = Boolean(opts && opts.keepTimer);
    lastState = state;
    const cfg = state.displayConfig || {};
    localDisplayConfig = Object.assign({}, localDisplayConfig, cfg);
    if (typeof state.freeSpace === 'boolean') {
      localFreeSpace = state.freeSpace;
    }

    const current = state.currentItem || null;
    const drawnItems = Array.isArray(state.drawnItems) ? state.drawnItems : [];
    const allItems = Array.isArray(state.allItems) && state.allItems.length > 0
      ? state.allItems
      : drawnItems;
    preloadImages(allItems);
    const totalCount = Number(state.totalLibraryCount) || allItems.length || 0;

    applyTheme(cfg.theme || 'dark');
    dom.title.textContent = cfg.title || state.libraryName || 'BINGO';
    dom.counter.textContent = totalCount > 0
      ? (drawnItems.length + ' / ' + totalCount + ' called')
      : (drawnItems.length + ' called');

    // Projected Game Code badge for mobile players (always shown when a Game Code is active)
    const effectiveGameCode = state.gameCode || urlGameCode || null;
    const showCode = Boolean(effectiveGameCode);
    const showCodeBadge = showCode && (state.showQrLobby !== false);
    if (showCodeBadge) {
      dom.gameCodeBadge.style.display = 'inline-flex';
      dom.gameCodeVal.textContent = String(effectiveGameCode);
      if (state.joinUrlShort && !/^127\.0\.0\.1|^localhost/i.test(state.joinUrlShort)) {
        dom.gameCodeUrl.textContent = state.joinUrlShort + ' ·';
        dom.gameCodeUrl.style.display = 'inline';
      } else {
        dom.gameCodeUrl.textContent = 'Phone Play ·';
        dom.gameCodeUrl.style.display = 'inline';
      }
    } else {
      dom.gameCodeBadge.style.display = 'none';
    }

    const resolvedColors = applyColumnColorsToRoot(state.columnColors);
    const colNames = resolveColumnLabels(state.columnLabels);
    const colFullNames = resolveColumnFullNames(state.columnFullNames);

    // Left Stage: Current drawn picture with label overlaid on top (or column gradient for text-only, or pre-game QR)
    const allDrawn = allItems.length > 0 && drawnItems.length >= allItems.length;
    if (!keepTimer && state.autoDrawTimer !== undefined) {
      const curImgUrl = (current && current.imageDataUrl) ? String(current.imageDataUrl).trim() : '';
      const cachedCur = curImgUrl ? preloadedImageCache.get(curImgUrl) : null;
      const curNeedsWait = Boolean(curImgUrl && state.autoDrawTimer && state.autoDrawTimer.active && !(cachedCur && cachedCur.complete && cachedCur.naturalWidth > 0));
      if (curNeedsWait) {
        pendingDisplayTimer = state.autoDrawTimer;
        applyAutoDrawTimer(null);
        const loader = cachedCur || new Image();
        if (!cachedCur) {
          loader.decoding = 'async';
          preloadedImageCache.set(curImgUrl, loader);
          preloadedImageUrls.add(curImgUrl);
        }
        const releaseTimer = function () {
          if (pendingDisplayTimer) {
            const t = Object.assign({}, pendingDisplayTimer, { _receivedAt: undefined, nextAtMs: null, remainingMs: Number(pendingDisplayTimer.durationSec || 15) * 1000 });
            pendingDisplayTimer = null;
            applyAutoDrawTimer(t);
          }
        };
        if (loader.complete && loader.naturalWidth > 0) {
          releaseTimer();
        } else {
          const prevLoad = loader.onload;
          const prevErr = loader.onerror;
          loader.onload = function (ev) {
            if (typeof prevLoad === 'function') prevLoad.call(this, ev);
            if (typeof loader.decode === 'function') loader.decode().then(releaseTimer, releaseTimer);
            else releaseTimer();
          };
          loader.onerror = function (ev) {
            if (typeof prevErr === 'function') prevErr.call(this, ev);
            releaseTimer();
          };
          if (!cachedCur) loader.src = curImgUrl;
        }
      } else {
        pendingDisplayTimer = null;
        applyAutoDrawTimer(state.autoDrawTimer);
      }
    }
    const finalDrawTimerRunning = allDrawn && autoDrawTimerMeta.active && (
      autoDrawTimerMeta.paused ||
      (currentPauseState && currentPauseState.paused) ||
      getAutoDrawRemainingMs() > 0
    );
    const isFinalDrawCompleted = allDrawn && (Boolean(state.finalDrawCompleted) || !finalDrawTimerRunning);
    if (isFinalDrawCompleted && allDrawn && autoDrawTimerMeta.active && getAutoDrawRemainingMs() <= 0 && !autoDrawTimerMeta.paused) {
      applyAutoDrawTimer(null);
    }

    const effectiveRevealFlags = resolveLabelRevealFlags(state);
    const effectiveIncludeCurrent = isFinalDrawCompleted
      ? true
      : (effectiveRevealFlags.includeCurrentInHistory !== false);
    let hideCurrentLabel = false;
    let isWaitingForLabelReveal = false;
    if (!current) {
      lastRenderedDrawKey = null;
      lastSeenCallKey = null;
      currentCallShownAtMs = 0;
      stopLabelRevealTimer();
      stopFinalDrawExpiryTimer();
      clearAllDrawnOverlayState();
      dom.stageBox.classList.remove('text-only-draw');
      dom.stageBox.style.background = '';
      dom.stageLabel.style.display = '';
      dom.stageLabel.style.color = '';
      dom.stageLabel.style.textShadow = '';
      dom.stageWaiting.style.display = 'flex';
      dom.stageBackdrop.style.display = 'none';
      dom.stageImageWrap.style.display = 'none';
      dom.stageOverlay.style.display = 'none';
      if (dom.stageWaitingTitle) {
        dom.stageWaitingTitle.textContent = 'Waiting to Begin';
      }
      if (dom.stageWaitingSubtitle) {
        dom.stageWaitingSubtitle.textContent = (cfg.title || state.libraryName || '');
      }
      renderPreGameQr(showCode, effectiveGameCode, state.joinUrlFull || null, state.joinUrlShort || null, state.showQrLobby, state.players);
    } else {
      dom.stageWaiting.style.display = 'none';
      dom.stageOverlay.style.display = 'flex';

      const drawKey = itemKey(current) + ':' + drawnItems.length;
      if (drawKey !== lastSeenCallKey) {
        lastSeenCallKey = drawKey;
        currentCallShownAtMs = Date.now();
      }
      if (drawKey !== lastRenderedDrawKey) {
        lastRenderedDrawKey = drawKey;
        dom.stageBox.classList.remove('animate-draw');
        void dom.stageBox.offsetWidth;
        dom.stageBox.classList.add('animate-draw');
      }

      hideCurrentLabel = shouldHideCurrentLabel(state, current, isFinalDrawCompleted);
      const hideCurrentColumn = shouldHideCurrentColumn(state, current, isFinalDrawCompleted);
      const revealFlags = resolveLabelRevealFlags(state);
      isWaitingForLabelReveal = hideCurrentLabel && revealFlags.showLabel && revealFlags.waitToShowLabel;
      ensureLabelRevealTimer(
        isWaitingForLabelReveal ||
        (hideCurrentColumn && revealFlags.showColumn && revealFlags.waitToShowColumn)
      );
      ensureFinalDrawExpiryTimer(allDrawn && !isFinalDrawCompleted);

      const colIdx = (current.column >= 1 && current.column <= 5) ? (current.column - 1) : 0;

      function applyTextOnlyGradientStage() {
        dom.stageBox.classList.add('text-only-draw');
        dom.stageBackdrop.style.display = 'none';
        dom.stageImageWrap.style.display = 'none';
        const grad = (window.BingoCore && window.BingoCore.buildColumnGradient)
          ? window.BingoCore.buildColumnGradient(resolvedColors[colIdx])
          : { background: resolvedColors[colIdx], textColor: '#111827', textShadow: 'none' };
        dom.stageBox.style.background = grad.background;
        dom.stageLabel.style.color = '';
        dom.stageLabel.style.textShadow = '';
      }

      if (current.imageDataUrl) {
        dom.stageBox.classList.remove('text-only-draw');
        dom.stageBox.style.background = '';
        dom.stageLabel.style.color = '';
        dom.stageLabel.style.textShadow = '';
        dom.stageBackdrop.style.display = 'block';
        const safeBg = safeCssImageUrl(current.imageDataUrl);
        dom.stageBackdrop.style.backgroundImage = safeBg ? ('url("' + safeBg + '")') : 'none';
        dom.stageImageWrap.style.display = 'flex';
        dom.stageImage.onerror = function () {
          applyTextOnlyGradientStage();
        };
        dom.stageImage.src = current.imageDataUrl;
        dom.stageImage.alt = current.label || '';
        dom.stageImage.classList.toggle('fit-contain', (cfg.imageFit || 'contain') !== 'cover');
      } else {
        dom.stageImage.onerror = null;
        applyTextOnlyGradientStage();
      }

      dom.stageColumnBadge.className = 'stage-column-badge';
      if (!hideCurrentColumn && current.column >= 1 && current.column <= 5) {
        dom.stageColumnBadge.style.display = 'inline-flex';
        dom.stageColumnBadge.classList.add('col-' + current.column);
        dom.stageColumnBadge.textContent = colFullNames[colIdx] || colNames[colIdx];
      } else {
        dom.stageColumnBadge.style.display = 'none';
      }

      if (!revealFlags.showNumber) {
        dom.stageNumberBadge.style.display = 'none';
      } else {
        dom.stageNumberBadge.style.display = 'inline-flex';
        dom.stageNumberBadge.textContent = '#' + current.number;
      }

      const hasImage = Boolean(current.imageDataUrl);
      const hideStageLabel = hasImage && (hideCurrentLabel || !revealFlags.showLabel);
      if (hideStageLabel) {
        dom.stageLabel.textContent = '';
        dom.stageLabel.style.display = 'none';
      } else {
        dom.stageLabel.textContent = current.label || '';
        dom.stageLabel.style.display = '';
      }

      const showAnyOverlay =
        dom.stageColumnBadge.style.display !== 'none' ||
        dom.stageNumberBadge.style.display !== 'none' ||
        dom.stageLabel.style.display !== 'none';
      dom.stageOverlay.style.display = showAnyOverlay ? 'flex' : 'none';
    }

    const calledKeySet = new Set();
    const hideCurrentFromFlashboard = Boolean(current) && !isFinalDrawCompleted && (isWaitingForLabelReveal || !effectiveIncludeCurrent);
    const visibleDrawnItems = hideCurrentFromFlashboard ? drawnItems.slice(0, -1) : drawnItems;
    for (let i = 0; i < visibleDrawnItems.length; i++) {
      calledKeySet.add(itemKey(visibleDrawnItems[i]));
    }
    const currentKey = (!hideCurrentFromFlashboard && current) ? itemKey(current) : null;

    if (state.roundSummary !== undefined) {
      currentRoundSummary = state.roundSummary;
    }
    if (state.pauseState && typeof state.pauseState === 'object') {
      currentPauseState = {
        paused: Boolean(state.pauseState.paused),
        showOverlay: Boolean(state.pauseState.showOverlay)
      };
    } else if (state.pauseState === null) {
      currentPauseState = { paused: false, showOverlay: false };
    }
    const showingQrLobby = (drawnItems.length === 0) && (state.showQrLobby !== false) && Boolean(effectiveGameCode);
    if (showingQrLobby) {
      if (dom.boardColumns) dom.boardColumns.style.display = 'none';
      if (dom.boardPlayersPanel) dom.boardPlayersPanel.style.display = 'flex';
      renderBoardPlayersPanel(state.players);
    } else {
      if (dom.boardPlayersPanel) dom.boardPlayersPanel.style.display = 'none';
      if (dom.boardColumns) dom.boardColumns.style.display = '';
      renderBoard(allItems, calledKeySet, currentKey, colNames, colFullNames);
    }
    renderRecentCallsBar(drawnItems, effectiveIncludeCurrent, colNames);
    syncAllDrawnOverlay(isFinalDrawCompleted);
    renderRoundSummaryOverlay(currentRoundSummary);
    renderResultOverlay(currentCustomOverlay || state.overlayState || null, cfg);
    renderPauseOverlay();
    if (!keepTimer && !pendingDisplayTimer) {
      if (state.autoDrawTimer !== undefined) {
        applyAutoDrawTimer(state.autoDrawTimer);
      } else if (currentRoundSummary || drawnItems.length === 0) {
        applyAutoDrawTimer(null);
      }
    }
  }

  // ==================== VERIFY MODAL & SINGLE-SCREEN ACTIONS ====================
  function isVerifyModalOpen() {
    return dom.verifyModalBackdrop.style.display === 'flex';
  }

  function openVerifyModal() {
    dom.modalInlineFeedback.style.display = 'none';
    dom.verifyModalBackdrop.style.display = 'flex';
    dom.modalSeedInput.value = '';
    setTimeout(function () {
      dom.modalSeedInput.focus();
    }, 20);
  }

  function closeVerifyModal() {
    dom.verifyModalBackdrop.style.display = 'none';
  }

  function showModalFeedback(kind, text) {
    dom.modalInlineFeedback.className = 'modal-feedback ' + kind;
    dom.modalInlineFeedback.textContent = text;
    dom.modalInlineFeedback.style.display = 'block';
  }

  function buildStandalonePayload() {
    const items = localLib ? (localLib.items || []) : [];
    const Core = window.BingoCore;
    const part = Core ? Core.partitionLibraryIntoColumns(items) : null;
    const byKey = new Map();
    const byNum = new Map();
    items.forEach(function (it) {
      if (Core) byKey.set(Core.getItemKey(it), it);
      if (!byNum.has(Number(it.number))) byNum.set(Number(it.number), it);
    });

    let drawnItems = [];
    if (localGameState && Array.isArray(localGameState.drawnKeys)) {
      drawnItems = localGameState.drawnKeys.map(function (k) { return byKey.get(k); }).filter(Boolean);
    } else if (localGameState && Array.isArray(localGameState.drawnNumbers)) {
      drawnItems = localGameState.drawnNumbers.map(function (n) { return byNum.get(Number(n)); }).filter(Boolean);
    }

    const currentItem = drawnItems.length > 0 ? drawnItems[drawnItems.length - 1] : null;
    const allItems = (part ? part.sorted : items).map(function (it) {
      const k = Core ? Core.getItemKey(it) : '';
      return {
        key: k,
        number: it.number,
        label: it.label,
        column: (part && Core) ? part.columnByKey.get(k) : 1,
        imageDataUrl: it.imageDataUrl || ''
      };
    });

    const effectiveStandaloneCode = (localPublishedGame && localPublishedGame.code) || readLocalStorageGameCode() || urlGameCode || null;
    return {
      displayConfig: Object.assign({}, localDisplayConfig),
      overlayState: localOverlayState ? Object.assign({}, localOverlayState) : null,
      columnLabels: resolveColumnLabels(localLib && localLib.columnLabels),
      columnFullNames: resolveColumnFullNames(localLib && localLib.columnFullNames),
      columnColors: resolveColumnColors(localLib && localLib.columnColors),
      gameCode: effectiveStandaloneCode,
      joinUrlFull: effectiveStandaloneCode ? buildFallbackJoinUrl(effectiveStandaloneCode) : null,
      joinUrlShort: (function () {
        try {
          const u = new URL('../play/', window.location.href);
          if (u.protocol === 'http:' || u.protocol === 'https:') {
            const base = u.host + u.pathname.replace(/\/+$/, '');
            return effectiveStandaloneCode ? (base + '?code=' + encodeURIComponent(effectiveStandaloneCode)) : base;
          }
          const fbHost = ((window.location && window.location.host) ? window.location.host : 'spotlightbingo.com') + '/play';
          return effectiveStandaloneCode ? (fbHost + '?code=' + encodeURIComponent(effectiveStandaloneCode)) : fbHost;
        } catch (e) {
          const fbHost = ((window.location && window.location.host) ? window.location.host : 'spotlightbingo.com') + '/play';
          return effectiveStandaloneCode ? (fbHost + '?code=' + encodeURIComponent(effectiveStandaloneCode)) : fbHost;
        }
      })(),
      freeSpace: localFreeSpace,
      currentItem: currentItem ? {
        key: Core ? Core.getItemKey(currentItem) : '',
        number: currentItem.number,
        label: currentItem.label,
        column: (part && Core) ? part.columnByKey.get(Core.getItemKey(currentItem)) : null,
        imageDataUrl: currentItem.imageDataUrl || ''
      } : null,
      allItems: allItems,
      drawnItems: drawnItems.map(function (it) {
        const k = Core ? Core.getItemKey(it) : '';
        return {
          key: k,
          number: it.number,
          label: it.label,
          column: (part && Core) ? part.columnByKey.get(k) : null
        };
      }),
      totalLibraryCount: items.length
    };
  }

  function notifyServerStartedStatus(started) {
    const code = (localPublishedGame && localPublishedGame.code) || readLocalStorageGameCode() || urlGameCode;
    if (!code) return;
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (displayCsrfToken) headers['X-CSRF-Token'] = displayCsrfToken;
      fetch('api.php?action=set_status', {
        method: 'POST',
        credentials: 'same-origin',
        headers: headers,
        body: JSON.stringify({ code: code, started: Boolean(started) })
      }).catch(function () {});
    } catch (e) {}
  }

  function triggerDrawNext() {
    sync.send('CMD_DRAW_NEXT', { ts: Date.now() });
  }

  function triggerResetGame() {
    sync.send('CMD_RESET_GAME', { ts: Date.now() });
  }

  function triggerDismissOverlay() {
    clearOverlayTimers();
    currentCustomOverlay = null;
    currentRoundSummary = null;
    sync.send('CMD_DISMISS_OVERLAY', { ts: Date.now() });
    localOverlayState = null;
    renderRoundSummaryOverlay(null);
    if (lastState) {
      lastState = Object.assign({}, lastState, { overlayState: null });
      renderResultOverlay(null, lastState.displayConfig || localDisplayConfig);
    } else {
      renderResultOverlay(null, localDisplayConfig);
    }
  }

  function handleModalVerifyResult(res) {
    if (!res) return;
    if (!res.ok) {
      showModalFeedback('err', res.error || 'Could not verify card seed.');
      return;
    }
    const cfg = (lastState && lastState.displayConfig) || localDisplayConfig || {};
    const flashEnabled = cfg.enableBingoFlash !== false;
    if (flashEnabled) {
      closeVerifyModal();
    } else {
      const msg = res.hasBingo
        ? ((cfg.bingoMessage || 'BINGO').trim() || 'BINGO')
        : ((cfg.noBingoMessage || 'No Bingo').trim() || 'No Bingo');
      showModalFeedback(res.hasBingo ? 'win' : 'no-win', msg + ' — ' + (res.detailText || ('Card #' + res.seed)));
    }
  }

  function submitModalVerification() {
    const rawSeed = dom.modalSeedInput.value.trim();
    const freeSpace = Boolean(localFreeSpace);
    if (!rawSeed) {
      showModalFeedback('err', 'Please enter a card seed number.');
      dom.modalSeedInput.focus();
      return;
    }
    sync.send('CMD_VERIFY_CARD', { seed: rawSeed, freeSpace: freeSpace });
  }

  // Modal UI bindings
  dom.modalVerifyBtn.addEventListener('click', submitModalVerification);
  dom.modalCloseBtn.addEventListener('click', closeVerifyModal);
  dom.modalSeedInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitModalVerification();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeVerifyModal();
    }
  });
  dom.verifyModalBackdrop.addEventListener('click', function (e) {
    if (e.target === dom.verifyModalBackdrop) closeVerifyModal();
  });

  // Keyboard shortcuts on Audience Display:
  // "+" (or "=" / Numpad +) = Draw Next (and dismiss BINGO/No-Bingo overlay to continue)
  // "v" = Open Verify Card modal
  // "x" = Reset game
  // "Esc" = Close modal / dismiss overlay
  document.addEventListener('keydown', function (e) {
    if (isVerifyModalOpen()) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeVerifyModal();
      }
      return;
    }

    const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

    if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
      e.preventDefault();
      triggerDrawNext();
      return;
    }

    if (e.key === 'v' || e.key === 'V') {
      e.preventDefault();
      openVerifyModal();
      return;
    }

    if (e.key === 'x' || e.key === 'X') {
      e.preventDefault();
      triggerResetGame();
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      triggerDismissOverlay();
    }
  });

  function handleDisplayMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    const p = msg.payload || {};
    if (msg.type === 'HOST_DISCONNECTED') {
      hostExplicitlyDisconnected = true;
      checkConnectionWatchdog();
      return;
    }
    if (msg.type === 'PAUSE_STATE') {
      lastCallerContactTs = Date.now();
      lastStudioPingAt = Date.now();
      hostExplicitlyDisconnected = false;
      const ps = (p.pauseState && typeof p.pauseState === 'object') ? p.pauseState : p;
      currentPauseState = {
        paused: Boolean(ps.paused),
        showOverlay: Boolean(ps.showOverlay)
      };
      renderPauseOverlay();
      if (p.autoDrawTimer !== undefined) {
        applyAutoDrawTimer(p.autoDrawTimer);
      }
      if (isDisconnectOverlayShown) hideDisconnectOverlay();
      return;
    }
    if (msg.type === 'AUTO_DRAW_TIMER') {
      lastCallerContactTs = Date.now();
      lastStudioPingAt = Date.now();
      hostExplicitlyDisconnected = false;
      applyAutoDrawTimer(p);
      return;
    }
    if (msg.type === 'STATE_UPDATE' || msg.type === 'STATE_SYNC') {
      lastCallerContactTs = Date.now();
      lastStudioPingAt = Date.now();
      hostExplicitlyDisconnected = false;
      hasEverConnected = true;
      receivedCallerState = true;
      if (isDisconnectOverlayShown) hideDisconnectOverlay();
      hideDisplayJoinOverlay();
      renderSessionOutroOverlay(false);
      renderState(p);
      // Always keep polling the active gameCode snapshot so phone controller actions
      // still reach this display even if the laptop Studio tab's auth times out.
      const incomingCode = String((p && p.gameCode) || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (incomingCode.length >= 3 && (incomingCode !== activeRemoteCode || remoteSessionEnded || remotePollTimer === null)) {
        startRemoteDisplaySync(incomingCode, { background: true });
      }
      sync.send('PONG', { ts: Date.now() });
    } else if (msg.type === 'PING') {
      lastCallerContactTs = Date.now();
      lastStudioPingAt = Date.now();
      const wasDisconnected = hostExplicitlyDisconnected || isDisconnectOverlayShown;
      hostExplicitlyDisconnected = false;
      if (wasDisconnected) {
        hideDisconnectOverlay();
        sync.send('REQUEST_STATE', { ts: Date.now() });
      }
      sync.send('PONG', { ts: Date.now() });
    } else if (msg.type === 'VERIFY_RESULT') {
      lastCallerContactTs = Date.now();
      lastStudioPingAt = Date.now();
      hostExplicitlyDisconnected = false;
      handleModalVerifyResult(p);
    } else if (msg.type === 'CLAIM_VERIFYING') {
      clearOverlayTimers();
      currentRoundSummary = null;
      renderRoundSummaryOverlay(null);
      currentCustomOverlay = {
        type: 'verifying',
        playerName: String(p.playerName || 'Player').trim()
      };
      renderResultOverlay(currentCustomOverlay, (lastState && lastState.displayConfig) || localDisplayConfig);
    } else if (msg.type === 'CLAIM_FALSE_X') {
      clearOverlayTimers();
      currentRoundSummary = null;
      renderRoundSummaryOverlay(null);
      const playerName = String(p.playerName || '').trim();
      const xFlashMs = Math.max(200, Number(p.xFlashMs) || 700);
      const noBingoMs = Math.max(500, Number(p.noBingoMs) || 2000);
      const cfg = (lastState && lastState.displayConfig) || localDisplayConfig;
      currentCustomOverlay = { type: 'false_x', playerName: playerName };
      renderResultOverlay(currentCustomOverlay, cfg);
      overlayTimerA = setTimeout(function () {
        overlayTimerA = null;
        currentCustomOverlay = {
          type: 'no-bingo',
          playerName: playerName,
          detailText: playerName ? playerName.toUpperCase() : ''
        };
        renderResultOverlay(currentCustomOverlay, cfg);
        overlayTimerB = setTimeout(function () {
          overlayTimerB = null;
          currentCustomOverlay = null;
          renderResultOverlay(null, cfg);
        }, noBingoMs);
      }, xFlashMs);
    } else if (msg.type === 'SESSION_ENDED') {
      showSessionEndedSummary(p);
    } else if (msg.type === 'ROUND_SUMMARY') {
      if (p.sessionEnded === true) {
        showSessionEndedSummary(p);
        return;
      }
      clearOverlayTimers();
      applyAutoDrawTimer(null);
      hideDisconnectOverlay();
      renderSessionOutroOverlay(false);
      currentCustomOverlay = null;
      currentPauseState = { paused: false, showOverlay: false };
      currentRoundSummary = {
        roundNumber: Number(p.roundNumber) || 1,
        winners: Array.isArray(p.winners) ? p.winners : []
      };
      renderPauseOverlay();
      renderResultOverlay(null, (lastState && lastState.displayConfig) || localDisplayConfig);
      renderRoundSummaryOverlay(currentRoundSummary);
    } else if (msg.type === 'VERIFY_OVERLAY' || msg.type === 'CLEAR_OVERLAY') {
      clearOverlayTimers();
      const st = String(p.status || p.type || '').toLowerCase();
      if (msg.type === 'CLEAR_OVERLAY' || !st || st === 'clear' || st === 'none' || st === 'dismiss') {
        currentCustomOverlay = null;
        if (p.clearRoundSummary !== false) currentRoundSummary = null;
      } else {
        currentRoundSummary = null;
        currentCustomOverlay = {
          type: st,
          playerName: p.playerName ? String(p.playerName).trim() : '',
          seed: p.seed,
          detailText: p.detailText || p.detail || ''
        };
      }
      renderRoundSummaryOverlay(currentRoundSummary);
      renderResultOverlay(currentCustomOverlay, (lastState && lastState.displayConfig) || localDisplayConfig);
    }
  }

  // Initialize sync node
  const sync = window.BingoSync.createSyncNode('display', handleDisplayMessage);
  window.__bingoHandleDisplayMessage = handleDisplayMessage;

  // Fallback load from IndexedDB (supports standalone 1-screen mode & page refresh)
  async function loadFallbackFromDB() {
    try {
      const activeLibId = await window.BingoStorage.getKV('activeLibraryId', null);
      const libs = await window.BingoStorage.getAllLibraries();
      localLib = libs.find(function (l) { return l.id === activeLibId; }) || libs[0] || null;
      const savedGame = await window.BingoStorage.getKV('gameState', null);
      const savedDisp = await window.BingoStorage.getKV('displayConfig', null);
      const savedTpl = await window.BingoStorage.getKV('templateConfig', null);
      const savedPub = await window.BingoStorage.getKV('publishedGame', null);
      const lsCode = readLocalStorageGameCode();
      if (savedPub && savedPub.code) {
        localPublishedGame = savedPub;
      } else if (lsCode) {
        localPublishedGame = { code: lsCode };
      } else if (urlGameCode) {
        localPublishedGame = { code: urlGameCode };
      } else {
        localPublishedGame = null;
      }

      localDisplayConfig = Object.assign({
        title: 'BINGO',
        theme: 'dark',
        imageFit: 'contain',
        boardFontScale: 1.0,
        showNumberOnOverlay: false,
        includeCurrentInHistory: true,
        enableBingoFlash: true,
        bingoMessage: 'BINGO',
        bingoColor: '#fbbf24',
        bingoFlashSpeed: 0.65,
        noBingoMessage: 'No Bingo',
        noBingoColor: '#f87171',
        showGameCode: true
      }, savedDisp || {});

      if (savedTpl && typeof savedTpl.freeSpace === 'boolean') {
        localFreeSpace = savedTpl.freeSpace;
        dom.modalFreeSpace.checked = localFreeSpace;
      }

      if (localLib && savedGame && savedGame.libraryId === localLib.id) {
        if (Array.isArray(savedGame.drawnKeys)) {
          localGameState = savedGame;
        } else if (Array.isArray(savedGame.drawnNumbers)) {
          const byNum = new Map();
          (localLib.items || []).forEach(function (it) {
            if (!byNum.has(Number(it.number))) byNum.set(Number(it.number), window.BingoCore.getItemKey(it));
          });
          localGameState = {
            libraryId: localLib.id,
            drawnKeys: savedGame.drawnNumbers.map(function (n) { return byNum.get(Number(n)); }).filter(Boolean)
          };
        }
      } else {
        localGameState = { libraryId: localLib ? localLib.id : null, drawnKeys: [] };
      }

      // Only render DB fallback if a live STATE_UPDATE from the caller hasn't already arrived
      if (!receivedCallerState && (localLib || (localPublishedGame && localPublishedGame.code))) {
        renderState(buildStandalonePayload());
      }
    } catch (e) {
      // ignore fallback errors
    }
  }

  // Instant cross-tab fallback if active Game Code changes in localStorage
  window.addEventListener('storage', function (evt) {
    if (evt.key !== 'custom-bingo-active-game-code') return;
    const code = readLocalStorageGameCode();
    localPublishedGame = code ? { code: code } : null;
    if (lastState) {
      renderState(Object.assign({}, lastState, { gameCode: code || urlGameCode || null }));
    } else {
      renderState(buildStandalonePayload());
    }
  });

  let resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(fitBoardText, 80);
  });

  function showFullscreenUnavailableHint() {
    const prev = dom.fullscreenBtn.textContent;
    dom.fullscreenBtn.textContent = '⚠ Open in Chrome/Edge (F11)';
    dom.fullscreenBtn.title = 'Embedded browsers block Fullscreen API — open this URL in a normal browser window or press F11.';
    setTimeout(function () {
      if (!document.fullscreenElement && !document.webkitFullscreenElement) {
        dom.fullscreenBtn.textContent = prev === '⚠ Open in Chrome/Edge (F11)' ? '⛶ Fullscreen' : prev;
      }
    }, 3200);
  }

  dom.fullscreenBtn.addEventListener('click', function () {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (!fsEl) {
      const el = document.documentElement;
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (!req || document.fullscreenEnabled === false) {
        showFullscreenUnavailableHint();
        return;
      }
      try {
        const p = req.call(el);
        if (p && typeof p.catch === 'function') {
          p.catch(showFullscreenUnavailableHint);
        }
      } catch (e) {
        showFullscreenUnavailableHint();
      }
    } else {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) {
        try {
          const p = exit.call(document);
          if (p && typeof p.catch === 'function') p.catch(function () {});
        } catch (e) {}
      }
    }
  });

  function onFullscreenChange() {
    const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    dom.fullscreenBtn.textContent = active ? '✕ Exit Fullscreen' : '⛶ Fullscreen';
    setTimeout(fitBoardText, 120);
  }
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);

  // Expose hook for automated visual verification
  window.__bingoRenderDisplayState = renderState;
  window.__bingoOpenVerifyModal = openVerifyModal;

  let activeRemoteCode = urlGameCode || null;
  let lastRemoteEventSeq = 0;
  let remoteHydrated = false;
  let remotePollTimer = null;
  let remoteInfoChecked = false;
  const remoteState = {
    inStandby: false,
    libraryName: 'Spotlight Bingo',
    hasFreeSpace: true,
    columnLabels: ['B', 'I', 'N', 'G', 'O'],
    columnFullNames: ['', '', '', '', ''],
    columnColors: ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'],
    items: [],
    itemByKey: new Map(),
    drawnKeys: [],
    currentImageUrlOverride: '',
    gameCode: null,
    joinUrl: null,
    joinUrlShort: null,
    showQrLobby: true,
    showColumn: true,
    waitToShowColumn: false,
    showLabel: true,
    waitToShowLabel: false,
    showNumber: false,
    includeCurrentInHistory: true,
    players: [],
    roundSummary: null,
    overlayState: null,
    pauseState: { paused: false, showOverlay: false },
    autoDrawTimer: null,
    displaySettings: {
      theme: 'dark',
      imageFit: 'contain',
      boardFontScale: 1.0,
      showNumberOnOverlay: false,
      includeCurrentInHistory: true,
      enableBingoFlash: true,
      bingoMessage: 'BINGO',
      bingoColor: '#fbbf24',
      bingoFlashSpeed: 0.65,
      noBingoMessage: 'No Bingo',
      noBingoColor: '#f87171'
    }
  };

  function resolveRemoteImageUrl(ref) {
    const s = String(ref || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || /^data:/i.test(s) || s.startsWith('/')) return s;
    try {
      return new URL('../' + s.replace(/^\.?\//, ''), window.location.href).href;
    } catch (e) {
      return s;
    }
  }

  function showDisplayJoinOverlay(errorMsg) {
    if (!dom.displayJoinOverlay) return;
    dom.displayJoinOverlay.style.display = 'flex';
    if (dom.displayJoinError) {
      if (errorMsg) {
        dom.displayJoinError.textContent = errorMsg;
        dom.displayJoinError.style.display = 'block';
      } else {
        dom.displayJoinError.textContent = '';
        dom.displayJoinError.style.display = 'none';
      }
    }
    if (dom.displayCodeInput) {
      setTimeout(function () {
        try { dom.displayCodeInput.focus(); } catch (e) {}
      }, 40);
    }
  }

  function hideDisplayJoinOverlay() {
    if (!dom.displayJoinOverlay) return;
    dom.displayJoinOverlay.style.display = 'none';
    if (dom.displayJoinError) {
      dom.displayJoinError.textContent = '';
      dom.displayJoinError.style.display = 'none';
    }
  }

  function stopRemotePolling() {
    if (remotePollTimer !== null) {
      clearInterval(remotePollTimer);
      remotePollTimer = null;
    }
  }

  function buildRenderStateFromRemote() {
    const drawnItems = [];
    for (let i = 0; i < remoteState.drawnKeys.length; i++) {
      const k = String(remoteState.drawnKeys[i]);
      const found = remoteState.itemByKey.get(k);
      if (found) drawnItems.push(found);
    }
    let currentItem = drawnItems.length > 0 ? drawnItems[drawnItems.length - 1] : null;
    if (currentItem) {
      const imgUrl = remoteState.currentImageUrlOverride
        ? resolveRemoteImageUrl(remoteState.currentImageUrlOverride)
        : (currentItem.imageDataUrl ? resolveRemoteImageUrl(currentItem.imageDataUrl) : '');
      currentItem = Object.assign({}, currentItem, { imageDataUrl: imgUrl });
    }
    const ds = remoteState.displaySettings || {};
    return {
      displayConfig: Object.assign({}, ds, {
        title: remoteState.libraryName || ds.title || 'SPOTLIGHT BINGO',
        showGameCode: true
      }),
      freeSpace: remoteState.hasFreeSpace,
      columnLabels: remoteState.columnLabels,
      columnFullNames: remoteState.columnFullNames,
      columnColors: remoteState.columnColors,
      gameCode: remoteState.gameCode || activeRemoteCode,
      joinUrlFull: remoteState.joinUrl || buildFallbackJoinUrl(remoteState.gameCode || activeRemoteCode),
      joinUrlShort: remoteState.joinUrlShort || (((window.location && window.location.host) ? window.location.host : 'spotlightbingo.com') + '/play'),
      showQrLobby: remoteState.showQrLobby !== false,
      showColumn: remoteState.showColumn !== false,
      waitToShowColumn: Boolean(remoteState.waitToShowColumn),
      showLabel: remoteState.showLabel !== false,
      waitToShowLabel: Boolean(remoteState.waitToShowLabel),
      showNumber: Boolean(remoteState.showNumber),
      includeCurrentInHistory: remoteState.includeCurrentInHistory !== false,
      players: Array.isArray(remoteState.players) ? remoteState.players : [],
      currentItem: currentItem,
      allItems: remoteState.items,
      drawnItems: drawnItems,
      totalLibraryCount: remoteState.items.length,
      roundSummary: remoteState.roundSummary,
      overlayState: remoteState.overlayState,
      pauseState: remoteState.pauseState,
      autoDrawTimer: remoteState.autoDrawTimer,
      finalDrawCompleted: Boolean(remoteState.finalDrawCompleted),
      finalDrawCompletedAtMs: remoteState.finalDrawCompletedAtMs || null
    };
  }

  function hydrateRemoteState(p) {
    if (!p || typeof p !== 'object') return;
    remoteState.inStandby = Boolean(p.inStandby);
    if (p.libraryName !== undefined) remoteState.libraryName = String(p.libraryName || 'Spotlight Bingo');
    if (typeof p.hasFreeSpace === 'boolean') remoteState.hasFreeSpace = p.hasFreeSpace;
    if (Array.isArray(p.columnLabels)) remoteState.columnLabels = p.columnLabels;
    if (Array.isArray(p.columnFullNames)) remoteState.columnFullNames = p.columnFullNames;
    if (Array.isArray(p.columnColors)) remoteState.columnColors = p.columnColors;
    if (Array.isArray(p.items)) {
      remoteState.items = p.items.map(function (it) {
        return Object.assign({}, it, {
          imageDataUrl: it && it.imageDataUrl ? resolveRemoteImageUrl(it.imageDataUrl) : ''
        });
      });
      remoteState.itemByKey = new Map();
      remoteState.items.forEach(function (it) {
        remoteState.itemByKey.set(itemKey(it), it);
      });
    }
    if (Array.isArray(p.drawnKeys)) remoteState.drawnKeys = p.drawnKeys.map(String);
    if (p.currentImageUrl !== undefined) remoteState.currentImageUrlOverride = String(p.currentImageUrl || '');
    if (p.gameCode !== undefined) remoteState.gameCode = p.gameCode ? String(p.gameCode) : activeRemoteCode;
    if (p.joinUrl !== undefined) remoteState.joinUrl = p.joinUrl ? String(p.joinUrl) : null;
    if (p.joinUrlShort !== undefined) remoteState.joinUrlShort = p.joinUrlShort ? String(p.joinUrlShort) : null;
    if (typeof p.showQrLobby === 'boolean') remoteState.showQrLobby = p.showQrLobby;
    if (typeof p.showColumn === 'boolean') remoteState.showColumn = p.showColumn;
    if (typeof p.waitToShowColumn === 'boolean') remoteState.waitToShowColumn = p.waitToShowColumn;
    if (typeof p.showLabel === 'boolean') remoteState.showLabel = p.showLabel;
    if (typeof p.waitToShowLabel === 'boolean') remoteState.waitToShowLabel = p.waitToShowLabel;
    if (typeof p.showNumber === 'boolean') remoteState.showNumber = p.showNumber;
    if (typeof p.includeCurrentInHistory === 'boolean') remoteState.includeCurrentInHistory = p.includeCurrentInHistory;
    if (Array.isArray(p.players)) remoteState.players = p.players;
    if (p.displaySettings && typeof p.displaySettings === 'object') {
      remoteState.displaySettings = Object.assign({}, remoteState.displaySettings, p.displaySettings);
      if (typeof p.displaySettings.showColumn === 'boolean') remoteState.showColumn = p.displaySettings.showColumn;
      if (typeof p.displaySettings.waitToShowColumn === 'boolean') remoteState.waitToShowColumn = p.displaySettings.waitToShowColumn;
      if (typeof p.displaySettings.showLabel === 'boolean') remoteState.showLabel = p.displaySettings.showLabel;
      if (typeof p.displaySettings.waitToShowLabel === 'boolean') remoteState.waitToShowLabel = p.displaySettings.waitToShowLabel;
      if (typeof p.displaySettings.showNumberOnOverlay === 'boolean' && typeof p.showNumber !== 'boolean') remoteState.showNumber = p.displaySettings.showNumberOnOverlay;
      if (typeof p.displaySettings.includeCurrentInHistory === 'boolean' && typeof p.includeCurrentInHistory !== 'boolean') remoteState.includeCurrentInHistory = p.displaySettings.includeCurrentInHistory;
    }
    if (p.roundSummary !== undefined) {
      remoteState.roundSummary = p.roundSummary || null;
      currentRoundSummary = remoteState.roundSummary;
    }
    if (p.pauseState && typeof p.pauseState === 'object') {
      remoteState.pauseState = {
        paused: Boolean(p.pauseState.paused),
        showOverlay: Boolean(p.pauseState.showOverlay)
      };
      currentPauseState = remoteState.pauseState;
    } else if (p.pauseState === null) {
      remoteState.pauseState = { paused: false, showOverlay: false };
      currentPauseState = remoteState.pauseState;
    }
    if (p.overlayState !== undefined) {
      remoteState.overlayState = p.overlayState || null;
      if (remoteState.overlayState) {
        const st = String(remoteState.overlayState.status || remoteState.overlayState.type || '').toLowerCase();
        if (st && st !== 'clear' && st !== 'none' && st !== 'dismiss') {
          currentCustomOverlay = Object.assign({}, remoteState.overlayState, { type: st });
        } else {
          currentCustomOverlay = null;
        }
      } else {
        currentCustomOverlay = null;
      }
    }
    if (p.autoDrawTimer !== undefined) {
      remoteState.autoDrawTimer = p.autoDrawTimer || null;
    }
    if (typeof p.finalDrawCompleted === 'boolean') {
      remoteState.finalDrawCompleted = p.finalDrawCompleted;
    }
    if (p.finalDrawCompletedAtMs !== undefined) {
      remoteState.finalDrawCompletedAtMs = p.finalDrawCompletedAtMs !== null ? Number(p.finalDrawCompletedAtMs) : null;
    }
    renderState(buildRenderStateFromRemote());
    renderSessionOutroOverlay(false);
    renderPauseOverlay();
    renderRoundSummaryOverlay(currentRoundSummary);
    renderResultOverlay(currentCustomOverlay, remoteState.displaySettings);
  }

  function applyRemoteEvent(type, payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    switch (type) {
      case 'STATE_SYNC':
        clearOverlayTimers();
        hydrateRemoteState(p);
        break;
      case 'DRAW_UPDATE':
        clearOverlayTimers();
        if (Array.isArray(p.drawnKeys)) remoteState.drawnKeys = p.drawnKeys.map(String);
        if (p.currentImageUrl !== undefined) remoteState.currentImageUrlOverride = String(p.currentImageUrl || '');
        if (p.gameCode !== undefined) remoteState.gameCode = p.gameCode ? String(p.gameCode) : activeRemoteCode;
        if (p.joinUrl !== undefined) remoteState.joinUrl = p.joinUrl ? String(p.joinUrl) : null;
        if (p.joinUrlShort !== undefined) remoteState.joinUrlShort = p.joinUrlShort ? String(p.joinUrlShort) : null;
        if (typeof p.showQrLobby === 'boolean') remoteState.showQrLobby = p.showQrLobby;
        if (typeof p.showColumn === 'boolean') remoteState.showColumn = p.showColumn;
        if (typeof p.waitToShowColumn === 'boolean') remoteState.waitToShowColumn = p.waitToShowColumn;
        if (typeof p.showLabel === 'boolean') remoteState.showLabel = p.showLabel;
        if (typeof p.waitToShowLabel === 'boolean') remoteState.waitToShowLabel = p.waitToShowLabel;
        if (typeof p.showNumber === 'boolean') remoteState.showNumber = p.showNumber;
        if (typeof p.includeCurrentInHistory === 'boolean') remoteState.includeCurrentInHistory = p.includeCurrentInHistory;
        if (Array.isArray(p.players)) remoteState.players = p.players;
        if (p.autoDrawTimer !== undefined) remoteState.autoDrawTimer = p.autoDrawTimer || null;
        if (typeof p.finalDrawCompleted === 'boolean') remoteState.finalDrawCompleted = p.finalDrawCompleted;
        if (p.finalDrawCompletedAtMs !== undefined) remoteState.finalDrawCompletedAtMs = p.finalDrawCompletedAtMs !== null ? Number(p.finalDrawCompletedAtMs) : null;
        remoteState.roundSummary = null;
        currentRoundSummary = null;
        remoteState.pauseState = { paused: false, showOverlay: false };
        currentPauseState = remoteState.pauseState;
        if (p.clearOverlay !== false) {
          remoteState.overlayState = null;
          currentCustomOverlay = null;
        }
        remoteState.inStandby = false;
        renderSessionOutroOverlay(false);
        renderState(buildRenderStateFromRemote());
        break;
      case 'PAUSE_STATE': {
        const ps = (p.pauseState && typeof p.pauseState === 'object') ? p.pauseState : p;
        currentPauseState = {
          paused: Boolean(ps.paused),
          showOverlay: Boolean(ps.showOverlay)
        };
        remoteState.pauseState = currentPauseState;
        renderPauseOverlay();
        if (p.autoDrawTimer !== undefined) {
          remoteState.autoDrawTimer = p.autoDrawTimer || null;
          applyAutoDrawTimer(remoteState.autoDrawTimer);
        }
        break;
      }
      case 'AUTO_DRAW_TIMER':
        remoteState.autoDrawTimer = p;
        applyAutoDrawTimer(p);
        break;
      case 'CLAIM_VERIFYING':
      case 'CLAIM_FALSE_X':
      case 'ROUND_SUMMARY':
      case 'SESSION_ENDED':
      case 'VERIFY_OVERLAY':
      case 'CLEAR_OVERLAY':
        handleDisplayMessage({ type: type, payload: p });
        break;
      case 'DISPLAY_SETTINGS':
        remoteState.displaySettings = Object.assign({}, remoteState.displaySettings, p);
        if (typeof p.showColumn === 'boolean') remoteState.showColumn = p.showColumn;
        if (typeof p.waitToShowColumn === 'boolean') remoteState.waitToShowColumn = p.waitToShowColumn;
        if (typeof p.showLabel === 'boolean') remoteState.showLabel = p.showLabel;
        if (typeof p.waitToShowLabel === 'boolean') remoteState.waitToShowLabel = p.waitToShowLabel;
        if (typeof p.showNumber === 'boolean') remoteState.showNumber = p.showNumber;
        else if (typeof p.showNumberOnOverlay === 'boolean') remoteState.showNumber = p.showNumberOnOverlay;
        if (typeof p.includeCurrentInHistory === 'boolean') remoteState.includeCurrentInHistory = p.includeCurrentInHistory;
        renderState(buildRenderStateFromRemote());
        break;
      case 'STANDBY':
        clearOverlayTimers();
        applyAutoDrawTimer(null);
        remoteState.inStandby = true;
        remoteState.overlayState = null;
        remoteState.roundSummary = null;
        remoteState.autoDrawTimer = null;
        remoteState.finalDrawCompleted = false;
        remoteState.finalDrawCompletedAtMs = null;
        remoteState.pauseState = { paused: false, showOverlay: false };
        remoteState.drawnKeys = [];
        clearAllDrawnOverlayState();
        stopFinalDrawExpiryTimer();
        currentCustomOverlay = null;
        currentRoundSummary = null;
        currentPauseState = remoteState.pauseState;
        renderSessionOutroOverlay(false);
        renderState(buildRenderStateFromRemote());
        break;
    }
  }

  function showSessionEndedSummary(data) {
    stopRemotePolling();
    remoteSessionEnded = true;
    clearOverlayTimers();
    applyAutoDrawTimer(null);
    currentCustomOverlay = null;
    currentRoundSummary = null;
    remoteState.roundSummary = null;
    currentPauseState = { paused: false, showOverlay: false };
    hideDisconnectOverlay();
    renderPauseOverlay();
    renderResultOverlay(null, remoteState.displaySettings);
    renderRoundSummaryOverlay(null);
    renderSessionOutroOverlay(true);
  }

  async function pollRemoteDisplayOnce() {
    if (!activeRemoteCode) return;
    const code = activeRemoteCode;
    try {
      const resp = await fetch('../assets/live/display_' + encodeURIComponent(code) + '.json?_t=' + Date.now(), {
        cache: 'no-store'
      });
      if (resp.status === 404 || resp.status === 410) {
        remotePollFailedCount += 1;
        if (remoteHydrated) {
          remoteHydrated = false;
          lastRemoteEventSeq = 0;
          if (!isLocalStudioConnected()) {
            showSessionEndedSummary(null);
          } else {
            stopRemotePolling();
            remoteSessionEnded = true;
          }
          return;
        }
        if (!remoteInfoChecked) {
          remoteInfoChecked = true;
          try {
            const infoResp = await fetch('../api/v1/play/info?code=' + encodeURIComponent(code), { cache: 'no-store' });
            if (infoResp.status === 404 || infoResp.status === 410) {
              stopRemotePolling();
              remoteSessionEnded = true;
              if (!isLocalStudioConnected() && hasEverConnected) {
                showSessionEndedSummary(null);
              } else if (!isLocalStudioConnected()) {
                activeRemoteCode = null;
                showDisplayJoinOverlay('Game code ' + code + ' not found or has ended.');
              }
              return;
            }
            const infoData = await infoResp.json().catch(function () { return null; });
            if (infoData && infoData.ok && infoData.info) {
              lastRemoteSuccessAt = Date.now();
              remoteSessionEnded = false;
              remotePollFailedCount = 0;
              hasEverConnected = true;
              hydrateRemoteState({
                libraryName: infoData.info.libraryName || infoData.info.gameTitle || 'Spotlight Bingo',
                gameCode: code,
                joinUrl: buildFallbackJoinUrl(code),
                joinUrlShort: ((window.location && window.location.host) ? window.location.host : 'spotlightbingo.com') + '/play',
                showQrLobby: true,
                drawnKeys: [],
                items: []
              });
            }
          } catch (e) {}
        }
        return;
      }
      if (!resp.ok) {
        remotePollFailedCount += 1;
        return;
      }
      const data = await resp.json();
      if (!data || typeof data !== 'object') return;
      if (activeRemoteCode !== code) return;

      if (data.ended === true || data.status === 'ended' || data.st === 'ended') {
        remoteHydrated = false;
        lastRemoteEventSeq = 0;
        if (!isLocalStudioConnected()) {
          showSessionEndedSummary(data);
        } else {
          stopRemotePolling();
          remoteSessionEnded = true;
        }
        return;
      }

      lastRemoteSuccessAt = Date.now();
      remoteSessionEnded = false;
      remotePollFailedCount = 0;
      hasEverConnected = true;
      if (isDisconnectOverlayShown) {
        hideDisconnectOverlay();
        setRemotePollInterval(700);
      }
      hideDisplayJoinOverlay();
      const seq = Number(data.eventSeq) || 0;
      const localStudioActive = isLocalStudioConnected() && receivedCallerState;
      if (!remoteHydrated || seq > lastRemoteEventSeq + 1) {
        // When local Studio is still actively connected, avoid overwriting a potentially
        // newer in-memory local state and leave remoteHydrated=false so we fully hydrate
        // immediately if local Studio later disconnects.
        if (!localStudioActive) {
          hydrateRemoteState(data.state || {});
          remoteHydrated = true;
        }
        lastRemoteEventSeq = seq;
      } else if (seq > lastRemoteEventSeq && data.lastEvent && data.lastEvent.type) {
        lastRemoteEventSeq = seq;
        if (!localStudioActive) {
          if (remoteState.items.length === 0 && data.state && Array.isArray(data.state.items) && data.state.items.length > 0) {
            hydrateRemoteState(data.state);
          } else {
            applyRemoteEvent(String(data.lastEvent.type), data.lastEvent.payload || {});
          }
        }
      }
    } catch (e) {
      remotePollFailedCount += 1;
      // Transient network hiccup — next poll retries automatically
    }
  }

  function startRemoteDisplaySync(code, opts) {
    const clean = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    if (clean.length < 3) {
      if (!(opts && opts.background)) {
        showDisplayJoinOverlay('Please enter a valid Game Code.');
      }
      return;
    }
    const isBackground = Boolean(opts && opts.background);
    stopRemotePolling();
    activeRemoteCode = clean;
    lastRemoteEventSeq = 0;
    remoteHydrated = false;
    remoteInfoChecked = false;
    remoteSessionEnded = false;
    remotePollFailedCount = 0;
    remotePollIntervalMs = 700;
    if (!isBackground) {
      hideDisplayJoinOverlay();
      try {
        const u = new URL(window.location.href);
        u.searchParams.set('code', clean);
        window.history.replaceState({}, '', u.toString());
      } catch (e) {}
    }
    pollRemoteDisplayOnce();
    remotePollTimer = setInterval(pollRemoteDisplayOnce, 700);
  }

  if (dom.displayCodeInput) {
    dom.displayCodeInput.addEventListener('input', function () {
      dom.displayCodeInput.value = dom.displayCodeInput.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    });
  }

  if (dom.displayJoinForm) {
    dom.displayJoinForm.addEventListener('submit', function (e) {
      e.preventDefault();
      startRemoteDisplaySync(dom.displayCodeInput ? dom.displayCodeInput.value : '');
    });
  }

  if (dom.resultOverlayEndRoundBtn) {
    dom.resultOverlayEndRoundBtn.addEventListener('click', function () {
      if (typeof sync !== 'undefined' && sync && typeof sync.send === 'function') {
        sync.send('CMD_END_ROUND', { ts: Date.now() });
      }
    });
  }

  // Request live state immediately from Studio Caller (never load legacy prototype IndexedDB)
  sync.send('REQUEST_STATE', { ts: Date.now() });
  sync.send('PONG', { ts: Date.now() });

  if (activeRemoteCode) {
    startRemoteDisplaySync(activeRemoteCode);
  } else {
    // Brief grace period for local Web Studio BroadcastChannel caller before showing join overlay
    setTimeout(function () {
      if (!receivedCallerState && !activeRemoteCode) {
        showDisplayJoinOverlay('');
      }
    }, 300);
  }

  setInterval(function () {
    sync.send('PONG', { ts: Date.now() });
    if ((!receivedCallerState && !activeRemoteCode) || isDisconnectOverlayShown) {
      sync.send('REQUEST_STATE', { ts: Date.now() });
    }
  }, 3000);

  setInterval(checkConnectionWatchdog, 2000);
})();
