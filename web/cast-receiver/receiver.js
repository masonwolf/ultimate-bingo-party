/**
 * Bingo Studio — Google Cast Custom Web Receiver (CAF SDK v3)
 *
 * Implements docs/CAST-PROTOCOL.md on namespace:
 *   urn:x-cast:com.custombingo.game
 *
 * Sender -> Receiver messages:
 *   - STATE_SYNC       : Full game hydration (library, columns, items, drawnKeys, gameCode, displaySettings)
 *   - DRAW_UPDATE      : Fast incremental draw/undo/reset update (drawnKeys, currentKey, currentImageUrl)
 *   - VERIFY_OVERLAY   : Flashing BINGO / No-Bingo verification banner (status: 'bingo'|'no-bingo'|'clear')
 *   - DISPLAY_SETTINGS : Live theme / font scale / image fit / overlay config updates
 *   - STANDBY          : Returns TV to "Ready for Next Game" splash without disconnecting Cast
 *   - PING             : Keepalive heartbeat (replied with PONG)
 *
 * Receiver -> Sender messages:
 *   - RECEIVER_READY   : Sent when CAF finishes booting and whenever a sender connects
 *   - PONG             : Heartbeat ack
 */
(function () {
  'use strict';

  const CAST_NAMESPACE = 'urn:x-cast:com.custombingo.game';
  const RECEIVER_VERSION = '1.0.0';
  const Core = window.BingoCore;
  const QR = window.BingoQR;

  const dom = {
    standbyScreen: document.getElementById('standbyScreen'),
    standbyTitle: document.getElementById('standbyTitle'),
    standbySub: document.getElementById('standbySub'),
    standbyStatusPill: document.getElementById('standbyStatusPill'),
    tvShell: document.getElementById('tvShell'),
    tvTitle: document.getElementById('tvTitle'),
    tvCounter: document.getElementById('tvCounter'),
    tvGameCodeBadge: document.getElementById('tvGameCodeBadge'),
    tvJoinUrl: document.getElementById('tvJoinUrl'),
    tvGameCodeVal: document.getElementById('tvGameCodeVal'),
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
    resultOverlay: document.getElementById('resultOverlay'),
    resultOverlayPlayer: document.getElementById('resultOverlayPlayer'),
    resultOverlayTitle: document.getElementById('resultOverlayTitle'),
    resultOverlayDetail: document.getElementById('resultOverlayDetail'),
    roundSummaryOverlay: document.getElementById('roundSummaryOverlay'),
    roundSummaryHeading: document.getElementById('roundSummaryHeading'),
    roundSummaryList: document.getElementById('roundSummaryList'),
    sessionOutroOverlay: document.getElementById('sessionOutroOverlay'),
    sessionOutroQrBox: document.getElementById('sessionOutroQrBox'),
    pauseOverlay: document.getElementById('pauseOverlay'),
    preloadOverlay: document.getElementById('preloadOverlay'),
    preloadOverlaySub: document.getElementById('preloadOverlaySub'),
    autoDrawTimerWrap: document.getElementById('autoDrawTimerWrap'),
    autoDrawTimerFill: document.getElementById('autoDrawTimerFill'),
    allDrawnOverlay: document.getElementById('allDrawnOverlay')
  };

  const state = {
    inStandby: true,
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
    sessionEndedOutro: false,
    overlayState: null,
    pauseState: { paused: false, showOverlay: false },
    finalDrawCompleted: false,
    finalDrawCompletedAtMs: null,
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

  let lastSeenCallKey = null;

  function safeCssImageUrl(rawUrl) {
    const url = String(rawUrl || '').trim();
    if (!url || /["'\\()\r\n]/.test(url)) return '';
    if (!/^(https:\/\/|(\.\.\/)?assets\/curated\/|(\.\.\/)?assets\/branding\/)/i.test(url)) return '';
    return url;
  }
  let currentCallShownAtMs = 0;
  let labelRevealCheckTimer = null;
  let finalDrawExpiryCheckTimer = null;
  let allDrawnOverlayTimer = null;
  let allDrawnCompletedPerfMs = 0;
  let autoDrawTimerMeta = { active: false, paused: false, durationMs: 0, remainingMs: 0, startPerfMs: 0, nextAtMs: 0 };
  let incomingTimerHint = null;
  let lastRenderedQrUrl = null;
  let sessionOutroQrRendered = false;
  let castContext = null;
  let overlayTimerA = null;
  let overlayTimerB = null;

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

  function itemKey(it) {
    if (!it) return '';
    if (it.key) return String(it.key);
    return String(Number(it.number)) + '|' + String(it.label || '').trim().toLowerCase();
  }

  function resolveImageUrl(ref) {
    const s = String(ref || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || /^data:/i.test(s) || s.startsWith('/')) return s;
    try {
      return new URL('../' + s.replace(/^\.?\//, ''), window.location.href).href;
    } catch (e) {
      return s;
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
      allDrawnOverlayTimer = setTimeout(() => {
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
    if (autoDrawTimerMeta.paused || (state.pauseState && state.pauseState.paused)) {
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
    finalDrawExpiryCheckTimer = setInterval(() => {
      const allDrawnNow = state.items.length > 0 && state.drawnKeys.length >= state.items.length;
      if (state.inStandby || !allDrawnNow || !autoDrawTimerMeta.active) {
        stopFinalDrawExpiryTimer();
        return;
      }
      if (autoDrawTimerMeta.paused || (state.pauseState && state.pauseState.paused)) {
        return;
      }
      if (getAutoDrawRemainingMs() <= 0) {
        stopFinalDrawExpiryTimer();
        renderAll();
      }
    }, 250);
  }

  function resolveLabelRevealFlags() {
    const cfg = state.displaySettings || {};
    const showColumn = typeof state.showColumn === 'boolean'
      ? state.showColumn
      : (typeof cfg.showColumn === 'boolean' ? cfg.showColumn : true);
    const waitToShowColumn = typeof state.waitToShowColumn === 'boolean'
      ? state.waitToShowColumn
      : (typeof cfg.waitToShowColumn === 'boolean' ? cfg.waitToShowColumn : false);
    const showLabel = typeof state.showLabel === 'boolean'
      ? state.showLabel
      : (typeof cfg.showLabel === 'boolean' ? cfg.showLabel : true);
    const waitToShowLabel = typeof state.waitToShowLabel === 'boolean'
      ? state.waitToShowLabel
      : (typeof cfg.waitToShowLabel === 'boolean' ? cfg.waitToShowLabel : false);
    const showNumber = typeof state.showNumber === 'boolean'
      ? state.showNumber
      : (typeof cfg.showNumberOnOverlay === 'boolean' ? cfg.showNumberOnOverlay : false);
    const includeCurrentInHistory = typeof state.includeCurrentInHistory === 'boolean'
      ? state.includeCurrentInHistory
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

  function isWithinWaitRevealWindow() {
    const pending = incomingTimerHint;
    if (pending && pending.active && Number(pending.durationSec) > 0) {
      if (pending.paused || (state.pauseState && state.pauseState.paused)) return true;
      return Math.max(0, (Number(pending.remainingSec) || 0) * 1000) > 3000;
    }
    if (pending && pending.active === false) {
      if (state.pauseState && state.pauseState.paused) return true;
      if (currentCallShownAtMs <= 0) return false;
      return (Date.now() - currentCallShownAtMs) < 3000;
    }
    const explicitNextAt = Number(autoDrawTimerMeta.nextAtMs || 0);
    if (autoDrawTimerMeta.active || explicitNextAt > 0) {
      if (autoDrawTimerMeta.paused || (state.pauseState && state.pauseState.paused)) return true;
      const remainingMs = autoDrawTimerMeta.active
        ? (autoDrawTimerMeta.remainingMs - (performance.now() - autoDrawTimerMeta.startPerfMs))
        : (explicitNextAt - Date.now());
      return remainingMs > 3000;
    }
    if (state.pauseState && state.pauseState.paused) return true;
    if (currentCallShownAtMs <= 0) return false;
    return (Date.now() - currentCallShownAtMs) < 3000;
  }

  function shouldHideCurrentColumn(currentItem, forceRevealFinal) {
    if (!currentItem) return false;
    const flags = resolveLabelRevealFlags();
    if (!flags.showColumn) return true;
    if (forceRevealFinal) return false;
    if (!flags.waitToShowColumn) return false;
    return isWithinWaitRevealWindow();
  }

  function shouldHideCurrentLabel(currentItem, hasImage, forceRevealFinal) {
    if (!currentItem || !hasImage) return false;
    if (forceRevealFinal) return false;
    const flags = resolveLabelRevealFlags();
    if (!flags.showLabel) return true;
    if (!flags.waitToShowLabel) return false;
    return isWithinWaitRevealWindow();
  }

  function ensureLabelRevealTimer(shouldWait) {
    if (!shouldWait) {
      stopLabelRevealTimer();
      return;
    }
    if (labelRevealCheckTimer !== null) return;
    labelRevealCheckTimer = setInterval(() => {
      if (state.inStandby || state.drawnKeys.length === 0) {
        stopLabelRevealTimer();
        return;
      }
      const cur = state.itemByKey.get(state.drawnKeys[state.drawnKeys.length - 1]);
      const rawImg = state.currentImageUrlOverride || (cur && (cur.imageUrl || cur.imageDataUrl)) || '';
      const hasImg = Boolean(resolveImageUrl(rawImg));
      const flags = resolveLabelRevealFlags();
      const waitingForLabel = flags.showLabel && flags.waitToShowLabel && shouldHideCurrentLabel(cur, hasImg);
      const waitingForColumn = flags.showColumn && flags.waitToShowColumn && shouldHideCurrentColumn(cur);
      if (!waitingForLabel && !waitingForColumn) {
        stopLabelRevealTimer();
        renderAll();
      }
    }, 250);
  }

  let pendingImgSwapId = 0;
  let waitingForImageLoad = false;
  let deferredTimer = null;
  let deferredTimerSavedAt = 0;
  let lastTimerRunKey = '';
  let timerTransitionRunning = false;
  let queuedNextDrawSync = null;
  let timerEndFallbackId = null;

  function clearTimerEndFallback() {
    if (timerEndFallbackId) {
      clearTimeout(timerEndFallbackId);
      timerEndFallbackId = null;
    }
  }

  function onTimerReachedZero() {
    if (!timerTransitionRunning) return;
    timerTransitionRunning = false;
    clearTimerEndFallback();
    if (queuedNextDrawSync) {
      const next = queuedNextDrawSync;
      queuedNextDrawSync = null;
      if (next.kind === 'DRAW_UPDATE') {
        applyDrawUpdatePayload(next.payload);
      } else {
        applyStateSyncPayload(next.payload);
      }
    }
  }

  if (dom.autoDrawTimerFill) {
    dom.autoDrawTimerFill.addEventListener('transitionend', function (e) {
      if (e.propertyName === 'transform') {
        onTimerReachedZero();
      }
    });
  }

  function currentTimerDrawKey() {
    const n = state.drawnKeys.length;
    return n > 0 ? (String(state.drawnKeys[n - 1]) + ':' + n) : '';
  }

  function applyAutoDrawTimer(timer) {
    if (!dom.autoDrawTimerWrap || !dom.autoDrawTimerFill) return;
    const fill = dom.autoDrawTimerFill;
    if (!timer || !timer.active || !(Number(timer.durationSec) > 0)) {
      stopAutoDrawRaf();
      autoDrawTimerMeta = { active: false, paused: false, durationMs: 0, remainingMs: 0, startPerfMs: 0, nextAtMs: 0 };
      lastTimerRunKey = '';
      deferredTimer = null;
      timerTransitionRunning = false;
      clearTimerEndFallback();
      dom.autoDrawTimerWrap.style.display = 'none';
      fill.classList.remove('is-paused');
      fill.style.transition = 'none';
      fill.style.transform = 'translate3d(-100%, 0, 0)';
      return;
    }

    const durationMs = Number(timer.durationSec) * 1000;
    const remainingMs = Math.max(0, (Number(timer.remainingSec) || 0) * 1000);
    const startFrac = Math.max(0, Math.min(1, remainingMs / durationMs));
    const startPct = ((startFrac - 1) * 100).toFixed(3) + '%';
    const paused = Boolean(timer.paused);

    if (paused) {
      stopAutoDrawRaf();
      lastTimerRunKey = '';
      deferredTimer = null;
      timerTransitionRunning = false;
      clearTimerEndFallback();
      autoDrawTimerMeta = {
        active: true,
        paused: true,
        durationMs: durationMs,
        remainingMs: remainingMs,
        startPerfMs: performance.now(),
        nextAtMs: Number(timer.nextAtMs) || 0
      };
      dom.autoDrawTimerWrap.style.display = 'block';
      fill.classList.add('is-paused');
      fill.style.transition = 'none';
      fill.style.transform = 'translate3d(' + startPct + ', 0, 0)';
      return;
    }

    // If a periodic STATE_SYNC / AUTO_DRAW_TIMER tick arrives for the SAME draw while
    // the GPU transition is already scheduled or gliding smoothly to 0, do NOT cancel
    // the pending rAF or interrupt/restart the bar!
    const runKey = currentTimerDrawKey() + '|' + durationMs;
    if (runKey === lastTimerRunKey && autoDrawTimerMeta.active && !autoDrawTimerMeta.paused) {
      return;
    }

    stopAutoDrawRaf();

    // If a new draw's image is still downloading/decoding, hold the new timer at 0
    // until commitSwap() actually paints the image on screen!
    if (waitingForImageLoad) {
      deferredTimer = timer;
      deferredTimerSavedAt = performance.now();
      fill.classList.remove('is-paused');
      fill.style.transition = 'none';
      fill.style.transform = 'translate3d(-100%, 0, 0)';
      return;
    }

    const startedAt = (timer._receivedAt > 0) ? timer._receivedAt : performance.now();
    lastTimerRunKey = runKey;
    const elapsedWaitMs = Math.max(0, performance.now() - startedAt);
    const effectiveRemainingMs = Math.max(0, remainingMs - elapsedWaitMs);
    autoDrawTimerMeta = {
      active: true,
      paused: false,
      durationMs: durationMs,
      remainingMs: effectiveRemainingMs,
      startPerfMs: performance.now(),
      nextAtMs: Number(timer.nextAtMs) || 0
    };
    dom.autoDrawTimerWrap.style.display = 'block';
    fill.classList.remove('is-paused');
    fill.style.transition = 'none';
    fill.style.transform = 'translate3d(' + startPct + ', 0, 0)';
    // Force style/layout commit of the starting transform before arming the CSS transition
    void fill.offsetWidth;

    if (effectiveRemainingMs <= 0) {
      fill.style.transform = 'translate3d(-100%, 0, 0)';
      return;
    }

    timerTransitionRunning = true;
    clearTimerEndFallback();
    timerEndFallbackId = setTimeout(onTimerReachedZero, Math.round(effectiveRemainingMs) + 400);
    autoDrawRafId = requestAnimationFrame(function () {
      autoDrawRafId = requestAnimationFrame(function () {
        autoDrawRafId = null;
        if (lastTimerRunKey !== runKey || !autoDrawTimerMeta.active || autoDrawTimerMeta.paused) return;
        const actualStart = performance.now();
        const totalDelayMs = Math.max(0, actualStart - startedAt);
        // Subtract BOTH image-decode wait AND Chromecast rAF paint delay + 350ms delivery margin
        // so the CSS transition always finishes at 0.0% BEFORE the next draw arrives.
        const animMs = Math.max(200, remainingMs - totalDelayMs - 350);
        autoDrawTimerMeta.startPerfMs = actualStart;
        autoDrawTimerMeta.remainingMs = animMs;
        clearTimerEndFallback();
        timerEndFallbackId = setTimeout(onTimerReachedZero, Math.round(animMs) + 300);
        fill.style.transition = 'transform ' + Math.round(animMs) + 'ms linear';
        fill.style.transform = 'translate3d(-100%, 0, 0)';
      });
    });
  }

  function applyTheme(theme) {
    document.body.classList.remove('theme-dark', 'theme-light', 'theme-hall');
    if (theme === 'light') document.body.classList.add('theme-light');
    else if (theme === 'hall') document.body.classList.add('theme-hall');
    else document.body.classList.add('theme-dark');
  }

  function resolveColumnLabels(arr) {
    if (Core && Core.resolveColumnShortCodes) return Core.resolveColumnShortCodes(arr);
    const defs = ['B', 'I', 'N', 'G', 'O'];
    return defs.map((d, i) => (Array.isArray(arr) && arr[i] ? String(arr[i]).trim() : '') || d);
  }

  function resolveColumnFullNames(arr) {
    if (Core && Core.resolveColumnFullNames) return Core.resolveColumnFullNames(arr);
    return [0, 1, 2, 3, 4].map((i) => (Array.isArray(arr) && arr[i] ? String(arr[i]).trim() : ''));
  }

  function resolveColumnColors(arr) {
    if (Core && Core.resolveColumnColors) return Core.resolveColumnColors(arr);
    const defs = ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'];
    return defs.map((d, i) => (Array.isArray(arr) && /^#[0-9a-fA-F]{6}$/.test(String(arr[i] || '').trim())) ? String(arr[i]).trim() : d);
  }

  function applyColumnColorsToRoot(colors) {
    const resolved = resolveColumnColors(colors);
    const root = document.documentElement;
    for (let i = 0; i < 5; i++) {
      const hex = resolved[i];
      const text = (Core && Core.getContrastTextColor) ? Core.getContrastTextColor(hex) : '#111827';
      root.style.setProperty('--col' + (i + 1) + '-bg', hex);
      root.style.setProperty('--col' + (i + 1) + '-text', text);
    }
    return resolved;
  }

  function fitBoardText() {
    const sampleCell = dom.boardColumns.querySelector('.board-cell:not(.filler)');
    if (!sampleCell) return;
    const cellH = sampleCell.getBoundingClientRect().height;
    if (cellH <= 0) return;

    const scale = Math.max(0.5, Math.min(2.0, parseFloat(state.displaySettings.boardFontScale) || 1.0));
    // Same calibrated 100% baseline as Audience Display
    const basePx = Math.max(7.1, Math.min(16.5, cellH * 0.39));
    const maxAllowed = Math.max(8, cellH * 0.9);
    const uniformPx = Math.max(5.5, Math.min(maxAllowed, Math.min(36, basePx * scale)));
    dom.boardColumns.style.setProperty('--board-font-size', uniformPx.toFixed(1) + 'px');
  }

  function renderBoardPlayersPanel(list) {
    if (!dom.boardPlayersPanel || !dom.boardPlayersList) return;
    const players = Array.isArray(list) ? list : [];
    if (dom.boardPlayersHeading) {
      dom.boardPlayersHeading.textContent = 'Joined Players (' + players.length + ')';
    }
    dom.boardPlayersList.classList.toggle('is-compact', players.length > 20);
    const frag = document.createDocumentFragment();
    players.forEach((pl) => {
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

  function renderPreGameQr(gameCode, joinUrl) {
    const showQr = state.showQrLobby !== false;
    if (showQr && gameCode && QR) {
      const targetUrl = joinUrl || (function () {
        try {
          const u = new URL('../', window.location.href);
          u.searchParams.set('code', gameCode);
          return u.toString();
        } catch (e) {
          return '?code=' + encodeURIComponent(gameCode);
        }
      })();
      dom.stageWaitingDefault.style.display = 'none';
      dom.stageJoinQrWrap.style.display = 'flex';
      dom.stageJoinQrCode.textContent = String(gameCode);
      dom.stageJoinQrUrl.textContent = targetUrl.replace(/^https?:\/\//i, '');
      if (targetUrl !== lastRenderedQrUrl) {
        try {
          dom.stageJoinQrBox.innerHTML = QR.toSvgString(targetUrl, { quietZone: 4 });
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
    renderLobbyPlayers();
  }

  // ==================== IMAGE PRELOADER & INCREMENTAL BOARD CACHE ====================
  const preloadedImgCache = new Map();
  let boardCacheSig = '';
  const boardCellMap = new Map();
  let lastRenderedImgUrl = '';
  let lastRecentSig = '';

  function preloadReceiverImages(items) {
    if (!Array.isArray(items) || items.length === 0) return;
    // Cap preload at 120 images to protect Chromecast RAM
    const limit = Math.min(items.length, 120);
    for (let i = 0; i < limit; i++) {
      const it = items[i];
      if (!it) continue;
      const raw = it.imageUrl || it.imageDataUrl || '';
      if (!raw) continue;
      const url = resolveImageUrl(raw);
      if (!url || preloadedImgCache.has(url)) continue;
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      if (typeof img.decode === 'function') {
        img.decode().catch(function () {});
      }
      preloadedImgCache.set(url, img);
    }
  }

  function renderBoard(items, calledSet, currentKey, colNames) {
    if (!Array.isArray(items) || items.length === 0) {
      boardCacheSig = '';
      boardCellMap.clear();
      dom.boardColumns.innerHTML = '<div class="board-empty">Waiting for bingo library…</div>';
      return;
    }

    const sigParts = [colNames.join('|'), String(items.length)];
    for (let i = 0; i < items.length; i++) {
      sigParts.push(itemKey(items[i]) + ':' + (Number(items[i].column) || 1));
    }
    const nextSig = sigParts.join(';');

    if (nextSig === boardCacheSig && boardCellMap.size > 0) {
      boardCellMap.forEach(function (entry, k) {
        const shouldCall = calledSet.has(k);
        const shouldLatest = Boolean(currentKey && k === currentKey);
        if (shouldCall !== entry.called) {
          entry.el.classList.toggle('called', shouldCall);
          entry.called = shouldCall;
        }
        if (shouldLatest !== entry.latest) {
          entry.el.classList.toggle('latest', shouldLatest);
          entry.latest = shouldLatest;
        }
      });
      return;
    }

    const cols = [[], [], [], [], []];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const cIdx = Math.max(0, Math.min(4, (Number(it.column) || 1) - 1));
      cols[cIdx].push(it);
    }

    let maxRows = 1;
    for (let c = 0; c < 5; c++) {
      cols[c].sort((a, b) => {
        const diff = Number(a.number) - Number(b.number);
        return diff !== 0 ? diff : String(a.label || '').localeCompare(String(b.label || ''));
      });
      if (cols[c].length > maxRows) maxRows = cols[c].length;
    }

    boardCellMap.clear();
    const frag = document.createDocumentFragment();
    for (let c = 0; c < 5; c++) {
      const colNum = c + 1;
      const colWrap = document.createElement('div');
      colWrap.className = 'board-col';

      const hdr = document.createElement('div');
      hdr.className = 'board-col-header col-' + colNum;
      hdr.textContent = colNames[c];
      colWrap.appendChild(hdr);

      const cellsWrap = document.createElement('div');
      cellsWrap.className = 'board-col-cells';
      cellsWrap.style.gridTemplateRows = 'repeat(' + maxRows + ', minmax(0, 1fr))';

      for (let r = 0; r < maxRows; r++) {
        const cell = document.createElement('div');
        if (r < cols[c].length) {
          const it = cols[c][r];
          const k = itemKey(it);
          const isCalled = calledSet.has(k);
          const isLatest = Boolean(currentKey && k === currentKey);
          cell.className = 'board-cell col-' + colNum + (isCalled ? ' called' : '') + (isLatest ? ' latest' : '');
          const span = document.createElement('span');
          span.className = 'board-cell-text';
          span.textContent = it.label;
          cell.appendChild(span);
          boardCellMap.set(k, { el: cell, called: isCalled, latest: isLatest });
        } else {
          cell.className = 'board-cell filler';
        }
        cellsWrap.appendChild(cell);
      }

      colWrap.appendChild(cellsWrap);
      frag.appendChild(colWrap);
    }

    boardCacheSig = nextSig;
    dom.boardColumns.innerHTML = '';
    dom.boardColumns.appendChild(frag);
    fitBoardText();
    requestAnimationFrame(fitBoardText);
  }

  function renderRecentCallsBar(drawnItems, includeCurrent, colNames) {
    const pool = (includeCurrent === false && drawnItems.length > 0)
      ? drawnItems.slice(0, -1)
      : drawnItems;
    const recent = pool.slice(-5).reverse();
    const recentSig = (includeCurrent !== false ? '1' : '0') + '|' + recent.map((it) => itemKey(it)).join(';');
    if (recentSig === lastRecentSig) return;
    lastRecentSig = recentSig;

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
    const ps = state.pauseState;
    const visible = Boolean(ps && ps.paused && ps.showOverlay && !state.inStandby && !state.roundSummary);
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

  function renderRoundSummaryOverlay() {
    if (!dom.roundSummaryOverlay) return;
    const rs = state.roundSummary;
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
      winners.forEach((w, idx) => {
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
    if (!sessionOutroQrRendered && dom.sessionOutroQrBox && QR) {
      try {
        dom.sessionOutroQrBox.innerHTML = QR.toSvgString('https://spotlightbingo.com', { quietZone: 4 });
        sessionOutroQrRendered = true;
      } catch (e) {
        dom.sessionOutroQrBox.innerHTML = '';
      }
    }
    dom.sessionOutroOverlay.hidden = false;
    dom.sessionOutroOverlay.style.visibility = 'visible';
    dom.sessionOutroOverlay.style.display = 'flex';
  }

  function renderOverlayVerifiedCard(ov, cfg) {
    try {
    const existing = dom.resultOverlay ? dom.resultOverlay.querySelector('.verify-overlay-card') : null;
    const st = ov ? String(ov.status || ov.type || '').toLowerCase() : '';
    const seed = ov && Number(ov.seed) > 0 ? Number(ov.seed) : 0;
    const cardEnabled = !(cfg && cfg.showVerifiedCardOnDisplay === false);
    const shouldShow = Boolean(
      dom.resultOverlay &&
      cardEnabled &&
      (st === 'bingo' || st === 'no-bingo') &&
      seed > 0 &&
      Core && typeof Core.verifyCardBingo === 'function' &&
      Array.isArray(state.items) && state.items.length >= 24
    );
    if (!shouldShow) {
      if (existing) existing.remove();
      return;
    }

    const freeSpace = (typeof ov.hasFreeSpace === 'boolean')
      ? ov.hasFreeSpace
      : (state.hasFreeSpace !== false);
    const check = Core.verifyCardBingo(state.items, seed, new Set((state.drawnKeys || []).map(String)), {
      freeSpace: freeSpace,
      freeText: 'FREE'
    });
    const cells = (check && check.card && Array.isArray(check.card.cells)) ? check.card.cells : [];
    if (cells.length === 0) {
      if (existing) existing.remove();
      return;
    }
    const colLabels = resolveColumnLabels(state.columnLabels);
    const colColors = resolveColumnColors(state.columnColors);
    const winSet = new Set();
    if (check.hasBingo && Array.isArray(check.winningLines)) {
      check.winningLines.forEach((line) => {
        if (line && Array.isArray(line.indices)) {
          line.indices.forEach((idx) => winSet.add(idx));
        }
      });
    }

    const wrap = existing || document.createElement('div');
    wrap.className = 'verify-overlay-card';
    wrap.style.cssText = 'margin-top: 4px; flex: 0 0 auto; width: min(760px, 90vw); max-width: min(760px, 90vw); background: rgba(15,23,42,0.94); border: 2px solid rgba(255,255,255,0.22); border-radius: 14px; padding: 10px; box-shadow: 0 18px 46px rgba(0,0,0,0.5);';
    wrap.innerHTML = '';

    const hdrGrid = document.createElement('div');
    hdrGrid.style.cssText = 'display:grid; grid-template-columns:repeat(5, minmax(0, 1fr)); gap:6px; margin-bottom:6px;';
    for (let c = 0; c < 5; c++) {
      const hdr = document.createElement('div');
      hdr.style.cssText = 'text-align:center; font-weight:900; font-size:17px; padding:6px 4px; border-radius:8px; background:' + colColors[c] + '; color:#0f172a; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
      hdr.textContent = colLabels[c];
      hdrGrid.appendChild(hdr);
    }
    wrap.appendChild(hdrGrid);

    const cellsWrap = document.createElement('div');
    cellsWrap.style.cssText = 'position:relative; display:grid; grid-template-columns:repeat(5, minmax(0, 1fr)); gap:6px;';
    cells.forEach((cell, idx) => {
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
    const addLine = (svg, x1, y1, x2, y2, stroke, width) => {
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
      check.winningLines.forEach((line) => {
        if (!line || !Array.isArray(line.indices) || line.indices.length !== 5) return;
        const rows = new Set(line.indices.map((idx) => Math.floor(idx / 5)));
        const cols = new Set(line.indices.map((idx) => idx % 5));
        const isMainDiag = line.indices.every((idx) => idx % 6 === 0);
        const isAntiDiag = line.indices.every((idx) => idx % 4 === 0 && idx > 0 && idx < 24);
        if (rows.size !== 1 && cols.size !== 1 && !isMainDiag && !isAntiDiag) return;
        const i0 = Math.min(...line.indices);
        const i1 = Math.max(...line.indices);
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

  function renderResultOverlay() {
    const cfg = state.displaySettings || {};
    const ov = state.overlayState;
    const flashEnabled = cfg.enableBingoFlash !== false;
    const cardEnabled = cfg.showVerifiedCardOnDisplay !== false;
    const st = ov ? String(ov.type || ov.status || '').toLowerCase() : '';
    if (!ov || (!flashEnabled && !cardEnabled && st !== 'verifying' && st !== 'false_x')) {
      renderOverlayVerifiedCard(null, cfg);
      dom.resultOverlay.classList.remove('is-bingo', 'is-no-bingo', 'is-verifying', 'is-false-x', 'no-flash');
      dom.resultOverlay.style.display = 'none';
      dom.resultOverlay.style.visibility = 'hidden';
      dom.resultOverlay.hidden = true;
      dom.resultOverlayTitle.textContent = '';
      dom.resultOverlayTitle.style.display = '';
      dom.resultOverlayDetail.textContent = '';
      if (dom.resultOverlayPlayer) {
        dom.resultOverlayPlayer.textContent = '';
        dom.resultOverlayPlayer.style.display = 'none';
      }
      return;
    }

    const isVerifying = st === 'verifying';
    const isFalseX = st === 'false_x';
    const isBingo = st === 'bingo';
    const speedSec = Math.max(0.15, Math.min(3, parseFloat(cfg.bingoFlashSpeed) || 0.65));

    dom.resultOverlay.hidden = false;
    dom.resultOverlay.style.visibility = 'visible';
    dom.resultOverlay.classList.remove('is-bingo', 'is-no-bingo', 'is-verifying', 'is-false-x');
    dom.resultOverlay.classList.toggle('no-flash', !flashEnabled && !isVerifying && !isFalseX);
    dom.resultOverlay.style.display = 'flex';
    void dom.resultOverlay.offsetWidth;

    if (dom.resultOverlayPlayer) {
      const pName = String(ov.playerName || '').trim();
      const winCards = Array.isArray(ov.winningCards) ? ov.winningCards : [];
      if (pName && !isFalseX) {
        dom.resultOverlayPlayer.textContent = (isBingo && winCards.length > 1)
          ? (pName.toUpperCase() + ' · ' + winCards.length + ' WINNING CARDS!')
          : pName.toUpperCase();
        dom.resultOverlayPlayer.style.display = 'block';
      } else if (!isFalseX && Number(ov.seed) > 0) {
        dom.resultOverlayPlayer.textContent = 'CARD #' + Number(ov.seed);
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
    } else if (isFalseX) {
      dom.resultOverlay.classList.add('is-false-x');
      dom.resultOverlay.style.setProperty('--overlay-color', '#ef4444');
      dom.resultOverlayTitle.style.display = '';
      dom.resultOverlayTitle.textContent = '✕';
      dom.resultOverlayDetail.textContent = '';
    } else if (isBingo) {
      const winCards = Array.isArray(ov.winningCards) ? ov.winningCards : [];
      dom.resultOverlay.classList.add('is-bingo');
      dom.resultOverlay.style.setProperty('--flash-speed', speedSec + 's');
      dom.resultOverlay.style.setProperty('--overlay-color', cfg.bingoColor || '#fbbf24');
      dom.resultOverlayTitle.style.display = flashEnabled ? '' : 'none';
      dom.resultOverlayTitle.textContent = (cfg.bingoMessage || 'BINGO').trim() || 'BINGO';
      const formatLineLabel = (raw) => {
        const s = String(raw || '').trim();
        if (!s) return '';
        return s.indexOf(',') !== -1 ? 'Multiple' : s;
      };
      if (winCards.length > 1) {
        dom.resultOverlayDetail.textContent = winCards.map((wc, i) => {
          const num = wc && wc.cardNumber ? wc.cardNumber : (i + 1);
          const lt = wc && wc.linesText ? formatLineLabel(wc.linesText) : '';
          return 'Card ' + num + (lt ? (': ' + lt) : '');
        }).join(' · ');
      } else {
        const lineLbl = formatLineLabel(ov.linesText);
        const detailLbl = ov.detailText ? String(ov.detailText).replace(/:\s*[^·]+,[^·]+/g, ': Multiple').replace(/·\s*[^·]+,[^·]+/g, '· Multiple') : '';
        dom.resultOverlayDetail.textContent = detailLbl || (lineLbl ? (ov.seed ? ('Card #' + ov.seed + ' · ' + lineLbl) : lineLbl) : (ov.seed ? ('Card #' + ov.seed) : ''));
      }
    } else {
      dom.resultOverlay.classList.add('is-no-bingo');
      dom.resultOverlay.style.setProperty('--flash-speed', speedSec + 's');
      dom.resultOverlay.style.setProperty('--overlay-color', cfg.noBingoColor || '#f87171');
      dom.resultOverlayTitle.style.display = flashEnabled ? '' : 'none';
      dom.resultOverlayTitle.textContent = (cfg.noBingoMessage || 'No Bingo').trim() || 'No Bingo';
      dom.resultOverlayDetail.textContent = ov.detailText || (ov.playerName ? String(ov.playerName).toUpperCase() : (ov.seed ? ('Card #' + ov.seed) : ''));
    }
    renderOverlayVerifiedCard(ov, cfg);
  }

  function renderAll() {
    const cfg = state.displaySettings;
    applyTheme(cfg.theme || 'dark');

    if (state.inStandby) {
      dom.standbyScreen.style.display = 'flex';
      dom.tvShell.style.display = 'none';
      dom.resultOverlay.style.display = 'none';
      dom.resultOverlay.hidden = true;
      if (dom.roundSummaryOverlay) {
        dom.roundSummaryOverlay.style.display = 'none';
        dom.roundSummaryOverlay.hidden = true;
      }
      renderPauseOverlay();
      return;
    }

    dom.standbyScreen.style.display = 'none';
    dom.tvShell.style.display = 'grid';

    const resolvedColors = applyColumnColorsToRoot(state.columnColors);
    const colNames = resolveColumnLabels(state.columnLabels);
    const colFullNames = resolveColumnFullNames(state.columnFullNames);

    const drawnItems = state.drawnKeys.map((k) => state.itemByKey.get(k)).filter(Boolean);
    const current = drawnItems.length > 0 ? drawnItems[drawnItems.length - 1] : null;
    const currentKey = current ? itemKey(current) : null;

    dom.tvTitle.textContent = state.libraryName || 'SPOTLIGHT BINGO';
    dom.tvCounter.textContent = state.items.length > 0
      ? (drawnItems.length + ' / ' + state.items.length + ' called')
      : (drawnItems.length + ' called');

    if (state.gameCode && state.showQrLobby !== false) {
      dom.tvGameCodeBadge.style.display = 'inline-flex';
      dom.tvGameCodeVal.textContent = String(state.gameCode);
      const shortHost = state.joinUrlShort || (state.joinUrl ? state.joinUrl.replace(/^https?:\/\//i, '').replace(/\?.*$/, '').replace(/\/+$/, '') : '');
      dom.tvJoinUrl.textContent = shortHost ? (shortHost + ' ·') : 'Phone Play ·';
    } else {
      dom.tvGameCodeBadge.style.display = 'none';
    }

    const allDrawn = state.items.length > 0 && drawnItems.length >= state.items.length;
    const finalDrawTimerRunning = allDrawn && autoDrawTimerMeta.active && (
      autoDrawTimerMeta.paused ||
      (state.pauseState && state.pauseState.paused) ||
      getAutoDrawRemainingMs() > 0
    );
    const isFinalDrawCompleted = allDrawn && (Boolean(state.finalDrawCompleted) || !finalDrawTimerRunning);
    if (isFinalDrawCompleted && allDrawn && autoDrawTimerMeta.active && getAutoDrawRemainingMs() <= 0 && !autoDrawTimerMeta.paused) {
      applyAutoDrawTimer(null);
    }

    const effectiveRevealFlags = resolveLabelRevealFlags();
    const effectiveIncludeCurrent = isFinalDrawCompleted
      ? true
      : (effectiveRevealFlags.includeCurrentInHistory !== false);
    let hideCurrentLabel = false;
    let isWaitingForLabelReveal = false;
    if (!current) {
      lastSeenCallKey = null;
      lastRenderedImgUrl = '';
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
        dom.stageWaitingSubtitle.textContent = (state.libraryName || '');
      }
      renderPreGameQr(state.gameCode, state.joinUrl);
    } else {
      dom.stageWaiting.style.display = 'none';
      dom.stageOverlay.style.display = 'flex';

      const drawKey = currentKey + ':' + drawnItems.length;
      if (drawKey !== lastSeenCallKey) {
        lastSeenCallKey = drawKey;
        currentCallShownAtMs = Date.now();
      }

      const colNum = Math.max(1, Math.min(5, Number(current.column) || 1));
      const colIdx = colNum - 1;

      function applyGradientStage() {
        dom.stageBox.classList.add('text-only-draw');
        dom.stageBackdrop.style.display = 'none';
        dom.stageImageWrap.style.display = 'none';
        const grad = (Core && Core.buildColumnGradient)
          ? Core.buildColumnGradient(resolvedColors[colIdx])
          : { background: resolvedColors[colIdx], textColor: '#111827', textShadow: 'none' };
        dom.stageBox.style.background = grad.background;
        dom.stageLabel.style.color = '';
        dom.stageLabel.style.textShadow = '';
      }

      const rawImg = state.currentImageUrlOverride || current.imageUrl || current.imageDataUrl || '';
      const imgUrl = resolveImageUrl(rawImg);
      hideCurrentLabel = shouldHideCurrentLabel(current, Boolean(imgUrl), isFinalDrawCompleted);
      const hideCurrentColumn = shouldHideCurrentColumn(current, isFinalDrawCompleted);
      const revealFlags = resolveLabelRevealFlags();
      isWaitingForLabelReveal = hideCurrentLabel && revealFlags.showLabel && revealFlags.waitToShowLabel;
      ensureLabelRevealTimer(
        isWaitingForLabelReveal ||
        (hideCurrentColumn && revealFlags.showColumn && revealFlags.waitToShowColumn)
      );
      ensureFinalDrawExpiryTimer(allDrawn && !isFinalDrawCompleted);

      if (imgUrl) {
        dom.stageBox.classList.remove('text-only-draw');
        dom.stageBox.style.background = '';
        dom.stageLabel.style.color = '';
        dom.stageLabel.style.textShadow = '';
        dom.stageBackdrop.style.display = 'block';
        dom.stageImageWrap.style.display = 'flex';
        dom.stageImage.alt = current.label || '';
        dom.stageImage.classList.toggle('fit-contain', (cfg.imageFit || 'contain') !== 'cover');
        if (imgUrl !== lastRenderedImgUrl) {
          lastRenderedImgUrl = imgUrl;
          const swapId = ++pendingImgSwapId;
          const safeBg = safeCssImageUrl(imgUrl);

          const commitSwap = function () {
            if (swapId !== pendingImgSwapId) return;
            waitingForImageLoad = false;
            dom.stageBackdrop.style.backgroundImage = safeBg ? ('url("' + safeBg + '")') : 'none';
            dom.stageImage.onerror = applyGradientStage;
            dom.stageImage.src = imgUrl;
            dom.stageImage.style.opacity = '1';
            dom.stageBackdrop.style.opacity = '0.92';
            dom.stageOverlay.style.opacity = '1';
            if (deferredTimer) {
              const t = Object.assign({}, deferredTimer);
              delete t._receivedAt;
              t.nextAtMs = null;
              if (Number(t.durationSec) > 0 && !t.paused) {
                t.remainingSec = Number(t.durationSec);
                t.remainingMs = Number(t.durationSec) * 1000;
              }
              deferredTimer = null;
              applyAutoDrawTimer(t);
            }
          };

          const cached = preloadedImgCache.get(imgUrl);
          if (cached && cached.complete && cached.naturalWidth > 0) {
            // Already preloaded & decoded -> commit synchronously with zero blank gap!
            commitSwap();
          } else {
            // Hide the old image AND overlay while decoding so they arrive together
            dom.stageImage.style.opacity = '0';
            dom.stageBackdrop.style.opacity = '0';
            dom.stageOverlay.style.opacity = '0';
            waitingForImageLoad = true;
            const loader = new Image();
            loader.decoding = 'async';
            loader.onload = function () {
              preloadedImgCache.set(imgUrl, loader);
              if (typeof loader.decode === 'function') {
                loader.decode().then(commitSwap, commitSwap);
              } else {
                commitSwap();
              }
            };
            loader.onerror = function () {
              if (swapId !== pendingImgSwapId) return;
              waitingForImageLoad = false;
              dom.stageOverlay.style.opacity = '1';
              applyGradientStage();
              if (deferredTimer) {
                const t = deferredTimer;
                deferredTimer = null;
                applyAutoDrawTimer(t);
              }
            };
            loader.src = imgUrl;
          }
        } else {
          waitingForImageLoad = false;
          dom.stageOverlay.style.opacity = '1';
        }
      } else {
        ++pendingImgSwapId;
        waitingForImageLoad = false;
        lastRenderedImgUrl = '';
        dom.stageImage.style.opacity = '1';
        dom.stageBackdrop.style.opacity = '0.92';
        dom.stageOverlay.style.opacity = '1';
        dom.stageImage.onerror = null;
        applyGradientStage();
        if (deferredTimer) {
          const t = deferredTimer;
          deferredTimer = null;
          applyAutoDrawTimer(t);
        }
      }

      dom.stageColumnBadge.className = 'stage-column-badge col-' + colNum;
      dom.stageColumnBadge.textContent = colFullNames[colIdx] || colNames[colIdx];
      dom.stageColumnBadge.style.display = hideCurrentColumn ? 'none' : 'inline-flex';

      if (!revealFlags.showNumber) {
        dom.stageNumberBadge.style.display = 'none';
      } else {
        dom.stageNumberBadge.style.display = 'inline-flex';
        dom.stageNumberBadge.textContent = '#' + current.number;
      }
      const hasImage = Boolean(imgUrl);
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

    const hideCurrentFromFlashboard = Boolean(current) && !isFinalDrawCompleted && (isWaitingForLabelReveal || !effectiveIncludeCurrent);
    const visibleDrawnKeys = hideCurrentFromFlashboard ? state.drawnKeys.slice(0, -1) : state.drawnKeys;
    const visibleCurrentKey = (!hideCurrentFromFlashboard && current) ? currentKey : null;
    const showingQrLobby = (drawnItems.length === 0) && (state.showQrLobby !== false) && Boolean(state.gameCode);
    if (showingQrLobby) {
      if (dom.boardColumns) dom.boardColumns.style.display = 'none';
      if (dom.boardPlayersPanel) dom.boardPlayersPanel.style.display = 'flex';
      renderBoardPlayersPanel(state.players);
    } else {
      if (dom.boardPlayersPanel) dom.boardPlayersPanel.style.display = 'none';
      if (dom.boardColumns) dom.boardColumns.style.display = '';
      renderBoard(state.items, new Set(visibleDrawnKeys), visibleCurrentKey, colNames);
    }
    renderRecentCallsBar(drawnItems, effectiveIncludeCurrent, colNames);
    syncAllDrawnOverlay(isFinalDrawCompleted);
    renderRoundSummaryOverlay();
    renderResultOverlay();
    renderPauseOverlay();
  }

  // ==================== CAST MESSAGE HANDLER ====================
  function sendToSender(senderId, type, payload) {
    if (!castContext) return;
    try {
      const msg = { type: type, payload: payload || {} };
      if (senderId) {
        castContext.sendCustomMessage(CAST_NAMESPACE, senderId, msg);
      } else {
        castContext.sendCustomMessage(CAST_NAMESPACE, undefined, msg);
      }
    } catch (e) {}
  }

  function applyStateSyncPayload(p) {
    state.inStandby = false;
    state.sessionEndedOutro = false;
    renderSessionOutroOverlay(false);
    state.libraryName = p.libraryName || 'Spotlight Bingo';
    if (typeof p.hasFreeSpace === 'boolean') state.hasFreeSpace = p.hasFreeSpace;
    if (Array.isArray(p.columnLabels)) state.columnLabels = p.columnLabels;
    if (Array.isArray(p.columnFullNames)) state.columnFullNames = p.columnFullNames;
    if (Array.isArray(p.columnColors)) state.columnColors = p.columnColors;
    if (Array.isArray(p.items)) {
      state.items = p.items;
      state.itemByKey = new Map();
      p.items.forEach((it) => state.itemByKey.set(itemKey(it), it));
      preloadReceiverImages(p.items);
    }
    state.drawnKeys = Array.isArray(p.drawnKeys) ? p.drawnKeys.map(String) : [];
    state.currentImageUrlOverride = p.currentImageUrl ? String(p.currentImageUrl) : '';
    state.gameCode = p.gameCode || null;
    state.joinUrl = p.joinUrl || null;
    state.joinUrlShort = p.joinUrlShort || null;
    if (typeof p.showQrLobby === 'boolean') state.showQrLobby = p.showQrLobby;
    if (typeof p.showColumn === 'boolean') state.showColumn = p.showColumn;
    if (typeof p.waitToShowColumn === 'boolean') state.waitToShowColumn = p.waitToShowColumn;
    if (typeof p.showLabel === 'boolean') state.showLabel = p.showLabel;
    if (typeof p.waitToShowLabel === 'boolean') state.waitToShowLabel = p.waitToShowLabel;
    if (typeof p.showNumber === 'boolean') state.showNumber = p.showNumber;
    if (typeof p.includeCurrentInHistory === 'boolean') state.includeCurrentInHistory = p.includeCurrentInHistory;
    if (Array.isArray(p.players)) state.players = p.players;
    if (p.roundSummary !== undefined) state.roundSummary = p.roundSummary;
    if (p.displaySettings && typeof p.displaySettings === 'object') {
      state.displaySettings = Object.assign({}, state.displaySettings, p.displaySettings);
      if (typeof p.displaySettings.showColumn === 'boolean') state.showColumn = p.displaySettings.showColumn;
      if (typeof p.displaySettings.waitToShowColumn === 'boolean') state.waitToShowColumn = p.displaySettings.waitToShowColumn;
      if (typeof p.displaySettings.showLabel === 'boolean') state.showLabel = p.displaySettings.showLabel;
      if (typeof p.displaySettings.waitToShowLabel === 'boolean') state.waitToShowLabel = p.displaySettings.waitToShowLabel;
      if (typeof p.displaySettings.showNumberOnOverlay === 'boolean' && typeof p.showNumber !== 'boolean') state.showNumber = p.displaySettings.showNumberOnOverlay;
      if (typeof p.displaySettings.includeCurrentInHistory === 'boolean' && typeof p.includeCurrentInHistory !== 'boolean') state.includeCurrentInHistory = p.displaySettings.includeCurrentInHistory;
    }
    if (p.overlayState !== undefined) {
      state.overlayState = p.overlayState;
    }
    if (p.pauseState && typeof p.pauseState === 'object') {
      state.pauseState = {
        paused: Boolean(p.pauseState.paused),
        showOverlay: Boolean(p.pauseState.showOverlay)
      };
    } else {
      state.pauseState = { paused: false, showOverlay: false };
    }
    if (typeof p.finalDrawCompleted === 'boolean') {
      state.finalDrawCompleted = p.finalDrawCompleted;
    } else {
      state.finalDrawCompleted = false;
    }
    if (p.finalDrawCompletedAtMs !== undefined) {
      state.finalDrawCompletedAtMs = p.finalDrawCompletedAtMs !== null ? Number(p.finalDrawCompletedAtMs) : null;
    } else {
      state.finalDrawCompletedAtMs = null;
    }
    const incomingDrawKey = state.drawnKeys.length > 0
      ? (String(state.drawnKeys[state.drawnKeys.length - 1]) + ':' + state.drawnKeys.length)
      : '';
    const isSameRunningDraw = Boolean(
      incomingDrawKey &&
      incomingDrawKey === lastSeenCallKey &&
      autoDrawTimerMeta.active &&
      !autoDrawTimerMeta.paused
    );
    incomingTimerHint = (!isSameRunningDraw && p.autoDrawTimer !== undefined) ? p.autoDrawTimer : null;
    try {
      renderAll();
    } finally {
      incomingTimerHint = null;
    }
    if (p.autoDrawTimer !== undefined) {
      applyAutoDrawTimer(p.autoDrawTimer);
    } else if (state.roundSummary || state.drawnKeys.length === 0) {
      applyAutoDrawTimer(null);
    }
  }

  function applyDrawUpdatePayload(p) {
    clearOverlayTimers();
    state.inStandby = false;
    state.sessionEndedOutro = false;
    state.roundSummary = null;
    renderSessionOutroOverlay(false);
    state.pauseState = { paused: false, showOverlay: false };
    if (typeof p.finalDrawCompleted === 'boolean') {
      state.finalDrawCompleted = p.finalDrawCompleted;
    } else {
      state.finalDrawCompleted = false;
    }
    if (p.finalDrawCompletedAtMs !== undefined) {
      state.finalDrawCompletedAtMs = p.finalDrawCompletedAtMs !== null ? Number(p.finalDrawCompletedAtMs) : null;
    } else {
      state.finalDrawCompletedAtMs = null;
    }
    if (Array.isArray(p.drawnKeys)) {
      state.drawnKeys = p.drawnKeys.map(String);
    }
    state.currentImageUrlOverride = p.currentImageUrl !== undefined ? String(p.currentImageUrl || '') : '';
    if (p.gameCode !== undefined) state.gameCode = p.gameCode;
    if (p.joinUrl !== undefined) state.joinUrl = p.joinUrl;
    if (p.joinUrlShort !== undefined) state.joinUrlShort = p.joinUrlShort;
    if (typeof p.showQrLobby === 'boolean') state.showQrLobby = p.showQrLobby;
    if (typeof p.showColumn === 'boolean') state.showColumn = p.showColumn;
    if (typeof p.waitToShowColumn === 'boolean') state.waitToShowColumn = p.waitToShowColumn;
    if (typeof p.showLabel === 'boolean') state.showLabel = p.showLabel;
    if (typeof p.waitToShowLabel === 'boolean') state.waitToShowLabel = p.waitToShowLabel;
    if (typeof p.showNumber === 'boolean') state.showNumber = p.showNumber;
    if (typeof p.includeCurrentInHistory === 'boolean') state.includeCurrentInHistory = p.includeCurrentInHistory;
    if (Array.isArray(p.players)) state.players = p.players;
    if (p.clearOverlay !== false) state.overlayState = null;
    const incomingDrawKey = state.drawnKeys.length > 0
      ? (String(state.drawnKeys[state.drawnKeys.length - 1]) + ':' + state.drawnKeys.length)
      : '';
    const isSameRunningDraw = Boolean(
      incomingDrawKey &&
      incomingDrawKey === lastSeenCallKey &&
      autoDrawTimerMeta.active &&
      !autoDrawTimerMeta.paused
    );
    incomingTimerHint = (!isSameRunningDraw && p.autoDrawTimer !== undefined) ? p.autoDrawTimer : null;
    try {
      renderAll();
    } finally {
      incomingTimerHint = null;
    }
    if (p.autoDrawTimer !== undefined) {
      applyAutoDrawTimer(p.autoDrawTimer);
    }
  }

  function tryQueueNextDrawUntilTimerZero(kind, p) {
    const incomingKeys = Array.isArray(p.drawnKeys) ? p.drawnKeys.map(String) : [];
    const isNextDraw = incomingKeys.length === state.drawnKeys.length + 1 && state.drawnKeys.length > 0;
    const timerStillFinishing = timerTransitionRunning && !p.roundSummary && !(p.pauseState && p.pauseState.paused) && p.autoDrawTimer && p.autoDrawTimer.active && !p.autoDrawTimer.paused;
    const leftMs = getAutoDrawRemainingMs();
    if (isNextDraw && timerStillFinishing && leftMs > 40 && leftMs <= 2500) {
      queuedNextDrawSync = { kind: kind, payload: p };
      const nextUrl = p.currentImageUrl ? resolveImageUrl(String(p.currentImageUrl)) : '';
      if (nextUrl && !preloadedImgCache.has(nextUrl)) {
        const pre = new Image();
        pre.decoding = 'async';
        preloadedImgCache.set(nextUrl, pre);
        pre.onload = function () {
          if (typeof pre.decode === 'function') pre.decode().catch(function () {});
        };
        pre.src = nextUrl;
      }
      return true;
    }
    return false;
  }

  function handleMessage(rawData, senderId) {
    let msg = rawData;
    if (typeof rawData === 'string') {
      try { msg = JSON.parse(rawData); } catch (e) { return; }
    }
    if (!msg || typeof msg !== 'object' || !msg.type) return;
    clearNoSendersExitTimer();
    if (msg.type === 'EXIT') {
      shutdownReceiver();
      return;
    }
    if (keepAwakeActive && Date.now() - lastKeepAwakeCheckMs >= KEEP_AWAKE_CHECK_INTERVAL_MS) {
      lastKeepAwakeCheckMs = Date.now();
      ensureKeepAwake();
    }
    const p = msg.payload || {};

    if (msg.type === 'PING') {
      sendToSender(senderId, 'PONG', { ts: Date.now() });
      return;
    }

    if (msg.type === 'STANDBY') {
      clearOverlayTimers();
      applyAutoDrawTimer(null);
      state.inStandby = true;
      state.sessionEndedOutro = false;
      state.overlayState = null;
      state.roundSummary = null;
      renderSessionOutroOverlay(false);
      state.finalDrawCompleted = false;
      state.finalDrawCompletedAtMs = null;
      state.pauseState = { paused: false, showOverlay: false };
      clearAllDrawnOverlayState();
      stopFinalDrawExpiryTimer();
      dom.standbyTitle.textContent = p.title || 'Spotlight Bingo';
      dom.standbySub.textContent = p.subtitle || 'Connected to TV · Waiting for the caller to select a game…';
      dom.standbyStatusPill.textContent = p.pill || 'Ready for Next Game';
      renderAll();
      return;
    }

    if (msg.type === 'PAUSE_STATE') {
      state.pauseState = {
        paused: Boolean(p.paused),
        showOverlay: Boolean(p.showOverlay)
      };
      renderPauseOverlay();
      if (p.autoDrawTimer !== undefined) {
        applyAutoDrawTimer(p.autoDrawTimer);
      }
      if (!state.inStandby && state.drawnKeys.length > 0) {
        renderAll();
      }
      return;
    }

    if (msg.type === 'AUTO_DRAW_TIMER') {
      applyAutoDrawTimer(p);
      return;
    }

    if (msg.type === 'PRELOAD_IMAGES') {
      const urls = Array.isArray(p.urls) ? p.urls : [];
      const toLoad = [];
      for (let i = 0; i < urls.length && (preloadedImgCache.size + toLoad.length) < 120; i++) {
        const u = resolveImageUrl(urls[i]);
        if (!u || preloadedImgCache.has(u) || toLoad.indexOf(u) !== -1) continue;
        toLoad.push(u);
      }
      if (toLoad.length === 0) return;

      let preloadPending = toLoad.length;
      let preloadDone = 0;
      const showPreload = function () {
        if (!dom.preloadOverlay || state.inStandby) return;
        dom.preloadOverlay.style.display = 'flex';
        dom.preloadOverlay.style.visibility = 'visible';
        dom.preloadOverlay.hidden = false;
        if (dom.preloadOverlaySub) {
          dom.preloadOverlaySub.textContent = 'Loading images… ' + preloadDone + ' / ' + toLoad.length;
        }
      };
      const hidePreload = function () {
        if (!dom.preloadOverlay) return;
        dom.preloadOverlay.style.display = 'none';
        dom.preloadOverlay.style.visibility = 'hidden';
        dom.preloadOverlay.hidden = true;
      };
      showPreload();
      const safetyTimer = setTimeout(hidePreload, 25000);
      const markOne = function () {
        preloadDone++;
        preloadPending--;
        if (dom.preloadOverlaySub) {
          dom.preloadOverlaySub.textContent = 'Loading images… ' + preloadDone + ' / ' + toLoad.length;
        }
        if (preloadPending <= 0) {
          clearTimeout(safetyTimer);
          hidePreload();
        }
      };

      for (let i = 0; i < toLoad.length; i++) {
        const u = toLoad[i];
        const img = new Image();
        img.decoding = 'async';
        preloadedImgCache.set(u, img);
        let settled = false;
        const done = function () {
          if (settled) return;
          settled = true;
          markOne();
        };
        img.onload = function () {
          if (typeof img.decode === 'function') {
            img.decode().then(done, done);
          } else {
            done();
          }
        };
        img.onerror = done;
        img.src = u;
      }
      return;
    }

    if (msg.type === 'STATE_SYNC') {
      if (tryQueueNextDrawUntilTimerZero('STATE_SYNC', p)) return;
      queuedNextDrawSync = null;
      applyStateSyncPayload(p);
      return;
    }

    if (msg.type === 'DRAW_UPDATE') {
      if (tryQueueNextDrawUntilTimerZero('DRAW_UPDATE', p)) return;
      queuedNextDrawSync = null;
      applyDrawUpdatePayload(p);
      return;
    }

    if (msg.type === 'CLAIM_VERIFYING') {
      clearOverlayTimers();
      state.inStandby = false;
      state.roundSummary = null;
      dom.standbyScreen.style.display = 'none';
      dom.tvShell.style.display = 'grid';
      renderRoundSummaryOverlay();
      state.overlayState = {
        status: 'verifying',
        playerName: String(p.playerName || 'Player').trim()
      };
      renderResultOverlay();
      return;
    }

    if (msg.type === 'CLAIM_FALSE_X') {
      clearOverlayTimers();
      state.inStandby = false;
      state.roundSummary = null;
      dom.standbyScreen.style.display = 'none';
      dom.tvShell.style.display = 'grid';
      renderRoundSummaryOverlay();
      const playerName = String(p.playerName || '').trim();
      const xFlashMs = Math.max(200, Number(p.xFlashMs) || 700);
      const noBingoMs = Math.max(500, Number(p.noBingoMs) || 2000);
      state.overlayState = { status: 'false_x', playerName: playerName };
      renderResultOverlay();
      overlayTimerA = setTimeout(() => {
        overlayTimerA = null;
        state.overlayState = {
          status: 'no-bingo',
          playerName: playerName,
          detailText: playerName ? playerName.toUpperCase() : ''
        };
        renderResultOverlay();
        overlayTimerB = setTimeout(() => {
          overlayTimerB = null;
          state.overlayState = null;
          renderResultOverlay();
        }, noBingoMs);
      }, xFlashMs);
      return;
    }

    if (msg.type === 'SESSION_ENDED' || (msg.type === 'ROUND_SUMMARY' && p.sessionEnded === true)) {
      clearOverlayTimers();
      applyAutoDrawTimer(null);
      state.inStandby = false;
      state.sessionEndedOutro = true;
      state.roundSummary = null;
      state.overlayState = null;
      state.pauseState = { paused: false, showOverlay: false };
      dom.standbyScreen.style.display = 'none';
      dom.tvShell.style.display = 'grid';
      renderPauseOverlay();
      renderResultOverlay();
      renderRoundSummaryOverlay();
      renderSessionOutroOverlay(true);
      return;
    }

    if (msg.type === 'ROUND_SUMMARY') {
      clearOverlayTimers();
      applyAutoDrawTimer(null);
      state.inStandby = false;
      state.sessionEndedOutro = false;
      state.overlayState = null;
      state.pauseState = { paused: false, showOverlay: false };
      state.roundSummary = {
        roundNumber: Number(p.roundNumber) || 1,
        winners: Array.isArray(p.winners) ? p.winners : []
      };
      dom.standbyScreen.style.display = 'none';
      dom.tvShell.style.display = 'grid';
      renderSessionOutroOverlay(false);
      renderPauseOverlay();
      renderResultOverlay();
      renderRoundSummaryOverlay();
      return;
    }

    if (msg.type === 'VERIFY_OVERLAY' || msg.type === 'CLEAR_OVERLAY') {
      clearOverlayTimers();
      const st = String(p.status || p.type || '').toLowerCase();
      if (msg.type === 'CLEAR_OVERLAY' || !st || st === 'clear' || st === 'none' || st === 'dismiss') {
        state.overlayState = null;
        if (p.clearRoundSummary !== false) state.roundSummary = null;
      } else {
        state.inStandby = false;
        state.roundSummary = null;
        dom.standbyScreen.style.display = 'none';
        dom.tvShell.style.display = 'grid';
        state.overlayState = {
          status: st,
          playerName: p.playerName ? String(p.playerName).trim() : '',
          seed: p.seed,
          linesText: p.linesText || p.winningLines || '',
          detailText: p.detailText || p.detail || '',
          winningCards: Array.isArray(p.winningCards) ? p.winningCards : []
        };
      }
      renderRoundSummaryOverlay();
      renderResultOverlay();
      return;
    }

    if (msg.type === 'DISPLAY_SETTINGS') {
      const prevInclude = state.includeCurrentInHistory;
      const prevFit = state.displaySettings.imageFit;
      const prevShowNum = state.showNumber;
      const prevShowColumn = state.showColumn;
      const prevWaitColumn = state.waitToShowColumn;
      const prevShowLabel = state.showLabel;
      const prevWaitLabel = state.waitToShowLabel;
      state.displaySettings = Object.assign({}, state.displaySettings, p);
      if (typeof p.showColumn === 'boolean') state.showColumn = p.showColumn;
      if (typeof p.waitToShowColumn === 'boolean') state.waitToShowColumn = p.waitToShowColumn;
      if (typeof p.showLabel === 'boolean') state.showLabel = p.showLabel;
      if (typeof p.waitToShowLabel === 'boolean') state.waitToShowLabel = p.waitToShowLabel;
      if (typeof p.showNumber === 'boolean') state.showNumber = p.showNumber;
      else if (typeof p.showNumberOnOverlay === 'boolean') state.showNumber = p.showNumberOnOverlay;
      if (typeof p.includeCurrentInHistory === 'boolean') state.includeCurrentInHistory = p.includeCurrentInHistory;
      applyTheme(state.displaySettings.theme || 'dark');
      fitBoardText();
      renderResultOverlay();
      if (
        state.includeCurrentInHistory !== prevInclude ||
        state.displaySettings.imageFit !== prevFit ||
        state.showNumber !== prevShowNum ||
        state.showColumn !== prevShowColumn ||
        state.waitToShowColumn !== prevWaitColumn ||
        state.showLabel !== prevShowLabel ||
        state.waitToShowLabel !== prevWaitLabel
      ) {
        renderAll();
      }
      return;
    }
  }

  // ==================== UNIVERSAL KEEP-AWAKE ====================
  // Combines Screen Wake Lock API (Google TV / Android TV / newer Chromium)
  // with a muted, looping fullscreen H.264 video (LG webOS OLED & Smart TV OSes
  // that only suppress screensavers during active fullscreen video playback).
  // keepalive.mp4 is sourced from NoSleep.js (MIT License, 3.7 KB, Baseline H.264).
  const KEEP_AWAKE_VIDEO_SRC = 'keepalive.mp4';
  const KEEP_AWAKE_CHECK_INTERVAL_MS = 25000;
  const KEEP_AWAKE_RETRY_MS = 5000;
  const NO_SENDERS_EXIT_DELAY_MS = 60000;

  let keepAwakeActive = false;
  let keepAwakeVideo = null;
  let keepAwakeVideoDisabled = false;
  let wakeLockSentinel = null;
  let wakeLockPending = false;
  let lastKeepAwakeCheckMs = 0;
  let lastKeepAwakePlayAttemptMs = 0;
  let lastWakeLockAttemptMs = 0;
  let keepAwakeVisibilityBound = false;
  let noSendersExitTimer = null;

  function requestScreenWakeLock() {
    if (!keepAwakeActive || document.hidden || wakeLockSentinel || wakeLockPending) return;
    if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
    const now = Date.now();
    if (now - lastWakeLockAttemptMs < KEEP_AWAKE_RETRY_MS) return;
    lastWakeLockAttemptMs = now;
    wakeLockPending = true;
    try {
      Promise.resolve(navigator.wakeLock.request('screen')).then((sentinel) => {
        wakeLockPending = false;
        if (!sentinel) return;
        wakeLockSentinel = sentinel;
        if (typeof sentinel.addEventListener === 'function') {
          sentinel.addEventListener('release', () => {
            if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
            if (keepAwakeActive && !document.hidden) requestScreenWakeLock();
          });
        }
      }, () => {
        wakeLockPending = false;
      });
    } catch (e) {
      wakeLockPending = false;
    }
  }

  function playKeepAwakeVideo(force) {
    if (!keepAwakeActive || !keepAwakeVideo || document.hidden) return;
    if (!force && !keepAwakeVideo.paused && !keepAwakeVideo.ended) return;
    const now = Date.now();
    if (!force && now - lastKeepAwakePlayAttemptMs < KEEP_AWAKE_RETRY_MS) return;
    lastKeepAwakePlayAttemptMs = now;
    try {
      const p = keepAwakeVideo.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) {}
  }

  function shouldUseKeepAwakeVideo() {
    if (keepAwakeVideoDisabled) return false;
    const ua = String((navigator && navigator.userAgent) || '');
    // Smart TV OSes (LG webOS, Samsung Tizen, Vizio, etc.) require active fullscreen
    // video playback to suppress their built-in OLED/TV screensavers.
    if (/\b(web0s|webos|netcast|tizen|smarttv|smart-tv|vizio|hisense|vidaa)\b/i.test(ua)) {
      return true;
    }
    // Legacy/low-memory Chromecast dongles (e.g. Gen 1 Chromecast: single-core armv7l,
    // 512 MB RAM, frozen at Chrome 70 / CrKey 1.36) can OOM/GPU-crash under a fullscreen
    // looping H.264 video layer, and CAF natively keeps dedicated Chromecast dongles awake.
    const mem = navigator && typeof navigator.deviceMemory === 'number' ? navigator.deviceMemory : null;
    if (mem !== null && mem > 0 && mem <= 1) return false;
    const cores = navigator && typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : null;
    if (cores !== null && cores > 0 && cores <= 2) return false;
    if (/\bCrKey\b/i.test(ua)) {
      if (/\barmv7l\b/i.test(ua)) return false;
      const chromeMatch = ua.match(/Chrome\/(\d+)/i);
      if (chromeMatch && parseInt(chromeMatch[1], 10) < 85) return false;
    }
    return true;
  }

  function teardownKeepAwakeVideo() {
    if (!keepAwakeVideo) return;
    const video = keepAwakeVideo;
    keepAwakeVideo = null;
    try { video.pause(); } catch (e) {}
    try { video.removeAttribute('src'); } catch (e) {}
    try { if (typeof video.load === 'function') video.load(); } catch (e) {}
    if (video.parentNode) video.parentNode.removeChild(video);
  }

  function ensureKeepAwakeVideo() {
    if (!shouldUseKeepAwakeVideo()) {
      teardownKeepAwakeVideo();
      return;
    }
    if (!keepAwakeVideo) {
      const video = document.createElement('video');
      video.id = 'keepAwakeVideo';
      video.className = 'keep-awake-video';
      video.muted = true;
      video.defaultMuted = true;
      video.volume = 0;
      video.loop = true;
      video.autoplay = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.disableRemotePlayback = true;
      video.tabIndex = -1;
      video.setAttribute('aria-hidden', 'true');
      video.setAttribute('muted', '');
      video.setAttribute('loop', '');
      video.setAttribute('autoplay', '');
      video.setAttribute('playsinline', '');
      video.src = KEEP_AWAKE_VIDEO_SRC;
      video.addEventListener('pause', () => {
        playKeepAwakeVideo(false);
      });
      video.addEventListener('ended', () => {
        try { video.currentTime = 0; } catch (e) {}
        playKeepAwakeVideo(false);
      });
      video.addEventListener('error', () => {
        keepAwakeVideoDisabled = true;
        teardownKeepAwakeVideo();
      });
      document.body.appendChild(video);
      keepAwakeVideo = video;
      playKeepAwakeVideo(true);
      return;
    }
    playKeepAwakeVideo(false);
  }

  function ensureKeepAwake() {
    if (!keepAwakeActive || document.hidden) return;
    requestScreenWakeLock();
    ensureKeepAwakeVideo();
  }

  function onKeepAwakeVisibilityChange() {
    if (!document.hidden) ensureKeepAwake();
  }

  function clearNoSendersExitTimer() {
    if (noSendersExitTimer !== null) {
      clearTimeout(noSendersExitTimer);
      noSendersExitTimer = null;
    }
  }

  function stopKeepAwake() {
    keepAwakeActive = false;
    if (keepAwakeVisibilityBound) {
      keepAwakeVisibilityBound = false;
      document.removeEventListener('visibilitychange', onKeepAwakeVisibilityChange);
    }
    if (wakeLockSentinel) {
      const sentinel = wakeLockSentinel;
      wakeLockSentinel = null;
      try {
        if (typeof sentinel.release === 'function') {
          Promise.resolve(sentinel.release()).catch(() => {});
        }
      } catch (e) {}
    }
    teardownKeepAwakeVideo();
  }

  function shutdownReceiver() {
    clearNoSendersExitTimer();
    clearOverlayTimers();
    stopAutoDrawRaf();
    stopLabelRevealTimer();
    stopFinalDrawExpiryTimer();
    clearTimerEndFallback();
    clearAllDrawnOverlayState();
    stopKeepAwake();
    if (castContext && typeof castContext.stop === 'function') {
      try {
        castContext.stop();
      } catch (e) {}
    }
  }

  function startKeepAwake() {
    keepAwakeActive = true;
    lastKeepAwakeCheckMs = Date.now();
    if (!keepAwakeVisibilityBound) {
      keepAwakeVisibilityBound = true;
      document.addEventListener('visibilitychange', onKeepAwakeVisibilityChange);
    }
    ensureKeepAwake();
  }

  function isExplicitDisconnectReason(reason) {
    if (!reason) return false;
    const dr = (window.cast && window.cast.framework && window.cast.framework.system && window.cast.framework.system.DisconnectReason) || {};
    const val = String(reason).toLowerCase();
    return val === String(dr.REQUESTED_BY_SENDER || 'requested_by_sender').toLowerCase() ||
      val === String(dr.APPLICATION_STOP || 'application_stop').toLowerCase() ||
      val === 'requested_by_sender' ||
      val === 'application_stop';
  }

  // ==================== CAF RECEIVER BOOT ====================
  function bootCastReceiver() {
    if (!window.cast || !window.cast.framework || !window.cast.framework.CastReceiverContext) {
      return false;
    }
    try {
      castContext = window.cast.framework.CastReceiverContext.getInstance();

      castContext.addCustomMessageListener(CAST_NAMESPACE, (event) => {
        handleMessage(event.data, event.senderId);
      });

      const sysEvents = window.cast.framework.system.EventType;
      castContext.addEventListener(sysEvents.READY, () => {
        sendToSender(undefined, 'RECEIVER_READY', {
          receiverVersion: RECEIVER_VERSION,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight
        });
      });

      castContext.addEventListener(sysEvents.SENDER_CONNECTED, (event) => {
        clearNoSendersExitTimer();
        ensureKeepAwake();
        sendToSender(event.senderId, 'RECEIVER_READY', {
          receiverVersion: RECEIVER_VERSION,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight
        });
      });

      if (sysEvents.SENDER_DISCONNECTED) {
        castContext.addEventListener(sysEvents.SENDER_DISCONNECTED, (event) => {
          const remaining = (typeof castContext.getSenders === 'function') ? castContext.getSenders() : [];
          if (Array.isArray(remaining) && remaining.length > 0) return;
          if (isExplicitDisconnectReason(event && event.reason)) {
            shutdownReceiver();
            return;
          }
          clearNoSendersExitTimer();
          noSendersExitTimer = setTimeout(() => {
            noSendersExitTimer = null;
            const stillRemaining = (castContext && typeof castContext.getSenders === 'function') ? castContext.getSenders() : [];
            if (!Array.isArray(stillRemaining) || stillRemaining.length === 0) {
              shutdownReceiver();
            }
          }, NO_SENDERS_EXIT_DELAY_MS);
        });
      }

      if (sysEvents.VISIBILITY_CHANGED) {
        castContext.addEventListener(sysEvents.VISIBILITY_CHANGED, (event) => {
          if (event && event.isVisible) {
            ensureKeepAwake();
          }
        });
      }

      const options = new window.cast.framework.CastReceiverOptions();
      options.customNamespaces = {};
      options.customNamespaces[CAST_NAMESPACE] = window.cast.framework.system.MessageType.JSON;
      options.disableIdleTimeout = true;
      options.maxInactivity = 3600; // 1 hour inactivity tolerance for live bingo halls

      castContext.start(options);
      // Inject keep-awake video AFTER start() so CAF never binds it as options.mediaElement.
      startKeepAwake();
      return true;
    } catch (e) {
      return false;
    }
  }

  window.addEventListener('resize', () => setTimeout(fitBoardText, 80));

  // Expose test/preview hook
  window.__castHandleMessage = handleMessage;

  // Browser preview mode (?preview=1 or ?preview=qr) for testing without a physical Chromecast
  const params = new URLSearchParams(window.location.search);
  const previewMode = params.get('preview');
  if (previewMode) {
    const sampleItems = [];
    const colNames = ['Lakes', 'Rivers', 'Bridges', 'Islands', 'Waterfalls'];
    const samples = [
      ['Lake Tahoe', 'Crater Lake', 'Lake Superior', 'Lake Como', 'Lake Baikal', 'Lake Victoria'],
      ['Amazon River', 'Nile River', 'Danube River', 'Colorado River', 'Thames River', 'Mekong River'],
      ['Golden Gate', 'Brooklyn Bridge', 'Tower Bridge', 'Sydney Harbour', 'Rialto Bridge', 'Millau Viaduct'],
      ['Santorini', 'Maui', 'Iceland', 'Bora Bora', 'Madagascar', 'Kyushu'],
      ['Niagara Falls', 'Victoria Falls', 'Iguazu Falls', 'Angel Falls', 'Yosemite Falls', 'Gullfoss']
    ];
    let num = 1;
    for (let c = 0; c < 5; c++) {
      for (let r = 0; r < samples[c].length; r++) {
        sampleItems.push({
          key: num + '|' + samples[c][r].toLowerCase(),
          number: num,
          label: samples[c][r],
          column: c + 1,
          imageUrl: ''
        });
        num++;
      }
    }
    const drawn = previewMode === 'qr' ? [] : [sampleItems[0].key, sampleItems[7].key, sampleItems[12].key, sampleItems[24].key];
    handleMessage({
      type: 'STATE_SYNC',
      payload: {
        libraryName: 'World Geography Bingo (TV Preview)',
        hasFreeSpace: true,
        columnLabels: ['B', 'I', 'N', 'G', 'O'],
        columnFullNames: colNames,
        columnColors: ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'],
        items: sampleItems,
        drawnKeys: drawn,
        gameCode: 'TVX',
        joinUrl: 'https://spotlightbingo.com/play/?code=TVX',
        joinUrlShort: 'spotlightbingo.com/play',
        displaySettings: state.displaySettings
      }
    });
  } else {
    bootCastReceiver();
  }
})();
