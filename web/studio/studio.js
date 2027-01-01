/**
 * Bingo Studio v2 — Multi-Tenant Web Studio Controller
 * Backed by PHP 8.2 + MySQL (/api/v1/).
 * Zero user image uploads: supports Text-Only Column Gradients, user-supplied public https:// URLs,
 * and Owner-curated Shared Catalog Packs.
 */
(function () {
  'use strict';

  const Api = window.BingoApi;
  const Core = window.BingoCore;
  const Themes = window.BingoThemes;
  const Renderer = window.BingoRenderer;
  const PDF = window.BingoPDF;
  const Sync = window.BingoSync;
  const QR = window.BingoQR;
  const Cast = window.BingoCastSender;
  const $ = (id) => document.getElementById(id);

  // URL deep-link / Android companion hand-off parameters
  const urlParams = new URLSearchParams(window.location.search || '');
  const initialUrlTab = (urlParams.get('tab') || '').toLowerCase();
  const initialUrlLibraryId = parseInt(urlParams.get('libraryId'), 10) || 0;
  const stayInWebCaller = urlParams.get('webCaller') === '1';
  let pendingHandoffLibId = 0;

  function isAndroidMobileBrowser() {
    return /Android/i.test(navigator.userAgent || '');
  }

  function getStudioBasePath() {
    const p = window.location.pathname || '';
    return p.replace(/\/studio(?:\/.*)?$/i, '').replace(/\/+$/, '');
  }

  async function launchAndroidCallerApp(libId) {
    const cleanId = (Number.isInteger(libId) && libId > 0) ? libId : 0;
    const basePath = getStudioBasePath();
    let handoffQuery = '';
    if (state.user) {
      try {
        const res = await Api.request('/auth/app-handoff', {
          method: 'POST',
          body: { libraryId: cleanId || null }
        });
        if (res && res.ok && res.handoffToken) {
          const uid = res.userId || state.user.id;
          handoffQuery = '?handoff=' + encodeURIComponent(String(res.handoffToken))
            + (uid ? ('&uid=' + encodeURIComponent(String(uid))) : '');
        }
      } catch (e) {
        // Fallback: still launch app without handoff query if token request fails
      }
    }
    const hostPath = window.location.host + basePath + '/caller/' + (cleanId ? String(cleanId) : '') + handoffQuery;
    const fallbackUrl = window.location.origin + basePath + '/studio/?tab=caller'
      + (cleanId ? ('&libraryId=' + cleanId) : '')
      + '&webCaller=1';
    let androidPkg = (window.BingoBranding && window.BingoBranding.current && window.BingoBranding.current.androidPackageName)
      ? window.BingoBranding.current.androidPackageName
      : 'party.ultimatebingo.caller';
    if (/^stage\./i.test(window.location.hostname || '') && !androidPkg.endsWith('.stage')) {
      androidPkg = androidPkg + '.stage';
    }
    const intentUrl = 'intent://' + hostPath
      + '#Intent;scheme=https;package=' + encodeURIComponent(androidPkg) + ';S.browser_fallback_url='
      + encodeURIComponent(fallbackUrl) + ';end';
    window.location.href = intentUrl;
  }

  const state = {
    user: null,
    pending2faChallengeToken: null,
    defaultCastAppId: '',
    studioAdConfig: { adsenseClient: '', adsenseSlot: '' },
    adSlotMounted: false,
    libraries: [],
    activeLibId: null,
    catalogPacks: [],
    activeCatalogPackId: null,
    activeCatalogPack: null,
    catalogSaveTimer: null,
    pendingCatRowUploadIdx: null,
    activeTab: 'library',
    lastStudioTab: 'library',
    displayConfig: {
      theme: 'dark',
      imageFit: 'contain',
      boardFontScale: 1.0,
      showNumberOnOverlay: false,
      includeCurrentInHistory: true,
      enableBingoFlash: true,
      showVerifiedCardOnDisplay: false,
      disqualifyOnFalseBingo: false,
      bingoMessage: 'BINGO',
      bingoColor: '#fbbf24',
      bingoFlashSpeed: 0.65,
      noBingoMessage: 'No Bingo',
      noBingoColor: '#f87171',
      cardPriceCents: 0,
      maxCardsPerPlayer: 1,
      castAppId: ''
    },
    drawnKeys: [],
    overlayState: null,
    activeVerifiedSeed: null,
    previewSeed: 482917,
    lastGeneratedSeeds: [],
    hostSessions: [],
    activeSession: null,
    stateVersion: 0,
    clockOffsetMs: 0,
    drawInFlight: false,
    callerState: null,
    autoDrawCooldownUntilMs: 0,
    autoDrawSecondsDebounceTimer: null,
    sessionIssuedSeeds: {},
    sessionSeedCounts: { paper: 0, mobile: 0, total: 0 },
    sessionHasFreeSpace: true,
    showQrLobby: true,
    showColumn: true,
    waitToShowColumn: false,
    showLabel: true,
    waitToShowLabel: false,
    showNumber: false,
    includeCurrentInHistory: true,
    timedDrawsEnabled: (function () {
      try { return localStorage.getItem('bingo_timed_draws_enabled') === 'true'; } catch (e) { return false; }
    })(),
    autoDrawSeconds: (function () {
      try {
        const v = parseInt(localStorage.getItem('bingo_auto_draw_seconds'), 10);
        if (Number.isFinite(v) && v >= 5 && v <= 60) return v;
      } catch (e) {}
      return 15;
    })(),
    autoDrawRunning: false,
    autoDrawNextAtMs: 0,
    isPaused: false,
    pauseOverlayVisible: false,
    timerRemainingMs: (function () {
      try {
        const v = parseInt(localStorage.getItem('bingo_auto_draw_seconds'), 10);
        if (Number.isFinite(v) && v >= 5 && v <= 60) return v * 1000;
      } catch (e) {}
      return 15000;
    })(),
    autoDrawWasRunningBeforeOverlay: false,
    lobbyPlayers: [],
    lastLobbyPlayersSig: '',
    roundSummary: null,
    roundWinners: [],
    roomSetupManualOverride: null,
    roomSetupOverridePhase: '',
    callRevealManualOverride: null,
    callRevealOverridePhase: '',
    timedDrawsManualOverride: null,
    timedDrawsOverridePhase: '',
    verifierManualOverride: null,
    verifierOverrideLibId: null,
    pricingRepublishTimer: null,
    saveTimer: null,
    saveRevision: 0,
    displaySaveTimer: null
  };

  function isOwnerUser() {
    return Boolean(state.user && state.user.role === 'owner');
  }

  function isAdminUser() {
    return Boolean(state.user && (state.user.isAdmin || state.user.role === 'owner' || state.user.role === 'admin'));
  }

  function renderCompanionAppLinks(branding) {
    const card = $('companionAppLinksCard');
    const row = $('companionAppLinksRow');
    const attr = $('companionPlayAttribution');
    if (!card || !row) return;
    const b = branding || (window.BingoBranding && window.BingoBranding.current) || {};
    const playUrl = (b.googlePlayUrl || '').trim();
    const appleUrl = (b.appleAppStoreUrl || '').trim();
    row.innerHTML = '';
    if (!playUrl && !appleUrl) {
      card.style.display = 'none';
      if (attr) attr.style.display = 'none';
      return;
    }
    if (playUrl) {
      const a = document.createElement('a');
      a.className = 'play-badge-link';
      a.href = playUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.title = 'Get it on Google Play';
      const img = document.createElement('img');
      img.src = '../assets/badges/google-play-badge.svg';
      img.alt = 'Get it on Google Play';
      a.appendChild(img);
      row.appendChild(a);
    }
    if (attr) attr.style.display = playUrl ? 'block' : 'none';
    if (appleUrl) {
      const a = document.createElement('a');
      a.className = 'btn btn-sm';
      a.href = appleUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = 'App Store';
      a.style.textDecoration = 'none';
      row.appendChild(a);
    }
    card.style.display = 'block';
  }

  function proTiersEnabled() {
    return Boolean(state.user && state.user.proTiersEnabled);
  }

  function isProUser() {
    if (!state.user) return false;
    if (!proTiersEnabled()) return true;
    if (state.user.role === 'owner') return true;
    if (state.user.entitlements && typeof state.user.entitlements.isPro === 'boolean') {
      return state.user.entitlements.isPro;
    }
    return state.user.plan === 'pro';
  }

  function canSellCards() {
    if (!state.user) return false;
    return Boolean(state.user.canSellCards);
  }

  function openProUpgradeModal() {
    if (!proTiersEnabled()) return;
    $('proUpgradeModal').style.display = 'flex';
  }

  function effectiveShowQrLobby() {
    if (!isProUser()) return true;
    const chk = $('chkDisableElectronic');
    return chk ? !chk.checked : Boolean(state.showQrLobby !== false);
  }

  let proPluginLoaded = false;

  function loadProStudioPlugin() {
    if (proPluginLoaded) return;
    proPluginLoaded = true;
    window.__UBP_STUDIO_HOOK__ = {
      api: (route, opts) => Api.request(route, opts),
      showToast: toast,
      esc: esc,
      getCurrentUser: () => state.user,
      refreshAuthAndLibraries: async () => {
        const me = await Api.request('/auth/me');
        if (me.authenticated && me.user) {
          state.user = me.user;
          syncPlanUi();
        }
        const res = await Api.request('/libraries');
        state.libraries = res.libraries || [];
        renderLibraryTab();
        syncDesignerControls();
        return state.libraries;
      },
      openCatalogModal: openCatalogModal
    };
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '../plugins/pro/pro.css?v=2';
    document.head.appendChild(link);
    const script = document.createElement('script');
    script.src = '../plugins/pro/studio-pro.js?v=2';
    document.body.appendChild(script);
  }

  function syncPlanUi() {
    const tiersOn = proTiersEnabled();
    if (tiersOn) {
      loadProStudioPlugin();
    }
    const pro = isProUser();
    const owner = isOwnerUser();

    const disWrap = $('callerDisableElectronicWrap');
    const disChk = $('chkDisableElectronic');
    if (pro) {
      if (disWrap) disWrap.style.display = 'inline-flex';
      if (disChk) disChk.checked = state.showQrLobby === false;
    } else {
      if (disWrap) disWrap.style.display = 'none';
      if (disChk) disChk.checked = false;
      state.showQrLobby = true;
    }

    // Pro-only Paper Card Verifier in Live Caller
    const verifierCard = $('callerVerifierCard');
    if (verifierCard) verifierCard.style.display = pro ? '' : 'none';

    // Topbar plan badge
    const pill = $('planPill');
    if (pill) {
      pill.style.display = tiersOn ? '' : 'none';
      pill.className = 'btn btn-sm ' + (pro ? 'plan-pill-pro' : 'plan-pill-free');
      pill.textContent = owner ? '⭐ Pro (Owner)' : (pro ? '⭐ Pro' : 'Free · Upgrade');
      pill.title = pro ? 'Pro account active (zero ads & paper PDFs unlocked)' : 'Free plan — click to see Pro benefits';
    }

    // Tab 2 Designer Pro badge & PDF gate
    $('tabDesignerProLock').style.display = (!tiersOn || pro) ? 'none' : 'inline-block';
    $('designerProGateBanner').style.display = (!tiersOn || pro) ? 'none' : 'flex';
    const pdfBtn = $('btnGeneratePdf');
    pdfBtn.textContent = pro ? '📄 Generate PDF' : '🔒 Pro Required — Generate PDF';
    pdfBtn.className = pro ? 'btn btn-primary' : 'btn btn-warn';
    pdfBtn.disabled = !pro;
    $('pdfCardCount').disabled = !pro;
    if ($('tplPagePreset')) $('tplPagePreset').disabled = !pro;
    if ($('tplOrientation')) $('tplOrientation').disabled = !pro;
    if ($('btnPerPage1')) $('btnPerPage1').disabled = !pro;
    if ($('btnPerPage2')) $('btnPerPage2').disabled = !pro;
    if ($('btnDownloadSeeds')) $('btnDownloadSeeds').disabled = !pro;
    if ($('btnClearPaperSeeds')) $('btnClearPaperSeeds').disabled = !pro;
    if ($('pdfControlsBody')) $('pdfControlsBody').style.opacity = pro ? '' : '0.55';

    // Tab 4 Settings Plan Card & Pricing gate (Free accounts only when Pro tiers enabled)
    const planCard = $('settingsPlanCard');
    if (planCard) planCard.style.display = (tiersOn && !pro) ? '' : 'none';
    $('settingsPlanBadge').textContent = 'Free Plan';
    $('settingsPlanDesc').textContent = 'Free plan for personal parties & events — ad-supported in Studio (zero ads in Player View, Audience Display, or Cast TV).';
    $('settingsUpgradeRow').style.display = (tiersOn && !pro) ? 'flex' : 'none';

    const canSell = canSellCards();
    if ($('settingsPricingCard')) $('settingsPricingCard').style.display = canSell ? '' : 'none';
    if ($('btnOpenPricingSettings')) $('btnOpenPricingSettings').style.display = canSell ? '' : 'none';
    if ($('pricingProGateBanner')) $('pricingProGateBanner').style.display = 'none';
    if ($('gameCardPriceField')) $('gameCardPriceField').style.display = canSell ? '' : 'none';
    if ($('settingsStripeStatusPill')) $('settingsStripeStatusPill').style.display = canSell ? '' : 'none';
    if ($('settingsPricingCardTitle')) {
      $('settingsPricingCardTitle').textContent = '💳 Digital Card Pricing & Payments';
    }
    $('gameCardPrice').disabled = !canSell;
    $('btnSetCardFree').disabled = !canSell;
    if (!canSell) {
      state.displayConfig.cardPriceCents = 0;
      $('gameCardPrice').value = '0.00';
    }

    // Studio-only Ad Banner (ONLY when Pro tiers enabled AND Free account)
    const adWrap = $('studioAdBanner');
    const adSlot = $('studioAdSlot');
    if (!tiersOn || pro) {
      adWrap.style.display = 'none';
      adSlot.innerHTML = '';
      state.adSlotMounted = false;
    } else {
      adWrap.style.display = 'block';
      if (!state.adSlotMounted) {
        state.adSlotMounted = true;
        const cfg = state.studioAdConfig || {};
        if (cfg.adsenseClient && cfg.adsenseSlot) {
          adSlot.innerHTML =
            '<ins class="adsbygoogle" style="display:block; width:100%;" ' +
            'data-ad-client="' + esc(cfg.adsenseClient) + '" ' +
            'data-ad-slot="' + esc(cfg.adsenseSlot) + '" ' +
            'data-ad-format="horizontal" data-full-width-responsive="true"></ins>';
          if (!document.querySelector('script[data-bingo-adsense]')) {
            const sc = document.createElement('script');
            sc.async = true;
            sc.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(cfg.adsenseClient);
            sc.crossOrigin = 'anonymous';
            sc.setAttribute('data-bingo-adsense', '1');
            document.head.appendChild(sc);
          }
          try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) {}
        } else {
          adSlot.innerHTML =
            '<div><strong>Studio Ad Slot (Free Plan)</strong> — Ads appear only here in Web Studio, never on Player phones, Audience Display, or Cast TV.</div>';
        }
      }
    }
  }

  function isAllowedImageRef(val) {
    const s = String(val || '').trim();
    if (!s) return true;
    if (/^https:\/\//i.test(s)) return true;
    if (/^assets\/curated\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+\.(?:jpe?g|png|webp|gif)$/i.test(s)) return true;
    return false;
  }

  function resolveAssetUrl(ref) {
    const s = String(ref || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || /^data:/i.test(s) || s.startsWith('/')) return s;
    if (s.startsWith('assets/')) {
      try {
        return new URL('../' + s, window.location.href).href;
      } catch (e) {
        return '../' + s;
      }
    }
    return s;
  }

  function toast(msg, kind, opts) {
    const el = document.createElement('div');
    el.className = 'toast' + (kind === 'ok' ? ' ok' : (kind === 'err' ? ' err' : ''));
    const span = document.createElement('span');
    span.className = 'toast-msg';
    span.textContent = msg;
    el.appendChild(span);

    const durationMs = (opts && Number(opts.durationMs) > 0) ? Number(opts.durationMs) : 3600;
    const timer = setTimeout(() => el.remove(), durationMs);

    if (opts && opts.action && opts.action.label && typeof opts.action.onClick === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      btn.textContent = opts.action.label;
      btn.addEventListener('click', () => {
        clearTimeout(timer);
        el.remove();
        opts.action.onClick();
      });
      el.appendChild(btn);
    }

    $('toastStack').appendChild(el);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getPlayerBaseUrl() {
    try {
      return new URL('../', window.location.href);
    } catch (e) {
      return null;
    }
  }

  function buildJoinUrlFull(code) {
    const base = getPlayerBaseUrl();
    if (base && (base.protocol === 'http:' || base.protocol === 'https:')) {
      const u = new URL(base.href);
      if (code) u.searchParams.set('code', code);
      return u.toString();
    }
    return code ? ('../?code=' + encodeURIComponent(code)) : '../';
  }

  function buildJoinUrlShort(code) {
    const base = getPlayerBaseUrl();
    if (base && (base.protocol === 'http:' || base.protocol === 'https:')) {
      const clean = base.host + base.pathname.replace(/\/+$/, '');
      return code ? (clean + '?code=' + encodeURIComponent(code)) : clean;
    }
    return '';
  }

  function localStudioStateKey() {
    return state.user ? ('bingo-studio-v2-state:' + state.user.id) : null;
  }

  function readLocalStudioState() {
    const k = localStudioStateKey();
    if (!k) return {};
    try {
      const raw = localStorage.getItem(k);
      const parsed = raw ? JSON.parse(raw) : null;
      return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveLocalStudioState() {
    const k = localStudioStateKey();
    if (!k) return;
    try {
      const cur = readLocalStudioState();
      cur.activeLibId = state.activeLibId;
      cur.activeTab = state.activeTab;
      if ('drawsByLib' in cur) delete cur.drawsByLib;
      localStorage.setItem(k, JSON.stringify(cur));
    } catch (e) {}
  }

  function formatUsdCents(cents) {
    return '$' + (Math.max(0, Math.round(Number(cents) || 0)) / 100).toFixed(2);
  }

  function getActiveLib() {
    return state.libraries.find((l) => l.id === state.activeLibId) || null;
  }

  function normalizeCallReveal(raw) {
    const r = (raw && typeof raw === 'object') ? raw : {};
    return {
      showColumn: typeof r.showColumn === 'boolean' ? r.showColumn : true,
      waitToShowColumn: Boolean(r.waitToShowColumn),
      showLabel: typeof r.showLabel === 'boolean' ? r.showLabel : true,
      waitToShowLabel: Boolean(r.waitToShowLabel),
      showNumber: Boolean(r.showNumber),
      includeCurrentInHistory: typeof r.includeCurrentInHistory === 'boolean' ? r.includeCurrentInHistory : true
    };
  }

  function loadCallRevealFromLib(lib) {
    const cr = normalizeCallReveal(lib && lib.callReveal);
    state.showColumn = cr.showColumn;
    state.waitToShowColumn = cr.waitToShowColumn;
    state.showLabel = cr.showLabel;
    state.waitToShowLabel = cr.waitToShowLabel;
    state.showNumber = cr.showNumber;
    state.includeCurrentInHistory = cr.includeCurrentInHistory;
    state.displayConfig.showNumberOnOverlay = cr.showNumber;
    state.displayConfig.includeCurrentInHistory = cr.includeCurrentInHistory;
    if (typeof syncLabelRevealControls === 'function') {
      syncLabelRevealControls();
    }
  }

  function persistCallRevealPatch(patch) {
    const lib = getActiveLib();
    if (lib) {
      lib.callReveal = Object.assign(normalizeCallReveal(lib.callReveal), patch);
    }
    state.displayConfig.showNumberOnOverlay = Boolean(state.showNumber);
    state.displayConfig.includeCurrentInHistory = state.includeCurrentInHistory !== false;
    syncLabelRevealControls();
    if (isAttachedToActiveLibrary()) {
      postCallerState(patch);
    } else if (lib) {
      Api.request('/libraries/call-reveal', {
        method: 'POST',
        body: Object.assign({ libraryId: lib.id }, patch)
      }).then((res) => {
        if (res && res.callReveal && lib) {
          lib.callReveal = normalizeCallReveal(res.callReveal);
        }
      }).catch((err) => {
        toast('Could not save reveal setting: ' + ((err && err.message) || err), 'err');
      });
      broadcastDisplayState();
    } else {
      broadcastDisplayState();
    }
  }

  function getResolvedColLabels(lib) {
    return Core.resolveColumnShortCodes(lib && lib.columns ? lib.columns.labels : null);
  }

  function getResolvedColFullNames(lib) {
    return Core.resolveColumnFullNames(lib && lib.columns ? lib.columns.fullNames : null);
  }

  function getResolvedColColors(lib) {
    return Core.resolveColumnColors(lib && lib.columns ? lib.columns.colors : null);
  }

  function getEffectiveTemplate(lib) {
    const base = Renderer.getDefaultTemplate();
    const raw = (lib && lib.template && typeof lib.template === 'object') ? lib.template : {};
    const merged = Object.assign({}, base, raw);
    // Apply theme preset if library saved only themeId (e.g., freshly imported from Shared Catalog!)
    if (raw.themeId && !raw.cardBgColor && Themes && Themes.getThemeById) {
      Object.assign(merged, Themes.getThemeById(raw.themeId).template);
    }
    merged.templateImages = [];
    merged.freeSpace = lib ? Boolean(lib.hasFreeSpace) : true;
    merged.columnLabels = getResolvedColLabels(lib);
    merged.columnColors = getResolvedColColors(lib);
    if ((!raw.headerTitle || raw.headerTitle.trim().toUpperCase() === 'CUSTOM BINGO') && lib && lib.name) merged.headerTitle = lib.name.toUpperCase();
    return merged;
  }

  function applyColumnColorsCss(lib) {
    const colors = getResolvedColColors(lib);
    const root = document.documentElement;
    for (let i = 0; i < 5; i++) {
      root.style.setProperty('--col-' + (i + 1) + '-bg', colors[i]);
      root.style.setProperty('--col-' + (i + 1) + '-text', Core.getContrastTextColor(colors[i]));
    }
  }

  // ==================== 2-SCREEN DISPLAY SYNC ====================
  const sync = Sync.createSyncNode('caller', (msg) => {
    if (msg.type === 'REQUEST_STATE') {
      broadcastDisplayState();
    } else if (msg.type === 'CMD_DRAW_NEXT') {
      if (isAttachedToActiveLibrary()) {
        handleContinueFromDisplay();
      }
    } else if (msg.type === 'CMD_RESET_GAME') {
      if (isAttachedToActiveLibrary() && !state.isPaused) {
        handleResetGame(true);
      }
    } else if (msg.type === 'CMD_DISMISS_OVERLAY') {
      dismissOverlayAndResumeTimer();
    } else if (msg.type === 'CMD_END_ROUND') {
      if (isAttachedToActiveLibrary()) {
        dismissOverlayAndResumeTimer();
        triggerEndRoundSummary();
      }
    } else if ((msg.type === 'CMD_VERIFY_CARD' || msg.type === 'CMD_VERIFY_SEED') && msg.payload) {
      const res = runCardVerification(msg.payload.seed, true, { triggerOverlay: true });
      sync.send('VERIFY_RESULT', res);
    }
  });

  // Keep Audience Display connection alive continuously so +, V, and X shortcuts always route to Studio
  setInterval(() => {
    if (state.user) sync.send('PING', { ts: Date.now() });
  }, 3000);

  function getEffectiveSessionFreeSpace(lib) {
    if (!lib) return true;
    const itemCount = (lib.items || []).length;
    if (itemCount < 25) return true;
    if (state.activeSession && Number(state.activeSession.libraryId) === Number(lib.id) && typeof state.activeSession.hasFreeSpace === 'boolean') {
      return state.activeSession.hasFreeSpace;
    }
    return Boolean(lib.hasFreeSpace);
  }

  function buildDisplayPayload() {
    const lib = getActiveLib();
    const items = lib ? (lib.items || []) : [];
    const part = Core.partitionLibraryIntoColumns(items);
    const byKey = new Map();
    items.forEach((it) => byKey.set(Core.getItemKey(it), it));

    const drawnItems = state.drawnKeys.map((k) => byKey.get(k)).filter(Boolean);
    const current = drawnItems.length > 0 ? drawnItems[drawnItems.length - 1] : null;
    const currentKey = current ? Core.getItemKey(current) : null;

    const activeCode = (state.activeSession && lib && state.activeSession.libraryId === lib.id)
      ? state.activeSession.code
      : null;

    return {
      // Title ALWAYS equals active library name!
      displayConfig: Object.assign({}, state.displayConfig, {
        title: lib ? lib.name : 'ULTIMATE BINGO PARTY',
        showNumberOnOverlay: Boolean(state.showNumber),
        includeCurrentInHistory: state.includeCurrentInHistory !== false,
        showColumn: state.showColumn !== false,
        waitToShowColumn: Boolean(state.waitToShowColumn),
        showLabel: state.showLabel !== false,
        waitToShowLabel: Boolean(state.waitToShowLabel)
      }),
      overlayState: state.overlayState ? Object.assign({}, state.overlayState) : null,
      columnLabels: getResolvedColLabels(lib),
      columnFullNames: getResolvedColFullNames(lib),
      columnColors: getResolvedColColors(lib),
      gameCode: activeCode,
      joinUrlFull: activeCode ? buildJoinUrlFull(activeCode) : null,
      joinUrlShort: activeCode ? buildJoinUrlShort(activeCode) : null,
      showQrLobby: effectiveShowQrLobby(),
      showColumn: state.showColumn !== false,
      waitToShowColumn: Boolean(state.waitToShowColumn),
      showLabel: state.showLabel !== false,
      waitToShowLabel: Boolean(state.waitToShowLabel),
      showNumber: Boolean(state.showNumber),
      includeCurrentInHistory: state.includeCurrentInHistory !== false,
      autoDrawEnabled: Boolean(state.timedDrawsEnabled),
      autoDrawSeconds: getAutoDrawIntervalSec(),
      autoDrawNextAtMs: (state.autoDrawRunning && !state.isPaused) ? Number(state.autoDrawNextAtMs || 0) : 0,
      isPaused: Boolean(state.isPaused),
      timerRemainingMs: Math.round(getCurrentTimerRemainingMs()),
      autoDrawTimer: buildAutoDrawTimerPayload(),
      finalDrawCompleted: Boolean(state.callerState && state.callerState.finalDrawCompleted),
      finalDrawCompletedAtMs: (state.callerState && state.callerState.finalDrawCompletedAtMs) || null,
      roundSummary: state.roundSummary || null,
      pauseState: buildPauseStatePayload(),
      players: Array.isArray(state.lobbyPlayers) ? state.lobbyPlayers : [],
      freeSpace: getEffectiveSessionFreeSpace(lib),
      currentItem: current ? {
        key: currentKey,
        number: current.number,
        label: current.label,
        column: part.columnByKey.get(currentKey) || 1,
        imageDataUrl: resolveAssetUrl(current.imageRef || '')
      } : null,
      allItems: part.sorted.map((it) => {
        const k = Core.getItemKey(it);
        return {
          key: k,
          number: it.number,
          label: it.label,
          column: part.columnByKey.get(k) || 1,
          imageDataUrl: resolveAssetUrl(it.imageRef || '')
        };
      }),
      drawnItems: drawnItems.map((it) => {
        const k = Core.getItemKey(it);
        return { key: k, number: it.number, label: it.label, column: part.columnByKey.get(k) || 1 };
      }),
      totalLibraryCount: items.length
    };
  }

  function getCastReceiverUrl() {
    try {
      return new URL('../cast-receiver/', window.location.href).href;
    } catch (e) {
      return '../cast-receiver/';
    }
  }

  function getEffectiveCastAppId() {
    const siteVal = String(state.defaultCastAppId || '').trim().toUpperCase();
    if (siteVal) return siteVal;
    return String((state.displayConfig && state.displayConfig.castAppId) || '').trim().toUpperCase();
  }

  function buildCastStateSyncPayload() {
    const lib = getActiveLib();
    const items = lib ? (lib.items || []) : [];
    const part = Core.partitionLibraryIntoColumns(items);
    const byKey = new Map();
    items.forEach((it) => byKey.set(Core.getItemKey(it), it));
    const drawnItems = state.drawnKeys.map((k) => byKey.get(k)).filter(Boolean);
    const current = drawnItems.length > 0 ? drawnItems[drawnItems.length - 1] : null;
    const activeCode = (state.activeSession && lib && state.activeSession.libraryId === lib.id)
      ? state.activeSession.code
      : null;

    return {
      libraryName: lib ? lib.name : 'ULTIMATE BINGO PARTY',
      hasFreeSpace: getEffectiveSessionFreeSpace(lib),
      columnLabels: getResolvedColLabels(lib),
      columnFullNames: getResolvedColFullNames(lib),
      columnColors: getResolvedColColors(lib),
      // Keep items lean (under Cast 64 KB limit); send currentImageUrl separately for the active call
      items: part.sorted.map((it) => {
        const k = Core.getItemKey(it);
        return {
          key: k,
          number: it.number,
          label: it.label,
          column: part.columnByKey.get(k) || 1
        };
      }),
      drawnKeys: state.drawnKeys.slice(),
      currentImageUrl: current ? resolveAssetUrl(current.imageRef || '') : '',
      gameCode: activeCode,
      joinUrl: activeCode ? buildJoinUrlFull(activeCode) : null,
      joinUrlShort: activeCode ? buildJoinUrlShort(activeCode) : null,
      showQrLobby: effectiveShowQrLobby(),
      showColumn: state.showColumn !== false,
      waitToShowColumn: Boolean(state.waitToShowColumn),
      showLabel: state.showLabel !== false,
      waitToShowLabel: Boolean(state.waitToShowLabel),
      showNumber: Boolean(state.showNumber),
      includeCurrentInHistory: state.includeCurrentInHistory !== false,
      autoDrawEnabled: Boolean(state.timedDrawsEnabled),
      autoDrawSeconds: getAutoDrawIntervalSec(),
      autoDrawNextAtMs: (state.autoDrawRunning && !state.isPaused) ? Number(state.autoDrawNextAtMs || 0) : 0,
      isPaused: Boolean(state.isPaused),
      timerRemainingMs: Math.round(getCurrentTimerRemainingMs()),
      autoDrawTimer: buildAutoDrawTimerPayload(),
      finalDrawCompleted: Boolean(state.callerState && state.callerState.finalDrawCompleted),
      finalDrawCompletedAtMs: (state.callerState && state.callerState.finalDrawCompletedAtMs) || null,
      roundSummary: state.roundSummary || null,
      pauseState: buildPauseStatePayload(),
      players: Array.isArray(state.lobbyPlayers) ? state.lobbyPlayers : [],
      displaySettings: Object.assign({}, state.displayConfig, {
        showNumberOnOverlay: Boolean(state.showNumber),
        includeCurrentInHistory: state.includeCurrentInHistory !== false,
        showColumn: state.showColumn !== false,
        waitToShowColumn: Boolean(state.waitToShowColumn),
        showLabel: state.showLabel !== false,
        waitToShowLabel: Boolean(state.waitToShowLabel)
      }),
      overlayState: state.overlayState ? {
        status: state.overlayState.type,
        playerName: state.overlayState.playerName || '',
        seed: state.overlayState.seed,
        linesText: state.overlayState.linesText || '',
        detailText: state.overlayState.detailText || '',
        winningCards: Array.isArray(state.overlayState.winningCards) ? state.overlayState.winningCards : []
      } : null
    };
  }

  function updateCastButtonUi(info) {
    const btn = $('btnCastToTv');
    if (!btn) return;
    if (info && info.connected) {
      btn.className = 'btn btn-success';
      btn.textContent = '📺 Casting: ' + (info.deviceName || 'TV');
    } else if (info && info.status === 'connecting') {
      btn.className = 'btn btn-warn';
      btn.textContent = '📺 Connecting…';
    } else {
      btn.className = 'btn btn-warn';
      btn.textContent = '📺 Cast to TV';
    }
  }

  let lastPreloadedCastLibKey = '';

  function sendCastPreloadImages(lib, force) {
    if (!Cast || !Cast.isConnected() || !lib || !Array.isArray(lib.items)) return;
    const libKey = String(lib.id || '') + ':' + lib.items.length;
    if (!force && libKey === lastPreloadedCastLibKey) return;
    lastPreloadedCastLibKey = libKey;

    const seen = new Set();
    const urls = [];
    for (let i = 0; i < lib.items.length; i++) {
      const raw = lib.items[i] && lib.items[i].imageRef;
      if (!raw) continue;
      const u = resolveAssetUrl(raw);
      if (!u || seen.has(u)) continue;
      seen.add(u);
      urls.push(u);
    }
    // Chunk into batches of 40 URLs so every message stays far below Cast's 64 KB limit
    for (let i = 0; i < urls.length; i += 40) {
      Cast.sendMessage('PRELOAD_IMAGES', { urls: urls.slice(i, i + 40) });
    }
  }

  function configureCastSender() {
    if (!Cast) return;
    const appId = getEffectiveCastAppId();
    Cast.configure(appId, {
      onStateChange: updateCastButtonUi,
      onReadyForSync: () => {
        Cast.sendMessage('STATE_SYNC', buildCastStateSyncPayload());
        sendCastPreloadImages(getActiveLib(), true);
      },
      onError: (msg) => toast(msg, 'err')
    });
  }

  let autoDrawIntervalId = null;

  function isAttachedToActiveLibrary() {
    const lib = getActiveLib();
    return Boolean(state.activeSession && lib && Number(state.activeSession.libraryId) === Number(lib.id));
  }

  function serverNowMs() {
    return Date.now() + (Number(state.clockOffsetMs) || 0);
  }

  function getAutoDrawIntervalSec() {
    const v = parseInt(state.autoDrawSeconds, 10);
    if (!Number.isFinite(v)) return 15;
    return Math.max(5, Math.min(60, v));
  }

  function getCurrentRemainingItemsCount() {
    const lib = getActiveLib();
    const total = lib && Array.isArray(lib.items) ? lib.items.length : 0;
    return Math.max(0, total - state.drawnKeys.length);
  }

  function getCurrentTimerRemainingMs() {
    const intervalMs = getAutoDrawIntervalSec() * 1000;
    if (state.autoDrawRunning && !state.isPaused && state.autoDrawNextAtMs > 0) {
      return Math.max(0, state.autoDrawNextAtMs - serverNowMs());
    }
    const rem = Number(state.timerRemainingMs);
    if (!Number.isFinite(rem) || rem < 0) return intervalMs;
    return Math.min(intervalMs, rem);
  }

  function buildAutoDrawTimerPayload() {
    const durationSec = getAutoDrawIntervalSec();
    const hasDrawn = state.drawnKeys.length > 0;
    const finalCompleted = Boolean(state.callerState && state.callerState.finalDrawCompleted);
    const active = Boolean(
      state.timedDrawsEnabled &&
      hasDrawn &&
      !finalCompleted &&
      (state.autoDrawRunning || state.isPaused || state.autoDrawWasRunningBeforeOverlay)
    );
    const remainingMs = getCurrentTimerRemainingMs();
    const paused = Boolean(active && (!state.autoDrawRunning || state.isPaused || state.overlayState));
    return {
      active: active,
      paused: paused,
      durationSec: durationSec,
      remainingSec: Math.ceil(remainingMs / 1000),
      nextAtMs: (active && !paused) ? Number(state.autoDrawNextAtMs || 0) : 0
    };
  }

  function buildPauseStatePayload() {
    return {
      paused: Boolean(state.isPaused),
      showOverlay: Boolean(state.isPaused && state.pauseOverlayVisible)
    };
  }

  function clearAutoDrawTick() {
    if (autoDrawIntervalId !== null) {
      clearInterval(autoDrawIntervalId);
      autoDrawIntervalId = null;
    }
  }

  function stopAutoDrawTimer(opts) {
    const o = opts || {};
    clearAutoDrawTick();
    state.autoDrawRunning = false;
    state.autoDrawNextAtMs = 0;
    if (o.clearPause) {
      state.isPaused = false;
      state.pauseOverlayVisible = false;
      state.autoDrawWasRunningBeforeOverlay = false;
    }
    if (o.resetRemaining) {
      state.timerRemainingMs = getAutoDrawIntervalSec() * 1000;
    }
  }

  function ensureAutoDrawTickLoop() {
    if (!state.autoDrawRunning || state.isPaused || state.overlayState || !state.timedDrawsEnabled) {
      clearAutoDrawTick();
      return;
    }
    if (autoDrawIntervalId !== null) return;
    autoDrawIntervalId = setInterval(() => {
      if (!state.autoDrawRunning || state.isPaused || state.overlayState || !state.timedDrawsEnabled) {
        clearAutoDrawTick();
        return;
      }
      if (!isAttachedToActiveLibrary()) {
        clearAutoDrawTick();
        return;
      }
      const leftMs = Math.max(0, state.autoDrawNextAtMs - serverNowMs());
      state.timerRemainingMs = leftMs;
      if (leftMs <= 0) {
        if (state.drawInFlight || Date.now() < (state.autoDrawCooldownUntilMs || 0)) {
          return;
        }
        handleDrawNext({ fromTimer: true });
        return;
      }
      syncTimedDrawsUi();
    }, 200);
  }

  function startAutoDrawTimer(opts) {
    const o = opts || {};
    if (!state.timedDrawsEnabled) return;
    const hasServerNextAt = Boolean(o.nextAtMs && Number(o.nextAtMs) > 0);
    if (!hasServerNextAt && getCurrentRemainingItemsCount() <= 0) {
      stopAutoDrawTimer({ clearPause: false, resetRemaining: true });
      syncTimedDrawsUi();
      return;
    }
    if (state.overlayState) {
      state.autoDrawWasRunningBeforeOverlay = true;
      syncTimedDrawsUi();
      return;
    }
    clearAutoDrawTick();
    const intervalMs = getAutoDrawIntervalSec() * 1000;
    if (o.nextAtMs && Number(o.nextAtMs) > 0) {
      state.autoDrawNextAtMs = Number(o.nextAtMs);
      state.timerRemainingMs = Math.max(0, state.autoDrawNextAtMs - serverNowMs());
    } else {
      if (o.resetFull || !Number.isFinite(state.timerRemainingMs) || state.timerRemainingMs <= 0) {
        state.timerRemainingMs = intervalMs;
      } else {
        state.timerRemainingMs = Math.min(intervalMs, state.timerRemainingMs);
      }
      state.autoDrawNextAtMs = serverNowMs() + state.timerRemainingMs;
    }
    state.autoDrawRunning = true;
    state.isPaused = false;
    state.pauseOverlayVisible = false;
    ensureAutoDrawTickLoop();

    syncTimedDrawsUi();
    if (!o.skipBroadcast) {
      broadcastDisplayState();
    }
  }

  async function ensureLibraryCached(libraryId) {
    const id = Number(libraryId);
    if (!id) return null;
    const existing = state.libraries.find((l) => Number(l.id) === id);
    if (existing) return existing;
    try {
      const res = await Api.request('/libraries/' + encodeURIComponent(id));
      if (res && res.library) {
        state.libraries.push(res.library);
        return res.library;
      }
    } catch (err) {
      toast('Could not load library #' + id + ': ' + (err.message || err), 'err');
    }
    return null;
  }

  async function postCallerState(patch) {
    if (!isAttachedToActiveLibrary()) return null;
    const code = state.activeSession.code;
    try {
      const res = await Api.request('/sessions/' + encodeURIComponent(code) + '/caller-state', {
        method: 'POST',
        body: patch
      });
      if (res && typeof res.serverNowMs === 'number') {
        state.clockOffsetMs = res.serverNowMs - Date.now();
      }
      if (res && res.sessionState) {
        await applyAuthoritativeSessionState(res.sessionState, { skipCastSync: false });
      }
      return res;
    } catch (err) {
      toast('Could not sync caller setting: ' + (err.message || err), 'err');
      return null;
    }
  }

  async function applyAuthoritativeSessionState(ss, opts) {
    const o = opts || {};
    if (!ss || typeof ss !== 'object') return;

    if (typeof ss.serverNowMs === 'number' && Number.isFinite(ss.serverNowMs)) {
      state.clockOffsetMs = ss.serverNowMs - Date.now();
    }
    if (typeof ss.stateVersion === 'number' && ss.stateVersion > 0) {
      state.stateVersion = ss.stateVersion;
    }

    let libChanged = false;
    if (ss.libraryId && Number(ss.libraryId) !== Number(state.activeLibId)) {
      const fetched = await ensureLibraryCached(ss.libraryId);
      if (fetched) {
        state.activeLibId = Number(ss.libraryId);
        libChanged = true;
      }
    }

    if (state.activeSession) {
      state.activeSession = Object.assign({}, state.activeSession, {
        libraryId: ss.libraryId || state.activeSession.libraryId,
        libraryName: ss.libraryName || state.activeSession.libraryName,
        hasFreeSpace: typeof ss.hasFreeSpace === 'boolean' ? ss.hasFreeSpace : state.activeSession.hasFreeSpace,
        drawnKeys: Array.isArray(ss.drawnKeys) ? ss.drawnKeys.slice() : state.activeSession.drawnKeys,
        drawnCount: typeof ss.drawnCount === 'number' ? ss.drawnCount : (Array.isArray(ss.drawnKeys) ? ss.drawnKeys.length : state.activeSession.drawnCount),
        roundNumber: typeof ss.roundNumber === 'number' ? ss.roundNumber : state.activeSession.roundNumber,
        started: typeof ss.started === 'boolean' ? ss.started : state.activeSession.started,
        stateVersion: typeof ss.stateVersion === 'number' ? ss.stateVersion : state.activeSession.stateVersion
      });
    }

    if (typeof ss.hasFreeSpace === 'boolean') {
      state.sessionHasFreeSpace = ss.hasFreeSpace;
    }
    if (Array.isArray(ss.drawnKeys)) {
      state.drawnKeys = ss.drawnKeys.slice();
    }
    if ('roundSummary' in ss) {
      state.roundSummary = (ss.roundSummary && typeof ss.roundSummary === 'object') ? ss.roundSummary : null;
    }

    const cs = ss.callerState;
    if (cs && typeof cs === 'object') {
      state.callerState = cs;
      renderVerifyBundlePicker(getActiveLib());
      const revealPatch = {};
      if (typeof cs.showColumn === 'boolean') {
        state.showColumn = cs.showColumn;
        revealPatch.showColumn = cs.showColumn;
      }
      if (typeof cs.waitToShowColumn === 'boolean') {
        state.waitToShowColumn = cs.waitToShowColumn;
        revealPatch.waitToShowColumn = cs.waitToShowColumn;
      }
      if (typeof cs.showLabel === 'boolean') {
        state.showLabel = cs.showLabel;
        revealPatch.showLabel = cs.showLabel;
      }
      if (typeof cs.waitToShowLabel === 'boolean') {
        state.waitToShowLabel = cs.waitToShowLabel;
        revealPatch.waitToShowLabel = cs.waitToShowLabel;
      }
      if (typeof cs.showNumber === 'boolean') {
        state.showNumber = cs.showNumber;
        state.displayConfig.showNumberOnOverlay = cs.showNumber;
        revealPatch.showNumber = cs.showNumber;
      }
      if (typeof cs.includeCurrentInHistory === 'boolean') {
        state.includeCurrentInHistory = cs.includeCurrentInHistory;
        state.displayConfig.includeCurrentInHistory = cs.includeCurrentInHistory;
        revealPatch.includeCurrentInHistory = cs.includeCurrentInHistory;
      }
      if (Object.keys(revealPatch).length > 0) {
        const activeLib = getActiveLib();
        if (activeLib) {
          activeLib.callReveal = Object.assign(normalizeCallReveal(activeLib.callReveal), revealPatch);
        }
      }
      if (typeof cs.showQrLobby === 'boolean') {
        state.showQrLobby = cs.showQrLobby;
        const disChk = $('chkDisableElectronic');
        if (disChk) disChk.checked = !cs.showQrLobby;
      }
      if (typeof cs.timedDrawsEnabled === 'boolean') {
        state.timedDrawsEnabled = cs.timedDrawsEnabled;
        try { localStorage.setItem('bingo_timed_draws_enabled', String(state.timedDrawsEnabled)); } catch (e) {}
      }
      if (typeof cs.autoDrawSeconds === 'number' && Number.isFinite(cs.autoDrawSeconds)) {
        state.autoDrawSeconds = Math.max(5, Math.min(60, Math.round(cs.autoDrawSeconds)));
        try { localStorage.setItem('bingo_auto_draw_seconds', String(state.autoDrawSeconds)); } catch (e) {}
      }

      if (cs.overlayState && typeof cs.overlayState === 'object') {
        const st = String(cs.overlayState.status || cs.overlayState.type || '').toLowerCase();
        state.overlayState = Object.assign({}, cs.overlayState, {
          type: st,
          status: st,
          overlayId: cs.overlayId || cs.overlayState.overlayId || null
        });
      } else {
        state.overlayState = null;
      }

      state.isPaused = Boolean(cs.timerPaused || cs.pauseOverlayVisible);
      state.pauseOverlayVisible = Boolean(cs.pauseOverlayVisible);
      state.autoDrawWasRunningBeforeOverlay = Boolean(cs.wasRunningBeforeOverlay);
      if ('roundSummary' in cs) {
        state.roundSummary = (cs.roundSummary && typeof cs.roundSummary === 'object') ? cs.roundSummary : null;
      }

      const serverTimerRunning = Boolean(cs.timerActive && !cs.timerPaused && !state.overlayState && cs.timerNextAtMs);
      if (serverTimerRunning) {
        state.autoDrawRunning = true;
        state.autoDrawNextAtMs = Number(cs.timerNextAtMs);
        state.timerRemainingMs = Math.max(0, state.autoDrawNextAtMs - serverNowMs());
        ensureAutoDrawTickLoop();
      } else {
        clearAutoDrawTick();
        state.autoDrawRunning = false;
        state.autoDrawNextAtMs = 0;
        if (typeof cs.timerRemainingMs === 'number' && Number.isFinite(cs.timerRemainingMs)) {
          state.timerRemainingMs = Math.max(0, cs.timerRemainingMs);
        } else if (!cs.timerActive) {
          state.timerRemainingMs = getAutoDrawIntervalSec() * 1000;
        }
      }
    }

    saveLocalStudioState();
    if (libChanged) {
      renderLibraryTab();
      syncDesignerControls();
    }
    syncLabelRevealControls();
    renderCallerTab();
    if (!o.skipCastSync) {
      broadcastDisplayState();
    }
  }

  async function pauseHostGame() {
    if (!isAttachedToActiveLibrary() || state.drawnKeys.length === 0) return;
    await postCallerState({ action: 'pause' });
  }

  async function resumeHostGame() {
    if (!isAttachedToActiveLibrary()) return;
    await postCallerState({ action: 'resume' });
  }

  async function dismissPauseOverlay() {
    if (!isAttachedToActiveLibrary() || !state.isPaused) return;
    await postCallerState({ action: 'dismiss_pause_overlay' });
  }

  function syncTimedDrawsUi() {
    const chk = $('chkTimedDraws');
    const cfg = $('timedDrawsConfig');
    const badge = $('timedDrawsSummaryBadge');
    const rng = $('rngTimedDrawsSeconds');
    const presetsWrap = $('timedDrawsPresets');
    const actionsWrap = $('callerTimerActions');
    const primaryActionRow = $('callerPrimaryActionRow');
    const btnPause = $('btnPauseResume');
    const statusEl = $('callerTimerStatus');
    const btnDismissPause = $('btnDismissPauseOverlay');
    const btnDraw = $('btnDrawNext');
    const btnStartRound = $('btnStartNewRound');
    const btnLifecycleBar = $('callerLifecycleBar');
    const btnEndRoundTop = $('btnEndRoundTop');
    const btnEndCaller = $('btnEndSessionCaller');
    const winnersBar = $('callerWinnersBar');
    const summaryBar = $('callerRoundSummaryBar');
    const summaryText = $('callerRoundSummaryText');
    const screenHint = $('callerScreenHint');

    const attached = isAttachedToActiveLibrary();
    const showSummary = attached && Boolean(state.roundSummary);
    const intervalSec = getAutoDrawIntervalSec();
    const enabled = Boolean(state.timedDrawsEnabled);
    const remaining = getCurrentRemainingItemsCount();
    const drawnCount = state.drawnKeys.length;
    const total = remaining + drawnCount;
    const isVerifying = Boolean(state.overlayState && state.overlayState.type === 'verifying');
    const hasRoundWinners = Array.isArray(state.roundWinners) && state.roundWinners.length > 0;
    const endRoundLabel = hasRoundWinners ? '🏆 End Round' : 'End Round';

    if (screenHint) screenHint.style.display = attached ? 'none' : 'inline';
    if (btnStartRound) btnStartRound.style.display = attached ? 'none' : 'inline-flex';
    if (primaryActionRow) primaryActionRow.style.display = (!attached || showSummary) ? 'none' : 'flex';
    if (btnLifecycleBar) btnLifecycleBar.style.display = attached ? 'flex' : 'none';
    if (btnEndCaller) btnEndCaller.style.display = attached ? 'inline-flex' : 'none';
    if (btnEndRoundTop) {
      btnEndRoundTop.style.display = (attached && drawnCount > 0 && !showSummary) ? 'inline-flex' : 'none';
      btnEndRoundTop.disabled = !attached;
      btnEndRoundTop.textContent = endRoundLabel;
    }

    if (winnersBar) {
      const showWinners = attached && hasRoundWinners && !showSummary;
      winnersBar.style.display = showWinners ? 'block' : 'none';
      if (showWinners) {
        const names = state.roundWinners.map((w) => (w && (w.playerName || w.displayName)) || 'Player');
        winnersBar.textContent = '🏆 Winners this round: ' + names.join(', ');
      }
    }

    if (summaryBar) {
      summaryBar.style.display = showSummary ? 'flex' : 'none';
      if (showSummary && summaryText) {
        const rNum = (state.roundSummary && state.roundSummary.roundNumber) || (state.activeSession && state.activeSession.roundNumber) || 1;
        const wList = (state.roundSummary && Array.isArray(state.roundSummary.winners)) ? state.roundSummary.winners : [];
        summaryText.textContent = wList.length > 0
          ? ('Round ' + rNum + ' summary showing on display (' + wList.length + ' winner' + (wList.length === 1 ? '' : 's') + ').')
          : ('Round ' + rNum + ' summary showing on display (no winners recorded).');
      }
    }

    if (chk) {
      chk.checked = enabled;
      chk.disabled = !attached;
    }
    if (cfg) cfg.style.display = (enabled && attached) ? 'block' : 'none';
    if (badge) {
      badge.textContent = enabled ? (intervalSec + 's') : 'Off';
    }
    if (rng && document.activeElement !== rng) rng.value = String(intervalSec);
    if (presetsWrap) {
      presetsWrap.querySelectorAll('.timed-preset-chip').forEach((chip) => {
        chip.classList.toggle('active', parseInt(chip.dataset.seconds, 10) === intervalSec);
      });
    }

    if (btnDraw) {
      btnDraw.style.display = (attached && !showSummary) ? 'inline-flex' : 'none';
      if (!attached) {
        btnDraw.disabled = true;
        btnDraw.textContent = 'Start Round to Draw';
      } else if (state.drawInFlight) {
        btnDraw.disabled = true;
        btnDraw.textContent = 'Drawing…';
      } else if (isVerifying) {
        btnDraw.disabled = true;
        btnDraw.textContent = 'Verifying Bingo…';
      } else if (state.isPaused) {
        btnDraw.disabled = true;
        btnDraw.textContent = 'Game Paused';
      } else if (remaining === 0 && total > 0) {
        btnDraw.disabled = true;
        btnDraw.textContent = 'All Items Drawn';
      } else {
        btnDraw.disabled = false;
        btnDraw.textContent = 'Draw Next';
      }
    }

    const showActions = attached && !showSummary && (drawnCount > 0 || enabled || Boolean(state.isPaused));
    if (actionsWrap) actionsWrap.style.display = showActions ? 'block' : 'none';
    if (btnPause) {
      const showResume = Boolean(state.isPaused);
      btnPause.textContent = (remaining === 0 && !state.isPaused)
        ? 'All Drawn'
        : (showResume ? '▶ Resume' : '⏸ Pause');
      btnPause.disabled = !attached || (remaining === 0 && !state.isPaused);
      btnPause.className = 'btn btn-sm btn-full ' + (showResume ? 'btn-success' : 'btn-warn');
    }
    if (statusEl) {
      const showStatus = attached && (state.isPaused || enabled);
      if (showStatus) {
        statusEl.style.display = 'block';
        statusEl.classList.toggle('is-paused', Boolean(state.isPaused || (enabled && !state.autoDrawRunning && remaining > 0)));
        if (state.isPaused && !state.pauseOverlayVisible) {
          statusEl.textContent = '⏸ Paused · Board visible to players';
        } else if (state.isPaused) {
          statusEl.textContent = '⏸ Paused';
        } else if (state.autoDrawRunning && enabled) {
          const leftSec = Math.max(0, Math.ceil(getCurrentTimerRemainingMs() / 1000));
          statusEl.textContent = '⏱ Next draw in ' + leftSec + 's';
        } else if (remaining === 0) {
          statusEl.textContent = 'All items drawn';
        } else {
          statusEl.textContent = '⏸ Timer paused';
        }
      } else {
        statusEl.style.display = 'none';
      }
    }
    if (btnDismissPause) {
      btnDismissPause.style.display = (attached && state.isPaused && state.pauseOverlayVisible) ? 'inline-flex' : 'none';
    }

    const btnLaunch = $('btnLaunchDisplay');
    if (btnLaunch) {
      btnLaunch.disabled = !attached;
      btnLaunch.title = attached ? '' : 'Start or join an active session first.';
    }
    const btnCast = $('btnCastToTv');
    if (btnCast) {
      const castConnected = Boolean(Cast && Cast.isConnected());
      btnCast.disabled = !attached && !castConnected;
      btnCast.title = (!attached && !castConnected)
        ? 'Start or join an active session first.'
        : 'Cast Audience Display to a Chromecast or Google TV';
    }
  }

  function broadcastDisplayState() {
    if (!isAttachedToActiveLibrary()) return;
    sync.send('STATE_UPDATE', buildDisplayPayload());
    if (Cast && Cast.isConnected()) {
      Cast.sendMessage('STATE_SYNC', buildCastStateSyncPayload());
      sendCastPreloadImages(getActiveLib(), false);
    }
  }

  // ==================== PERSISTENCE (MySQL API) ====================
  function scheduleLibrarySave(clearPaperSeeds) {
    const lib = getActiveLib();
    if (!lib) return;
    const revision = ++state.saveRevision;
    $('libSaveIndicator').textContent = 'Saving…';
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(async () => {
      try {
        const res = await Api.request('/libraries/save', {
          method: 'POST',
          body: {
            id: lib.id,
            name: lib.name,
            hasFreeSpace: Boolean(lib.hasFreeSpace),
            columns: lib.columns,
            template: lib.template,
            items: lib.items,
            clearPaperSeeds: Boolean(clearPaperSeeds)
          }
        });
        if (revision !== state.saveRevision) return;
        const idx = state.libraries.findIndex((l) => l.id === lib.id);
        if (idx !== -1 && res.library) {
          const currentLib = state.libraries[idx];
          const currentItems = Array.isArray(currentLib.items) ? currentLib.items : [];
          const savedItems = Array.isArray(res.library.items) ? res.library.items : [];
          savedItems.forEach((savedItem, itemIdx) => {
            if (currentItems[itemIdx]) Object.assign(currentItems[itemIdx], savedItem);
            else currentItems[itemIdx] = savedItem;
          });
          currentItems.length = savedItems.length;
          Object.assign(currentLib, res.library, { items: currentItems });
        }
        $('libSaveIndicator').textContent = 'Saved';
        updatePaperSeedIndicators();
      } catch (err) {
        if (revision !== state.saveRevision) return;
        $('libSaveIndicator').textContent = 'Save failed';
        toast('Could not save library: ' + err.message, 'err');
      }
    }, 350);
  }

  function confirmSeedInvalidationIfNeeded(actionDesc) {
    const lib = getActiveLib();
    if (!lib || !lib.paperSeeds || lib.paperSeeds.length === 0) return true;
    const cnt = lib.paperSeeds.length;
    const ok = window.confirm(
      'You have ' + cnt + ' printed paper card' + (cnt === 1 ? '' : 's') + ' linked to this library. ' +
      actionDesc + ' will make those printed cards invalid for bingo checking.\n\n' +
      'Click Cancel and use Duplicate if you want to keep your existing printed cards valid.'
    );
    if (ok) {
      lib.paperSeeds = [];
      lib.paperSeedCount = 0;
    }
    return ok;
  }

  function scheduleDisplaySettingsSave() {
    $('settingsSavePill').textContent = 'Saving…';
    clearTimeout(state.displaySaveTimer);
    state.displaySaveTimer = setTimeout(async () => {
      try {
        const res = await Api.request('/settings/display', {
          method: 'PUT',
          body: state.displayConfig
        });
        if (res.displaySettings) state.displayConfig = Object.assign(state.displayConfig, res.displaySettings);
        $('settingsSavePill').textContent = 'Synced';
      } catch (err) {
        $('settingsSavePill').textContent = 'Error';
        toast('Could not save display settings: ' + err.message, 'err');
      }
    }, 300);
  }

  // ==================== TOPBAR & TABS ====================
  function switchTab(tab, opts) {
    const skipAppHandoff = Boolean(opts && opts.skipAppHandoff);
    if (tab === 'caller' && !skipAppHandoff && isAndroidMobileBrowser() && !stayInWebCaller) {
      const libId = state.activeLibId ? parseInt(state.activeLibId, 10) : 0;
      launchAndroidCallerApp(libId);
      return;
    }
    if (tab === 'catalog' && !isOwnerUser()) {
      tab = 'library';
    }
    if (tab !== 'account') {
      state.lastStudioTab = tab;
    }
    state.activeTab = tab;
    saveLocalStudioState();
    document.querySelectorAll('.nav-tab').forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === 'panel-' + tab);
    });
    if (tab === 'designer') {
      renderDesignerPreview();
      refreshQuotaUsage();
      const activeLib = getActiveLib();
      if (activeLib) refreshPaperSeedBundles(activeLib.id);
      updatePdfQuotaPreview();
    }
    if (tab === 'caller') {
      renderCallerTab();
      refreshHostSessions(false);
      if (state.activeSession) refreshActiveSessionLedger();
    }
    if (tab === 'account') {
      const uLbl = $('accountUsernameLbl');
      if (uLbl) uLbl.textContent = (state.user && state.user.username) ? state.user.username : 'user';
      renderAccountEmailStatus();
      const pwIn = $('changeEmailPw');
      if (pwIn) pwIn.value = '';
      loadApiTokens();
    }
    if (tab === 'catalog' && isOwnerUser()) {
      if (!state.activeCatalogPack && state.catalogPacks.length > 0) {
        loadActiveCatalogPack(state.activeCatalogPackId || state.catalogPacks[0].id);
      } else if (state.catalogPacks.length === 0) {
        loadCatalogPacksList(true);
      } else {
        renderCatalogBuilderTab();
      }
    }
  }

  function updateTopbar() {
    const lib = getActiveLib();
    const count = lib ? (lib.items || []).length : 0;
    $('tabLibraryCount').textContent = String(count);
    $('tabDrawnCount').textContent = String(state.drawnKeys.length);
    $('topbarLibName').innerHTML = lib
      ? ('<strong>' + esc(lib.name) + '</strong> (' + count + ')')
      : '<strong>No Library</strong>';
    applyColumnColorsCss(lib);
  }

  let lastBundleLibId = null;

  function formatShortDate(raw) {
    if (!raw) return '';
    const d = new Date(String(raw).replace(' ', 'T') + (String(raw).includes('Z') ? '' : 'Z'));
    if (isNaN(d.getTime())) return String(raw).slice(0, 10);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function updatePdfQuotaPreview() {
    const banner = $('pdfQuotaBanner');
    const genBtn = $('btnGeneratePdf');
    if (!banner) return;
    if (!state.user || !isProUser() || !state.quota) {
      banner.style.display = 'none';
      if (genBtn) genBtn.disabled = !isProUser();
      return;
    }
    const max = state.quota.paperSeedsMax;
    const active = Number(state.quota.activePaperSeeds || 0);
    if (max === null || max === undefined || max <= 0) {
      banner.style.display = 'none';
      if (genBtn) genBtn.disabled = false;
      return;
    }
    const countInput = $('pdfCardCount');
    const requested = Math.max(1, Math.min(500, parseInt(countInput ? countInput.value : '20', 10) || 20));
    const projected = active + requested;
    const pct = max > 0 ? (active / max) * 100 : 0;

    banner.style.display = 'block';
    if (projected > max) {
      banner.className = 'status-banner err';
      banner.style.cssText = 'display:block; margin-top:10px; font-size:12.5px; line-height:1.4; background:rgba(239,68,68,0.14); border:1px solid rgba(239,68,68,0.45); color:#fecaca;';
      banner.innerHTML = '<strong>Active Paper Seeds: ' + active + ' / ' + max + '</strong> · After this batch: <strong>' + projected + ' / ' + max + '</strong> — exceeds limit! Reduce the batch size or expire an old bundle below to free up space.';
      if (genBtn) genBtn.disabled = true;
    } else if (active >= max) {
      banner.className = 'status-banner err';
      banner.style.cssText = 'display:block; margin-top:10px; font-size:12.5px; line-height:1.4; background:rgba(239,68,68,0.14); border:1px solid rgba(239,68,68,0.45); color:#fecaca;';
      banner.innerHTML = '<strong>Active Paper Seeds: ' + active + ' / ' + max + '</strong> — quota full. Expire an old bundle below to free up space.';
      if (genBtn) genBtn.disabled = true;
    } else if (pct >= 80 || (projected / max) * 100 >= 90) {
      banner.className = 'status-banner warn';
      banner.style.cssText = 'display:block; margin-top:10px; font-size:12.5px; line-height:1.4;';
      banner.innerHTML = '<strong>Active Paper Seeds: ' + active + ' / ' + max + '</strong> · After this batch: <strong>' + projected + ' / ' + max + '</strong> (approaching limit).';
      if (genBtn) genBtn.disabled = false;
    } else {
      banner.className = 'status-banner info';
      banner.style.cssText = 'display:block; margin-top:10px; font-size:12.5px; line-height:1.4;';
      banner.innerHTML = '<strong>Active Paper Seeds: ' + active + ' / ' + max + '</strong> · After this batch: <strong>' + projected + ' / ' + max + '</strong>';
      if (genBtn) genBtn.disabled = false;
    }
  }

  async function refreshQuotaUsage() {
    const bar = $('studioQuotaBar');
    const settingsBar = $('settingsQuotaBar');
    if (!state.user) {
      state.quota = null;
      if (bar) bar.style.display = 'none';
      if (settingsBar) settingsBar.style.display = 'none';
      updatePdfQuotaPreview();
      return;
    }
    try {
      const q = await Api.request('/libraries/quota');
      state.quota = q;
      const libsText = q.librariesUsed + ' / ' + q.librariesMax + ' libraries';
      const showSeeds = (q.paperSeedsMax !== null && q.paperSeedsMax !== undefined && q.paperSeedsMax > 0) || q.activePaperSeeds > 0;
      const text = showSeeds
        ? (libsText + ' · ' + q.activePaperSeeds + (q.paperSeedsMax !== null && q.paperSeedsMax !== undefined ? (' / ' + q.paperSeedsMax) : '') + ' active paper seeds')
        : libsText;
      if (bar) {
        bar.textContent = text;
        bar.style.display = '';
      }
      if (settingsBar) {
        settingsBar.textContent = 'Usage: ' + text;
        settingsBar.style.display = '';
      }
      updatePdfQuotaPreview();
    } catch (_err) {
      // Non-blocking UI helper
    }
  }

  function sanitizePdfFilename(rawName, fallbackName) {
    const cleaned = String(rawName || '')
      .replace(/\.pdf$/i, '')
      .replace(/[\x00-\x1f\x7f]/g, '')
      .replace(/[\/\\<>:"|?*]/g, '-')
      .replace(/\.{2,}/g, '-')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^[._-]+|[._-]+$/g, '')
      .slice(0, 120);
    return (cleaned || String(fallbackName || 'bingo-cards').replace(/\.pdf$/i, '') || 'bingo-cards') + '.pdf';
  }

  async function handleRedownloadBundlePdf(libId, bundle, triggerBtn) {
    if (!isProUser()) {
      openProUpgradeModal();
      return;
    }
    const lib = state.libraries.find((l) => l.id === libId) || getActiveLib();
    if (!lib) return;
    const items = (lib.items || []).map((it) => ({
      number: it.number,
      label: it.label,
      column: it.column,
      imageDataUrl: resolveAssetUrl(it.imageRef || '')
    }));
    const origText = triggerBtn ? triggerBtn.textContent : '';
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = 'Building…';
    }
    if ($('pdfProgressWrap')) {
      $('pdfProgressWrap').style.display = 'block';
      $('pdfProgressFill').style.width = '10%';
      $('pdfProgressText').textContent = 'Loading seeds for "' + bundle.displayLabel + '"…';
    }
    try {
      const res = await Api.request(
        '/libraries/paper-seeds/bundle-seeds?libraryId=' + encodeURIComponent(String(libId)) +
        '&batchLabel=' + encodeURIComponent(String(bundle.batchLabel || ''))
      );
      const seeds = Array.isArray(res.seeds) ? res.seeds : [];
      if (seeds.length === 0) {
        throw new Error('No seeds found for this bundle.');
      }
      const includeFreeSpace = res.hasFreeSpace !== undefined ? Boolean(res.hasFreeSpace) : Boolean(bundle.hasFreeSpace);
      const needed = includeFreeSpace ? 24 : 25;
      if (items.length < needed) {
        throw new Error('Library needs at least ' + needed + ' items to rebuild this PDF.');
      }
      const t = getEffectiveTemplate(lib);
      t.freeSpace = includeFreeSpace;
      t.cardCount = seeds.length;
      const cards = seeds.map((seed) => Core.generateCardFromSeed(items, seed, {
        freeSpace: includeFreeSpace,
        freeText: t.freeText || 'FREE'
      }));
      const pdfRes = await PDF.generateCardsPdf(cards, t, (done, total, msg) => {
        if ($('pdfProgressFill')) {
          const pct = total > 0 ? Math.max(12, Math.round((done / total) * 95)) : 60;
          $('pdfProgressFill').style.width = pct + '%';
          $('pdfProgressText').textContent = msg || ('Rendering page ' + done + ' of ' + total + '…');
        }
      });
      const rawName = (bundle.batchLabel || '').trim();
      const defaultName = (lib.slug || 'bingo') + '-' + seeds.length + '-cards';
      const filename = sanitizePdfFilename(rawName, defaultName);
      const url = URL.createObjectURL(pdfRes.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      if ($('pdfProgressFill')) {
        $('pdfProgressFill').style.width = '100%';
        $('pdfProgressText').textContent = 'Re-downloaded ' + filename + ' (' + seeds.length + ' cards, no quota used).';
      }
      toast('Re-downloaded "' + bundle.displayLabel + '" (' + seeds.length + ' cards, no quota used).', 'ok');
    } catch (err) {
      toast('Re-download failed: ' + err.message, 'err');
      if ($('pdfProgressText')) $('pdfProgressText').textContent = 'Re-download failed: ' + err.message;
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = origText;
      }
    }
  }

  function renderBundleListInto(wrap, bundles, libId) {
    if (!wrap) return;
    wrap.innerHTML = '';
    const list = document.createElement('div');
    list.style.cssText = 'display:flex; flex-direction:column; gap:6px; margin-top:4px;';
    bundles.forEach((b) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:8px 10px; border:1px solid rgba(148,163,184,0.22); border-radius:6px; font-size:12px;';

      const info = document.createElement('div');
      info.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap; min-width:0; flex:1;';

      const name = document.createElement('span');
      name.style.cssText = 'font-weight:600; max-width:240px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
      name.title = b.displayLabel;
      name.textContent = b.displayLabel;

      const count = document.createElement('span');
      count.className = 'card-desc';
      count.style.margin = '0';
      count.textContent = b.seedCount + ' card' + (b.seedCount === 1 ? '' : 's');

      const createdStr = formatShortDate(b.createdAt);
      const dateEl = document.createElement('span');
      dateEl.className = 'card-desc';
      dateEl.style.cssText = 'margin:0; font-size:11px; opacity:0.85;';
      dateEl.textContent = createdStr ? ('Created ' + createdStr) : '';

      const badge = document.createElement('span');
      badge.className = 'save-pill';
      badge.style.cssText = 'font-size:10.5px; padding:1px 6px;';
      badge.textContent = 'Active';

      info.appendChild(name);
      info.appendChild(count);
      if (createdStr) info.appendChild(dateEl);
      info.appendChild(badge);
      row.appendChild(info);

      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';

      const btnRedownload = document.createElement('button');
      btnRedownload.type = 'button';
      btnRedownload.className = 'btn btn-sm';
      btnRedownload.style.cssText = 'font-size:11px; padding:2px 8px;';
      btnRedownload.textContent = '⬇ Re-download PDF';
      btnRedownload.addEventListener('click', () => handleRedownloadBundlePdf(libId, b, btnRedownload));
      actions.appendChild(btnRedownload);

      const btnRename = document.createElement('button');
      btnRename.type = 'button';
      btnRename.className = 'btn btn-sm';
      btnRename.style.cssText = 'font-size:11px; padding:2px 8px;';
      btnRename.textContent = 'Rename';
      btnRename.addEventListener('click', async () => {
        const next = window.prompt('Rename paper seed bundle:', b.batchLabel || '');
        if (next === null) return;
        const trimmed = next.trim();
        if (!trimmed) {
          toast('Bundle label cannot be empty.', 'err');
          return;
        }
        try {
          await Api.request('/libraries/paper-seeds/bundle-label', {
            method: 'POST',
            body: { libraryId: libId, oldLabel: b.batchLabel || '', newLabel: trimmed }
          });
          toast('Renamed bundle to "' + trimmed + '".', 'ok');
          await refreshPaperSeedBundles(libId);
        } catch (err) {
          toast(err.message, 'err');
        }
      });
      actions.appendChild(btnRename);

      const btnExpire = document.createElement('button');
      btnExpire.type = 'button';
      btnExpire.className = 'btn btn-sm btn-danger';
      btnExpire.style.cssText = 'font-size:11px; padding:2px 8px;';
      btnExpire.textContent = 'Expire';
      btnExpire.addEventListener('click', async () => {
        if (!window.confirm('Permanently expire and delete all ' + b.seedCount + ' cards in "' + b.displayLabel + '"? This frees up quota immediately and cannot be undone. Printed cards from this bundle will no longer verify.')) {
          return;
        }
        try {
          const resp = await Api.request('/libraries/paper-seeds/bundle-expire', {
            method: 'POST',
            body: { libraryId: libId, batchLabel: b.batchLabel || '', expired: true }
          });
          const activeLib = getActiveLib();
          if (activeLib && activeLib.id === libId) {
            activeLib.paperSeeds = resp.paperSeeds || [];
            activeLib.paperSeedMeta = resp.paperSeedMeta || activeLib.paperSeedMeta || {};
            activeLib.paperSeedCount = activeLib.paperSeeds.length;
          }
          updatePaperSeedIndicators();
          refreshQuotaUsage();
          await refreshPaperSeedBundles(libId);
          toast('Permanently expired bundle "' + b.displayLabel + '" (' + (resp.deletedCount ?? b.seedCount) + ' cards deleted).', 'ok');
        } catch (err) {
          toast(err.message, 'err');
        }
      });
      actions.appendChild(btnExpire);

      row.appendChild(actions);
      list.appendChild(row);
    });
    wrap.appendChild(list);
  }

  async function refreshPaperSeedBundles(forceLibId) {
    const libWrap = $('paperSeedBundlesWrap');
    const pdfSection = $('pdfPaperSeedBundlesSection');
    const pdfWrap = $('pdfPaperSeedBundlesWrap');
    if (!libWrap && !pdfWrap) return;
    const lib = getActiveLib();
    const libId = forceLibId || (lib ? lib.id : null);
    if (!libId || !state.user) {
      if (libWrap) { libWrap.style.display = 'none'; libWrap.innerHTML = ''; }
      if (pdfSection) pdfSection.style.display = 'none';
      if (pdfWrap) pdfWrap.innerHTML = '';
      lastBundleLibId = null;
      return;
    }
    if (!isProUser() && (!lib || !lib.paperSeeds || lib.paperSeeds.length === 0)) {
      if (libWrap) { libWrap.style.display = 'none'; libWrap.innerHTML = ''; }
      if (pdfSection) pdfSection.style.display = 'none';
      if (pdfWrap) pdfWrap.innerHTML = '';
      lastBundleLibId = libId;
      return;
    }
    try {
      const res = await Api.request('/libraries/paper-seeds/bundles?libraryId=' + encodeURIComponent(String(libId)));
      if ((getActiveLib() && getActiveLib().id) !== libId) return;
      lastBundleLibId = libId;
      const bundles = Array.isArray(res.bundles) ? res.bundles : [];
      if (bundles.length === 0) {
        if (libWrap) { libWrap.style.display = 'none'; libWrap.innerHTML = ''; }
        if (pdfSection) pdfSection.style.display = 'none';
        if (pdfWrap) pdfWrap.innerHTML = '';
        return;
      }
      if (libWrap) {
        libWrap.style.display = '';
        renderBundleListInto(libWrap, bundles, libId);
      }
      if (pdfSection && pdfWrap) {
        pdfSection.style.display = '';
        renderBundleListInto(pdfWrap, bundles, libId);
      }
    } catch (_err) {
      if (libWrap) libWrap.style.display = 'none';
      if (pdfSection) pdfSection.style.display = 'none';
    }
  }

  function updatePaperSeedIndicators() {
    const lib = getActiveLib();
    const cnt = lib ? (lib.paperSeeds ? lib.paperSeeds.length : 0) : 0;
    const isPro = isProUser();
    const libNote = $('paperSeedsLibNote');
    if (!isPro && cnt === 0) {
      libNote.style.display = 'none';
    } else {
      libNote.style.display = '';
      libNote.textContent = cnt + ' printed paper card' + (cnt === 1 ? '' : 's') + ' tracked';
    }
    $('registeredSeedsBadge').textContent = cnt + ' paper seed' + (cnt === 1 ? '' : 's') + ' registered';
    if ($('btnClearPaperSeeds')) $('btnClearPaperSeeds').style.display = cnt > 0 ? 'inline-flex' : 'none';
    if (lib && lib.id !== lastBundleLibId) {
      refreshPaperSeedBundles(lib.id);
    }
  }

  function renderLibrarySelectOptions() {
    const sel = $('librarySelect');
    if (!sel) return;
    sel.innerHTML = '';
    state.libraries.forEach((l) => {
      const opt = document.createElement('option');
      opt.value = String(l.id);
      const hasActive = Boolean(getSessionForLibrary(l.id));
      opt.textContent = (hasActive ? '🟢 ' : '') + l.name + ' (' + (l.items ? l.items.length : 0) + ')';
      if (l.id === state.activeLibId) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  // ==================== TAB 1: LIBRARY ====================
  function computeNextItemNumber(lib) {
    const items = (lib && Array.isArray(lib.items)) ? lib.items : [];
    if (items.length === 0) return 1;
    return Math.max(...items.map((i) => Number(i.number) || 0)) + 1;
  }

  function renderLibraryTab() {
    updateTopbar();
    renderLibrarySelectOptions();

    const lib = getActiveLib();
    const hasLib = Boolean(lib);
    const isReadOnly = Boolean(lib && (lib.sourceCatalogPackId != null || lib.sourcePackId != null));
    $('noLibsEmptyState').style.display = hasLib ? 'none' : 'block';
    $('libFreeSpaceWrap').style.display = hasLib ? 'flex' : 'none';
    $('columnsBarCard').style.display = hasLib ? 'block' : 'none';
    if ($('libCallRevealCard')) $('libCallRevealCard').style.display = hasLib ? 'block' : 'none';
    $('libraryEditorWrap').style.display = hasLib ? 'grid' : 'none';
    if ($('addItemCard')) $('addItemCard').style.display = isReadOnly ? 'none' : '';
    if ($('readOnlyPackInfoCard')) $('readOnlyPackInfoCard').style.display = isReadOnly ? '' : 'none';
    if ($('itemsImgColHeader')) $('itemsImgColHeader').textContent = isReadOnly ? 'Image Thumbnail' : 'Image Link (Optional)';
    $('btnDupLib').disabled = !hasLib || isReadOnly;
    $('btnDupLib').style.display = isReadOnly ? 'none' : '';
    $('btnRenameLib').disabled = !hasLib || isReadOnly;
    $('btnDeleteLib').disabled = !hasLib;
    if ($('libReadOnlyBadge')) $('libReadOnlyBadge').style.display = isReadOnly ? 'inline-flex' : 'none';
    if ($('btnResetAutoCols')) $('btnResetAutoCols').disabled = isReadOnly;
    const canShuffle = hasLib && (!isReadOnly || Boolean(lib.allowShuffle));
    if ($('btnShuffleItems')) {
      $('btnShuffleItems').style.display = canShuffle ? '' : 'none';
      $('btnShuffleItems').disabled = !canShuffle || (lib.items || []).length < 2;
    }
    if ($('btnImportCsv')) $('btnImportCsv').disabled = isReadOnly;
    if ($('btnClearItems')) $('btnClearItems').disabled = isReadOnly;
    const addForm = $('addItemForm');
    if (addForm) {
      addForm.querySelectorAll('input, select, button').forEach((el) => { el.disabled = isReadOnly; });
    }

    if (!lib) {
      $('libraryStatusBanner').className = 'status-banner info';
      $('libraryStatusText').textContent = 'Create a library or import a starter pack from the Shared Catalog to get started.';
      renderLibraryCardThumb(null);
      renderSessionBanners();
      return;
    }
    const itemCount = (lib.items || []).length;
    const freeSpaceDisabled = Boolean(lib.hasFreeSpace) && itemCount < 25;
    $('libFreeSpaceToggle').checked = Boolean(lib.hasFreeSpace);
    $('libFreeSpaceToggle').disabled = freeSpaceDisabled;
    if ($('libFreeSpaceHint')) $('libFreeSpaceHint').style.display = freeSpaceDisabled ? '' : 'none';
    if (typeof syncLabelRevealControls === 'function') syncLabelRevealControls();
    renderSessionBanners();

    const items = lib.items || [];
    const part = Core.partitionLibraryIntoColumns(items);
    const val = Core.validateColumnCounts(items, lib.hasFreeSpace);
    const colLabels = getResolvedColLabels(lib);
    const colFull = getResolvedColFullNames(lib);
    const colColors = getResolvedColColors(lib);
    const needed = lib.hasFreeSpace ? 24 : 25;
    const isPlayable = items.length >= needed && val.valid;
    const unplayableTitle = 'Add at least ' + needed + ' items (min 5 per column) to unlock.';
    if ($('btnLibRunLiveGame')) {
      $('btnLibRunLiveGame').disabled = !isPlayable;
      $('btnLibRunLiveGame').title = isPlayable ? '' : unplayableTitle;
    }
    if ($('btnLibPrintCards')) {
      $('btnLibPrintCards').disabled = !isPlayable;
      $('btnLibPrintCards').title = isPlayable ? '' : unplayableTitle;
    }
    if (!isReadOnly && $('addNum') && document.activeElement !== $('addNum')) {
      $('addNum').value = String(computeNextItemNumber(lib));
    }

    const banner = $('libraryStatusBanner');
    banner.className = 'status-banner';
    if (items.length < needed) {
      banner.classList.add('info');
      $('libraryStatusText').textContent = 'Add ' + (needed - items.length) + ' more item(s) to reach the ' + needed + '-item minimum (' + (lib.hasFreeSpace ? 'FREE space on' : '25 labels, no FREE space') + ').';
    } else if (!val.valid) {
      banner.classList.add('warn');
      $('libraryStatusText').textContent = 'Column minimum not met — ensure at least 5 items per column (4 in middle column with FREE space).';
    } else {
      banner.classList.add('ok');
      const withImgs = items.filter((it) => Boolean(it.imageRef)).length;
      $('libraryStatusText').textContent = 'Ready for Bingo! ' + items.length + ' items (' + (withImgs === 0 ? 'text only' : (withImgs + ' with image URLs')) + ') · ' + (lib.hasFreeSpace ? 'FREE center space ON' : '25 labels (no FREE space)');
    }

    // Populate Add Item column dropdown labels
    const addCol = $('addCol');
    for (let i = 1; i <= 5; i++) {
      addCol.options[i].textContent = 'Col ' + i + ' (' + colLabels[i - 1] + ')';
    }

    // Populate compact 5-column summary pills in collapsible header
    const colSummary = $('columnsBarSummary');
    if (colSummary) {
      colSummary.innerHTML = '';
      part.columnRanges.forEach((r, idx) => {
        const minReq = (lib.hasFreeSpace && r.col === 3) ? 4 : 5;
        const chip = document.createElement('span');
        chip.className = 'col-summary-chip' + (r.count < minReq ? ' is-short' : '');
        const dot = document.createElement('span');
        dot.className = 'col-dot';
        dot.style.background = colColors[idx];
        chip.appendChild(dot);
        chip.appendChild(document.createTextNode(colLabels[idx] + ' (' + r.count + ')'));
        colSummary.appendChild(chip);
      });
    }
    syncColumnsBarCollapseState(lib, val);

    // Render 5-column summary pills
    const qBar = $('quintileBar');
    qBar.innerHTML = '';
    part.columnRanges.forEach((r, idx) => {
      const minReq = (lib.hasFreeSpace && r.col === 3) ? 4 : 5;
      const pill = document.createElement('div');
      pill.className = 'quintile-pill' + (r.count < minReq ? ' is-short' : '');

      const rawLbl = (lib.columns && lib.columns.labels && lib.columns.labels[idx]) || '';
      const rawFull = (lib.columns && lib.columns.fullNames && lib.columns.fullNames[idx]) || '';

      pill.innerHTML =
        '<div class="quintile-head">' +
          '<span class="col-badge col-' + r.col + '">' + esc(colLabels[idx]) + '</span>' +
          '<div style="display:flex; align-items:center; gap:6px;">' +
            '<span style="font-size:11px; color:var(--muted);">' + r.count + ' items</span>' +
            '<input class="quintile-color" type="color" value="' + esc(colColors[idx]) + '" title="Column ' + r.col + ' color" />' +
          '</div>' +
        '</div>' +
        '<input class="input col-short-in" type="text" maxlength="20" placeholder="' + Core.DEFAULT_COLUMN_CODES[idx] + '" value="' + esc(rawLbl) + '" title="Short code on cards" />' +
        '<input class="input col-full-in" type="text" maxlength="32" placeholder="Optional full name" value="' + esc(rawFull) + '" title="Full name shown when drawn" />';

      pill.querySelector('.quintile-color').disabled = isReadOnly;
      pill.querySelector('.col-short-in').disabled = isReadOnly;
      pill.querySelector('.col-full-in').disabled = isReadOnly;
      pill.querySelector('.quintile-color').addEventListener('input', (e) => {
        lib.columns.colors[idx] = e.target.value;
        applyColumnColorsCss(lib);
        scheduleLibrarySave(false);
        broadcastDisplayState();
      });
      pill.querySelector('.col-short-in').addEventListener('input', (e) => {
        lib.columns.labels[idx] = e.target.value;
        pill.querySelector('.col-badge').textContent = e.target.value.trim() || Core.DEFAULT_COLUMN_CODES[idx];
        scheduleLibrarySave(false);
        broadcastDisplayState();
      });
      pill.querySelector('.col-full-in').addEventListener('input', (e) => {
        lib.columns.fullNames[idx] = e.target.value;
        scheduleLibrarySave(false);
        broadcastDisplayState();
      });

      qBar.appendChild(pill);
    });

    // Live mini card thumbnail in the action bar
    renderLibraryCardThumb(lib);

    // Items Table
    $('itemsCountLbl').textContent = String(items.length);
    updatePaperSeedIndicators();
    const q = ($('itemSearchInput').value || '').trim().toLowerCase();
    const filtered = items
      .map((it, origIdx) => ({ it, origIdx }))
      .filter((x) => !q || String(x.it.number).includes(q) || x.it.label.toLowerCase().includes(q));

    const tbody = $('itemsTableBody');
    const mobileList = $('itemsMobileList');
    if (filtered.length === 0) {
      const emptyMsg = items.length === 0 ? 'No items yet. Add items on the left or import a CSV.' : 'No items match filter.';
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">' + emptyMsg + '</td></tr>';
      if (mobileList) {
        mobileList.innerHTML = '<div class="mobile-item-empty">' + emptyMsg + '</div>';
      }
      return;
    }

    tbody.innerHTML = '';
    const frag = document.createDocumentFragment();
    const mobileFrag = mobileList ? document.createDocumentFragment() : null;
    filtered.forEach(({ it, origIdx }) => {
      const tr = document.createElement('tr');
      const pinned = Core.getPinnedColumn(it);
      const assignedCol = part.columnByKey.get(Core.getItemKey(it)) || 1;

      if (mobileFrag) {
        const mRow = document.createElement('button');
        mRow.type = 'button';
        mRow.className = 'mobile-item-row';
        if (it.imageRef) {
          const mThumb = document.createElement('img');
          mThumb.className = 'mobile-item-thumb';
          mThumb.src = resolveAssetUrl(it.imageRef);
          mThumb.alt = '';
          mThumb.loading = 'lazy';
          mThumb.onerror = () => { mThumb.style.opacity = '0.25'; };
          mRow.appendChild(mThumb);
        } else {
          const mPh = document.createElement('div');
          mPh.className = 'mobile-item-thumb-placeholder col-' + assignedCol;
          mPh.textContent = colLabels[assignedCol - 1];
          mRow.appendChild(mPh);
        }
        const mInfo = document.createElement('div');
        mInfo.className = 'mobile-item-info';
        const mLbl = document.createElement('div');
        mLbl.className = 'mobile-item-label';
        mLbl.textContent = it.label;
        const mMeta = document.createElement('div');
        mMeta.className = 'mobile-item-meta';
        mMeta.textContent = '#' + it.number + ' · ' + (pinned ? colLabels[pinned - 1] : ('Auto (' + colLabels[assignedCol - 1] + ')'));
        mInfo.append(mLbl, mMeta);
        const mChev = document.createElement('span');
        mChev.className = 'mobile-item-chevron';
        mChev.setAttribute('aria-hidden', 'true');
        mChev.textContent = '›';
        mRow.append(mInfo, mChev);
        mRow.addEventListener('click', () => openMobileItemEditModal(origIdx));
        mobileFrag.appendChild(mRow);
      }

      const tdNum = document.createElement('td');
      const tdLbl = document.createElement('td');
      const tdCol = document.createElement('td');
      const tdImg = document.createElement('td');
      const tdAct = document.createElement('td');

      if (isReadOnly) {
        const spNum = document.createElement('span');
        spNum.className = 'ro-cell-num';
        spNum.textContent = String(it.number);
        tdNum.appendChild(spNum);

        const spLbl = document.createElement('span');
        spLbl.className = 'ro-cell-label';
        spLbl.textContent = it.label;
        tdLbl.appendChild(spLbl);

        const spCol = document.createElement('span');
        spCol.className = 'ro-cell-col';
        spCol.textContent = pinned ? colLabels[pinned - 1] : colLabels[assignedCol - 1];
        tdCol.appendChild(spCol);

        const imgWrap = document.createElement('div');
        imgWrap.style.display = 'flex';
        imgWrap.style.alignItems = 'center';
        imgWrap.style.gap = '6px';
        if (it.imageRef) {
          const th = document.createElement('img');
          const resolvedUrl = resolveAssetUrl(it.imageRef);
          th.className = 'mini-thumb';
          th.src = resolvedUrl;
          th.title = 'Click to view full-size image';
          th.addEventListener('click', () => openImagePreviewModal(resolvedUrl, it.label || 'Image Preview'));
          th.onerror = () => { th.style.opacity = '0.25'; th.title = 'Image failed to load — will show a colored text card'; };
          imgWrap.appendChild(th);
        } else {
          const spNoImg = document.createElement('span');
          spNoImg.className = 'ro-cell-url';
          spNoImg.textContent = '🚫';
          spNoImg.title = 'Text only (no image)';
          spNoImg.style.filter = 'grayscale(1)';
          spNoImg.style.opacity = '0.6';
          spNoImg.style.fontSize = '16px';
          spNoImg.style.lineHeight = '1';
          spNoImg.style.cursor = 'default';
          imgWrap.appendChild(spNoImg);
        }
        tdImg.appendChild(imgWrap);
      } else {
        const inNum = document.createElement('input');
        inNum.className = 'input';
        inNum.type = 'number';
        inNum.value = String(it.number);
        inNum.addEventListener('change', () => {
          const nv = parseInt(inNum.value, 10);
          if (!Number.isFinite(nv)) { inNum.value = String(it.number); return; }
          if (!confirmSeedInvalidationIfNeeded('Changing an item number')) { inNum.value = String(it.number); return; }
          it.number = nv;
          scheduleLibrarySave(true);
          renderLibraryTab();
        });
        tdNum.appendChild(inNum);

        const inLbl = document.createElement('input');
        inLbl.className = 'input';
        inLbl.type = 'text';
        inLbl.maxLength = 200;
        inLbl.value = it.label;
        inLbl.addEventListener('change', () => {
          const nv = inLbl.value.trim();
          if (!nv) { inLbl.value = it.label; return; }
          if (!confirmSeedInvalidationIfNeeded('Renaming a label')) { inLbl.value = it.label; return; }
          it.label = nv;
          scheduleLibrarySave(true);
          renderLibraryTab();
        });
        tdLbl.appendChild(inLbl);

        const selCol = document.createElement('select');
        selCol.className = 'input';
        const optAuto = document.createElement('option');
        optAuto.value = '';
        optAuto.textContent = 'Auto (' + colLabels[assignedCol - 1] + ')';
        selCol.appendChild(optAuto);
        for (let c = 1; c <= 5; c++) {
          const o = document.createElement('option');
          o.value = String(c);
          o.textContent = colLabels[c - 1];
          if (pinned === c) o.selected = true;
          selCol.appendChild(o);
        }
        selCol.addEventListener('change', () => {
          if (!confirmSeedInvalidationIfNeeded('Reassigning a column')) {
            selCol.value = pinned ? String(pinned) : '';
            return;
          }
          it.column = selCol.value ? parseInt(selCol.value, 10) : null;
          scheduleLibrarySave(true);
          renderLibraryTab();
        });
        tdCol.appendChild(selCol);

        const imgWrap = document.createElement('div');
        imgWrap.style.display = 'flex';
        imgWrap.style.alignItems = 'center';
        imgWrap.style.gap = '6px';
        if (it.imageRef) {
          const th = document.createElement('img');
          const resolvedUrl = resolveAssetUrl(it.imageRef);
          th.className = 'mini-thumb';
          th.src = resolvedUrl;
          th.title = 'Click to view full-size image';
          th.addEventListener('click', () => openImagePreviewModal(resolvedUrl, it.label || 'Image Preview'));
          th.onerror = () => { th.style.opacity = '0.25'; th.title = 'Image failed to load — will show a colored text card'; };
          imgWrap.appendChild(th);
        }
        const inUrl = document.createElement('input');
        inUrl.className = 'input';
        inUrl.type = 'text';
        inUrl.placeholder = 'https://… (optional)';
        inUrl.value = it.imageRef || '';
        inUrl.addEventListener('change', () => {
          const valUrl = inUrl.value.trim();
          if (valUrl && !isAllowedImageRef(valUrl)) {
            toast('Image URLs must start with https://', 'err');
            inUrl.value = it.imageRef || '';
            return;
          }
          it.imageRef = valUrl;
          scheduleLibrarySave(false);
          renderLibraryTab();
        });
        imgWrap.appendChild(inUrl);
        tdImg.appendChild(imgWrap);

        const btnDel = document.createElement('button');
        btnDel.type = 'button';
        btnDel.className = 'btn btn-sm btn-danger';
        btnDel.textContent = '×';
        btnDel.title = 'Remove item';
        btnDel.addEventListener('click', () => {
          if (!confirmSeedInvalidationIfNeeded('Removing an item')) return;
          const removed = lib.items.splice(origIdx, 1)[0];
          scheduleLibrarySave(true);
          renderLibraryTab();
          if (removed) {
            toast('Deleted "' + removed.label + '".', '', {
              durationMs: 6000,
              action: {
                label: 'Undo',
                onClick: () => {
                  const insertAt = Math.min(origIdx, lib.items.length);
                  lib.items.splice(insertAt, 0, removed);
                  scheduleLibrarySave(true);
                  renderLibraryTab();
                }
              }
            });
          }
        });
        tdAct.appendChild(btnDel);
      }

      tr.append(tdNum, tdLbl, tdCol, tdImg, tdAct);
      frag.appendChild(tr);
    });
    tbody.appendChild(frag);
    if (mobileList && mobileFrag) {
      mobileList.innerHTML = '';
      mobileList.appendChild(mobileFrag);
    }
  }

  // ==================== TAB 2: DESIGNER & PDF ====================
  function renderThemePicker() {
    const lib = getActiveLib();
    const tpl = getEffectiveTemplate(lib);
    const grid = $('themePickerGrid');
    grid.innerHTML = '';
    Themes.getThemes().forEach((th) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theme-card' + (tpl.themeId === th.id ? ' active' : '');
      const sw = th.previewColors.map((c) => '<span class="theme-swatch" style="background:' + c + '"></span>').join('');
      btn.innerHTML =
        '<div style="display:flex; justify-content:space-between; align-items:center; gap:4px;">' +
          '<strong style="font-size:12px;">' + esc(th.name) + '</strong>' +
        '</div>' +
        '<div style="display:flex; align-items:center; justify-content:space-between;">' +
          '<div class="theme-swatches">' + sw + '</div>' +
          '<span style="font-size:10.5px; color:var(--muted);">' + esc(th.badge) + '</span>' +
        '</div>';
      btn.addEventListener('click', () => {
        const activeLib = getActiveLib();
        if (!activeLib) return;
        activeLib.template = Themes.applyTheme(getEffectiveTemplate(activeLib), th.id);
        syncDesignerControls();
        renderDesignerPreview();
        scheduleLibrarySave(false);
      });
      grid.appendChild(btn);
    });
  }

  function syncDesignerControls() {
    const lib = getActiveLib();
    const t = getEffectiveTemplate(lib);
    renderThemePicker();
    $('tplFreeSpace').checked = lib ? Boolean(lib.hasFreeSpace) : true;
    $('tplFreeText').value = t.freeText || 'FREE';
    $('tplFreeBg').value = t.freeBgColor || '#dbeafe';
    $('tplFreeColor').value = t.freeTextColor || '#1e3a8a';
    $('tplHeaderTitle').value = t.headerTitle || (lib ? lib.name.toUpperCase() : 'BINGO');
    $('tplSubtitle').value = t.headerSubtitle || '';
    $('tplFontFamily').value = t.fontFamily || '"Segoe UI", system-ui, -apple-system, sans-serif';
    $('tplCellMode').value = t.cellContentMode || 'label';
    $('tplBgColor').value = t.cardBgColor || '#ffffff';
    $('tplHeaderColor').value = t.headerColor || '#1e3a8a';
    $('tplColBg').value = t.columnHeaderBg || '#1e3a8a';
    $('tplColText').value = t.columnHeaderText || '#ffffff';
    $('tplCellBg').value = t.cellBgColor || '#ffffff';
    $('tplTextColor').value = t.textColor || '#0f172a';
    $('tplGridBorderColor').value = t.gridBorderColor || '#1e293b';
    $('tplFontScale').value = String(t.fontScale || 1);
    $('valFontScale').textContent = Math.round((t.fontScale || 1) * 100) + '%';
    $('tplPagePreset').value = t.pagePreset || 'letter';
    $('tplOrientation').value = t.orientation || 'portrait';
    $('pdfCardCount').value = String(t.cardCount || 20);
    const cpp = Number(t.cardsPerPage) === 1 ? 1 : 2;
    $('btnPerPage1').classList.toggle('active', cpp === 1);
    $('btnPerPage2').classList.toggle('active', cpp === 2);
    updatePaperSeedIndicators();
  }

  let libThumbRenderSeq = 0;

  async function renderLibraryCardThumb(lib) {
    const seq = ++libThumbRenderSeq;
    const canvas = $('libCardThumbCanvas');
    const btn = $('libCardThumbBtn');
    if (!lib || !canvas) {
      if (btn) btn.style.display = 'none';
      return;
    }
    if (btn) btn.style.display = 'inline-flex';

    const t = getEffectiveTemplate(lib);
    const layout = Renderer.computePageLayout(t);
    const slot0 = (layout.slots && layout.slots[0]) ? layout.slots[0] : { wIn: 7.5, hIn: 5.0 };
    const maxW = 680;
    const aspect = slot0.hIn / Math.max(0.1, slot0.wIn);
    const h = Math.max(340, Math.round(maxW * aspect));
    canvas.width = maxW;
    canvas.height = h;

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const items = (lib.items || []).map((it) => ({
      number: it.number,
      label: it.label,
      column: it.column,
      imageDataUrl: resolveAssetUrl(it.imageRef || '')
    }));
    const needed = lib.hasFreeSpace ? 24 : 25;
    const val = Core.validateColumnCounts(items, Boolean(lib.hasFreeSpace));

    if (items.length < needed || !val.valid) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = 16;
      ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '700 112px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(needed + '+', canvas.width / 2, canvas.height / 2);
      return;
    }

    const card = Core.generateCardFromSeed(items, state.previewSeed, {
      freeSpace: Boolean(lib.hasFreeSpace),
      freeText: t.freeText || 'FREE'
    });
    if (Array.isArray(card.cells)) {
      card.cells = card.cells.map((c) => (c && !c.isFree ? Object.assign({}, c, { label: 'XXXXXXXXXX' }) : c));
    }
    if (seq !== libThumbRenderSeq) return;
    await Renderer.renderCard(ctx, card, t, 0, 0, canvas.width, canvas.height, { showDesignGuides: false });
    if (seq !== libThumbRenderSeq) return;
  }

  async function renderDesignerPreview() {
    const lib = getActiveLib();
    const canvas = $('cardPreviewCanvas');
    if (!lib || !canvas) return;
    const t = getEffectiveTemplate(lib);
    const layout = Renderer.computePageLayout(t);
    const slot0 = (layout.slots && layout.slots[0]) ? layout.slots[0] : { wIn: 7.5, hIn: 5.0 };
    const cpp = Number(t.cardsPerPage) === 1 ? 1 : 2;
    $('layoutSummaryText').textContent = 'Sheet: ' + layout.pageWIn.toFixed(1) + '" × ' + layout.pageHIn.toFixed(1) + '" · Card: ' + slot0.wIn.toFixed(2) + '" × ' + slot0.hIn.toFixed(2) + '" (' + cpp + ' per page)';
    $('previewSeedBadge').textContent = 'Seed #' + state.previewSeed;

    const items = (lib.items || []).map((it) => ({
      number: it.number,
      label: it.label,
      column: it.column,
      imageDataUrl: resolveAssetUrl(it.imageRef || '')
    }));

    const needed = lib.hasFreeSpace ? 24 : 25;
    const val = Core.validateColumnCounts(items, Boolean(lib.hasFreeSpace));
    const maxPreviewW = 680;
    const aspect = slot0.hIn / Math.max(0.1, slot0.wIn);
    canvas.width = maxPreviewW;
    canvas.height = Math.round(maxPreviewW * aspect);
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (items.length < needed || !val.valid) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 18px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Add at least ' + needed + ' valid items (min 5 per column) to preview cards.', canvas.width / 2, canvas.height / 2);
      return;
    }

    const card = Core.generateCardFromSeed(items, state.previewSeed, {
      freeSpace: Boolean(lib.hasFreeSpace),
      freeText: t.freeText || 'FREE'
    });
    await Renderer.renderCard(ctx, card, t, 0, 0, canvas.width, canvas.height, { showDesignGuides: false });
    renderLibraryCardThumb(lib);
  }

  async function handleGeneratePdf() {
    if (!isProUser()) {
      openProUpgradeModal();
      return;
    }
    const lib = getActiveLib();
    if (!lib) return;
    const items = (lib.items || []).map((it) => ({
      number: it.number,
      label: it.label,
      column: it.column,
      imageDataUrl: resolveAssetUrl(it.imageRef || '')
    }));
    const includeFreeSpace = items.length < 25 ? true : Boolean(lib.hasFreeSpace);
    const needed = includeFreeSpace ? 24 : 25;
    if (items.length < needed) {
      toast('Library needs at least ' + needed + ' items before generating a PDF.', 'err');
      return;
    }
    const val = Core.validateColumnCounts(items, includeFreeSpace);
    if (!val.valid) {
      toast('Column minimum not met — ensure at least 5 items per column (4 in middle column with FREE space).', 'err');
      return;
    }

    const t = getEffectiveTemplate(lib);
    t.freeSpace = includeFreeSpace;
    const cardCount = Math.max(1, Math.min(500, parseInt($('pdfCardCount').value, 10) || 20));
    if (state.quota && state.quota.paperSeedsMax !== null && state.quota.paperSeedsMax !== undefined && state.quota.paperSeedsMax > 0) {
      const curActive = Number(state.quota.activePaperSeeds || 0);
      if (curActive + cardCount > state.quota.paperSeedsMax) {
        updatePdfQuotaPreview();
        toast('Active paper seed limit reached (' + curActive + ' / ' + state.quota.paperSeedsMax + '). Expire an old bundle or reduce batch size.', 'err');
        return;
      }
    }
    t.cardCount = cardCount;
    const freeLabel = includeFreeSpace ? 'With FREE Space' : 'No FREE Space';

    const btn = $('btnGeneratePdf');
    btn.disabled = true;
    $('pdfProgressWrap').style.display = 'block';
    $('pdfProgressFill').style.width = '5%';
    $('pdfProgressText').textContent = 'Generating ' + cardCount + ' unique cards (' + freeLabel + ')…';

    try {
      const cards = Core.generateUniqueCardBatch(items, cardCount, {
        freeSpace: includeFreeSpace,
        freeText: t.freeText || 'FREE'
      });
      const seeds = cards.map((c) => c.seed);

      const res = await PDF.generateCardsPdf(cards, t, (done, total, msg) => {
        const pct = total > 0 ? Math.max(8, Math.round((done / total) * 90)) : 50;
        $('pdfProgressFill').style.width = pct + '%';
        $('pdfProgressText').textContent = msg || ('Rendering page ' + done + ' of ' + total + '…');
      });

      const freeSlug = includeFreeSpace ? 'with-free-space' : 'no-free-space';
      const defaultFilename = (lib.slug || 'bingo') + '-' + freeSlug + '-' + cardCount + '-cards.pdf';
      const customBatchLabel = $('pdfBatchLabel') ? ($('pdfBatchLabel').value || '').trim() : '';
      const filename = customBatchLabel ? sanitizePdfFilename(customBatchLabel, defaultFilename) : defaultFilename;
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);

      state.lastGeneratedSeeds = seeds;
      $('btnDownloadSeeds').style.display = 'inline-flex';
      $('pdfProgressFill').style.width = '100%';
      $('pdfProgressText').textContent = 'Registering ' + seeds.length + ' paper seeds (' + freeLabel + ')…';

      const batchLabel = customBatchLabel || filename;
      const regRes = await Api.request('/libraries/paper-seeds/register', {
        method: 'POST',
        body: { libraryId: lib.id, seeds: seeds, batchLabel: batchLabel, hasFreeSpace: includeFreeSpace }
      });
      lib.paperSeeds = regRes.paperSeeds || [];
      lib.paperSeedMeta = regRes.paperSeedMeta || lib.paperSeedMeta || {};
      lib.paperSeedCount = lib.paperSeeds.length;
      updatePaperSeedIndicators();
      refreshQuotaUsage();
      refreshPaperSeedBundles(lib.id);
      $('pdfProgressText').textContent = 'Done! Downloaded ' + filename + ' (' + freeLabel + ') & registered ' + seeds.length + ' paper seeds.';
      toast('Generated ' + cardCount + ' cards (' + freeLabel + ', ' + res.pageCount + ' pages) & registered paper seeds!', 'ok');
    } catch (err) {
      toast('PDF generation failed: ' + err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  }

  // ==================== TAB 3: LIVE CALLER ====================
  function getCurrentRoomPhaseKey() {
    if (!isAttachedToActiveLibrary() || !state.activeSession) return '';
    const rNum = Number(state.activeSession.roundNumber || 1);
    const phase = state.drawnKeys.length > 0 ? 'in' : 'pre';
    return String(state.activeSession.code) + ':' + rNum + ':' + phase;
  }

  function renderRoomStripAndCollapse(lib) {
    const strip = $('callerRoomStrip');
    const body = $('callerPhoneCardsBody');
    const toggle = $('callerRoomSetupToggle');
    const caret = $('callerRoomSetupCaret');
    const attached = isAttachedToActiveLibrary();

    if (!attached) {
      if (strip) strip.style.display = 'none';
      if (body) body.classList.remove('is-collapsed');
      if (toggle) toggle.setAttribute('aria-expanded', 'true');
      if (caret) caret.textContent = '▾';
      return;
    }

    const s = state.activeSession;
    const playerCount = Array.isArray(state.lobbyPlayers) ? state.lobbyPlayers.length : 0;
    const roundNum = Math.max(1, Number(s.roundNumber || 1));
    const maxCards = Math.max(1, Number(s.maxCardsPerPlayer || 1));
    const effectiveFree = getEffectiveSessionFreeSpace(lib);

    if (strip) strip.style.display = 'flex';
    const codeBadge = $('callerRoomCodeBadge');
    const playersText = $('callerRoomPlayersText');
    const roundChip = $('callerRoomRoundChip');
    const cardsChip = $('callerRoomCardsChip');
    const freeChip = $('callerRoomFreeChip');
    if (codeBadge) codeBadge.textContent = s.code || '---';
    if (playersText) playersText.textContent = playerCount + ' player' + (playerCount === 1 ? '' : 's') + ' joined';
    if (roundChip) roundChip.textContent = 'Round ' + roundNum;
    if (cardsChip) cardsChip.textContent = maxCards + ' card' + (maxCards === 1 ? '' : 's') + ' / phone';
    if (freeChip) freeChip.textContent = 'FREE: ' + (effectiveFree ? 'On' : 'Off');
    const stripQrBtn = $('btnStripShowQr');
    if (stripQrBtn) stripQrBtn.style.display = (state.showQrLobby === false) ? 'none' : '';

    const phaseKey = getCurrentRoomPhaseKey();
    if (state.roomSetupOverridePhase !== phaseKey) {
      state.roomSetupOverridePhase = phaseKey;
      state.roomSetupManualOverride = null;
    }
    const defaultExpanded = state.drawnKeys.length === 0;
    const isExpanded = state.roomSetupManualOverride === 'expanded'
      ? true
      : (state.roomSetupManualOverride === 'collapsed' ? false : defaultExpanded);

    if (body) body.classList.toggle('is-collapsed', !isExpanded);
    if (toggle) toggle.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
    if (caret) caret.textContent = isExpanded ? '▾' : '▸';
  }

  function renderVerifierCollapseState(lib) {
    const body = $('callerVerifierBody');
    const toggle = $('callerVerifierToggle');
    const caret = $('callerVerifierCaret');
    const libId = lib ? Number(lib.id) : null;
    if (state.verifierOverrideLibId !== libId) {
      state.verifierOverrideLibId = libId;
      state.verifierManualOverride = null;
    }
    const hasPaperSeeds = Boolean(lib && Array.isArray(lib.paperSeeds) && lib.paperSeeds.length > 0);
    const isExpanded = state.verifierManualOverride === 'expanded'
      ? true
      : (state.verifierManualOverride === 'collapsed' ? false : hasPaperSeeds);

    if (body) body.classList.toggle('is-collapsed', !isExpanded);
    if (toggle) toggle.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
    if (caret) caret.textContent = isExpanded ? '▾' : '▸';
    renderVerifyBundlePicker(lib);
  }

  function getActivePaperBundleSelection(lib) {
    const bundles = (lib && Array.isArray(lib.paperBundles)) ? lib.paperBundles : [];
    const validLabels = new Set(bundles.map((b) => String(b.batchLabel || '')));
    if (bundles.length === 0) {
      return { bundles, selectedSet: new Set(), needsSelection: false, autoSelected: false };
    }
    const raw = (state.callerState && Array.isArray(state.callerState.activePaperBatches))
      ? state.callerState.activePaperBatches
      : null;
    if (raw !== null) {
      const selected = new Set(raw.map((s) => String(s || '')).filter((s) => validLabels.has(s)));
      return {
        bundles,
        selectedSet: selected,
        needsSelection: selected.size === 0 && bundles.length > 1,
        autoSelected: false
      };
    }
    if (bundles.length === 1) {
      return {
        bundles,
        selectedSet: new Set([String(bundles[0].batchLabel || '')]),
        needsSelection: false,
        autoSelected: true
      };
    }
    return { bundles, selectedSet: new Set(), needsSelection: true, autoSelected: false };
  }

  function renderVerifyBundlePicker(lib) {
    const wrap = $('verifyBundlePicker');
    const list = $('verifyBundleList');
    const hint = $('verifyBundleHint');
    if (!wrap || !list || !hint) return;
    const sel = getActivePaperBundleSelection(lib);
    if (sel.bundles.length === 0) {
      wrap.style.display = 'none';
      list.innerHTML = '';
      return;
    }
    wrap.style.display = 'block';
    if (sel.needsSelection) {
      hint.textContent = 'Select paper bundle(s) in play before verifying paper cards:';
      hint.style.color = '#fbbf24';
    } else if (sel.autoSelected) {
      hint.textContent = 'Paper bundle in play (auto-selected):';
      hint.style.color = '';
    } else {
      hint.textContent = 'Paper bundle(s) in play (' + sel.selectedSet.size + ' of ' + sel.bundles.length + ' selected):';
      hint.style.color = '';
    }
    list.innerHTML = '';
    sel.bundles.forEach((b) => {
      const rawLabel = String(b.batchLabel || '');
      const lbl = document.createElement('label');
      lbl.style.cssText = 'display:inline-flex; align-items:center; gap:6px; font-size:12.5px; cursor:pointer; user-select:none;';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = sel.selectedSet.has(rawLabel);
      cb.addEventListener('change', async () => {
        const cur = getActivePaperBundleSelection(getActiveLib()).selectedSet;
        if (cb.checked) cur.add(rawLabel);
        else cur.delete(rawLabel);
        const nextBatches = Array.from(cur);
        if (!state.callerState) state.callerState = {};
        state.callerState.activePaperBatches = nextBatches;
        renderVerifyBundlePicker(getActiveLib());
        if (state.gameCode) {
          await postCallerState({ action: 'set_active_paper_batches', batches: nextBatches });
        }
      });
      const txt = document.createElement('span');
      txt.textContent = (b.displayLabel || '(Unlabeled Batch)') + ' (' + Number(b.seedCount || 0) + ')';
      lbl.appendChild(cb);
      lbl.appendChild(txt);
      list.appendChild(lbl);
    });
  }

  function renderCallerControlCollapseStates() {
    const phaseKey = getCurrentRoomPhaseKey();
    if (state.callRevealOverridePhase !== phaseKey) {
      state.callRevealOverridePhase = phaseKey;
      state.callRevealManualOverride = null;
    }
    if (state.timedDrawsOverridePhase !== phaseKey) {
      state.timedDrawsOverridePhase = phaseKey;
      state.timedDrawsManualOverride = null;
    }
    const defaultExpanded = state.drawnKeys.length === 0;

    const revealExpanded = state.callRevealManualOverride === 'expanded'
      ? true
      : (state.callRevealManualOverride === 'collapsed' ? false : defaultExpanded);
    const revealBody = $('callerRevealBody');
    const revealToggle = $('callerRevealToggle');
    const revealCaret = $('callerRevealCaret');
    if (revealBody) revealBody.classList.toggle('is-collapsed', !revealExpanded);
    if (revealToggle) revealToggle.setAttribute('aria-expanded', revealExpanded ? 'true' : 'false');
    if (revealCaret) revealCaret.textContent = revealExpanded ? '▾' : '▸';

    const timedExpanded = state.timedDrawsManualOverride === 'expanded'
      ? true
      : (state.timedDrawsManualOverride === 'collapsed' ? false : defaultExpanded);
    const timedBody = $('callerTimedDrawsBody');
    const timedToggle = $('callerTimedDrawsToggle');
    const timedCaret = $('callerTimedDrawsCaret');
    if (timedBody) timedBody.classList.toggle('is-collapsed', !timedExpanded);
    if (timedToggle) timedToggle.setAttribute('aria-expanded', timedExpanded ? 'true' : 'false');
    if (timedCaret) timedCaret.textContent = timedExpanded ? '▾' : '▸';
  }

  function closeCallerMoreMenu() {
    const menu = $('callerMoreMenu');
    const btn = $('btnCallerMoreMenu');
    if (menu) menu.classList.remove('open');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  async function triggerEndRoundSummary() {
    if (!isAttachedToActiveLibrary()) {
      toast('Start a game session first.', 'warn');
      return null;
    }
    const roundNumber = Math.max(1, Number((state.activeSession && state.activeSession.roundNumber) || 1));
    const winners = Array.isArray(state.roundWinners) ? state.roundWinners.slice() : [];
    const payload = { roundNumber: roundNumber, winners: winners };
    const res = await postCallerState({
      action: 'end_round_summary',
      roundSummary: payload
    });
    if (res) {
      state.roundSummary = payload;
      syncTimedDrawsUi();
      broadcastDisplayState();
      if (Cast && Cast.isConnected()) {
        Cast.sendMessage('ROUND_SUMMARY', { roundNumber: roundNumber, winners: winners, sessionEnded: false });
      }
      toast(
        winners.length > 0
          ? ('Showing Round ' + roundNumber + ' winners on display!')
          : ('Showing Round ' + roundNumber + ' summary on display.'),
        'ok'
      );
    }
    return res;
  }

  async function handleResetWithTrophyGuard(keepCards) {
    if (!isAttachedToActiveLibrary()) {
      toast('Start a game session first.', 'warn');
      return;
    }
    const hasWinners = Array.isArray(state.roundWinners) && state.roundWinners.length > 0;
    if (hasWinners && !state.roundSummary) {
      await triggerEndRoundSummary();
      toast('Showing round winners on display — use Play Again or New Round when ready to start the next round.', 'info');
      return;
    }
    await handleResetGame(false, { keepCards: Boolean(keepCards) });
  }

  function renderCallerTab() {
    if (!isAttachedToActiveLibrary()) {
      state.drawnKeys = [];
      state.overlayState = null;
      state.roundSummary = null;
      state.roundWinners = [];
    }
    updateTopbar();
    const lib = getActiveLib();
    const items = lib ? (lib.items || []) : [];
    const part = Core.partitionLibraryIntoColumns(items);
    const byKey = new Map();
    items.forEach((it) => byKey.set(Core.getItemKey(it), it));

    const drawnItems = state.drawnKeys.map((k) => byKey.get(k)).filter(Boolean);
    const total = items.length;
    const drawnCount = drawnItems.length;
    const remaining = Math.max(0, total - drawnCount);
    const current = drawnCount > 0 ? drawnItems[drawnCount - 1] : null;
    const currentKey = current ? Core.getItemKey(current) : null;

    const effectiveFree = getEffectiveSessionFreeSpace(lib);
    $('callerFreeBadge').textContent = effectiveFree ? 'FREE Space On' : 'No FREE Space';
    syncLabelRevealControls();
    $('statDrawn').textContent = String(drawnCount);
    $('statRemaining').textContent = String(remaining);
    $('statTotal').textContent = String(total);
    $('btnDismissOverlay').style.display = state.overlayState ? 'inline-flex' : 'none';
    syncTimedDrawsUi();

    const colLabels = getResolvedColLabels(lib);
    const colFull = getResolvedColFullNames(lib);
    const colColors = getResolvedColColors(lib);

    const previewBox = $('callerPreviewBox');
    const previewImg = $('callerPreviewImg');
    const previewOverlay = $('callerPreviewOverlay');
    const previewEmpty = $('callerPreviewEmpty');
    const previewLabel = $('callerPreviewLabel');

    function applyGradientPreview(colIdx) {
      previewBox.classList.add('text-only-draw');
      previewImg.style.display = 'none';
      const grad = Core.buildColumnGradient(colColors[colIdx]);
      previewBox.style.background = grad.background;
      previewLabel.style.color = grad.textColor;
      previewLabel.style.textShadow = grad.textShadow;
    }

    if (!current) {
      previewBox.classList.remove('text-only-draw');
      previewBox.style.background = '';
      previewEmpty.innerHTML = isAttachedToActiveLibrary()
        ? 'Ready to play!<br />Press <strong>Draw Next</strong> to call the first item.'
        : 'No active session yet.<br />Press <strong>Start Game Session</strong> above to get your Room Code.';
      previewEmpty.style.display = 'block';
      previewImg.style.display = 'none';
      previewOverlay.style.display = 'none';
    } else {
      const cNum = part.columnByKey.get(currentKey) || 1;
      const cIdx = cNum - 1;
      previewEmpty.style.display = 'none';
      previewOverlay.style.display = 'flex';
      $('callerPreviewCol').className = 'caller-current-col col-' + cNum;
      $('callerPreviewCol').textContent = colFull[cIdx] || colLabels[cIdx];
      $('callerPreviewNum').textContent = '#' + current.number;
      previewLabel.textContent = current.label;

      if (current.imageRef) {
        previewBox.classList.remove('text-only-draw');
        previewBox.style.background = '';
        previewLabel.style.color = '';
        previewLabel.style.textShadow = '';
        previewImg.onerror = () => applyGradientPreview(cIdx);
        previewImg.src = resolveAssetUrl(current.imageRef);
        previewImg.style.display = 'block';
      } else {
        previewImg.onerror = null;
        applyGradientPreview(cIdx);
      }
    }

    // Flashboard
    const board = $('callerBoardColumns');
    const calledSet = new Set(state.drawnKeys);
    if (items.length === 0) {
      board.innerHTML = '<div class="caller-board-empty">Select a library to populate the 5-column board.</div>';
    } else {
      board.innerHTML = '';
      for (let c = 0; c < 5; c++) {
        const colItems = part.columns[c] || [];
        let colDrawnCount = 0;
        for (let i = 0; i < colItems.length; i++) {
          if (calledSet.has(Core.getItemKey(colItems[i]))) colDrawnCount++;
        }
        const colWrap = document.createElement('div');
        colWrap.className = 'caller-board-col';
        const hdr = document.createElement('div');
        hdr.className = 'caller-board-header col-' + (c + 1);
        const hdrLbl = document.createElement('span');
        hdrLbl.className = 'caller-board-hdr-label';
        hdrLbl.textContent = colLabels[c];
        const hdrCnt = document.createElement('span');
        hdrCnt.className = 'caller-board-hdr-count';
        hdrCnt.textContent = String(colDrawnCount);
        hdrCnt.title = colDrawnCount + ' of ' + colItems.length + ' drawn in ' + colLabels[c];
        hdr.appendChild(hdrLbl);
        hdr.appendChild(hdrCnt);
        colWrap.appendChild(hdr);
        colItems.forEach((it) => {
          const k = Core.getItemKey(it);
          const cell = document.createElement('div');
          cell.className = 'caller-board-cell col-' + (c + 1) + (calledSet.has(k) ? ' called' : '') + (k === currentKey ? ' latest' : '');
          cell.textContent = it.label;
          colWrap.appendChild(cell);
        });
        board.appendChild(colWrap);
      }
    }

    // Drawn History (newest first)
    $('callerHistoryCount').textContent = drawnCount + ' item' + (drawnCount === 1 ? '' : 's');
    const hist = $('callerHistoryList');
    if (drawnCount === 0) {
      hist.innerHTML = '<span class="card-desc">Nothing drawn yet.</span>';
    } else {
      hist.innerHTML = '';
      for (let i = drawnCount - 1; i >= 0; i--) {
        const it = drawnItems[i];
        const k = Core.getItemKey(it);
        const cNum = part.columnByKey.get(k) || 1;
        const row = document.createElement('div');
        row.className = 'history-chip' + (i === drawnCount - 1 ? ' latest' : '');
        row.innerHTML =
          '<span style="font-family:ui-monospace,Consolas,monospace; font-size:11px; color:var(--muted); min-width:24px;">#' + (i + 1) + '</span>' +
          '<span class="col-badge col-' + cNum + '">' + esc(colLabels[cNum - 1]) + '</span>' +
          '<span style="flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + esc(it.label) + '</span>';
        hist.appendChild(row);
      }
    }

    if (state.activeVerifiedSeed !== null) {
      runCardVerification(state.activeVerifiedSeed, true, { triggerOverlay: false });
    }
    renderRoomStripAndCollapse(lib);
    renderVerifierCollapseState(lib);
    renderCallerControlCollapseStates();
    renderPhoneCardsPanel();
    renderSessionBanners();
  }

  // ==================== LIVE MYSQL SESSIONS & PHONE CARDS ====================
  const MIN_PAID_PRICE_CENTS = 100; // $1.00 minimum when not free (authorized sellers only)

  function readPricingInputs(enforceMin) {
    let priceCents = 0;
    let belowMin = false;
    if (canSellCards()) {
      const rawPrice = parseFloat($('gameCardPrice').value);
      priceCents = Number.isFinite(rawPrice) ? Math.max(0, Math.min(50000, Math.round(rawPrice * 100))) : 0;
      if (priceCents > 0 && priceCents < MIN_PAID_PRICE_CENTS) {
        belowMin = true;
        if (enforceMin) priceCents = MIN_PAID_PRICE_CENTS;
      }
    }
    const rawMax = parseInt($('gameMaxCardsPerPlayer').value, 10);
    const maxCards = Number.isFinite(rawMax) ? Math.max(1, Math.min(20, rawMax)) : 1;
    return { cardPriceCents: priceCents, maxCardsPerPlayer: maxCards, belowMin: belowMin };
  }

  function updatePricingSummaryHint() {
    const p = readPricingInputs(false);
    const el = $('gamePricingSummaryHint');
    const policyEl = $('settingsPricingPolicyDesc');
    const callerSummaryEl = $('callerPricingSummaryText');

    if (policyEl) {
      policyEl.textContent = canSellCards()
        ? "Free games are always free. Authorized card sellers can charge for digital phone cards in $0.25 increments via the site's Stripe gateway (standard Stripe processing applies)."
        : 'Choose how many free digital cards each player receives when joining on their phone.';
    }

    if (el) {
      if (!canSellCards()) {
        el.className = 'status-banner ok';
        el.textContent = p.maxCardsPerPlayer === 1
          ? 'Each phone receives 1 free digital card.'
          : ('Each phone receives ' + p.maxCardsPerPlayer + ' free digital cards.');
      } else if (p.belowMin) {
        el.className = 'status-banner warn';
        el.textContent = 'Minimum paid card price is $1.00 — this will be adjusted to $1.00 (or click Free for $0.00).';
      } else if (p.cardPriceCents === 0) {
        el.className = 'status-banner ok';
        el.textContent = p.maxCardsPerPlayer === 1
          ? 'Free ($0.00) — each phone automatically receives 1 card. No fees.'
          : ('Free ($0.00) — each phone automatically receives ' + p.maxCardsPerPlayer + ' cards. No fees.');
      } else {
        el.className = 'status-banner info';
        el.textContent = 'Paid (' + formatUsdCents(p.cardPriceCents) + ' / card · up to ' + p.maxCardsPerPlayer + ' card' + (p.maxCardsPerPlayer === 1 ? '' : 's') + '/phone) — processed via the site\'s Stripe gateway (standard Stripe processing applies).';
      }
    }

    if (callerSummaryEl) {
      const effectivePrice = !canSellCards()
        ? 0
        : ((state.activeSession && typeof state.activeSession.cardPriceCents === 'number')
            ? state.activeSession.cardPriceCents
            : (p.belowMin ? MIN_PAID_PRICE_CENTS : p.cardPriceCents));
      const effectiveMax = (state.activeSession && state.activeSession.maxCardsPerPlayer)
        ? state.activeSession.maxCardsPerPlayer
        : p.maxCardsPerPlayer;
      if (!canSellCards()) {
        callerSummaryEl.textContent = '';
        callerSummaryEl.style.display = 'none';
      } else if (effectivePrice === 0) {
        callerSummaryEl.style.display = '';
        callerSummaryEl.textContent = 'Free ($0.00) · ' + effectiveMax + ' card' + (effectiveMax === 1 ? '' : 's') + ' per phone';
      } else {
        callerSummaryEl.style.display = '';
        callerSummaryEl.textContent = formatUsdCents(effectivePrice) + ' / card · Up to ' + effectiveMax + ' card' + (effectiveMax === 1 ? '' : 's') + ' per phone';
      }
    }
  }

  function getSessionForLibrary(libId) {
    if (!libId) return null;
    return state.hostSessions.find((s) => Number(s.libraryId) === Number(libId)) || null;
  }

  function renderPhoneCardsPanel() {
    updatePricingSummaryHint();
    const lib = getActiveLib();
    const s = (state.activeSession && lib && Number(state.activeSession.libraryId) === Number(lib.id))
      ? state.activeSession
      : null;

    const lockBadge = $('activeGameLockBadge');
    const activeBox = $('gameCodeActiveBox');
    const btnPub = $('btnPublishGameCode');
    const btnEnd = $('btnEndGameCode');
    const electronicDisabled = isProUser() && state.showQrLobby === false;
    const disChk = $('chkDisableElectronic');
    if (disChk) disChk.checked = electronicDisabled;
    const phoneBody = $('callerPhoneCardsBody');
    if (phoneBody) {
      phoneBody.querySelectorAll('input, select, textarea, button').forEach((el) => {
        if (el.id === 'chkDisableElectronic' || el.id === 'btnPublishGameCode' || el.id === 'btnEndGameCode') {
          return;
        }
        el.disabled = electronicDisabled;
        const lbl = el.closest('label');
        if (lbl && lbl.id !== 'callerDisableElectronicWrap') {
          lbl.style.opacity = electronicDisabled ? '0.5' : '';
        }
      });
    }

    if (!s) {
      lockBadge.style.display = 'none';
      activeBox.style.display = 'none';
      btnPub.style.display = 'inline-flex';
      btnPub.textContent = electronicDisabled ? 'Start Session' : 'Start Session & Show QR';
      btnEnd.style.display = 'none';
      return;
    }

    const isStarted = Boolean(s.started || state.drawnKeys.length > 0);
    lockBadge.style.display = 'inline-flex';
    lockBadge.textContent = isStarted ? '🔒 Locked (Started)' : '🟢 Open for Joins';
    lockBadge.style.background = isStarted ? 'rgba(245, 158, 11, 0.16)' : 'rgba(16, 185, 129, 0.14)';
    lockBadge.style.borderColor = isStarted ? 'rgba(245, 158, 11, 0.5)' : 'rgba(16, 185, 129, 0.4)';
    lockBadge.style.color = isStarted ? '#fde68a' : '#a7f3d0';

    btnPub.style.display = 'none';
    btnEnd.style.display = 'none';
    activeBox.style.display = 'block';

    const joinUrl = buildJoinUrlFull(s.code);
    $('activeGameCodeText').textContent = s.code;
    const urlEl = $('activeGameCodeUrl');
    urlEl.textContent = joinUrl;
    urlEl.style.display = electronicDisabled ? 'none' : '';
    const linkPreview = $('linkOpenPlayerPreview');
    linkPreview.href = joinUrl;
    linkPreview.style.display = electronicDisabled ? 'none' : '';
    const btnShowQr = $('btnShowQrPopup');
    if (btnShowQr) btnShowQr.style.display = electronicDisabled ? 'none' : '';
    const btnCopyJoin = $('btnCopyJoinLink');
    if (btnCopyJoin) btnCopyJoin.style.display = electronicDisabled ? 'none' : '';

    const mobileCnt = state.sessionSeedCounts ? state.sessionSeedCounts.mobile : (s.seedCounts ? s.seedCounts.mobile : 0);
    const paperCnt = Math.max(
      state.sessionSeedCounts ? state.sessionSeedCounts.paper : 0,
      (lib && lib.paperSeeds) ? lib.paperSeeds.length : 0
    );
    const joinStatusText = electronicDisabled
      ? 'Electronic participation disabled (paper cards only)'
      : (isStarted ? 'New joins locked until next round' : 'Accepting new phone players');
    $('gameCodeLedgerInfo').textContent =
      mobileCnt + ' phone card' + (mobileCnt === 1 ? '' : 's') +
      ' · ' + paperCnt + ' paper card' + (paperCnt === 1 ? '' : 's') +
      ' · ' + joinStatusText;
  }

  function renderSessionBanners() {
    renderLibrarySelectOptions();
    const lib = getActiveLib();
    const libSess = lib ? getSessionForLibrary(lib.id) : null;

    // Tab 1: Active Live Session Banner for currently selected library
    const libBanner = $('libraryResumeBanner');
    if (libSess) {
      const mCnt = libSess.seedCounts ? libSess.seedCounts.mobile : 0;
      libBanner.style.display = 'flex';
      libBanner.dataset.code = libSess.code;
      libBanner.dataset.libraryId = String(libSess.libraryId);
      $('libraryResumeTitle').textContent = 'Live Session Active — Code ' + libSess.code;
      $('libraryResumeMeta').textContent =
        libSess.drawnCount + ' drawn · ' + mCnt + ' phone card' + (mCnt === 1 ? '' : 's') +
        ' · ' + (libSess.started ? 'In Progress (Joins Locked)' : 'Open for Joins');
    } else {
      libBanner.style.display = 'none';
    }

    // Tab 3: Caller Resume Banner (shown if there is an unattached session for this library OR a session on another library)
    const callerBanner = $('callerResumeBanner');
    const attachedCode = state.activeSession ? state.activeSession.code : null;
    let bannerSess = null;
    let isOtherLib = false;
    if (libSess && libSess.code !== attachedCode) {
      bannerSess = libSess;
    } else if (!libSess && state.hostSessions.length > 0) {
      bannerSess = state.hostSessions[0];
      isOtherLib = true;
    }

    if (bannerSess) {
      const mCnt = bannerSess.seedCounts ? bannerSess.seedCounts.mobile : 0;
      callerBanner.style.display = 'flex';
      callerBanner.dataset.code = bannerSess.code;
      callerBanner.dataset.libraryId = String(bannerSess.libraryId);
      $('callerResumeTitle').textContent = isOtherLib
        ? ('Active Session on "' + bannerSess.libraryName + '" — Code ' + bannerSess.code)
        : ('Resume Live Session — Code ' + bannerSess.code);
      $('callerResumeMeta').textContent =
        bannerSess.drawnCount + ' drawn · ' + mCnt + ' phone card' + (mCnt === 1 ? '' : 's') +
        ' · ' + (bannerSess.started ? 'In Progress' : 'Open for Joins');
      $('btnCallerResumeSession').textContent = isOtherLib ? ('🔗 Join Session ' + bannerSess.code) : ('▶ Resume Session ' + bannerSess.code);
      const btnSwitchGame = $('btnCallerSwitchActiveGame');
      if (btnSwitchGame) {
        if (isOtherLib && lib) {
          btnSwitchGame.style.display = 'inline-flex';
          btnSwitchGame.textContent = '🔄 Switch ' + bannerSess.code + ' to This Library (New Round)';
        } else {
          btnSwitchGame.style.display = 'none';
        }
      }
      const btnStartNew = $('btnCallerStartNewSession');
      if (btnStartNew) {
        btnStartNew.style.display = isOtherLib ? 'inline-flex' : 'none';
      }
    } else {
      callerBanner.style.display = 'none';
    }
  }

  async function attachSession(sessionObj, opts) {
    const o = Object.assign({ switchToCaller: false }, opts || {});
    if (!sessionObj) return;
    if (Number(state.activeLibId) !== Number(sessionObj.libraryId)) {
      const fetched = await ensureLibraryCached(sessionObj.libraryId);
      if (fetched) {
        state.activeLibId = Number(sessionObj.libraryId);
      }
    }
    state.activeSession = sessionObj;
    state.sessionHasFreeSpace = typeof sessionObj.hasFreeSpace === 'boolean'
      ? sessionObj.hasFreeSpace
      : getEffectiveSessionFreeSpace(getActiveLib());
    state.drawnKeys = Array.isArray(sessionObj.drawnKeys) ? sessionObj.drawnKeys.slice() : [];
    state.stateVersion = typeof sessionObj.stateVersion === 'number' ? sessionObj.stateVersion : 0;
    state.sessionSeedCounts = sessionObj.seedCounts || { paper: 0, mobile: 0, total: 0 };

    // Hydrate full authoritative state from server poll endpoint
    try {
      const poll = await Api.request('/sessions/' + encodeURIComponent(sessionObj.code) + '/poll');
      if (poll && poll.ok) {
        state.roundWinners = Array.isArray(poll.roundWinners) ? poll.roundWinners : [];
        await applyAuthoritativeSessionState(poll, { skipCastSync: true });
        if (Array.isArray(poll.players)) {
          state.lobbyPlayers = poll.players;
          state.lastLobbyPlayersSig = poll.players.map((p) => String(p.id || p.playerToken || p.displayName || '') + ':' + (p.isHost ? '1' : '0') + ':' + String(p.displayName || '')).join('|');
        }
      }
    } catch (e) {}

    saveLocalStudioState();
    renderLibraryTab();
    syncDesignerControls();
    renderCallerTab();
    refreshQuotaUsage();
    sync.send('PING', { ts: Date.now() });
    broadcastDisplayState();
    await refreshActiveSessionLedger();
    if (o.switchToCaller) switchTab('caller');
  }

  async function refreshHostSessions(autoAttachActiveLib) {
    if (!state.user) return;
    try {
      const res = await Api.request('/sessions');
      state.hostSessions = Array.isArray(res.sessions) ? res.sessions : [];
      const lib = getActiveLib();
      const match = lib ? getSessionForLibrary(lib.id) : null;

      if (autoAttachActiveLib && match) {
        await attachSession(match, { switchToCaller: false });
        return;
      }
      if (state.activeSession) {
        const updated = state.hostSessions.find((s) => s.code === state.activeSession.code);
        if (updated) {
          state.activeSession = updated;
          state.sessionSeedCounts = updated.seedCounts || state.sessionSeedCounts;
        } else {
          state.activeSession = null;
          state.sessionIssuedSeeds = {};
          state.sessionSeedCounts = { paper: 0, mobile: 0, total: 0 };
          state.drawnKeys = [];
          state.overlayState = null;
          state.roundSummary = null;
          renderCallerTab();
        }
      }
      renderPhoneCardsPanel();
      renderSessionBanners();
    } catch (e) {}
  }

  async function refreshActiveSessionLedger() {
    if (!state.activeSession || !state.user) return;
    const code = state.activeSession.code;
    try {
      const res = await Api.request('/sessions/' + encodeURIComponent(code) + '/ledger');
      if (!state.activeSession || state.activeSession.code !== code) return;
      state.sessionIssuedSeeds = res.issuedSeeds || {};
      state.sessionSeedCounts = res.seedCounts || { paper: 0, mobile: 0, total: 0 };
      state.activeSession.started = Boolean(res.started);
      state.activeSession.drawnCount = Number(res.drawnCount) || state.drawnKeys.length;
      state.activeSession.seedCounts = state.sessionSeedCounts;
      renderPhoneCardsPanel();
      renderSessionBanners();
    } catch (err) {
      if (err && err.status === 404) {
        state.activeSession = null;
        state.sessionIssuedSeeds = {};
        state.sessionSeedCounts = { paper: 0, mobile: 0, total: 0 };
        state.drawnKeys = [];
        state.overlayState = null;
        state.roundSummary = null;
        state.lobbyPlayers = [];
        state.lastLobbyPlayersSig = '';
        state.hostSessions = state.hostSessions.filter((s) => s.code !== code);
        renderPhoneCardsPanel();
        renderSessionBanners();
        renderCallerTab();
        broadcastDisplayState();
      }
    }
  }

  let lobbyPollBusy = false;
  const resolvingClaimIds = new Set();
  let autoDismissOverlayTimerId = null;

  function clearAutoDismissOverlayTimer() {
    if (autoDismissOverlayTimerId !== null) {
      clearTimeout(autoDismissOverlayTimerId);
      autoDismissOverlayTimerId = null;
    }
  }

  async function dismissOverlayAndResumeTimer() {
    clearAutoDismissOverlayTimer();
    const oid = state.overlayState && state.overlayState.overlayId
      ? state.overlayState.overlayId
      : (state.callerState && state.callerState.overlayId ? state.callerState.overlayId : '');
    if (isAttachedToActiveLibrary()) {
      await postCallerState(oid ? { action: 'dismiss_overlay', overlayId: oid } : { action: 'dismiss_overlay' });
      return;
    }
    state.overlayState = null;
    const btn = $('btnDismissOverlay');
    if (btn) btn.style.display = 'none';
    if (Cast && Cast.isConnected()) {
      Cast.sendMessage('VERIFY_OVERLAY', { status: 'clear' });
    }
    syncTimedDrawsUi();
    broadcastDisplayState();
  }

  async function handleContinueFromDisplay() {
    if (!isAttachedToActiveLibrary()) return;
    const code = state.activeSession.code;
    const hadOverlay = Boolean(state.overlayState);
    if (hadOverlay) {
      await dismissOverlayAndResumeTimer();
      try {
        const res = await Api.request('/sessions/' + encodeURIComponent(code) + '/poll');
        if (!state.activeSession || state.activeSession.code !== code) return;
        const pending = Array.isArray(res && res.pendingClaims) ? res.pendingClaims : [];
        const nextClaim = pending.find((c) => c && c.id && c.status === 'pending' && !resolvingClaimIds.has(Number(c.id)));
        if (nextClaim) {
          await handleIncomingBingoClaim(code, nextClaim);
          return;
        }
      } catch (e) {
        // Fall through to normal draw if poll fails briefly
      }
    }
    if (!state.isPaused) {
      await handleDrawNext();
    }
  }

  async function handleIncomingBingoClaim(code, claim) {
    if (!claim || !claim.id) return;
    const claimId = Number(claim.id);
    if (!claimId || resolvingClaimIds.has(claimId)) return;
    if (!state.activeSession || state.activeSession.code !== code) return;
    const lib = getActiveLib();
    if (!lib) return;

    resolvingClaimIds.add(claimId);
    clearAutoDismissOverlayTimer();

    // 1. Acquire atomic pending -> verifying lease on server first
    try {
      const leaseRes = await Api.request('/sessions/' + encodeURIComponent(code) + '/claims/resolve', {
        method: 'POST',
        body: { claimId: claimId, result: 'verifying' }
      });
      if (leaseRes && leaseRes.alreadyClaimed) {
        resolvingClaimIds.delete(claimId);
        if (leaseRes.sessionState) {
          await applyAuthoritativeSessionState(leaseRes.sessionState);
        }
        return;
      }
      if (leaseRes && leaseRes.sessionState) {
        await applyAuthoritativeSessionState(leaseRes.sessionState);
      }
    } catch (err) {
      resolvingClaimIds.delete(claimId);
      return;
    }

    const playerName = String(claim.displayName || 'Player').trim() || 'Player';
    if (Cast && Cast.isConnected()) {
      Cast.sendMessage('CLAIM_VERIFYING', {
        claimId: claimId,
        playerName: playerName,
        durationMs: 3000
      });
    }
    await new Promise((r) => setTimeout(r, 3000));
    if (!state.activeSession || state.activeSession.code !== code) return;

    const items = lib.items || [];
    const drawnSet = new Set(state.drawnKeys);
    const freeSpace = getEffectiveSessionFreeSpace(lib);
    const freeText = (lib.template && lib.template.freeText) || 'FREE';

    const alreadyWonSet = new Set(
      (Array.isArray(claim.wonSeeds) ? claim.wonSeeds : [])
        .map((n) => Number(n))
        .filter((n) => n > 0)
    );
    const rawSeeds = Array.isArray(claim.cardSeeds)
      ? claim.cardSeeds
      : (Array.isArray(claim.seeds) ? claim.seeds : []);
    const allPlayerSeeds = (Array.isArray(claim.allSeeds) && claim.allSeeds.length > 0 ? claim.allSeeds : rawSeeds)
      .map((n) => Number(n))
      .filter((n) => n > 0);
    const seedsToCheck = rawSeeds
      .map((n) => Number(n))
      .filter((n) => n > 0 && !alreadyWonSet.has(n));

    const winningCards = [];
    for (let i = 0; i < seedsToCheck.length; i++) {
      const seed = seedsToCheck[i];
      try {
        const check = Core.verifyCardBingo(items, seed, drawnSet, {
          freeSpace: freeSpace,
          freeText: freeText
        });
        if (check && check.hasBingo) {
          const cardIdx = allPlayerSeeds.indexOf(seed);
          const cardNumber = (cardIdx >= 0 ? cardIdx : winningCards.length) + 1;
          const cardLines = (check.winningLines || []).map((l) => l.name).join(', ');
          winningCards.push({
            seed: seed,
            linesText: cardLines,
            cardNumber: cardNumber
          });
        }
      } catch (e) {
        // ignore single bad seed
      }
    }

    const hasWin = winningCards.length > 0;
    const firstWin = hasWin ? winningCards[0] : null;
    const linesText = hasWin
      ? (winningCards.length === 1
          ? firstWin.linesText
          : winningCards.map((wc) => wc.linesText ? ('Card ' + wc.cardNumber + ': ' + wc.linesText) : ('Card ' + wc.cardNumber)).join(' · '))
      : '';

    const resolveBody = hasWin
      ? {
          claimId: claimId,
          result: 'bingo',
          winningSeed: firstWin.seed,
          winningDetail: linesText,
          winningCards: winningCards,
          supersedeRemaining: false
        }
      : {
          claimId: claimId,
          result: 'no_bingo',
          supersedeRemaining: false
        };

    try {
      const resolveRes = await Api.request('/sessions/' + encodeURIComponent(code) + '/claims/resolve', {
        method: 'POST',
        body: resolveBody
      });
      if (resolveRes && resolveRes.sessionState) {
        await applyAuthoritativeSessionState(resolveRes.sessionState);
      }
    } catch (err) {
      toast('Could not resolve BINGO claim on server: ' + (err && err.message ? err.message : err), 'err');
    }

    if (!state.activeSession || state.activeSession.code !== code) return;

    if (hasWin) {
      const detailText = winningCards.length > 1
        ? linesText
        : (linesText ? ('Card #' + firstWin.seed + ' · ' + linesText) : ('Card #' + firstWin.seed));
      if (Cast && Cast.isConnected()) {
        Cast.sendMessage('VERIFY_OVERLAY', {
          status: 'bingo',
          playerName: playerName,
          seed: firstWin.seed,
          linesText: linesText,
          detailText: detailText,
          winningCards: winningCards
        });
      }
      toast('🏆 BINGO! ' + playerName + ' won!', 'ok');
    } else {
      const firstSeed = seedsToCheck.length > 0 ? seedsToCheck[0] : null;
      const notYetDetail = 'Not a valid Bingo yet';
      if (Cast && Cast.isConnected()) {
        Cast.sendMessage('VERIFY_OVERLAY', {
          status: 'no-bingo',
          playerName: playerName,
          seed: firstSeed,
          linesText: '',
          detailText: notYetDetail,
          winningCards: []
        });
      }
      toast('Not yet — ' + playerName, 'warn');
    }
  }

  async function refreshActiveSessionPlayers() {
    if (lobbyPollBusy || !state.user || !state.activeSession) return;
    const code = state.activeSession.code;
    lobbyPollBusy = true;
    try {
      const res = await Api.request('/sessions/' + encodeURIComponent(code) + '/poll');
      if (!state.activeSession || state.activeSession.code !== code) return;

      if (typeof res.serverNowMs === 'number' && Number.isFinite(res.serverNowMs)) {
        state.clockOffsetMs = res.serverNowMs - Date.now();
      }

      const list = Array.isArray(res && res.players) ? res.players : [];
      const sig = list.map((p) => String(p.id || p.playerToken || p.displayName || '') + ':' + (p.isHost ? '1' : '0') + ':' + String(p.displayName || '')).join('|');
      const playersChanged = sig !== state.lastLobbyPlayersSig;
      if (playersChanged) {
        state.lobbyPlayers = list;
        state.lastLobbyPlayersSig = sig;
      }

      const activeLib = getActiveLib();
      if (Array.isArray(res && res.roundWinners)) {
        state.roundWinners = res.roundWinners;
      }
      const serverVer = typeof res.stateVersion === 'number' ? res.stateVersion : 0;
      const libChanged = Boolean(res.libraryId && (!activeLib || Number(res.libraryId) !== Number(activeLib.id)));
      if (serverVer > (state.stateVersion || 0) || libChanged) {
        await applyAuthoritativeSessionState(res, { skipCastSync: false });
      } else if (playersChanged) {
        broadcastDisplayState();
      }

      if (res && res.displaySettings && typeof res.displaySettings === 'object') {
        const incomingDs = Object.assign({}, res.displaySettings);
        delete incomingDs.showNumberOnOverlay;
        delete incomingDs.includeCurrentInHistory;
        const nextDs = Object.assign({}, state.displayConfig, incomingDs);
        const dsChanged = JSON.stringify(nextDs) !== JSON.stringify(state.displayConfig);
        if (dsChanged) {
          state.displayConfig = nextDs;
          if (typeof syncDisplaySettingsUI === 'function') {
            syncDisplaySettingsUI();
          }
          if (typeof Cast !== 'undefined' && Cast && Cast.isConnected()) {
            Cast.sendMessage('DISPLAY_SETTINGS', Object.assign({}, state.displayConfig, {
              showNumberOnOverlay: Boolean(state.showNumber),
              includeCurrentInHistory: state.includeCurrentInHistory !== false,
              showColumn: state.showColumn !== false,
              waitToShowColumn: Boolean(state.waitToShowColumn),
              showLabel: state.showLabel !== false,
              waitToShowLabel: Boolean(state.waitToShowLabel)
            }));
          }
        }
      }

      const pending = Array.isArray(res && res.pendingClaims) ? res.pendingClaims : [];
      if (pending.length > 0 && !(state.overlayState && state.overlayState.type === 'bingo')) {
        const nextClaim = pending.find((c) => c && c.id && c.status === 'pending' && !resolvingClaimIds.has(Number(c.id)));
        if (nextClaim) {
          await handleIncomingBingoClaim(code, nextClaim);
        }
      }
    } catch (e) {
      if (e && (e.status === 404 || e.status === 410) && state.activeSession && state.activeSession.code === code) {
        const endedRoundNumber = (state.roundSummary && state.roundSummary.roundNumber) || (state.activeSession && state.activeSession.roundNumber) || 1;
        const endedWinners = (state.roundSummary && Array.isArray(state.roundSummary.winners) && state.roundSummary.winners.length > 0)
          ? state.roundSummary.winners.slice()
          : (Array.isArray(state.roundWinners) ? state.roundWinners.slice() : []);
        const castConnected = Boolean(Cast && Cast.isConnected());
        stopAutoDrawTimer({ clearPause: true, resetRemaining: true });
        state.activeSession = null;
        state.stateVersion = 0;
        state.callerState = null;
        state.hostSessions = state.hostSessions.filter((s) => s.code !== code);
        state.lobbyPlayers = [];
        state.lastLobbyPlayersSig = '';
        state.sessionIssuedSeeds = {};
        state.sessionSeedCounts = { paper: 0, mobile: 0, total: 0 };
        renderPhoneCardsPanel();
        renderSessionBanners();
        syncTimedDrawsUi();
        broadcastDisplayState();
        if (castConnected) {
          Cast.sendMessage('ROUND_SUMMARY', { roundNumber: endedRoundNumber, winners: endedWinners, sessionEnded: true });
        }
        toast('Game ' + code + ' has ended.', 'info');
      }
      // ignore transient network errors
    } finally {
      lobbyPollBusy = false;
    }
  }

  async function syncSessionProgress() {
    saveLocalStudioState();
    renderPhoneCardsPanel();
    renderSessionBanners();
  }

  function buildQrPopupHtml(code, joinUrl, libName, svgStr) {
    return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />' +
      '<title>Join Bingo — ' + esc(code) + '</title>' +
      '<style>' +
      '*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;' +
      'background:#0b1020;color:#f8fafc;font-family:"Segoe UI",system-ui,sans-serif;text-align:center;}' +
      '.card{background:#121a2f;border:1px solid #253357;border-radius:20px;padding:24px 26px;max-width:440px;width:100%;box-shadow:0 20px 60px rgba(0,0,0,.6);}' +
      '.lib{font-size:15px;color:#93c5fd;font-weight:800;text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px;}' +
      'h1{margin:0 0 14px;font-size:24px;font-weight:900;}' +
      '.qr{background:#fff;padding:16px;border-radius:16px;width:min(300px,82vw);aspect-ratio:1/1;margin:0 auto 14px;}' +
      '.qr svg{width:100%;height:100%;display:block;}' +
      '.code{font-family:ui-monospace,Consolas,monospace;font-size:44px;font-weight:900;letter-spacing:.2em;color:#fbbf24;margin:4px 0;}' +
      '.url{font-family:ui-monospace,Consolas,monospace;font-size:13px;color:#94a3b8;word-break:break-all;}' +
      '</style></head><body><div class="card">' +
      '<div class="lib">' + esc(libName || 'Ultimate Bingo Party') + '</div>' +
      '<h1>Scan to Get Your Bingo Card</h1>' +
      '<div class="qr">' + svgStr + '</div>' +
      '<div class="code">' + esc(code) + '</div>' +
      '<div class="url">' + esc(joinUrl) + '</div>' +
      '</div></body></html>';
  }

  function showQrFallbackModal(code, joinUrl, libName) {
    if (!QR) return;
    $('qrFallbackLibName').textContent = libName || 'Ultimate Bingo Party';
    $('qrFallbackSvgBox').innerHTML = QR.toSvgString(joinUrl, { quietZone: 4 });
    $('qrFallbackCode').textContent = code;
    $('qrFallbackUrl').textContent = joinUrl;
    $('qrFallbackModal').style.display = 'flex';
  }

  function renderQrIntoPopupOrModal(popupWin, code, libName) {
    const joinUrl = buildJoinUrlFull(code);
    const svgStr = QR ? QR.toSvgString(joinUrl, { quietZone: 4 }) : '';
    if (popupWin && !popupWin.closed) {
      try {
        popupWin.document.open();
        popupWin.document.write(buildQrPopupHtml(code, joinUrl, libName, svgStr));
        popupWin.document.close();
        popupWin.focus();
        return;
      } catch (e) {}
    }
    showQrFallbackModal(code, joinUrl, libName);
  }

  function openQrPopupShell() {
    try {
      const w = window.open('', 'BingoStudioJoinQR', 'width=500,height=640');
      if (w && !w.closed) {
        w.document.open();
        w.document.write('<!DOCTYPE html><html><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1020;color:#f8fafc;font-family:system-ui,sans-serif;"><h2>Generating Game Code &amp; QR…</h2></body></html>');
        w.document.close();
        return w;
      }
    } catch (e) {}
    return null;
  }

  async function publishGameCode(opts) {
    const o = Object.assign({ forceNewCode: false, openQrPopup: true }, opts || {});
    const lib = getActiveLib();
    if (!lib) return toast('Select or create a library first.', 'err');
    const items = lib.items || [];
    const sessionFree = getEffectiveSessionFreeSpace(lib);
    const needed = sessionFree ? 24 : 25;
    if (items.length < needed) {
      return toast('Library needs at least ' + needed + ' items before publishing a Game Code.', 'err');
    }
    const val = Core.validateColumnCounts(items, sessionFree);
    if (!val.valid) {
      return toast('Each column needs at least 5 items (4 in middle with FREE space) before publishing.', 'err');
    }

    const prevSession = (state.activeSession && Number(state.activeSession.libraryId) === Number(lib.id))
      ? state.activeSession
      : null;
    const isNewSession = Boolean(o.forceNewCode) || !prevSession;

    if (o.forceNewCode && prevSession) {
      const ok = window.confirm(
        'Generate a brand-new Game Code?\n\n' +
        'This will END session ' + prevSession.code + ', invalidate all phone cards issued under ' + prevSession.code + ', and start a fresh round with 0 draws.'
      );
      if (!ok) return;
    }

    // Open QR popup synchronously inside the click gesture so browsers allow it
    const popupWin = o.openQrPopup ? openQrPopupShell() : null;
    const pricing = readPricingInputs(true);

    $('btnPublishGameCode').disabled = true;
    try {
      const res = await Api.request('/sessions/publish', {
        method: 'POST',
        body: {
          libraryId: lib.id,
          code: (!o.forceNewCode && prevSession) ? prevSession.code : null,
          oldCode: (o.forceNewCode && prevSession) ? prevSession.code : null,
          forceNewCode: Boolean(o.forceNewCode),
          hasFreeSpace: sessionFree,
          cardPriceCents: pricing.cardPriceCents,
          maxCardsPerPlayer: pricing.maxCardsPerPlayer,
          drawnKeys: isNewSession ? [] : state.drawnKeys,
          started: !isNewSession && state.drawnKeys.length > 0
        }
      });

      const sess = res.session;
      if (isNewSession) {
        stopAutoDrawTimer({ clearPause: true, resetRemaining: true });
        state.drawnKeys = [];
        state.overlayState = null;
        state.roundSummary = null;
        state.isPaused = false;
        state.pauseOverlayVisible = false;
        clearVerification();
      }
      state.activeSession = sess;
      state.stateVersion = typeof sess.stateVersion === 'number' ? sess.stateVersion : 1;
      state.callerState = sess.callerState || state.callerState;
      state.sessionSeedCounts = sess.seedCounts || { paper: 0, mobile: 0, total: 0 };
      // Replace or prepend in hostSessions list
      state.hostSessions = state.hostSessions.filter((x) => {
        if (prevSession && o.forceNewCode && x.code === prevSession.code) return false;
        return x.code !== sess.code;
      });
      state.hostSessions.unshift(sess);
      saveLocalStudioState();
      renderCallerTab();
      broadcastDisplayState();
      refreshActiveSessionLedger();
      refreshActiveSessionPlayers();

      if (o.openQrPopup) {
        renderQrIntoPopupOrModal(popupWin, sess.code, lib.name);
      }
      toast((o.forceNewCode ? 'New Game Code ready: ' : 'Published Game Code: ') + sess.code, 'ok');
    } catch (err) {
      if (popupWin && !popupWin.closed) {
        try { popupWin.close(); } catch (e) {}
      }
      toast('Could not publish Game Code: ' + err.message, 'err');
    } finally {
      $('btnPublishGameCode').disabled = false;
    }
  }

  async function endSessionByCode(code, skipConfirm) {
    if (!code) return;
    if (!skipConfirm && !window.confirm('End this game session (Room Code ' + code + ')? All joined players will be disconnected and the room code will close.')) {
      return;
    }
    try {
      await Api.request('/sessions/end', { method: 'POST', body: { code: code } });
      state.hostSessions = state.hostSessions.filter((s) => s.code !== code);
      const wasCurrent = Boolean(state.activeSession && state.activeSession.code === code);
      const endedRoundNumber = (state.roundSummary && state.roundSummary.roundNumber) || (state.activeSession && state.activeSession.roundNumber) || 1;
      const endedWinners = (state.roundSummary && Array.isArray(state.roundSummary.winners) && state.roundSummary.winners.length > 0)
        ? state.roundSummary.winners.slice()
        : (Array.isArray(state.roundWinners) ? state.roundWinners.slice() : []);
      const castConnected = Boolean(Cast && Cast.isConnected());
      if (wasCurrent) {
        sync.send('ROUND_SUMMARY', { roundNumber: endedRoundNumber, winners: endedWinners, sessionEnded: true, code: code });
        if (castConnected) {
          Cast.sendMessage('ROUND_SUMMARY', { roundNumber: endedRoundNumber, winners: endedWinners, sessionEnded: true });
        }
        stopAutoDrawTimer({ clearPause: true, resetRemaining: true });
        state.activeSession = null;
        state.stateVersion = 0;
        state.callerState = null;
        state.drawnKeys = [];
        state.overlayState = null;
        state.roundSummary = null;
        state.roundWinners = [];
        state.isPaused = false;
        state.pauseOverlayVisible = false;
        clearVerification();
        state.sessionIssuedSeeds = {};
        state.sessionSeedCounts = { paper: 0, mobile: 0, total: 0 };
        state.lobbyPlayers = [];
        state.lastLobbyPlayersSig = '';
      }
      renderCallerTab();
      renderPhoneCardsPanel();
      renderSessionBanners();
      syncTimedDrawsUi();
      broadcastDisplayState();
      toast('Ended Game Code ' + code + '.', 'ok');
    } catch (err) {
      toast('Could not end session: ' + err.message, 'err');
    }
  }

  function schedulePricingRepublish() {
    updatePricingSummaryHint();
    if (!state.activeSession) return;
    clearTimeout(state.pricingRepublishTimer);
    state.pricingRepublishTimer = setTimeout(() => {
      publishGameCode({ forceNewCode: false, openQrPopup: false });
    }, 500);
  }

  // Gentle 12s ledger poll while on Live Caller with an active Game Code
  setInterval(() => {
    if (state.user && state.activeTab === 'caller' && state.activeSession) {
      refreshActiveSessionLedger();
    }
  }, 12000);

  // Live 2.5s player roster poll while an active Game Code exists for the current library
  setInterval(() => {
    if (state.user && state.activeSession) {
      refreshActiveSessionPlayers();
    }
  }, 2500);

  async function handleDrawNext(opts) {
    const o = opts || {};
    if (!isAttachedToActiveLibrary()) {
      if (!o.fromTimer) toast('Start a new round or join an active session before drawing.', 'warn');
      return;
    }
    if (state.drawInFlight) return;
    if (!o.fromTimer && state.isPaused) return;
    if (o.fromTimer && (state.isPaused || state.overlayState || !state.timedDrawsEnabled)) return;

    const code = state.activeSession.code;
    state.drawInFlight = true;
    syncTimedDrawsUi();
    try {
      const body = o.fromTimer
        ? { reason: 'auto_draw' }
        : { expectedVersion: state.stateVersion || 1, reason: 'manual' };
      const res = await Api.request('/sessions/' + encodeURIComponent(code) + '/draw', {
        method: 'POST',
        body: body
      });
      if (res && typeof res.serverNowMs === 'number') {
        state.clockOffsetMs = res.serverNowMs - Date.now();
      }
      if (res && res.sessionState) {
        await applyAuthoritativeSessionState(res.sessionState);
      }
      if (res && res.noop) {
        if (o.fromTimer) {
          state.autoDrawCooldownUntilMs = Date.now() + 1000;
        }
        if (res.reason === 'deck_empty' && !o.fromTimer) {
          toast('All items have been drawn!', 'ok');
        }
      }
    } catch (err) {
      if (err && err.status === 409 && err.data && err.data.sessionState) {
        await applyAuthoritativeSessionState(err.data.sessionState);
        toast('Synced latest draw from another controller.', 'info');
      } else {
        if (o.fromTimer) state.autoDrawCooldownUntilMs = Date.now() + 1000;
        toast('Could not draw: ' + (err && err.message ? err.message : err), 'err');
      }
    } finally {
      state.drawInFlight = false;
      syncTimedDrawsUi();
    }
  }

  async function handleResetGame(skipConfirm, opts) {
    const o = Object.assign({ keepCards: false }, opts || {});
    if (!isAttachedToActiveLibrary()) {
      if (!skipConfirm) toast('Start a game session or join an active session first.', 'warn');
      return;
    }
    if (skipConfirm && state.isPaused) return;
    if (!skipConfirm && state.drawnKeys.length > 0) {
      const msg = o.keepCards
        ? 'Reset the board and clear phone daubs? Players keep their exact same cards.'
        : 'Start a new round and clear all drawn items? Players will receive fresh cards.';
      if (!window.confirm(msg)) return;
    }
    stopAutoDrawTimer({ clearPause: true, resetRemaining: true });
    clearAutoDismissOverlayTimer();
    resolvingClaimIds.clear();
    const activeSess = state.activeSession;

    try {
      const body = o.keepCards ? { keepCards: true } : {};
      const res = await Api.request('/sessions/' + encodeURIComponent(activeSess.code) + '/new-round', {
        method: 'POST',
        body: body
      });
      state.roundSummary = null;
      state.roundWinners = [];
      if (res && res.session) {
        state.activeSession = Object.assign({}, state.activeSession, res.session);
        const idx = state.hostSessions.findIndex((s) => s.code === activeSess.code);
        if (idx >= 0) {
          state.hostSessions[idx] = Object.assign({}, state.hostSessions[idx], res.session);
        }
      }
      if (res && res.sessionState) {
        await applyAuthoritativeSessionState(res.sessionState);
      } else {
        state.drawnKeys = [];
        state.overlayState = null;
        renderCallerTab();
        broadcastDisplayState();
      }
      clearVerification();
      const roundNum = state.activeSession && state.activeSession.roundNumber ? state.activeSession.roundNumber : null;
      if (o.keepCards) {
        toast('Board reset — players kept their cards and daubs were cleared.', 'ok');
      } else {
        toast(roundNum ? ('Started Round ' + roundNum + ' — fresh player cards dealt.') : 'Started a fresh round.', 'ok');
      }
    } catch (err) {
      toast('Could not start new round on server: ' + (err.message || err), 'err');
    }
  }

  function clearVerification() {
    state.activeVerifiedSeed = null;
    $('verifySeedInput').value = '';
    $('verifyVerdict').style.display = 'none';
    $('verifyGridWrap').style.display = 'none';
    if (state.overlayState) {
      dismissOverlayAndResumeTimer();
    }
  }

  function runCardVerification(rawSeed, silent, opts) {
    const o = Object.assign({ triggerOverlay: true }, opts || {});
    const lib = getActiveLib();
    const items = lib ? (lib.items || []) : [];
    const seed = Core.parseSeedInput(rawSeed);
    if (!seed) {
      if (!silent) toast('Enter a valid Card # (numbers only).', 'err');
      return { ok: false, error: 'Invalid seed.' };
    }
    state.activeVerifiedSeed = seed;

    const paperSetAll = new Set((lib && lib.paperSeeds) || []);
    const paperMeta = (lib && lib.paperSeedMeta) || {};
    const bundleSel = getActivePaperBundleSelection(lib);
    const paperSet = new Set();
    paperSetAll.forEach((s) => {
      const meta = paperMeta[String(s)];
      const bLbl = meta && typeof meta.batchLabel === 'string' ? meta.batchLabel : '';
      if (bundleSel.bundles.length === 0 || bundleSel.selectedSet.has(bLbl)) {
        paperSet.add(s);
      }
    });
    const sessionSeedsMap = state.sessionIssuedSeeds || {};
    const regSeeds = new Set(paperSet);
    Object.keys(sessionSeedsMap).forEach((k) => {
      const n = parseInt(k, 10);
      if (n > 0) regSeeds.add(n);
    });
    const isPhoneSeed = Boolean(sessionSeedsMap[String(seed)] && sessionSeedsMap[String(seed)].source === 'mobile');
    if (!isPhoneSeed && bundleSel.needsSelection && paperSetAll.has(seed)) {
      const verdictEl = $('verifyVerdict');
      verdictEl.style.display = 'block';
      verdictEl.className = 'verify-verdict nobingo';
      $('verdictTitle').textContent = '⚠️ Select Paper Bundle(s) First';
      $('verdictDetail').textContent = 'This library has multiple paper bundles. Check which bundle(s) are in play before verifying paper Card #' + seed + '.';
      renderVerifyBundlePicker(lib);
      if (!silent) toast('Select the paper bundle(s) in play before verifying.', 'warn');
      return { ok: false, error: 'Paper bundle selection required.' };
    }
    const isWrongBundle = !isPhoneSeed && bundleSel.bundles.length > 0 && paperSetAll.has(seed) && !paperSet.has(seed);
    const hasLedger = regSeeds.size > 0 || paperSetAll.size > 0;
    const isRegistered = !isWrongBundle && (!hasLedger || regSeeds.has(seed));
    const seedSource = sessionSeedsMap[String(seed)]
      ? (sessionSeedsMap[String(seed)].source === 'mobile' ? 'Phone Card' : 'Paper Card')
      : (paperSet.has(seed) ? 'Paper Card' : null);

    const seedMetaEntry = paperMeta[String(seed)];
    const verifyFreeSpace = (seedSource === 'Paper Card' && seedMetaEntry && typeof seedMetaEntry.hasFreeSpace === 'boolean')
      ? seedMetaEntry.hasFreeSpace
      : getEffectiveSessionFreeSpace(lib);
    const check = Core.verifyCardBingo(items, seed, new Set(state.drawnKeys), {
      freeSpace: verifyFreeSpace,
      freeText: (lib.template && lib.template.freeText) || 'FREE'
    });
    const card = check.card;
    const validWin = check.hasBingo && isRegistered;

    const verdict = $('verifyVerdict');
    verdict.style.display = 'block';
    verdict.className = 'verify-verdict ' + (validWin ? 'bingo' : 'nobingo');
    const srcTag = seedSource ? (' (' + seedSource + ')') : '';
    if (!isRegistered) {
      if (isWrongBundle) {
        const bLbl = (seedMetaEntry && seedMetaEntry.batchLabel) ? seedMetaEntry.batchLabel : '(Unlabeled Batch)';
        $('verdictTitle').textContent = '⚠️ Wrong Bundle — Card #' + seed;
        $('verdictDetail').textContent = 'Card #' + seed + ' belongs to bundle "' + bLbl + '", which is not selected for this game.';
      } else {
        $('verdictTitle').textContent = '⚠️ Unregistered Card #' + seed;
        $('verdictDetail').textContent = 'Card #' + seed + " wasn't found in this game's printed or phone cards.";
      }
    } else if (check.hasBingo) {
      $('verdictTitle').textContent = '🎉 BINGO! Card #' + seed + srcTag;
      $('verdictDetail').textContent = 'Winning line(s): ' + (check.winningLines.length > 1 ? 'Multiple' : check.winningLines.map((l) => l.name).join(', '));
    } else {
      $('verdictTitle').textContent = '❌ No Bingo — Card #' + seed + srcTag;
      $('verdictDetail').textContent = check.matchedCount + ' of 25 spaces matched so far.';
    }

    // Reconstructed 5x5 grid
    const colLabels = getResolvedColLabels(lib);
    const colColors = getResolvedColColors(lib);
    const hdrs = $('verifyColHeaders');
    hdrs.innerHTML = '';
    for (let c = 0; c < 5; c++) {
      const h = document.createElement('div');
      h.className = 'verify-col-head';
      h.style.background = colColors[c];
      h.style.color = Core.getContrastTextColor(colColors[c]);
      h.textContent = colLabels[c];
      hdrs.appendChild(h);
    }
    const grid = $('verifyGrid');
    grid.innerHTML = '';
    const winSet = new Set();
    check.winningLines.forEach((l) => l.indices.forEach((i) => winSet.add(i)));
    const drawnSet = new Set(state.drawnKeys);
    card.cells.forEach((cell, idx) => {
      const d = document.createElement('div');
      const isDrawn = cell.isFree || drawnSet.has(cell.key);
      d.className = 'verify-cell' + (winSet.has(idx) ? ' winning' : (isDrawn ? ' drawn' : ''));
      d.textContent = cell.isFree ? 'FREE' : cell.label;
      grid.appendChild(d);
    });
    $('verifyGridWrap').style.display = 'block';

    if (o.triggerOverlay) {
      clearAutoDismissOverlayTimer();
      const manualOverlay = {
        type: validWin ? 'bingo' : 'no-bingo',
        status: validWin ? 'bingo' : 'no-bingo',
        seed: seed,
        hasFreeSpace: verifyFreeSpace,
        linesText: validWin ? (check.winningLines.length > 1 ? 'Multiple' : check.winningLines.map((l) => l.name).join(', ')) : '',
        detailText: !isRegistered ? ('Card #' + seed + ' is not registered') : ('Card #' + seed),
        ts: Date.now()
      };
      if (isAttachedToActiveLibrary()) {
        postCallerState({ action: 'set_overlay', overlayState: manualOverlay });
      } else {
        state.overlayState = manualOverlay;
        $('btnDismissOverlay').style.display = 'inline-flex';
        syncTimedDrawsUi();
        broadcastDisplayState();
      }
    }
    return { ok: true, hasBingo: validWin, seed: seed };
  }

  // ==================== SHARED CATALOG MODAL ====================
  async function openCatalogModal() {
    $('catalogModal').style.display = 'flex';
    $('catalogModalDesc').textContent = isOwnerUser()
      ? 'Import any Published or Unpublished (Admin Only) catalog pack into your own playable & printable library. Non-admin users only see published packs.'
      : 'Import any curated pack into your own playable & printable library. You can toggle the FREE center space and customize card design after importing.';
    const grid = $('catalogPacksGrid');
    grid.innerHTML = '<div class="card-desc">Loading Shared Catalog…</div>';
    try {
      const res = await Api.request('/catalog');
      state.catalogPacks = res.packs || [];
      if (state.catalogPacks.length === 0) {
        grid.innerHTML = '<div class="card-desc">No shared catalog packs published yet.' +
          (isOwnerUser() ? ' Open the 📚 Catalogs tab to create packs or seed starter packs!' : '') + '</div>';
        return;
      }
      grid.innerHTML = '';
      state.catalogPacks.forEach((p) => {
        const card = document.createElement('div');
        card.className = 'catalog-card';
        const cols = (p.defaultColumns && p.defaultColumns.labels) || Core.DEFAULT_COLUMN_CODES;
        const colors = (p.defaultColumns && p.defaultColumns.colors) || Core.DEFAULT_COLUMN_COLORS;
        const pills = colors.map((c, i) => '<span class="col-badge" style="background:' + c + '; color:' + Core.getContrastTextColor(c) + ';">' + esc(cols[i] || Core.DEFAULT_COLUMN_CODES[i]) + '</span>').join(' ');
        const tier = p.accessTier || (p.isPublished ? 'published' : 'draft');
        const tiersOn = proTiersEnabled();
        const isLockedPro = tiersOn && tier === 'pro' && p.canImport === false;
        let tierBadge = '';
        if (tier === 'draft' || !p.isPublished) {
          tierBadge = ' <span class="catalog-badge-draft">Unpublished (Admin)</span>';
        } else if (tiersOn && tier === 'pro') {
          tierBadge = isLockedPro
            ? ' <span class="catalog-badge-pro">🔒 Pro</span>'
            : ' <span class="catalog-badge-pro-unlocked">🔓 Pro</span>';
        }
        card.innerHTML =
          '<div>' +
            '<div style="display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap;">' +
              '<strong style="font-size:15px;">' + esc(p.name) + '</strong>' + tierBadge +
            '</div>' +
            '<div class="card-desc" style="margin-top:4px;">' + esc(p.description || '') + '</div>' +
            '<div style="display:flex; gap:4px; flex-wrap:wrap; margin-top:8px;">' + pills + '</div>' +
          '</div>' +
          '<div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:6px;">' +
            '<span class="card-desc" style="margin:0;">' + p.itemCount + ' items</span>' +
            '<button class="btn btn-sm ' + (isLockedPro ? '' : 'btn-primary ') + 'btn-open-import" type="button"' + (isLockedPro ? ' disabled title="Upgrade to Pro to import this pack"' : '') + '>' + (isLockedPro ? '🔒 Pro Only' : 'Import…') + '</button>' +
          '</div>';
        if (!isLockedPro) {
          card.querySelector('.btn-open-import').addEventListener('click', () => openImportPackModal(p));
        }
        grid.appendChild(card);
      });
    } catch (err) {
      grid.innerHTML = '<div class="alert-error">' + esc(err.message) + '</div>';
    }
  }

  async function openImportPackModal(packSummary) {
    $('importPackId').value = String(packSummary.id);
    const isDraft = packSummary.isPublished === false;
    $('importPackTitle').textContent = 'Import "' + packSummary.name + '"' + (isDraft ? ' (Unpublished)' : '');
    $('importPackName').value = packSummary.name;
    const thSel = $('importPackTheme');
    thSel.innerHTML = '';
    Themes.getThemes().forEach((th) => {
      const o = document.createElement('option');
      o.value = th.id;
      o.textContent = th.name;
      thSel.appendChild(o);
    });
    $('importPackPreview').textContent = 'Loading item preview…';
    $('importPackModal').style.display = 'flex';
    try {
      const res = await Api.request('/catalog/' + packSummary.id);
      const items = (res.pack && res.pack.items) || [];
      $('importPackPreview').textContent = items.slice(0, 20).map((it) => '#' + it.number + ' ' + it.label).join(' · ') + (items.length > 20 ? (' … (+' + (items.length - 20) + ' more)') : '');
    } catch (e) {
      $('importPackPreview').textContent = packSummary.itemCount + ' items ready to import.';
    }
  }

  // ==================== TAB 5: OWNER-ONLY CATALOG BUILDER ====================
  function getCatalogColLabels(pack) {
    return Core.resolveColumnShortCodes(pack && pack.defaultColumns ? pack.defaultColumns.labels : null);
  }

  function getCatalogColColors(pack) {
    return Core.resolveColumnColors(pack && pack.defaultColumns ? pack.defaultColumns.colors : null);
  }

  function updateCatalogSummaryInList(pack) {
    if (!pack) return;
    const summary = {
      id: pack.id,
      slug: pack.slug,
      name: pack.name,
      description: pack.description || '',
      defaultColumns: pack.defaultColumns,
      isPublished: Boolean(pack.isPublished),
      itemCount: (pack.items || []).length,
      importCount: Number(pack.importCount) || 0,
      updatedAt: pack.updatedAt || ''
    };
    const idx = state.catalogPacks.findIndex((p) => Number(p.id) === Number(pack.id));
    if (idx !== -1) state.catalogPacks[idx] = summary;
    else state.catalogPacks.unshift(summary);
    if ($('tabCatalogCount')) $('tabCatalogCount').textContent = String(state.catalogPacks.length);
  }

  async function loadCatalogPacksList(autoSelect) {
    if (!isOwnerUser() || !$('catalogSelect')) return;
    try {
      const res = await Api.request('/catalog');
      state.catalogPacks = Array.isArray(res.packs) ? res.packs : [];
      if ($('tabCatalogCount')) $('tabCatalogCount').textContent = String(state.catalogPacks.length);
      if (state.catalogPacks.length === 0) {
        state.activeCatalogPackId = null;
        state.activeCatalogPack = null;
        renderCatalogBuilderTab();
        return;
      }
      const exists = state.activeCatalogPackId && state.catalogPacks.some((p) => Number(p.id) === Number(state.activeCatalogPackId));
      if (!exists && autoSelect) {
        await loadActiveCatalogPack(state.catalogPacks[0].id);
      } else if (exists && (!state.activeCatalogPack || Number(state.activeCatalogPack.id) !== Number(state.activeCatalogPackId))) {
        await loadActiveCatalogPack(state.activeCatalogPackId);
      } else {
        renderCatalogBuilderTab();
      }
    } catch (err) {
      toast('Could not load catalog packs: ' + err.message, 'err');
    }
  }

  async function loadActiveCatalogPack(packId) {
    if (!isOwnerUser() || !packId) {
      state.activeCatalogPackId = null;
      state.activeCatalogPack = null;
      renderCatalogBuilderTab();
      return;
    }
    try {
      const res = await Api.request('/catalog/' + packId);
      if (res.pack) {
        if (!res.pack.defaultColumns) {
          res.pack.defaultColumns = {
            labels: ['', '', '', '', ''],
            fullNames: ['', '', '', '', ''],
            colors: Core.DEFAULT_COLUMN_COLORS.slice()
          };
        }
        state.activeCatalogPackId = res.pack.id;
        state.activeCatalogPack = res.pack;
        updateCatalogSummaryInList(res.pack);
      }
      renderCatalogBuilderTab();
    } catch (err) {
      toast('Could not open catalog pack: ' + err.message, 'err');
    }
  }

  async function saveCatalogPackNow(pack) {
    if (!pack || !isOwnerUser()) return;
    clearTimeout(state.catalogSaveTimer);
    state.catalogSaveTimer = null;
    $('catalogSaveIndicator').textContent = 'Saving…';
    try {
      const res = await Api.request('/catalog/save', {
        method: 'POST',
        body: {
          id: pack.id,
          name: (pack.name || '').trim() || 'Untitled Pack',
          description: pack.description || '',
          isPublished: Boolean(pack.isPublished),
          defaultColumns: pack.defaultColumns,
          items: pack.items || []
        }
      });
      if (res.pack && state.activeCatalogPack && Number(state.activeCatalogPack.id) === Number(pack.id)) {
        // Preserve in-memory _csvImageHint across saves so subsequent batch uploads can strictly match exact CSV filenames
        const hintByKey = new Map();
        (pack.items || []).forEach((it) => {
          if (it._csvImageHint) hintByKey.set(Core.getItemKey(it), it._csvImageHint);
        });
        (res.pack.items || []).forEach((it) => {
          const h = hintByKey.get(Core.getItemKey(it));
          if (h) it._csvImageHint = h;
        });
        state.activeCatalogPack = res.pack;
        updateCatalogSummaryInList(res.pack);
      }
      $('catalogSaveIndicator').textContent = 'Saved';
      renderCatalogSelectDropdown();
      updateCatalogStatusBanner();
    } catch (err) {
      $('catalogSaveIndicator').textContent = 'Save failed';
      toast('Could not save catalog pack: ' + err.message, 'err');
    }
  }

  function scheduleCatalogSave() {
    const pack = state.activeCatalogPack;
    if (!pack || !isOwnerUser()) return;
    $('catalogSaveIndicator').textContent = 'Saving…';
    clearTimeout(state.catalogSaveTimer);
    state.catalogSaveTimer = setTimeout(() => {
      state.catalogSaveTimer = null;
      saveCatalogPackNow(pack);
    }, 350);
  }

  async function flushPendingCatalogSave() {
    if (state.catalogSaveTimer && state.activeCatalogPack) {
      await saveCatalogPackNow(state.activeCatalogPack);
    }
  }

  function renderCatalogSelectDropdown() {
    const sel = $('catalogSelect');
    if (!sel) return;
    sel.innerHTML = '';
    state.catalogPacks.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = String(p.id);
      opt.textContent = (p.isPublished ? '🌐 ' : '📝 [Draft] ') + p.name + ' (' + p.itemCount + ')';
      if (Number(p.id) === Number(state.activeCatalogPackId)) opt.selected = true;
      sel.appendChild(opt);
    });
    if ($('tabCatalogCount')) $('tabCatalogCount').textContent = String(state.catalogPacks.length);
  }

  function updateCatalogStatusBanner() {
    const pack = state.activeCatalogPack;
    const banner = $('catalogStatusBanner');
    const txt = $('catalogStatusText');
    if (!pack) {
      banner.className = 'status-banner info';
      txt.textContent = 'Create a curated catalog pack here, then import it into Libraries to choose FREE space, card themes, and print PDFs.';
      return;
    }
    const items = pack.items || [];
    const val = Core.validateColumnCounts(items, true);
    const withImgs = items.filter((it) => Boolean(it.imageRef)).length;
    const imports = Number(pack.importCount) || 0;
    const importStr = imports + ' user import' + (imports === 1 ? '' : 's');

    banner.className = 'status-banner';
    if (items.length < 24) {
      banner.classList.add('info');
      txt.textContent = 'Unpublished Draft (Admin Only) — add ' + (24 - items.length) + ' more item(s) to publish for all users. Admins can still import drafts to their own Libraries anytime. (' + withImgs + ' with images · ' + importStr + ')';
    } else if (!val.valid) {
      banner.classList.add('warn');
      txt.textContent = 'Column balance warning — ensure at least 5 items per column (4 in middle column) so imported libraries play cleanly. (' + items.length + ' items · ' + importStr + ')';
    } else if (pack.isPublished) {
      banner.classList.add('ok');
      txt.textContent = 'Published in Shared Catalog! ' + items.length + ' items (' + (withImgs === 0 ? 'text-only gradients' : (withImgs + ' with curated/HTTPS images')) + ') · ' + importStr + '. Users pick FREE space & card theme on import.';
    } else {
      banner.classList.add('warn');
      txt.textContent = 'Unpublished (Admin Only) — ' + items.length + ' items ready (' + (withImgs === 0 ? 'text-only gradients' : (withImgs + ' with images')) + '). Admins can import this pack to their own Libraries now, or check "Published" to share with all users.';
    }
  }

  function renderCatalogBuilderTab() {
    if (!isOwnerUser()) return;
    renderCatalogSelectDropdown();

    const pack = state.activeCatalogPack;
    const hasPack = Boolean(pack);
    $('noCatalogPacksEmptyState').style.display = hasPack ? 'none' : 'block';
    $('catalogMetaRow').style.display = hasPack ? 'grid' : 'none';
    $('catColumnsBarCard').style.display = hasPack ? 'block' : 'none';
    $('catalogEditorWrap').style.display = hasPack ? 'grid' : 'none';
    $('btnImportActivePack').disabled = !hasPack;
    $('btnDeleteCatalogPack').disabled = !hasPack;

    updateCatalogStatusBanner();
    if (!pack) return;

    if (document.activeElement !== $('catPackName')) $('catPackName').value = pack.name || '';
    if (document.activeElement !== $('catPackDesc')) $('catPackDesc').value = pack.description || '';
    $('catPackPublished').checked = Boolean(pack.isPublished);
    $('catPackSlugNote').textContent = 'Media folder: assets/curated/' + (pack.slug || 'curated') + '/ · Blueprint only (no paper seeds or card theme until imported).';

    const items = pack.items || [];
    const part = Core.partitionLibraryIntoColumns(items);
    const colLabels = getCatalogColLabels(pack);
    const colColors = getCatalogColColors(pack);

    // Populate Add Catalog Item column dropdown labels
    const addCol = $('catAddCol');
    for (let i = 1; i <= 5; i++) {
      addCol.options[i].textContent = 'Col ' + i + ' (' + colLabels[i - 1] + ')';
    }

    // Render 5-column summary pills (using inline colors so active Library CSS vars stay untouched!)
    const qBar = $('catQuintileBar');
    qBar.innerHTML = '';
    part.columnRanges.forEach((r, idx) => {
      const minReq = r.col === 3 ? 4 : 5;
      const pill = document.createElement('div');
      pill.className = 'quintile-pill' + (r.count < minReq ? ' is-short' : '');

      const rawLbl = (pack.defaultColumns && pack.defaultColumns.labels && pack.defaultColumns.labels[idx]) || '';
      const rawFull = (pack.defaultColumns && pack.defaultColumns.fullNames && pack.defaultColumns.fullNames[idx]) || '';
      const badgeBg = colColors[idx];
      const badgeFg = Core.getContrastTextColor(badgeBg);

      pill.innerHTML =
        '<div class="quintile-head">' +
          '<span class="col-badge" style="background:' + esc(badgeBg) + '; color:' + esc(badgeFg) + ';">' + esc(colLabels[idx]) + '</span>' +
          '<div style="display:flex; align-items:center; gap:6px;">' +
            '<span style="font-size:11px; color:var(--muted);">' + r.count + ' items</span>' +
            '<input class="quintile-color" type="color" value="' + esc(badgeBg) + '" title="Column ' + r.col + ' color" />' +
          '</div>' +
        '</div>' +
        '<input class="input col-short-in" type="text" maxlength="20" placeholder="' + Core.DEFAULT_COLUMN_CODES[idx] + '" value="' + esc(rawLbl) + '" title="Short code on cards" />' +
        '<input class="input col-full-in" type="text" maxlength="32" placeholder="Optional full name" value="' + esc(rawFull) + '" title="Full name shown when drawn" />';

      pill.querySelector('.quintile-color').disabled = isReadOnly;
      pill.querySelector('.col-short-in').disabled = isReadOnly;
      pill.querySelector('.col-full-in').disabled = isReadOnly;
      pill.querySelector('.quintile-color').addEventListener('input', (e) => {
        pack.defaultColumns.colors[idx] = e.target.value;
        const b = pill.querySelector('.col-badge');
        b.style.background = e.target.value;
        b.style.color = Core.getContrastTextColor(e.target.value);
        scheduleCatalogSave();
      });
      pill.querySelector('.col-short-in').addEventListener('input', (e) => {
        pack.defaultColumns.labels[idx] = e.target.value;
        pill.querySelector('.col-badge').textContent = e.target.value.trim() || Core.DEFAULT_COLUMN_CODES[idx];
        scheduleCatalogSave();
      });
      pill.querySelector('.col-full-in').addEventListener('input', (e) => {
        pack.defaultColumns.fullNames[idx] = e.target.value;
        scheduleCatalogSave();
      });

      qBar.appendChild(pill);
    });

    // Catalog Items Table
    $('catItemsCountLbl').textContent = String(items.length);
    const q = ($('catItemSearchInput').value || '').trim().toLowerCase();
    const filtered = items
      .map((it, origIdx) => ({ it, origIdx }))
      .filter((x) => !q || String(x.it.number).includes(q) || x.it.label.toLowerCase().includes(q));

    const tbody = $('catItemsTableBody');
    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">' + (items.length === 0 ? 'No catalog items yet. Add items on the left, import a CSV, or batch-upload curated images.' : 'No items match filter.') + '</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    const frag = document.createDocumentFragment();
    filtered.forEach(({ it, origIdx }) => {
      const tr = document.createElement('tr');
      const pinned = Core.getPinnedColumn(it);
      const assignedCol = part.columnByKey.get(Core.getItemKey(it)) || 1;

      const tdNum = document.createElement('td');
      const inNum = document.createElement('input');
      inNum.className = 'input';
      inNum.type = 'number';
      inNum.value = String(it.number);
      inNum.disabled = isReadOnly;
      inNum.addEventListener('change', () => {
        const nv = parseInt(inNum.value, 10);
        if (!Number.isFinite(nv)) { inNum.value = String(it.number); return; }
        it.number = nv;
        scheduleCatalogSave();
        renderCatalogBuilderTab();
      });
      tdNum.appendChild(inNum);

      const tdLbl = document.createElement('td');
      const inLbl = document.createElement('input');
      inLbl.className = 'input';
      inLbl.type = 'text';
      inLbl.maxLength = 200;
      inLbl.value = it.label;
      inLbl.disabled = isReadOnly;
      inLbl.addEventListener('change', () => {
        const nv = inLbl.value.trim();
        if (!nv) { inLbl.value = it.label; return; }
        it.label = nv;
        scheduleCatalogSave();
        renderCatalogBuilderTab();
      });
      tdLbl.appendChild(inLbl);

      const tdCol = document.createElement('td');
      const selCol = document.createElement('select');
      selCol.className = 'input';
      selCol.disabled = isReadOnly;
      const optAuto = document.createElement('option');
      optAuto.value = '';
      optAuto.textContent = 'Auto (' + colLabels[assignedCol - 1] + ')';
      selCol.appendChild(optAuto);
      for (let c = 1; c <= 5; c++) {
        const o = document.createElement('option');
        o.value = String(c);
        o.textContent = colLabels[c - 1];
        if (pinned === c) o.selected = true;
        selCol.appendChild(o);
      }
      selCol.addEventListener('change', () => {
        it.column = selCol.value ? parseInt(selCol.value, 10) : null;
        scheduleCatalogSave();
        renderCatalogBuilderTab();
      });
      tdCol.appendChild(selCol);

      const tdImg = document.createElement('td');
      const imgWrap = document.createElement('div');
      imgWrap.style.display = 'flex';
      imgWrap.style.alignItems = 'center';
      imgWrap.style.gap = '6px';
      if (it.imageRef) {
        const th = document.createElement('img');
        const resolvedUrl = resolveAssetUrl(it.imageRef);
        th.className = 'mini-thumb';
        th.src = resolvedUrl;
        th.title = 'Click to view full-size image';
        th.addEventListener('click', () => openImagePreviewModal(resolvedUrl, it.label || 'Image Preview'));
        th.onerror = () => { th.style.opacity = '0.25'; th.title = 'Image failed to load — will show a colored text card'; };
        imgWrap.appendChild(th);
      }
      const inUrl = document.createElement('input');
      inUrl.className = 'input';
      inUrl.type = 'text';
      inUrl.placeholder = 'Upload or https://…';
      inUrl.value = it.imageRef || '';
      inUrl.addEventListener('change', () => {
        const valUrl = inUrl.value.trim();
        if (valUrl && !isAllowedImageRef(valUrl)) {
          toast('Image URL must be a curated upload or start with https://', 'err');
          inUrl.value = it.imageRef || '';
          return;
        }
        it.imageRef = valUrl;
        scheduleCatalogSave();
        renderCatalogBuilderTab();
      });
      imgWrap.appendChild(inUrl);

      const btnRowUp = document.createElement('button');
      btnRowUp.type = 'button';
      btnRowUp.className = 'btn btn-sm btn-warn';
      btnRowUp.textContent = '📤';
      btnRowUp.title = 'Upload curated image for this catalog item';
      btnRowUp.addEventListener('click', () => {
        state.pendingCatRowUploadIdx = origIdx;
        $('catRowImgInput').click();
      });
      imgWrap.appendChild(btnRowUp);
      tdImg.appendChild(imgWrap);

      const tdAct = document.createElement('td');
      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn btn-sm btn-danger';
      btnDel.textContent = '×';
      btnDel.title = 'Remove catalog item';
      btnDel.addEventListener('click', () => {
        pack.items.splice(origIdx, 1);
        if (pack.isPublished && pack.items.length < 24) {
          pack.isPublished = false;
          toast('Switched pack to Draft because it now has fewer than 24 items.', 'err');
        }
        scheduleCatalogSave();
        renderCatalogBuilderTab();
      });
      tdAct.appendChild(btnDel);

      tr.append(tdNum, tdLbl, tdCol, tdImg, tdAct);
      frag.appendChild(tr);
    });
    tbody.appendChild(frag);
    if (mobileList && mobileFrag) {
      mobileList.innerHTML = '';
      mobileList.appendChild(mobileFrag);
    }
  }

  // ==================== TAB 4: SETTINGS ====================
  function syncDisplaySettingsUI() {
    const d = state.displayConfig;
    $('dispTheme').value = d.theme || 'dark';
    $('dispImageFit').value = d.imageFit || 'contain';
    const bfs = Math.max(0.5, Math.min(2.0, Number(d.boardFontScale) || 1.0));
    $('dispBoardFontScale').value = String(bfs);
    $('valDispBoardFontScale').textContent = Math.round(bfs * 100) + '%';
    $('dispShowNum').checked = Boolean(state.showNumber);
    $('dispIncludeCurrent').checked = state.includeCurrentInHistory !== false;
    syncLabelRevealControls();
    $('dispEnableBingoFlash').checked = d.enableBingoFlash !== false;
    if ($('dispShowVerifiedCard')) $('dispShowVerifiedCard').checked = Boolean(d.showVerifiedCardOnDisplay);
    if ($('chkCallerDisqualifyOnFalseBingo')) $('chkCallerDisqualifyOnFalseBingo').checked = Boolean(d.disqualifyOnFalseBingo);
    $('dispBingoMsg').value = d.bingoMessage || 'BINGO';
    $('dispFlashSpeed').value = String(d.bingoFlashSpeed || 0.65);
    $('dispBingoColor').value = d.bingoColor || '#fbbf24';
    $('dispNoBingoMsg').value = d.noBingoMessage || 'No Bingo';
    $('dispNoBingoColor').value = d.noBingoColor || '#f87171';
    const pCents = Number(d.cardPriceCents) || 0;
    const clampedPrice = (pCents > 0 && pCents < MIN_PAID_PRICE_CENTS) ? MIN_PAID_PRICE_CENTS : pCents;
    $('gameCardPrice').value = (clampedPrice / 100).toFixed(2);
    $('gameMaxCardsPerPlayer').value = String(Math.max(1, Math.min(20, Number(d.maxCardsPerPlayer) || 1)));
    updatePricingSummaryHint();
  }

  async function loadApiTokens() {
    const box = $('apiTokensList');
    try {
      const res = await Api.request('/auth/tokens');
      const list = res.tokens || [];
      if (list.length === 0) {
        box.innerHTML = '<div class="card-desc">No active Android API tokens. Sign in from the Android Caller app to register a device.</div>';
        return;
      }
      box.innerHTML = '';
      list.forEach((t) => {
        const row = document.createElement('div');
        row.className = 'toolbar';
        row.style.padding = '8px 10px';
        row.style.borderRadius = '9px';
        row.style.background = 'var(--bg)';
        row.style.border = '1px solid var(--border)';
        row.innerHTML =
          '<div><strong>' + esc(t.deviceName) + '</strong><div class="card-desc">Last used: ' + esc(t.lastUsedAt || 'Never') + '</div></div>' +
          '<button class="btn btn-sm btn-danger" type="button">Revoke</button>';
        row.querySelector('button').addEventListener('click', async () => {
          try {
            await Api.request('/auth/token-revoke', { method: 'POST', body: { tokenId: t.id } });
            toast('Revoked ' + t.deviceName, 'ok');
            loadApiTokens();
          } catch (err) {
            toast(err.message, 'err');
          }
        });
        box.appendChild(row);
      });
    } catch (e) {}
  }

  // ==================== AUTH & BOOT ====================
  async function enterStudio() {
    document.body.classList.remove('auth-locked');
    $('authGate').style.display = 'none';
    $('studioShell').style.display = 'block';
    $('userPill').textContent = state.user.username;
    const adminBtn = $('btnOpenAdminPortal');
    if (adminBtn) adminBtn.style.display = isAdminUser() ? 'inline-flex' : 'none';
    const setupBanner = $('studio2faSetupBanner');
    if (setupBanner) setupBanner.style.display = (state.user && state.user.requires2faSetup) ? 'flex' : 'none';
    if (window.BingoBranding && window.BingoBranding.ready) {
      window.BingoBranding.ready.then(renderCompanionAppLinks).catch(() => {});
    } else {
      renderCompanionAppLinks();
    }
    if (state.user.displaySettings) {
      const globalDs = Object.assign({}, state.user.displaySettings);
      delete globalDs.showNumberOnOverlay;
      delete globalDs.includeCurrentInHistory;
      state.displayConfig = Object.assign(state.displayConfig, globalDs);
    }
    syncPlanUi();
    syncDisplaySettingsUI();
    configureCastSender();

    const res = await Api.request('/libraries');
    state.libraries = res.libraries || [];

    // Restore last active library (or handoff ?lib= / deep-link ?libraryId=), local draws, and active tab across page refreshes
    const savedLocal = readLocalStudioState();
    const handoffLibExists = pendingHandoffLibId > 0 && state.libraries.some((l) => l.id === pendingHandoffLibId);
    const urlLibExists = initialUrlLibraryId > 0 && state.libraries.some((l) => l.id === initialUrlLibraryId);
    const savedLibExists = savedLocal.activeLibId && state.libraries.some((l) => l.id === Number(savedLocal.activeLibId));
    state.activeLibId = handoffLibExists
      ? pendingHandoffLibId
      : (urlLibExists
        ? initialUrlLibraryId
        : (savedLibExists
          ? Number(savedLocal.activeLibId)
          : (state.libraries.length > 0 ? state.libraries[0].id : null)));
    if (handoffLibExists) {
      pendingHandoffLibId = 0;
      saveLocalStudioState();
    }

    const initLib = getActiveLib();
    state.sessionHasFreeSpace = initLib ? Boolean(initLib.hasFreeSpace) : true;
    loadCallRevealFromLib(initLib);

    state.drawnKeys = [];
    state.overlayState = null;
    state.roundSummary = null;
    state.activeSession = null;
    state.sessionIssuedSeeds = {};
    state.sessionSeedCounts = { paper: 0, mobile: 0, total: 0 };

    renderLibraryTab();
    syncDesignerControls();
    renderCallerTab();
    refreshQuotaUsage();
    sync.send('PING', { ts: Date.now() });
    broadcastDisplayState();

    // Load Owner-only Catalog Builder packs list in background
    if (isOwnerUser()) {
      await loadCatalogPacksList(true);
    } else {
      state.catalogPacks = [];
      state.activeCatalogPackId = null;
      state.activeCatalogPack = null;
    }

    // Load active MySQL game sessions and auto-resume if this library has a live session
    await refreshHostSessions(true);
    const allowedTabs = ['library', 'designer', 'caller', 'settings'];
    if (initialUrlTab === 'caller') {
      switchTab('caller', { skipAppHandoff: true });
    } else if (savedLocal.activeTab && allowedTabs.includes(savedLocal.activeTab)) {
      switchTab(savedLocal.activeTab, { skipAppHandoff: true });
    } else {
      switchTab('library', { skipAppHandoff: true });
    }
  }

  async function boot() {
    try {
      // Seamless Android -> Web Studio handoff: redeem 60s single-use token BEFORE /auth/me
      const bootParams = new URLSearchParams(window.location.search || '');
      const handoffToken = (bootParams.get('handoff') || '').trim();
      const handoffLibParam = parseInt(bootParams.get('lib'), 10) || 0;
      if (handoffToken) {
        try {
          const cleanUrl = new URL(window.location.href);
          cleanUrl.searchParams.delete('handoff');
          cleanUrl.searchParams.delete('lib');
          window.history.replaceState({}, '', cleanUrl.toString());
        } catch (e) {}

        try {
          const redeemed = await Api.request('/auth/redeem-handoff', {
            method: 'POST',
            body: { token: handoffToken }
          });
          const resolvedLibId = parseInt(redeemed.libraryId, 10) || handoffLibParam;
          if (resolvedLibId > 0) {
            pendingHandoffLibId = resolvedLibId;
          }
          if (redeemed.requires2fa && redeemed.challengeToken) {
            state.pending2faChallengeToken = redeemed.challengeToken;
            document.body.classList.add('auth-locked');
            $('studioShell').style.display = 'none';
            $('authGate').style.display = 'flex';
            $('authModeTabs').style.display = 'none';
            $('loginForm').style.display = 'none';
            $('registerForm').style.display = 'none';
            $('studio2faVerifyForm').style.display = 'flex';
            $('studio2faCodeInput').value = '';
            setTimeout(() => $('studio2faCodeInput').focus(), 50);
            return;
          }
          Api.setCsrfToken(redeemed.csrfToken || null);
          state.user = redeemed.user || null;
          // Fetch cast/ad config cleanly without overriding the newly established session
          try {
            const me = await Api.request('/auth/me');
            if (me.csrfToken) Api.setCsrfToken(me.csrfToken);
            state.defaultCastAppId = me.defaultCastAppId || '';
            state.studioAdConfig = me.studioAdConfig || { adsenseClient: '', adsenseSlot: '' };
          } catch (e) {}
          if (state.user) {
            await enterStudio();
            return;
          }
        } catch (handoffErr) {
          toast('Sign-in link expired — please sign in.', 'warn');
        }
      }

      const me = await Api.request('/auth/me');
      Api.setCsrfToken(me.csrfToken || null);
      state.defaultCastAppId = me.defaultCastAppId || '';
      state.googleClientId = me.googleClientId || '';
      state.studioAdConfig = me.studioAdConfig || { adsenseClient: '', adsenseSlot: '' };
      if (me.authenticated && me.user) {
        state.user = me.user;
        await enterStudio();
      } else {
        sync.send('HOST_DISCONNECTED', { reason: 'auth_timeout' });
        document.body.classList.add('auth-locked');
        $('studioShell').style.display = 'none';
        $('authGate').style.display = 'flex';
        if (state.googleClientId) {
          initStudioGoogleSignIn(state.googleClientId);
        }
      }
    } catch (err) {
      $('authError').style.display = 'block';
      $('authError').textContent = err.message;
    }
  }

  // ==================== EVENT WIRING ====================
  function showAuthErr(msg) {
    $('authError').style.display = msg ? 'block' : 'none';
    $('authError').textContent = msg || '';
    if (msg && $('authSuccess')) $('authSuccess').style.display = 'none';
  }
  function showAuthSuccess(msg) {
    if (!$('authSuccess')) return;
    $('authSuccess').style.display = msg ? 'block' : 'none';
    $('authSuccess').textContent = msg || '';
    if (msg) $('authError').style.display = 'none';
  }

  let studioGsiInitialized = false;
  function initStudioGoogleSignIn(clientId) {
    const wrap = $('googleSignInWrap');
    const btn = $('googleSignInBtn');
    if (!wrap || !btn || !clientId) return;
    if (resetTokenParam) {
      wrap.style.display = 'none';
      return;
    }
    wrap.style.display = 'block';

    const renderBtn = () => {
      if (!window.google || !window.google.accounts || !window.google.accounts.id || studioGsiInitialized) return;
      studioGsiInitialized = true;
      try {
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: async (response) => {
            if (!response || !response.credential) return;
            showAuthErr('');
            try {
              const optIn = Boolean($('regMarketingOptIn') && $('regMarketingOptIn').checked);
              const res = await Api.request('/auth/google', {
                method: 'POST',
                body: { idToken: response.credential, marketingOptIn: optIn }
              });
              if (res.csrfToken) Api.setCsrfToken(res.csrfToken);
              if (res.requires2fa && res.challengeToken) {
                state.pending2faChallengeToken = res.challengeToken;
                $('authModeTabs').style.display = 'none';
                $('loginForm').style.display = 'none';
                $('registerForm').style.display = 'none';
                if (wrap) wrap.style.display = 'none';
                $('studio2faVerifyForm').style.display = 'flex';
                $('studio2faCodeInput').value = '';
                setTimeout(() => $('studio2faCodeInput').focus(), 50);
                return;
              }
              state.user = res.user;
              await enterStudio();
            } catch (err) {
              showAuthErr((err && err.message) || 'Google sign-in failed.');
            }
          },
          auto_select: false
        });
        window.google.accounts.id.renderButton(btn, {
          type: 'standard',
          theme: 'filled_black',
          size: 'large',
          shape: 'rectangular',
          text: 'continue_with',
          width: Math.min(340, Math.max(240, wrap.clientWidth || 320))
        });
      } catch (e) {
        studioGsiInitialized = false;
      }
    };

    if (window.google && window.google.accounts && window.google.accounts.id) {
      renderBtn();
      return;
    }
    const existingScript = document.querySelector('script[data-ubp-gsi="1"]');
    if (existingScript) {
      existingScript.addEventListener('load', renderBtn, { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.setAttribute('data-ubp-gsi', '1');
    script.addEventListener('load', renderBtn, { once: true });
    document.head.appendChild(script);
  }

  // Handle ?resetToken=... and ?verifyEmailToken=... on boot
  const resetTokenParam = (urlParams.get('resetToken') || '').trim();
  const verifyEmailTokenParam = (urlParams.get('verifyEmailToken') || '').trim();

  function cleanAuthQueryParams() {
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('resetToken');
      u.searchParams.delete('verifyEmailToken');
      window.history.replaceState({}, '', u.toString());
    } catch (e) {}
  }

  if (resetTokenParam && $('studioResetPwCard')) {
    $('authModeTabs').style.display = 'none';
    $('loginForm').style.display = 'none';
    $('registerForm').style.display = 'none';
    $('studio2faVerifyForm').style.display = 'none';
    $('studioResetPwCard').style.display = 'block';
  }

  if (verifyEmailTokenParam) {
    Api.request('/auth/verify-email', { method: 'POST', body: { token: verifyEmailTokenParam } })
      .then(() => {
        showAuthSuccess('Email address confirmed! You can now sign in.');
        cleanAuthQueryParams();
      })
      .catch((err) => {
        showAuthErr(err.message || 'Could not verify email address.');
      });
  }

  if ($('btnToggleResetPwNew')) {
    $('btnToggleResetPwNew').addEventListener('click', () => {
      const inp = $('resetPwNew');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  }
  if ($('btnToggleResetPwConfirm')) {
    $('btnToggleResetPwConfirm').addEventListener('click', () => {
      const inp = $('resetPwConfirm');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  }
  if ($('btnStudioResetPwCancel')) {
    $('btnStudioResetPwCancel').addEventListener('click', () => {
      $('studioResetPwCard').style.display = 'none';
      $('authModeTabs').style.display = 'flex';
      $('loginForm').style.display = 'flex';
      cleanAuthQueryParams();
      showAuthErr('');
    });
  }
  if ($('studioResetPwForm')) {
    $('studioResetPwForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthErr('');
      const pw1 = $('resetPwNew').value;
      const pw2 = $('resetPwConfirm').value;
      if (pw1.length < 8) return showAuthErr('New password must be at least 8 characters.');
      if (pw1 !== pw2) return showAuthErr('Passwords do not match.');
      $('btnStudioResetPwSubmit').disabled = true;
      try {
        await Api.request('/auth/reset-password', {
          method: 'POST',
          body: { token: resetTokenParam, newPassword: pw1 }
        });
        $('resetPwNew').value = '';
        $('resetPwConfirm').value = '';
        $('studioResetPwCard').style.display = 'none';
        $('authModeTabs').style.display = 'flex';
        $('loginForm').style.display = 'flex';
        cleanAuthQueryParams();
        showAuthSuccess('Password updated! Please sign in with your new password.');
        toast('Password reset successfully!', 'ok');
      } catch (err) {
        showAuthErr(err.message);
      } finally {
        $('btnStudioResetPwSubmit').disabled = false;
      }
    });
  }

  $('tabAuthLogin').addEventListener('click', () => {
    $('tabAuthLogin').classList.add('active');
    $('tabAuthRegister').classList.remove('active');
    $('loginForm').style.display = 'flex';
    $('registerForm').style.display = 'none';
    showAuthErr('');
  });
  $('tabAuthRegister').addEventListener('click', () => {
    $('tabAuthRegister').classList.add('active');
    $('tabAuthLogin').classList.remove('active');
    $('registerForm').style.display = 'flex';
    $('loginForm').style.display = 'none';
    showAuthErr('');
  });

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthErr('');
    $('btnLogin').disabled = true;
    try {
      const res = await Api.request('/auth/login', {
        method: 'POST',
        body: { login: $('loginId').value.trim(), password: $('loginPw').value }
      });
      $('loginPw').value = '';
      if (res.requires2fa && res.challengeToken) {
        state.pending2faChallengeToken = res.challengeToken;
        $('authModeTabs').style.display = 'none';
        $('loginForm').style.display = 'none';
        $('registerForm').style.display = 'none';
        if ($('googleSignInWrap')) $('googleSignInWrap').style.display = 'none';
        $('studio2faVerifyForm').style.display = 'flex';
        $('studio2faCodeInput').value = '';
        setTimeout(() => $('studio2faCodeInput').focus(), 50);
        return;
      }
      state.user = res.user;
      await enterStudio();
    } catch (err) {
      showAuthErr(err.message);
      if (err && (String(err.message || '').includes('confirm your email') || String(err.message || '').includes('not yet verified'))) {
        showAuthResendLink(err.message, $('loginId').value.trim());
      }
    } finally {
      $('btnLogin').disabled = false;
    }
  });

  $('studio2faVerifyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthErr('');
    const code = $('studio2faCodeInput').value.trim();
    if (!state.pending2faChallengeToken || !code) {
      return showAuthErr('Enter your 6-digit authentication code or recovery code.');
    }
    $('btnStudio2faVerify').disabled = true;
    try {
      const res = await Api.request('/auth/2fa/verify', {
        method: 'POST',
        body: { challengeToken: state.pending2faChallengeToken, code: code }
      });
      state.pending2faChallengeToken = null;
      state.user = res.user;
      $('studio2faCodeInput').value = '';
      $('studio2faVerifyForm').style.display = 'none';
      $('authModeTabs').style.display = 'flex';
      $('loginForm').style.display = 'flex';
      if (res.usedRecoveryCode) toast('Signed in with a one-time recovery code.', 'ok');
      await enterStudio();
    } catch (err) {
      showAuthErr(err.message);
    } finally {
      $('btnStudio2faVerify').disabled = false;
    }
  });

  $('btnStudio2faBack').addEventListener('click', () => {
    state.pending2faChallengeToken = null;
    $('studio2faCodeInput').value = '';
    $('studio2faVerifyForm').style.display = 'none';
    $('authModeTabs').style.display = 'flex';
    $('loginForm').style.display = 'flex';
    if (state.googleClientId && $('googleSignInWrap')) $('googleSignInWrap').style.display = 'block';
    showAuthErr('');
  });

  (function applyGdprOptInDefault() {
    const cb = $('regMarketingOptIn');
    if (!cb) return;
    try {
      const tz = String(Intl.DateTimeFormat().resolvedOptions().timeZone || '');
      if (/^(Europe\/|Atlantic\/(Reykjavik|Canary|Madeira|Azores)$)/.test(tz)) {
        cb.checked = false;
      }
    } catch (_e) {}
  })();

  $('registerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthErr('');
    if ($('regPw').value !== $('regPw2').value) return showAuthErr('Passwords do not match.');
    $('btnRegister').disabled = true;
    try {
      const res = await Api.request('/auth/register', {
        method: 'POST',
        body: {
          email: $('regEmail').value.trim(),
          username: $('regUser').value.trim(),
          password: $('regPw').value,
          marketingOptIn: Boolean($('regMarketingOptIn') && $('regMarketingOptIn').checked)
        }
      });
      $('regPw').value = '';
      $('regPw2').value = '';
      if (res.requiresEmailVerification) {
        $('registerForm').style.display = 'none';
        $('loginForm').style.display = 'flex';
        $('tabAuthLogin').classList.add('active');
        $('tabAuthRegister').classList.remove('active');
        showAuthSuccess('Account created! Check your email (' + (res.email || 'inbox') + ') to confirm your address before signing in.');
        return;
      }
      state.user = res.user;
      toast('Account created! Welcome to Ultimate Bingo Party.', 'ok');
      await enterStudio();
    } catch (err) {
      showAuthErr(err.message);
      if (err && (String(err.message || '').includes('not yet verified') || String(err.message || '').includes('confirm your email'))) {
        showAuthResendLink(err.message, $('regEmail').value.trim());
      }
    } finally {
      $('btnRegister').disabled = false;
    }
  });

  function showAuthResendLink(baseMsg, loginVal) {
    const el = $('authError');
    if (!el) return;
    el.style.display = 'block';
    el.textContent = baseMsg + " Didn't get the link? — check your spam folder or try ";
    const link = document.createElement('a');
    link.href = '#';
    link.textContent = 'sending again';
    link.style.color = '#93c5fd';
    link.style.textDecoration = 'underline';
    link.addEventListener('click', async (ev) => {
      ev.preventDefault();
      link.textContent = 'sending…';
      link.style.pointerEvents = 'none';
      try {
        await Api.request('/auth/resend-verification', {
          method: 'POST',
          body: { login: loginVal }
        });
        showAuthErr('');
        showAuthSuccess('A new confirmation email has been sent! Check your inbox and spam folder.');
      } catch (resendErr) {
        showAuthErr((resendErr && resendErr.message) || 'Could not resend verification email.');
      }
    });
    el.appendChild(link);
    el.appendChild(document.createTextNode('.'));
  }

  function closeUserMenu() {
    const menu = $('userMenuDropdown');
    const btn = $('userMenuBtn');
    if (menu) menu.classList.remove('open');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
  const _userMenuBtn = $('userMenuBtn');
  const _userMenuDropdown = $('userMenuDropdown');
  if (_userMenuBtn && _userMenuDropdown) {
    _userMenuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !_userMenuDropdown.classList.contains('open');
      _userMenuDropdown.classList.toggle('open', willOpen);
      _userMenuBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
    document.addEventListener('click', (e) => {
      if (!_userMenuDropdown.classList.contains('open')) return;
      if (!_userMenuDropdown.contains(e.target) && !_userMenuBtn.contains(e.target)) {
        closeUserMenu();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && _userMenuDropdown.classList.contains('open')) {
        closeUserMenu();
      }
    });
  }
  const _btnOpenAccountSettings = $('btnOpenAccountSettings');
  if (_btnOpenAccountSettings) {
    _btnOpenAccountSettings.addEventListener('click', () => {
      closeUserMenu();
      switchTab('account');
    });
  }
  const _btnBackFromAccount = $('btnBackFromAccount');
  if (_btnBackFromAccount) {
    _btnBackFromAccount.addEventListener('click', () => {
      switchTab(state.lastStudioTab || 'library');
    });
  }

  $('btnSignOut').addEventListener('click', async () => {
    closeUserMenu();
    sync.send('HOST_DISCONNECTED', { reason: 'auth_timeout' });
    try { await Api.request('/auth/logout', { method: 'POST' }); } catch (e) {}
    state.user = null;
    state.libraries = [];
    state.activeLibId = null;
    state.catalogPacks = [];
    state.activeCatalogPackId = null;
    state.activeCatalogPack = null;
    state.drawnKeys = [];
    state.hostSessions = [];
    state.activeSession = null;
    state.sessionIssuedSeeds = {};
    state.lobbyPlayers = [];
    state.lastLobbyPlayersSig = '';
    const adminBtn = $('btnOpenAdminPortal');
    if (adminBtn) adminBtn.style.display = 'none';
    $('studioAdBanner').style.display = 'none';
    $('studioAdSlot').innerHTML = '';
    state.adSlotMounted = false;
    await boot();
  });

  const _btnOpenAdminPortal = $('btnOpenAdminPortal');
  if (_btnOpenAdminPortal) {
    _btnOpenAdminPortal.addEventListener('click', () => {
      window.location.href = '../admin/';
    });
  }

  document.querySelectorAll('.nav-tab[data-tab]').forEach((b) => {
    b.addEventListener('click', () => switchTab(b.dataset.tab));
  });

  $('librarySelect').addEventListener('change', async (e) => {
    state.activeLibId = parseInt(e.target.value, 10) || null;
    stopAutoDrawTimer({ clearPause: true, resetRemaining: true });
    state.overlayState = null;
    state.activeSession = null;
    state.sessionIssuedSeeds = {};
    state.sessionSeedCounts = { paper: 0, mobile: 0, total: 0 };
    state.lobbyPlayers = [];
    state.lastLobbyPlayersSig = '';
    clearVerification();

    const libSess = getSessionForLibrary(state.activeLibId);
    if (libSess) {
      await attachSession(libSess, { switchToCaller: false });
      return;
    }
    state.drawnKeys = [];
    state.overlayState = null;
    state.roundSummary = null;
    const nextLib = getActiveLib();
    state.sessionHasFreeSpace = nextLib ? Boolean(nextLib.hasFreeSpace) : true;
    loadCallRevealFromLib(nextLib);
    saveLocalStudioState();
    renderLibraryTab();
    syncDesignerControls();
    renderCallerTab();
    refreshQuotaUsage();
    sync.send('PING', { ts: Date.now() });
    broadcastDisplayState();
  });

  function openLibNameModal({ title, description, defaultValue, confirmLabel } = {}) {
    return new Promise((resolve) => {
      const modal = $('libNameModal');
      const form = $('libNameForm');
      const titleEl = $('libNameModalTitle');
      const descEl = $('libNameModalDesc');
      const inputEl = $('libNameModalInput');
      const confirmBtn = $('btnLibNameConfirm');
      const cancelBtn = $('btnLibNameCancel');
      const closeBtn = $('btnCloseLibNameModal');
      if (!modal || !form || !inputEl) return resolve(null);

      titleEl.textContent = title || 'Library Name';
      if (description) {
        descEl.textContent = description;
        descEl.style.display = '';
      } else {
        descEl.textContent = '';
        descEl.style.display = 'none';
      }
      inputEl.value = defaultValue || '';
      confirmBtn.textContent = confirmLabel || 'Save';
      modal.style.display = 'flex';

      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        modal.style.display = 'none';
        form.removeEventListener('submit', onSubmit);
        cancelBtn.removeEventListener('click', onCancel);
        closeBtn.removeEventListener('click', onCancel);
        modal.removeEventListener('click', onBackdrop);
        document.removeEventListener('keydown', onKeydown);
        resolve(val);
      };
      const onSubmit = (e) => {
        e.preventDefault();
        const trimmed = inputEl.value.trim();
        if (!trimmed) {
          inputEl.focus();
          return;
        }
        finish(trimmed);
      };
      const onCancel = () => finish(null);
      const onBackdrop = (e) => { if (e.target === modal) finish(null); };
      const onKeydown = (e) => { if (e.key === 'Escape') finish(null); };

      form.addEventListener('submit', onSubmit);
      cancelBtn.addEventListener('click', onCancel);
      closeBtn.addEventListener('click', onCancel);
      modal.addEventListener('click', onBackdrop);
      document.addEventListener('keydown', onKeydown);

      setTimeout(() => {
        inputEl.focus();
        inputEl.select();
      }, 0);
    });
  }

  function closeLibMoreMenu() {
    const menu = $('libMoreMenu');
    const btn = $('btnLibMoreMenu');
    if (menu) menu.classList.remove('open');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  async function createBlankLibrary() {
    const name = await openLibNameModal({
      title: 'New Library',
      description: 'Give your custom bingo library a name.',
      defaultValue: '',
      confirmLabel: 'Create Library'
    });
    if (!name || !name.trim()) return;
    const trimmedName = name.trim();
    const initialTemplate = Themes.applyTheme(Renderer.getDefaultTemplate(), 'classic-hall');
    initialTemplate.headerTitle = trimmedName.toUpperCase();
    try {
      const res = await Api.request('/libraries/save', {
        method: 'POST',
        body: {
          name: trimmedName,
          hasFreeSpace: true,
          columns: { labels: ['', '', '', '', ''], fullNames: ['', '', '', '', ''], colors: Core.DEFAULT_COLUMN_COLORS.slice() },
          template: initialTemplate,
          items: []
        }
      });
      state.libraries.unshift(res.library);
      state.activeLibId = res.library.id;
      loadCallRevealFromLib(res.library);
      stopAutoDrawTimer({ clearPause: true, resetRemaining: true });
      state.activeSession = null;
      state.stateVersion = 0;
      state.callerState = null;
      state.drawnKeys = [];
      state.overlayState = null;
      state.roundSummary = null;
      state.sessionIssuedSeeds = {};
      state.sessionSeedCounts = { paper: 0, mobile: 0, total: 0 };
      state.lobbyPlayers = [];
      state.lastLobbyPlayersSig = '';
      clearVerification();
      saveLocalStudioState();
      renderLibraryTab();
      syncDesignerControls();
      renderCallerTab();
      renderPhoneCardsPanel();
      syncTimedDrawsUi();
      switchTab('library');
      toast('Created library "' + res.library.name + '"', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  }
  $('btnNewLib').addEventListener('click', createBlankLibrary);
  $('btnEmptyNewLib').addEventListener('click', createBlankLibrary);

  $('btnDupLib').addEventListener('click', async () => {
    closeLibMoreMenu();
    const lib = getActiveLib();
    if (!lib) return;
    const name = await openLibNameModal({
      title: 'Duplicate Library',
      description: 'Enter a name for the duplicated library.',
      defaultValue: lib.name + ' (Copy)',
      confirmLabel: 'Duplicate'
    });
    if (!name || !name.trim()) return;
    try {
      const res = await Api.request('/libraries/duplicate', {
        method: 'POST',
        body: { libraryId: lib.id, name: name.trim() }
      });
      state.libraries.unshift(res.library);
      state.activeLibId = res.library.id;
      loadCallRevealFromLib(res.library);
      state.drawnKeys = [];
      renderLibraryTab();
      syncDesignerControls();
      toast('Duplicated into "' + res.library.name + '"' + (isProUser() ? ' (0 printed paper cards)' : '') + '.', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('btnRenameLib').addEventListener('click', async () => {
    closeLibMoreMenu();
    const lib = getActiveLib();
    if (!lib) return;
    const name = await openLibNameModal({
      title: 'Rename Library',
      description: 'Update the name for this library.',
      defaultValue: lib.name,
      confirmLabel: 'Rename'
    });
    if (!name || !name.trim() || name.trim() === lib.name) return;
    lib.name = name.trim();
    renderLibraryTab();
    broadcastDisplayState();
    scheduleLibrarySave(false);
  });

  $('btnDeleteLib').addEventListener('click', async () => {
    closeLibMoreMenu();
    const lib = getActiveLib();
    if (!lib) return;
    const paperCount = Array.isArray(lib.paperSeeds) ? lib.paperSeeds.length : 0;
    const delMsg = paperCount > 0
      ? ('Permanently delete "' + lib.name + '" and its ' + paperCount + ' registered paper card' + (paperCount === 1 ? '' : 's') + '?')
      : ('Permanently delete "' + lib.name + '"?');
    if (!window.confirm(delMsg)) return;
    try {
      await Api.request('/libraries/delete', { method: 'POST', body: { libraryId: lib.id } });
      state.libraries = state.libraries.filter((l) => l.id !== lib.id);
      state.activeLibId = state.libraries.length > 0 ? state.libraries[0].id : null;
      loadCallRevealFromLib(getActiveLib());
      state.drawnKeys = [];
      renderLibraryTab();
      syncDesignerControls();
      renderCallerTab();
      refreshQuotaUsage();
      toast('Deleted library "' + lib.name + '"', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('btnBrowseCatalog').addEventListener('click', openCatalogModal);
  $('btnEmptyCatalog').addEventListener('click', openCatalogModal);
  $('btnCloseCatalogModal').addEventListener('click', () => { $('catalogModal').style.display = 'none'; });
  $('btnCloseImportModal').addEventListener('click', () => { $('importPackModal').style.display = 'none'; });
  $('btnCancelImportModal').addEventListener('click', () => { $('importPackModal').style.display = 'none'; });

  $('importPackForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('btnConfirmImportPack');
    btn.disabled = true;
    try {
      const res = await Api.request('/catalog/import', {
        method: 'POST',
        body: {
          packId: parseInt($('importPackId').value, 10),
          name: $('importPackName').value.trim(),
          hasFreeSpace: true,
          themeId: $('importPackTheme').value
        }
      });
      state.libraries.unshift(res.library);
      state.activeLibId = res.library.id;
      loadCallRevealFromLib(res.library);
      state.drawnKeys = [];
      $('importPackModal').style.display = 'none';
      $('catalogModal').style.display = 'none';
      renderLibraryTab();
      syncDesignerControls();
      renderCallerTab();
      switchTab('library');
      if (isOwnerUser()) loadCatalogPacksList(false);
      toast('Imported "' + res.library.name + '" to My Libraries!', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  // Mobile Library Item Editor Modal
  let mobileEditingItemIdx = null;
  function updateMobileItemPreview(rawUrl) {
    const img = $('mobileItemPreviewImg');
    const status = $('mobileItemPreviewStatus');
    if (!img || !status) return;
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) {
      img.style.display = 'none';
      img.removeAttribute('src');
      status.textContent = 'No image URL';
      status.style.display = 'block';
      return;
    }
    if (!isAllowedImageRef(trimmed)) {
      img.style.display = 'none';
      img.removeAttribute('src');
      status.textContent = 'Image URL must start with https://';
      status.style.display = 'block';
      return;
    }
    status.textContent = 'Loading preview…';
    status.style.display = 'block';
    img.style.display = 'none';
    img.onload = () => {
      img.style.display = 'block';
      status.style.display = 'none';
    };
    img.onerror = () => {
      img.style.display = 'none';
      status.textContent = 'Image failed to load — will show a colored text card';
      status.style.display = 'block';
    };
    img.src = resolveAssetUrl(trimmed);
  }

  function openMobileItemEditModal(origIdx) {
    const lib = getActiveLib();
    if (!lib || !Array.isArray(lib.items) || !lib.items[origIdx]) return;
    const it = lib.items[origIdx];
    const isReadOnly = Boolean(lib.sourceCatalogPackId != null || lib.sourcePackId != null);
    const part = Core.partitionLibraryIntoColumns(lib.items);
    const colLabels = getResolvedColLabels(lib);
    const pinned = Core.getPinnedColumn(it);
    const assignedCol = part.columnByKey.get(Core.getItemKey(it)) || 1;

    mobileEditingItemIdx = origIdx;

    const modal = $('mobileItemEditModal');
    const titleEl = $('mobileItemModalTitle');
    const inLabel = $('mobileItemLabel');
    const inNum = $('mobileItemNum');
    const selCol = $('mobileItemCol');
    const inUrl = $('mobileItemUrl');
    const btnDel = $('btnMobileItemDelete');
    const btnCancel = $('btnMobileItemCancel');
    const btnSave = $('btnMobileItemSave');
    if (!modal || !inLabel || !inNum || !selCol || !inUrl) return;

    if (titleEl) titleEl.textContent = isReadOnly ? 'Item Details' : 'Edit Item';
    if ($('mobileItemReadOnlyNote')) $('mobileItemReadOnlyNote').style.display = isReadOnly ? 'block' : 'none';
    inLabel.value = it.label || '';
    inNum.value = String(it.number);
    inUrl.value = it.imageRef || '';

    selCol.innerHTML = '';
    const optAuto = document.createElement('option');
    optAuto.value = '';
    optAuto.textContent = 'Auto (' + colLabels[assignedCol - 1] + ')';
    selCol.appendChild(optAuto);
    for (let c = 1; c <= 5; c++) {
      const o = document.createElement('option');
      o.value = String(c);
      o.textContent = colLabels[c - 1];
      if (pinned === c) o.selected = true;
      selCol.appendChild(o);
    }

    inLabel.disabled = isReadOnly;
    inNum.disabled = isReadOnly;
    selCol.disabled = isReadOnly;
    inUrl.disabled = isReadOnly;
    const urlField = inUrl.closest('.field');
    if (urlField) urlField.style.display = isReadOnly ? 'none' : '';

    if (btnDel) btnDel.style.display = isReadOnly ? 'none' : '';
    if (btnSave) btnSave.style.display = isReadOnly ? 'none' : '';
    if (btnCancel) btnCancel.textContent = isReadOnly ? 'Close' : 'Cancel';

    updateMobileItemPreview(it.imageRef || '');
    modal.style.display = 'flex';
  }

  function closeMobileItemEditModal() {
    const modal = $('mobileItemEditModal');
    const img = $('mobileItemPreviewImg');
    if (modal) modal.style.display = 'none';
    if (img) img.removeAttribute('src');
    mobileEditingItemIdx = null;
  }

  const mobileItemEditModal = $('mobileItemEditModal');
  const btnCloseMobileItemModal = $('btnCloseMobileItemModal');
  const btnMobileItemCancel = $('btnMobileItemCancel');
  const btnMobileItemDelete = $('btnMobileItemDelete');
  const mobileItemEditForm = $('mobileItemEditForm');
  const mobileItemUrlInput = $('mobileItemUrl');

  if (btnCloseMobileItemModal) btnCloseMobileItemModal.addEventListener('click', closeMobileItemEditModal);
  if (btnMobileItemCancel) btnMobileItemCancel.addEventListener('click', closeMobileItemEditModal);
  if (mobileItemEditModal) {
    mobileItemEditModal.addEventListener('click', (e) => {
      if (e.target === mobileItemEditModal) closeMobileItemEditModal();
    });
  }
  if (mobileItemUrlInput) {
    mobileItemUrlInput.addEventListener('input', () => {
      updateMobileItemPreview(mobileItemUrlInput.value);
    });
  }
  if (mobileItemEditForm) {
    mobileItemEditForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const lib = getActiveLib();
      if (!lib || mobileEditingItemIdx === null || !lib.items[mobileEditingItemIdx]) return;
      const isReadOnly = Boolean(lib.sourceCatalogPackId != null || lib.sourcePackId != null);
      if (isReadOnly) { closeMobileItemEditModal(); return; }

      const it = lib.items[mobileEditingItemIdx];
      const newLabel = ($('mobileItemLabel').value || '').trim();
      const newNum = parseInt($('mobileItemNum').value, 10);
      const colRaw = $('mobileItemCol').value;
      const newCol = colRaw ? parseInt(colRaw, 10) : null;
      const newUrl = ($('mobileItemUrl').value || '').trim();

      if (!newLabel) {
        toast('Label cannot be empty.', 'err');
        return;
      }
      if (!Number.isFinite(newNum)) {
        toast('Please enter a valid item number.', 'err');
        return;
      }
      if (newUrl && !isAllowedImageRef(newUrl)) {
        toast('Image URLs must start with https://', 'err');
        return;
      }

      const oldCol = Core.getPinnedColumn(it) || null;
      const structuralChange = (newNum !== it.number) || (newCol !== oldCol);

      if (structuralChange && !confirmSeedInvalidationIfNeeded('Changing an item number or column')) {
        return;
      }

      it.label = newLabel;
      it.number = newNum;
      it.column = newCol;
      it.imageRef = newUrl;

      closeMobileItemEditModal();
      scheduleLibrarySave(structuralChange);
      renderLibraryTab();
    });
  }
  if (btnMobileItemDelete) {
    btnMobileItemDelete.addEventListener('click', () => {
      const lib = getActiveLib();
      if (!lib || mobileEditingItemIdx === null || !lib.items[mobileEditingItemIdx]) return;
      const isReadOnly = Boolean(lib.sourceCatalogPackId != null || lib.sourcePackId != null);
      if (isReadOnly) return;
      if (!confirmSeedInvalidationIfNeeded('Removing an item')) return;
      lib.items.splice(mobileEditingItemIdx, 1);
      closeMobileItemEditModal();
      scheduleLibrarySave(true);
      renderLibraryTab();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mobileItemEditModal && mobileItemEditModal.style.display === 'flex') {
      closeMobileItemEditModal();
    }
  });

  // Full-size image preview lightbox (Library & Catalog item thumbnails)
  function openImagePreviewModal(src, title) {
    const modal = $('imgPreviewModal');
    const img = $('imgPreviewModalImg');
    const titleEl = $('imgPreviewModalTitle');
    const errEl = $('imgPreviewModalErr');
    if (!modal || !img || !src) return;
    if (titleEl) titleEl.textContent = title || 'Image Preview';
    if (errEl) errEl.style.display = 'none';
    img.style.display = 'block';
    img.alt = title || 'Image Preview';
    img.onerror = () => {
      img.style.display = 'none';
      if (errEl) errEl.style.display = 'block';
    };
    img.src = src;
    modal.style.display = 'flex';
  }
  function closeImagePreviewModal() {
    const modal = $('imgPreviewModal');
    const img = $('imgPreviewModalImg');
    if (modal) modal.style.display = 'none';
    if (img) img.removeAttribute('src');
  }
  const btnCloseImgPreview = $('btnCloseImgPreview');
  if (btnCloseImgPreview) btnCloseImgPreview.addEventListener('click', closeImagePreviewModal);
  const imgPreviewModal = $('imgPreviewModal');
  if (imgPreviewModal) {
    imgPreviewModal.addEventListener('click', (e) => {
      if (e.target === imgPreviewModal) closeImagePreviewModal();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && imgPreviewModal && imgPreviewModal.style.display === 'flex') {
      closeImagePreviewModal();
    }
  });
  const addImgPreviewEl = $('addImgPreview');
  if (addImgPreviewEl) {
    addImgPreviewEl.title = 'Click to view full-size image';
    addImgPreviewEl.addEventListener('click', () => {
      if (addImgPreviewEl.src) openImagePreviewModal(addImgPreviewEl.src, ($('addLabel') && $('addLabel').value.trim()) || 'Image Preview');
    });
  }
  const catAddImgPreviewEl = $('catAddImgPreview');
  if (catAddImgPreviewEl) {
    catAddImgPreviewEl.title = 'Click to view full-size image';
    catAddImgPreviewEl.addEventListener('click', () => {
      if (catAddImgPreviewEl.src) openImagePreviewModal(catAddImgPreviewEl.src, ($('catAddLabel') && $('catAddLabel').value.trim()) || 'Image Preview');
    });
  }

  // Live URL thumbnail preview on Tab 1 Add Item
  function updateAddImgPreview() {
    const url = $('addImageUrl').value.trim();
    const wrap = $('addImgPreviewWrap');
    if (!url) { wrap.style.display = 'none'; return; }
    wrap.style.display = 'flex';
    if (!isAllowedImageRef(url)) {
      $('addImgPreview').style.display = 'none';
      $('addImgPreviewStatus').textContent = 'Must start with https://';
      return;
    }
    $('addImgPreviewStatus').textContent = 'Loading preview…';
    const img = $('addImgPreview');
    img.style.display = 'block';
    img.onload = () => { $('addImgPreviewStatus').textContent = '✓ Image loaded'; };
    img.onerror = () => { $('addImgPreviewStatus').textContent = '⚠ Image could not load (will show a colored text card)'; };
    img.src = resolveAssetUrl(url);
  }
  $('addImageUrl').addEventListener('input', updateAddImgPreview);

  function parseCsvLine(line) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') { cur += '"'; i++; }
          else { inQuotes = false; }
        } else {
          cur += ch;
        }
      } else {
        if (ch === '"') { inQuotes = true; }
        else if (ch === ',') { out.push(cur.trim()); cur = ''; }
        else { cur += ch; }
      }
    }
    out.push(cur.trim());
    return out;
  }

  /**
   * Strict filename matcher (Owner curated uploads in Catalog Builder):
   * Links an uploaded/server image ONLY when its filename strictly matches
   * the item's CSV image filename (case-insensitive exact leaf match).
   * No fuzzy number or substring guessing.
   */
  function matchCuratedImagesToItems(items, mediaEntries) {
    const byExact = new Map();
    (mediaEntries || []).forEach((u) => {
      const orig = String(u.originalName || '').replace(/^.*[\\/]/, '').toLowerCase();
      const fname = String(u.filename || '').replace(/^.*[\\/]/, '').toLowerCase();
      if (orig) byExact.set(orig, u.imageRef);
      if (fname) byExact.set(fname, u.imageRef);
    });

    let matched = 0;
    (items || []).forEach((it) => {
      const hint = it._csvImageHint ? String(it._csvImageHint).replace(/^.*[\\/]/, '').toLowerCase() : '';
      if (!hint) return;
      const hit = byExact.get(hint);
      if (hit) {
        it.imageRef = hit;
        matched++;
      }
    });
    return matched;
  }

  async function uploadCuratedFilesForFolder(folderName, filesList, onProgress) {
    const folder = folderName || 'curated';
    const allUploaded = [];
    const arr = Array.from(filesList || []);
    const maxChunkFiles = 6;
    const maxChunkBytes = 4 * 1024 * 1024; // stay safely under shared PHP post_max_size
    let idx = 0;
    while (idx < arr.length) {
      const batch = [];
      let bytes = 0;
      while (idx < arr.length && batch.length < maxChunkFiles) {
        const f = arr[idx];
        if (batch.length > 0 && (bytes + f.size) > maxChunkBytes) break;
        batch.push(f);
        bytes += f.size;
        idx++;
      }
      const fd = new FormData();
      fd.append('folder', folder);
      batch.forEach((f) => fd.append('files[]', f));
      const res = await Api.uploadFormData('/curated/upload', fd);
      if (Array.isArray(res.uploaded)) {
        allUploaded.push.apply(allUploaded, res.uploaded);
      }
      if (typeof onProgress === 'function') {
        onProgress(allUploaded.length, arr.length);
      }
    }
    return allUploaded;
  }

  // ==================== CATALOG BUILDER MOVED TO ADMIN PORTAL ====================
  // Note: Studio keeps only the Shared Catalog import modal; pack editing lives in ../admin/.
  const _catSel = $('catalogSelect');
  if (_catSel) {
  _catSel.addEventListener('change', async (e) => {
    await flushPendingCatalogSave();
    const id = parseInt(e.target.value, 10) || null;
    if (id) await loadActiveCatalogPack(id);
  });

  async function createBlankCatalogPack() {
    if (!isOwnerUser()) return;
    const name = window.prompt('New Catalog Pack Name:', 'New Curated Theme');
    if (!name || !name.trim()) return;
    try {
      const res = await Api.request('/catalog/save', {
        method: 'POST',
        body: {
          name: name.trim(),
          description: '',
          isPublished: false,
          defaultColumns: { labels: ['', '', '', '', ''], fullNames: ['', '', '', '', ''], colors: Core.DEFAULT_COLUMN_COLORS.slice() },
          items: []
        }
      });
      if (res.pack) {
        state.activeCatalogPackId = res.pack.id;
        state.activeCatalogPack = res.pack;
        updateCatalogSummaryInList(res.pack);
        renderCatalogBuilderTab();
        toast('Created Draft catalog pack "' + res.pack.name + '"', 'ok');
      }
    } catch (err) {
      toast(err.message, 'err');
    }
  }
  $('btnNewCatalogPack').addEventListener('click', createBlankCatalogPack);
  $('btnEmptyNewPack').addEventListener('click', createBlankCatalogPack);

  async function handleSeedStarterPacks() {
    if (!isOwnerUser()) return;
    const btn = $('btnSeedStarterPacks');
    btn.disabled = true;
    try {
      const res = await Api.request('/catalog/seed-starters', { method: 'POST', body: {} });
      const created = res.created || [];
      await loadCatalogPacksList(true);
      toast(created.length > 0 ? ('Seeded ' + created.length + ' starter pack(s)!') : 'All starter packs already exist.', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  }
  $('btnSeedStarterPacks').addEventListener('click', handleSeedStarterPacks);
  $('btnEmptySeedStarters').addEventListener('click', handleSeedStarterPacks);

  $('btnImportActivePack').addEventListener('click', async () => {
    await flushPendingCatalogSave();
    const pack = state.activeCatalogPack;
    if (!pack) return;
    openImportPackModal({
      id: pack.id,
      name: pack.name,
      isPublished: Boolean(pack.isPublished),
      itemCount: (pack.items || []).length
    });
  });

  $('btnDeleteCatalogPack').addEventListener('click', async () => {
    const pack = state.activeCatalogPack;
    if (!pack || !isOwnerUser()) return;
    if (!window.confirm('Delete catalog pack "' + pack.name + '"? Existing user libraries imported from it will NOT be affected.')) return;
    try {
      await Api.request('/catalog/delete', { method: 'POST', body: { packId: pack.id } });
      state.catalogPacks = state.catalogPacks.filter((p) => Number(p.id) !== Number(pack.id));
      state.activeCatalogPack = null;
      state.activeCatalogPackId = state.catalogPacks.length > 0 ? state.catalogPacks[0].id : null;
      if (state.activeCatalogPackId) {
        await loadActiveCatalogPack(state.activeCatalogPackId);
      } else {
        renderCatalogBuilderTab();
      }
      toast('Deleted catalog pack "' + pack.name + '"', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('catPackName').addEventListener('input', () => {
    const pack = state.activeCatalogPack;
    if (!pack) return;
    pack.name = $('catPackName').value;
    scheduleCatalogSave();
  });
  $('catPackDesc').addEventListener('input', () => {
    const pack = state.activeCatalogPack;
    if (!pack) return;
    pack.description = $('catPackDesc').value;
    scheduleCatalogSave();
  });
  $('catPackPublished').addEventListener('change', () => {
    const pack = state.activeCatalogPack;
    if (!pack) return;
    const wantPub = $('catPackPublished').checked;
    if (wantPub && (pack.items || []).length < 24) {
      $('catPackPublished').checked = false;
      pack.isPublished = false;
      toast('Add at least 24 items before publishing this catalog pack.', 'err');
      return;
    }
    pack.isPublished = wantPub;
    updateCatalogStatusBanner();
    scheduleCatalogSave();
  });

  function updateCatAddImgPreview() {
    const url = $('catAddImageUrl').value.trim();
    const wrap = $('catAddImgPreviewWrap');
    if (!url) { wrap.style.display = 'none'; return; }
    wrap.style.display = 'flex';
    if (!isAllowedImageRef(url)) {
      $('catAddImgPreview').style.display = 'none';
      $('catAddImgPreviewStatus').textContent = 'Upload an image or paste https://…';
      return;
    }
    $('catAddImgPreviewStatus').textContent = 'Loading preview…';
    const img = $('catAddImgPreview');
    img.style.display = 'block';
    img.onload = () => { $('catAddImgPreviewStatus').textContent = '✓ Image loaded'; };
    img.onerror = () => { $('catAddImgPreviewStatus').textContent = '⚠ Image could not load (will show a colored text card)'; };
    img.src = resolveAssetUrl(url);
  }
  $('catAddImageUrl').addEventListener('input', updateCatAddImgPreview);

  $('btnCatUploadSingleImg').addEventListener('click', () => $('catSingleImgInput').click());
  $('catSingleImgInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    const pack = state.activeCatalogPack;
    if (!file || !pack) return;
    const btn = $('btnCatUploadSingleImg');
    btn.disabled = true;
    btn.textContent = 'Uploading…';
    try {
      const up = await uploadCuratedFilesForFolder(pack.slug, [file]);
      if (up[0]) {
        $('catAddImageUrl').value = up[0].imageRef;
        updateCatAddImgPreview();
        toast('Uploaded ' + up[0].filename, 'ok');
      }
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = '📤 Upload';
    }
  });

  $('catRowImgInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    const idx = state.pendingCatRowUploadIdx;
    state.pendingCatRowUploadIdx = null;
    const pack = state.activeCatalogPack;
    if (!file || !pack || idx === null || !pack.items[idx]) return;
    try {
      toast('Uploading ' + file.name + '…');
      const up = await uploadCuratedFilesForFolder(pack.slug, [file]);
      if (up[0]) {
        pack.items[idx].imageRef = up[0].imageRef;
        scheduleCatalogSave();
        renderCatalogBuilderTab();
        toast('Attached ' + up[0].filename + ' to "' + pack.items[idx].label + '"', 'ok');
      }
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('btnCatBatchUpload').addEventListener('click', () => $('catBatchImgInput').click());
  $('catBatchImgInput').addEventListener('change', async (e) => {
    // Snapshot FileList into an array BEFORE clearing e.target.value (FileList is live!)
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    const pack = state.activeCatalogPack;
    if (files.length === 0 || !pack) return;
    const btn = $('btnCatBatchUpload');
    btn.disabled = true;
    btn.textContent = 'Uploading 0 / ' + files.length + '…';
    try {
      const uploaded = await uploadCuratedFilesForFolder(pack.slug, files, (done, total) => {
        btn.textContent = 'Uploading ' + done + ' / ' + total + '…';
      });

      let matched = 0;
      let created = 0;
      if ((pack.items || []).length === 0) {
        uploaded.forEach((u, i) => {
          const base = u.originalName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
          const numMatch = base.match(/(\d+)/);
          const num = numMatch ? parseInt(numMatch[1], 10) : (i + 1);
          pack.items.push({ number: num, label: base || ('Item ' + (i + 1)), column: null, imageRef: u.imageRef });
          created++;
        });
      } else {
        matched = matchCuratedImagesToItems(pack.items, uploaded);
      }

      scheduleCatalogSave();
      renderCatalogBuilderTab();
      toast(created > 0
        ? ('Uploaded ' + uploaded.length + ' image(s) & created ' + created + ' items!')
        : ('Uploaded ' + uploaded.length + ' image(s) & matched ' + matched + ' of ' + pack.items.length + ' item(s)!'), 'ok');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = '📤 Batch Upload Images';
    }
  });

  $('btnCatMatchUploaded').addEventListener('click', async () => {
    const pack = state.activeCatalogPack;
    if (!pack || (pack.items || []).length === 0) return toast('Add or import items first, then match uploaded images.', 'err');
    const btn = $('btnCatMatchUploaded');
    btn.disabled = true;
    btn.textContent = 'Matching…';
    try {
      let res = await Api.request('/curated/list?folder=' + encodeURIComponent(pack.slug || ''));
      let imgs = res.images || [];
      if (imgs.length === 0) {
        res = await Api.request('/curated/list');
        imgs = res.images || [];
      }
      if (imgs.length === 0) {
        toast('No curated images found on the server yet. Use Batch Upload Images first.', 'err');
        return;
      }
      const matched = matchCuratedImagesToItems(pack.items, imgs);
      scheduleCatalogSave();
      renderCatalogBuilderTab();
      toast('Matched ' + matched + ' of ' + pack.items.length + ' items from ' + imgs.length + ' server image(s)!', matched > 0 ? 'ok' : 'err');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = '🔗 Match Uploaded Images';
    }
  });

  $('catAddItemForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const pack = state.activeCatalogPack;
    if (!pack) return;
    const num = parseInt($('catAddNum').value, 10);
    const lbl = $('catAddLabel').value.trim();
    const col = $('catAddCol').value ? parseInt($('catAddCol').value, 10) : null;
    const url = $('catAddImageUrl').value.trim();
    if (!Number.isFinite(num) || !lbl) return;
    if (url && !isAllowedImageRef(url)) return toast('Image URL must be a curated upload or start with https://', 'err');

    pack.items.push({ number: num, label: lbl, column: col, imageRef: url });
    $('catAddNum').value = String(num + 1);
    $('catAddLabel').value = '';
    $('catAddImageUrl').value = '';
    $('catAddImgPreviewWrap').style.display = 'none';
    scheduleCatalogSave();
    renderCatalogBuilderTab();
  });

  $('btnCatResetAutoCols').addEventListener('click', () => {
    const pack = state.activeCatalogPack;
    if (!pack) return;
    (pack.items || []).forEach((it) => { it.column = null; });
    scheduleCatalogSave();
    renderCatalogBuilderTab();
  });

  $('btnCatClearItems').addEventListener('click', () => {
    const pack = state.activeCatalogPack;
    if (!pack || (pack.items || []).length === 0) return;
    if (!window.confirm('Clear all ' + pack.items.length + ' items from catalog pack "' + pack.name + '"?')) return;
    pack.items = [];
    if (pack.isPublished) pack.isPublished = false;
    scheduleCatalogSave();
    renderCatalogBuilderTab();
  });

  $('catItemSearchInput').addEventListener('input', renderCatalogBuilderTab);

  $('btnCatImportCsv').addEventListener('click', () => $('catCsvFileInput').click());
  $('catCsvFileInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    const pack = state.activeCatalogPack;
    if (!file || !pack) return;
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
    let added = 0;
    lines.forEach((line, idx) => {
      const cols = parseCsvLine(line);
      if (idx === 0 && /label/i.test(cols.join(','))) return;
      const num = parseInt(cols[0], 10);
      const lbl = cols[1] || cols[0] || '';
      const rawImg = cols[2] || '';
      const imgUrl = isAllowedImageRef(rawImg) ? rawImg : '';
      const pinned = cols[3] ? parseInt(cols[3], 10) : null;
      if (lbl) {
        const entry = {
          number: Number.isFinite(num) ? num : (pack.items.length + 1),
          label: lbl,
          column: (pinned >= 1 && pinned <= 5) ? pinned : null,
          imageRef: imgUrl
        };
        if (!imgUrl && rawImg) {
          entry._csvImageHint = rawImg;
        }
        pack.items.push(entry);
        added++;
      }
    });

    let autoMatched = 0;
    if (added > 0) {
      try {
        const res = await Api.request('/curated/list?folder=' + encodeURIComponent(pack.slug || ''));
        if (res.images && res.images.length > 0) {
          autoMatched = matchCuratedImagesToItems(pack.items, res.images);
        }
      } catch (e2) {}
    }

    scheduleCatalogSave();
    renderCatalogBuilderTab();
    toast('Imported ' + added + ' catalog item(s) from CSV' + (autoMatched > 0 ? (' · auto-linked ' + autoMatched + ' server image(s)!') : '.'), 'ok');
  });

  $('btnCatExportCsv').addEventListener('click', () => {
    const pack = state.activeCatalogPack;
    if (!pack) return;
    const rows = ['number,label,image_url,column'];
    (pack.items || []).forEach((it) => {
      const q = (s) => '"' + String(s ?? '').replace(/"/g, '""') + '"';
      rows.push([it.number, q(it.label), q(it.imageRef || ''), it.column || ''].join(','));
    });
    const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (pack.slug || 'catalog-pack') + '.csv';
    a.click();
  });
  } // end if (_catSel)

  $('addItemForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const lib = getActiveLib();
    if (!lib) return;
    const num = parseInt($('addNum').value, 10);
    const lbl = $('addLabel').value.trim();
    const col = $('addCol').value ? parseInt($('addCol').value, 10) : null;
    const url = $('addImageUrl').value.trim();
    if (!Number.isFinite(num) || !lbl) return;
    if (url && !isAllowedImageRef(url)) return toast('Image URL must start with https://', 'err');
    if (!confirmSeedInvalidationIfNeeded('Adding a new item')) return;

    lib.items.push({ number: num, label: lbl, column: col, imageRef: url });
    $('addNum').value = String(num + 1);
    $('addLabel').value = '';
    $('addImageUrl').value = '';
    $('addImgPreviewWrap').style.display = 'none';
    scheduleLibrarySave(true);
    renderLibraryTab();
  });

  $('btnResetAutoCols').addEventListener('click', () => {
    const lib = getActiveLib();
    if (!lib) return;
    if (!confirmSeedInvalidationIfNeeded('Resetting all columns to Auto')) return;
    (lib.items || []).forEach((it) => { it.column = null; });
    scheduleLibrarySave(true);
    renderLibraryTab();
  });

  if ($('btnShuffleItems')) {
    $('btnShuffleItems').addEventListener('click', async () => {
      const lib = getActiveLib();
      if (!lib || !Array.isArray(lib.items) || lib.items.length < 2) return;
      const isReadOnly = lib.sourceCatalogPackId != null || lib.sourcePackId != null;
      if (isReadOnly && !lib.allowShuffle) return;
      if (!confirmSeedInvalidationIfNeeded('Shuffling items')) return;

      if (isReadOnly) {
        const btn = $('btnShuffleItems');
        if (btn) btn.disabled = true;
        try {
          const res = await Api.request('/libraries/shuffle', {
            method: 'POST',
            body: { libraryId: lib.id, clearPaperSeeds: true }
          });
          if (res.library) {
            const idx = state.libraries.findIndex((l) => l.id === lib.id);
            if (idx !== -1) state.libraries[idx] = res.library;
          }
          renderLibraryTab();
          updatePaperSeedIndicators();
          toast('Shuffled ' + lib.items.length + ' items into randomized columns.', 'ok');
        } catch (err) {
          toast('Could not shuffle library: ' + err.message, 'err');
        } finally {
          if (btn) btn.disabled = false;
        }
        return;
      }

      const items = lib.items;
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = items[i];
        items[i] = items[j];
        items[j] = tmp;
      }
      items.forEach((it, idx) => {
        it.number = idx + 1;
        it.column = null;
      });
      scheduleLibrarySave(true);
      renderLibraryTab();
      toast('Shuffled ' + items.length + ' items into randomized columns.', 'ok');
    });
  }

  $('btnClearItems').addEventListener('click', () => {
    const lib = getActiveLib();
    if (!lib || lib.items.length === 0) return;
    if (!window.confirm('Clear all ' + lib.items.length + ' items from "' + lib.name + '"?')) return;
    lib.items = [];
    lib.paperSeeds = [];
    scheduleLibrarySave(true);
    renderLibraryTab();
  });

  $('itemSearchInput').addEventListener('input', renderLibraryTab);

  // RFC-4180 CSV Import/Export (Tab 1: User Libraries)
  $('btnImportCsv').addEventListener('click', () => $('csvFileInput').click());
  $('csvFileInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    const lib = getActiveLib();
    if (!file || !lib) return;
    if (!confirmSeedInvalidationIfNeeded('Importing CSV items')) return;
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
    const parsedItems = [];
    const invalidCols = [];
    let skippedImgs = 0;
    lines.forEach((line, idx) => {
      const cols = parseCsvLine(line);
      if (idx === 0 && /label/i.test(cols.join(','))) return;
      const rawCol = (cols[3] || '').trim();
      let pinned = null;
      if (rawCol !== '') {
        if (!/^[1-5]$/.test(rawCol)) {
          invalidCols.push({ row: idx + 1, value: rawCol });
          return;
        }
        pinned = parseInt(rawCol, 10);
      }
      const num = parseInt(cols[0], 10);
      const lbl = cols[1] || cols[0] || '';
      const rawImg = (cols[2] || '').trim();
      const imgAllowed = !rawImg || isAllowedImageRef(rawImg);
      if (rawImg && !imgAllowed) skippedImgs++;
      const imgUrl = imgAllowed ? rawImg : '';
      if (lbl) {
        parsedItems.push({
          number: Number.isFinite(num) ? num : (lib.items.length + parsedItems.length + 1),
          label: lbl,
          column: pinned,
          imageRef: imgUrl
        });
      }
    });

    if (invalidCols.length > 0) {
      const sample = invalidCols.slice(0, 5).map((e) => 'Row ' + e.row + ': "' + e.value + '"').join('\n');
      const more = invalidCols.length > 5 ? ('\n…and ' + (invalidCols.length - 5) + ' more row(s).') : '';
      window.alert(
        'CSV import cancelled — invalid value in the "column" field.\n\n' +
        'The "column" field is optional, but when present it must be a number from 1 to 5 (or blank).\n\n' +
        sample + more
      );
      toast('CSV import cancelled: "column" values must be 1–5 or blank.', 'err');
      return;
    }

    parsedItems.forEach((it) => lib.items.push(it));
    const added = parsedItems.length;

    scheduleLibrarySave(true);
    renderLibraryTab();
    const skippedNote = skippedImgs > 0
      ? (' (' + skippedImgs + ' invalid image link' + (skippedImgs === 1 ? '' : 's') + ' skipped)')
      : '';
    toast('Imported ' + added + ' item(s) from CSV.' + skippedNote, 'ok');
  });

  if ($('btnCsvTemplate')) {
    $('btnCsvTemplate').addEventListener('click', () => {
      const csv = [
        'number,label,image_url,column',
        '1,Sample Item One,https://example.com/image.jpg,',
        '2,Sample Text Only Item,,1'
      ].join('\n');
      const blob = new Blob([csv], { type: 'text/csv' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'bingo-items-template.csv';
      a.click();
    });
  }

  function exportActiveLibraryCsv() {
    const lib = getActiveLib();
    if (!lib) return;
    if (lib.sourceCatalogPackId != null || lib.sourcePackId != null) {
      toast('Official catalog packs cannot be exported as CSV.', 'warn');
      return;
    }
    const rows = ['number,label,image_url,column'];
    (lib.items || []).forEach((it) => {
      const q = (s) => '"' + String(s ?? '').replace(/"/g, '""') + '"';
      rows.push([it.number, q(it.label), q(it.imageRef || ''), it.column || ''].join(','));
    });
    const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (lib.slug || 'library') + '.csv';
    a.click();
  }
  $('btnExportCsv').addEventListener('click', exportActiveLibraryCsv);

  // Designer controls
  function bindTemplateField(id, prop, parseFn) {
    const el = $(id);
    const evt = (el.tagName === 'SELECT' || el.type === 'checkbox') ? 'change' : 'input';
    el.addEventListener(evt, () => {
      const lib = getActiveLib();
      if (!lib) return;
      const t = getEffectiveTemplate(lib);
      t[prop] = parseFn ? parseFn(el) : (el.type === 'checkbox' ? el.checked : el.value);
      lib.template = t;
      if (id === 'tplFontScale') $('valFontScale').textContent = Math.round(t.fontScale * 100) + '%';
      renderDesignerPreview();
      scheduleLibrarySave(false);
    });
  }

  function toggleActiveLibFreeSpace(nextChecked) {
    const lib = getActiveLib();
    if (!lib) return;
    if (!nextChecked && (lib.items || []).length < 25) {
      $('tplFreeSpace').checked = true;
      $('libFreeSpaceToggle').checked = true;
      return;
    }
    if (!confirmSeedInvalidationIfNeeded('Toggling FREE Center Space')) {
      $('tplFreeSpace').checked = Boolean(lib.hasFreeSpace);
      $('libFreeSpaceToggle').checked = Boolean(lib.hasFreeSpace);
      return;
    }
    lib.hasFreeSpace = Boolean(nextChecked);
    if (!(state.activeSession && Number(state.activeSession.libraryId) === Number(lib.id))) {
      state.sessionHasFreeSpace = lib.hasFreeSpace;
    }
    $('tplFreeSpace').checked = lib.hasFreeSpace;
    $('libFreeSpaceToggle').checked = lib.hasFreeSpace;
    lib.template = Object.assign(getEffectiveTemplate(lib), { freeSpace: lib.hasFreeSpace });
    renderDesignerPreview();
    renderLibraryTab();
    renderCallerTab();
    scheduleLibrarySave(true);
    broadcastDisplayState();
  }

  $('tplFreeSpace').addEventListener('change', () => toggleActiveLibFreeSpace($('tplFreeSpace').checked));
  $('libFreeSpaceToggle').addEventListener('change', () => toggleActiveLibFreeSpace($('libFreeSpaceToggle').checked));

  // Plan & Upgrade modal listeners
  $('planPill').addEventListener('click', () => {
    if (isProUser()) {
      switchTab('settings');
    } else {
      openProUpgradeModal();
    }
  });
  $('btnDesignerUpgradePro').addEventListener('click', openProUpgradeModal);
  $('btnSettingsUpgradePro').addEventListener('click', openProUpgradeModal);
  if ($('btnPricingUpgradePro')) $('btnPricingUpgradePro').addEventListener('click', openProUpgradeModal);
  $('btnAdUpgradePro').addEventListener('click', openProUpgradeModal);
  $('btnCloseProModal').addEventListener('click', () => { $('proUpgradeModal').style.display = 'none'; });
  $('btnProModalDone').addEventListener('click', () => { $('proUpgradeModal').style.display = 'none'; });

  bindTemplateField('tplFreeText', 'freeText');
  bindTemplateField('tplFreeBg', 'freeBgColor');
  bindTemplateField('tplFreeColor', 'freeTextColor');
  bindTemplateField('tplHeaderTitle', 'headerTitle');
  bindTemplateField('tplSubtitle', 'headerSubtitle');
  bindTemplateField('tplFontFamily', 'fontFamily');
  bindTemplateField('tplCellMode', 'cellContentMode');
  bindTemplateField('tplBgColor', 'cardBgColor');
  bindTemplateField('tplHeaderColor', 'headerColor');
  bindTemplateField('tplColBg', 'columnHeaderBg');
  bindTemplateField('tplColText', 'columnHeaderText');
  bindTemplateField('tplCellBg', 'cellBgColor');
  bindTemplateField('tplTextColor', 'textColor');
  bindTemplateField('tplGridBorderColor', 'gridBorderColor');
  bindTemplateField('tplFontScale', 'fontScale', (el) => parseFloat(el.value) || 1);
  bindTemplateField('tplPagePreset', 'pagePreset');
  bindTemplateField('tplOrientation', 'orientation');
  bindTemplateField('pdfCardCount', 'cardCount', (el) => Math.max(1, Math.min(500, parseInt(el.value, 10) || 20)));

  $('btnPerPage1').addEventListener('click', () => {
    if (!isProUser()) return;
    const lib = getActiveLib(); if (!lib) return;
    lib.template = Object.assign(getEffectiveTemplate(lib), { cardsPerPage: 1 });
    syncDesignerControls(); renderDesignerPreview(); scheduleLibrarySave(false);
  });
  $('btnPerPage2').addEventListener('click', () => {
    if (!isProUser()) return;
    const lib = getActiveLib(); if (!lib) return;
    lib.template = Object.assign(getEffectiveTemplate(lib), { cardsPerPage: 2 });
    syncDesignerControls(); renderDesignerPreview(); scheduleLibrarySave(false);
  });
  $('btnShufflePreview').addEventListener('click', () => {
    state.previewSeed = Core.cryptoRandomInt(100000, 999999);
    renderDesignerPreview();
  });
  $('btnGeneratePdf').addEventListener('click', handleGeneratePdf);
  $('btnDownloadSeeds').addEventListener('click', () => {
    const lib = getActiveLib();
    const seeds = state.lastGeneratedSeeds.length ? state.lastGeneratedSeeds : ((lib && lib.paperSeeds) || []);
    const blob = new Blob(['seed\n' + seeds.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = ((lib && lib.slug) || 'bingo') + '-seeds.csv';
    a.click();
  });
  if ($('pdfCardCount')) {
    $('pdfCardCount').addEventListener('input', updatePdfQuotaPreview);
  }
  if ($('btnClearPaperSeeds')) {
    $('btnClearPaperSeeds').addEventListener('click', async () => {
      const lib = getActiveLib();
      if (!lib || !lib.paperSeeds || lib.paperSeeds.length === 0) return;
      if (!window.confirm('Clear all ' + lib.paperSeeds.length + ' registered paper seeds for "' + lib.name + '"? Old printed cards will no longer pass verification.')) return;
      try {
        await Api.request('/libraries/paper-seeds/clear', { method: 'POST', body: { libraryId: lib.id } });
        lib.paperSeeds = [];
        lib.paperSeedCount = 0;
        updatePaperSeedIndicators();
        refreshQuotaUsage();
        refreshPaperSeedBundles(lib.id);
        toast('Cleared registered paper seeds.', 'ok');
      } catch (err) {
        toast(err.message, 'err');
      }
    });
  }

  // Caller controls
  $('btnCastToTv').addEventListener('click', () => {
    if (!isAttachedToActiveLibrary() && !(Cast && Cast.isConnected())) return;
    if (!getEffectiveCastAppId()) {
      toast('Chromecast is not configured for this site. An administrator can set the Cast Receiver App ID in Admin → Site Settings.', 'err');
      return;
    }
    if (Cast) Cast.toggleCast();
  });
  const chkDisableElectronic = $('chkDisableElectronic');
  if (chkDisableElectronic) {
    chkDisableElectronic.addEventListener('change', () => {
      state.showQrLobby = effectiveShowQrLobby();
      renderPhoneCardsPanel();
      renderRoomStripAndCollapse(getActiveLib());
      if (isAttachedToActiveLibrary()) {
        postCallerState({ showQrLobby: state.showQrLobby });
      } else {
        broadcastDisplayState();
      }
    });
  }
  const chkShowCallColumn = $('chkShowCallColumn');
  const chkWaitShowCallColumn = $('chkWaitShowCallColumn');
  const chkShowCallLabel = $('chkShowCallLabel');
  const chkWaitShowCallLabel = $('chkWaitShowCallLabel');
  const chkDispShowNum = $('dispShowNum');
  const chkDispIncludeCurrent = $('dispIncludeCurrent');
  const lblDispIncludeCurrent = $('lblDispIncludeCurrent');
  const callerTextOnlyWarning = $('callerTextOnlyWarning');

  const libShowCallColumn = $('libShowCallColumn');
  const libWaitShowCallColumn = $('libWaitShowCallColumn');
  const libShowCallLabel = $('libShowCallLabel');
  const libWaitShowCallLabel = $('libWaitShowCallLabel');
  const libShowCallNumber = $('libShowCallNumber');
  const libIncludeCurrentInHistory = $('libIncludeCurrentInHistory');
  const libTextOnlyWarning = $('libTextOnlyWarning');
  const libCallRevealToggle = $('libCallRevealToggle');
  const libCallRevealBody = $('libCallRevealBody');
  const libCallRevealCaret = $('libCallRevealCaret');

  if (libCallRevealToggle && libCallRevealBody) {
    const toggleLibReveal = () => {
      const willCollapse = !libCallRevealBody.classList.contains('is-collapsed');
      libCallRevealBody.classList.toggle('is-collapsed', willCollapse);
      libCallRevealToggle.setAttribute('aria-expanded', willCollapse ? 'false' : 'true');
      if (libCallRevealCaret) libCallRevealCaret.textContent = willCollapse ? '▸' : '▾';
    };
    libCallRevealToggle.addEventListener('click', toggleLibReveal);
    libCallRevealToggle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleLibReveal();
      }
    });
  }

  // Collapsible 5-Column Customization Bar (collapsed by default unless a column is short)
  const columnsBarToggle = $('columnsBarToggle');
  const columnsBarBody = $('columnsBarBody');
  const columnsBarCaret = $('columnsBarCaret');
  let columnsBarManualOverride = null; // 'expanded' | 'collapsed' | null
  let columnsBarOverrideLibId = null;

  function syncColumnsBarCollapseState(lib, val) {
    if (!columnsBarToggle || !columnsBarBody) return;
    const libId = lib ? lib.id : null;
    if (libId !== columnsBarOverrideLibId) {
      columnsBarOverrideLibId = libId;
      columnsBarManualOverride = null;
    }
    const autoExpand = Boolean(val && !val.valid);
    const expanded = columnsBarManualOverride === 'expanded'
      ? true
      : (columnsBarManualOverride === 'collapsed' ? false : autoExpand);
    columnsBarBody.classList.toggle('is-collapsed', !expanded);
    columnsBarToggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    if (columnsBarCaret) columnsBarCaret.textContent = expanded ? '▾' : '▸';
  }
  if (columnsBarToggle && columnsBarBody) {
    const toggleColumnsBar = () => {
      const currentlyCollapsed = columnsBarBody.classList.contains('is-collapsed');
      columnsBarManualOverride = currentlyCollapsed ? 'expanded' : 'collapsed';
      columnsBarOverrideLibId = state.activeLibId;
      syncColumnsBarCollapseState(getActiveLib(), null);
    };
    columnsBarToggle.addEventListener('click', toggleColumnsBar);
    columnsBarToggle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleColumnsBar();
      }
    });
  }

  // Library toolbar overflow menu (Duplicate / Rename / Delete)
  const btnLibMoreMenu = $('btnLibMoreMenu');
  const libMoreMenu = $('libMoreMenu');
  if (btnLibMoreMenu && libMoreMenu) {
    btnLibMoreMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !libMoreMenu.classList.contains('open');
      libMoreMenu.classList.toggle('open', willOpen);
      btnLibMoreMenu.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
    document.addEventListener('click', (e) => {
      if (!libMoreMenu.classList.contains('open')) return;
      if (!libMoreMenu.contains(e.target) && e.target !== btnLibMoreMenu) {
        closeLibMoreMenu();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeLibMoreMenu();
    });
  }

  // Collapsible Add Item card (collapsed by default on mobile <= 760px, expanded on desktop)
  const addItemToggle = $('addItemToggle');
  const addItemBody = $('addItemBody');
  const addItemCaret = $('addItemCaret');
  const addItemMobileMq = window.matchMedia ? window.matchMedia('(max-width: 760px)') : null;
  let addItemManualOverride = null; // 'expanded' | 'collapsed' | null

  function syncAddItemCollapseState() {
    if (!addItemToggle || !addItemBody) return;
    const isMobile = Boolean(addItemMobileMq && addItemMobileMq.matches);
    const expanded = addItemManualOverride === 'expanded'
      ? true
      : (addItemManualOverride === 'collapsed' ? false : !isMobile);
    addItemBody.classList.toggle('is-collapsed', !expanded);
    addItemToggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    if (addItemCaret) addItemCaret.textContent = expanded ? '▾' : '▸';
  }
  syncAddItemCollapseState();
  if (addItemMobileMq) {
    const onAddItemMqChange = () => {
      addItemManualOverride = null;
      syncAddItemCollapseState();
    };
    if (addItemMobileMq.addEventListener) addItemMobileMq.addEventListener('change', onAddItemMqChange);
    else if (addItemMobileMq.addListener) addItemMobileMq.addListener(onAddItemMqChange);
  }
  if (addItemToggle && addItemBody) {
    const toggleAddItem = () => {
      const currentlyCollapsed = addItemBody.classList.contains('is-collapsed');
      addItemManualOverride = currentlyCollapsed ? 'expanded' : 'collapsed';
      syncAddItemCollapseState();
    };
    addItemToggle.addEventListener('click', toggleAddItem);
    addItemToggle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleAddItem();
      }
    });
  }

  function countTextOnlyItems(lib) {
    const items = lib && Array.isArray(lib.items) ? lib.items : [];
    let count = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const img = it && (it.imageRef || it.imageUrl || it.img || it.image);
      if (!String(img || '').trim()) count++;
    }
    return count;
  }
  function syncLabelRevealControls() {
    const showCol = state.showColumn !== false;
    const waitCol = Boolean(state.waitToShowColumn);
    const show = state.showLabel !== false;
    const waitLbl = Boolean(state.waitToShowLabel);
    const showNum = Boolean(state.showNumber);
    const incHist = state.includeCurrentInHistory !== false;

    // Live Caller checkboxes
    if (chkShowCallColumn) chkShowCallColumn.checked = showCol;
    if (chkWaitShowCallColumn) {
      chkWaitShowCallColumn.checked = waitCol;
      chkWaitShowCallColumn.disabled = !showCol;
    }
    if (chkShowCallLabel) chkShowCallLabel.checked = show;
    if (chkWaitShowCallLabel) {
      chkWaitShowCallLabel.checked = waitLbl;
      chkWaitShowCallLabel.disabled = !show;
    }
    if (chkDispShowNum) chkDispShowNum.checked = showNum;
    if (chkDispIncludeCurrent) {
      chkDispIncludeCurrent.disabled = false;
      chkDispIncludeCurrent.checked = incHist;
    }
    if (lblDispIncludeCurrent) {
      lblDispIncludeCurrent.style.opacity = '';
      lblDispIncludeCurrent.title = '';
    }

    // Library tab checkboxes (always enabled even on read-only catalog packs;
    // only Wait checkboxes disable when their parent Show checkbox is off)
    if (libShowCallColumn) {
      libShowCallColumn.disabled = false;
      libShowCallColumn.checked = showCol;
    }
    if (libWaitShowCallColumn) {
      libWaitShowCallColumn.checked = waitCol;
      libWaitShowCallColumn.disabled = !showCol;
    }
    if (libShowCallLabel) {
      libShowCallLabel.disabled = false;
      libShowCallLabel.checked = show;
    }
    if (libWaitShowCallLabel) {
      libWaitShowCallLabel.checked = waitLbl;
      libWaitShowCallLabel.disabled = !show;
    }
    if (libShowCallNumber) {
      libShowCallNumber.disabled = false;
      libShowCallNumber.checked = showNum;
    }
    if (libIncludeCurrentInHistory) {
      libIncludeCurrentInHistory.disabled = false;
      libIncludeCurrentInHistory.checked = incHist;
    }

    // Text-only amber warning on both tabs
    const lib = getActiveLib();
    const textOnlyCount = countTextOnlyItems(lib);
    const labelRestricted = show === false || waitLbl;
    const warnMsg = (labelRestricted && textOnlyCount > 0)
      ? ('⚠️ ' + textOnlyCount + ' ' + (textOnlyCount === 1 ? 'item in this library is' : 'items in this library are') + ' text-only (no image) — their labels will still show immediately.')
      : '';
    [callerTextOnlyWarning, libTextOnlyWarning].forEach((el) => {
      if (!el) return;
      el.textContent = warnMsg;
      el.style.display = warnMsg ? 'block' : 'none';
    });
  }
  syncLabelRevealControls();

  function onShowColumnChange(val) {
    state.showColumn = Boolean(val);
    persistCallRevealPatch({ showColumn: state.showColumn });
  }
  function onWaitShowColumnChange(val) {
    state.waitToShowColumn = Boolean(val);
    persistCallRevealPatch({ waitToShowColumn: state.waitToShowColumn });
  }
  function onShowLabelChange(val) {
    state.showLabel = Boolean(val);
    persistCallRevealPatch({ showLabel: state.showLabel });
  }
  function onWaitShowLabelChange(val) {
    const next = Boolean(val);
    const wasOff = !state.waitToShowLabel;
    state.waitToShowLabel = next;
    const patch = { waitToShowLabel: next };
    if (wasOff && next) {
      state.includeCurrentInHistory = false;
      patch.includeCurrentInHistory = false;
    }
    persistCallRevealPatch(patch);
  }
  function onShowNumberChange(val) {
    state.showNumber = Boolean(val);
    persistCallRevealPatch({ showNumber: state.showNumber });
  }
  function onIncludeCurrentChange(val) {
    state.includeCurrentInHistory = Boolean(val);
    persistCallRevealPatch({ includeCurrentInHistory: state.includeCurrentInHistory });
  }

  if (chkShowCallColumn) chkShowCallColumn.addEventListener('change', () => onShowColumnChange(chkShowCallColumn.checked));
  if (libShowCallColumn) libShowCallColumn.addEventListener('change', () => onShowColumnChange(libShowCallColumn.checked));
  if (chkWaitShowCallColumn) chkWaitShowCallColumn.addEventListener('change', () => onWaitShowColumnChange(chkWaitShowCallColumn.checked));
  if (libWaitShowCallColumn) libWaitShowCallColumn.addEventListener('change', () => onWaitShowColumnChange(libWaitShowCallColumn.checked));
  if (chkShowCallLabel) chkShowCallLabel.addEventListener('change', () => onShowLabelChange(chkShowCallLabel.checked));
  if (libShowCallLabel) libShowCallLabel.addEventListener('change', () => onShowLabelChange(libShowCallLabel.checked));
  if (chkWaitShowCallLabel) chkWaitShowCallLabel.addEventListener('change', () => onWaitShowLabelChange(chkWaitShowCallLabel.checked));
  if (libWaitShowCallLabel) libWaitShowCallLabel.addEventListener('change', () => onWaitShowLabelChange(libWaitShowCallLabel.checked));
  if (chkDispShowNum) chkDispShowNum.addEventListener('change', () => onShowNumberChange(chkDispShowNum.checked));
  if (libShowCallNumber) libShowCallNumber.addEventListener('change', () => onShowNumberChange(libShowCallNumber.checked));
  if (chkDispIncludeCurrent) chkDispIncludeCurrent.addEventListener('change', () => onIncludeCurrentChange(chkDispIncludeCurrent.checked));
  if (libIncludeCurrentInHistory) libIncludeCurrentInHistory.addEventListener('change', () => onIncludeCurrentChange(libIncludeCurrentInHistory.checked));

  // Timed Draws controls (matches Android CallerViewModel / LiveCallerScreen)
  function applyAutoDrawSeconds(rawSec, opts) {
    const o = opts || {};
    const clamped = Math.max(5, Math.min(60, parseInt(rawSec, 10) || 15));
    state.autoDrawSeconds = clamped;
    try { localStorage.setItem('bingo_auto_draw_seconds', String(clamped)); } catch (e) {}
    syncTimedDrawsUi();
    if (isAttachedToActiveLibrary()) {
      clearTimeout(state.autoDrawSecondsDebounceTimer);
      if (o.debounce) {
        state.autoDrawSecondsDebounceTimer = setTimeout(() => {
          postCallerState({ autoDrawSeconds: clamped });
        }, 300);
      } else {
        postCallerState({ autoDrawSeconds: clamped });
      }
    } else {
      broadcastDisplayState();
    }
  }
  const chkTimedDraws = $('chkTimedDraws');
  const rngTimedDrawsSeconds = $('rngTimedDrawsSeconds');
  const timedDrawsPresets = $('timedDrawsPresets');
  const btnPauseResume = $('btnPauseResume');
  const btnDismissPauseOverlay = $('btnDismissPauseOverlay');
  if (chkTimedDraws) {
    chkTimedDraws.addEventListener('change', () => {
      if (!isAttachedToActiveLibrary()) {
        chkTimedDraws.checked = Boolean(state.timedDrawsEnabled);
        return;
      }
      state.timedDrawsEnabled = Boolean(chkTimedDraws.checked);
      try { localStorage.setItem('bingo_timed_draws_enabled', String(state.timedDrawsEnabled)); } catch (e) {}
      syncTimedDrawsUi();
      postCallerState({ timedDrawsEnabled: state.timedDrawsEnabled });
    });
  }
  if (rngTimedDrawsSeconds) {
    rngTimedDrawsSeconds.addEventListener('input', () => {
      const v = Math.max(5, Math.min(60, parseInt(rngTimedDrawsSeconds.value, 10) || 15));
      const badge = $('timedDrawsSummaryBadge');
      if (badge) badge.textContent = state.timedDrawsEnabled ? (v + 's') : 'Off';
      applyAutoDrawSeconds(v, { debounce: true });
    });
    rngTimedDrawsSeconds.addEventListener('change', () => applyAutoDrawSeconds(rngTimedDrawsSeconds.value, { debounce: false }));
  }
  if (timedDrawsPresets) {
    timedDrawsPresets.addEventListener('click', (e) => {
      const chip = e.target.closest('.timed-preset-chip');
      if (!chip) return;
      applyAutoDrawSeconds(chip.dataset.seconds, { debounce: false });
    });
  }
  if (btnPauseResume) {
    btnPauseResume.addEventListener('click', () => {
      if (!isAttachedToActiveLibrary()) return;
      if (state.isPaused) {
        resumeHostGame();
      } else {
        pauseHostGame();
      }
    });
  }
  if (btnDismissPauseOverlay) {
    btnDismissPauseOverlay.addEventListener('click', dismissPauseOverlay);
  }
  syncTimedDrawsUi();
  $('btnLaunchDisplay').addEventListener('click', () => {
    if (!isAttachedToActiveLibrary()) return;
    const url = state.activeSession && state.activeSession.code
      ? ('../display/?code=' + encodeURIComponent(state.activeSession.code))
      : '../display/';
    const w = window.open(url, 'BingoStudioDisplay', 'width=1280,height=760');
    if (w) sync.registerPeerWindow(w);
    setTimeout(broadcastDisplayState, 600);
    refreshActiveSessionPlayers();
  });
  const btnStartNewRound = $('btnStartNewRound');
  if (btnStartNewRound) {
    btnStartNewRound.addEventListener('click', () => {
      publishGameCode({ forceNewCode: false, openQrPopup: false });
    });
  }
  const btnEndSessionCaller = $('btnEndSessionCaller');
  if (btnEndSessionCaller) {
    btnEndSessionCaller.addEventListener('click', () => {
      if (state.activeSession && state.activeSession.code) {
        endSessionByCode(state.activeSession.code, false);
      }
    });
  }
  const btnCallerStartNewSession = $('btnCallerStartNewSession');
  if (btnCallerStartNewSession) {
    btnCallerStartNewSession.addEventListener('click', () => {
      const code = $('callerResumeBanner').dataset.code;
      const ok = window.confirm(
        'Start a brand-new session for this library?\n\n' +
        'This will END session ' + (code || '') + ' for all connected players and audience displays.'
      );
      if (!ok) return;
      publishGameCode({ forceNewCode: true, openQrPopup: false });
    });
  }
  $('btnDrawNext').addEventListener('click', handleDrawNext);
  $('btnDismissOverlay').addEventListener('click', dismissOverlayAndResumeTimer);

  // Guided Library next-step CTAs
  const libCardThumbBtn = $('libCardThumbBtn');
  if (libCardThumbBtn) libCardThumbBtn.addEventListener('click', () => switchTab('designer'));
  const btnLibPrintCards = $('btnLibPrintCards');
  if (btnLibPrintCards) btnLibPrintCards.addEventListener('click', () => switchTab('designer'));
  const btnLibRunLiveGame = $('btnLibRunLiveGame');
  if (btnLibRunLiveGame) btnLibRunLiveGame.addEventListener('click', () => switchTab('caller'));

  // Quick Display Settings jump from Live Caller header
  const btnCallerDisplaySettings = $('btnCallerDisplaySettings');
  if (btnCallerDisplaySettings) {
    btnCallerDisplaySettings.addEventListener('click', () => {
      switchTab('settings');
      const target = $('dispTheme');
      if (target && target.scrollIntoView) {
        setTimeout(() => target.scrollIntoView({ behavior: 'smooth', block: 'center' }), 40);
      }
    });
  }

  // Room Summary Strip quick buttons
  const btnStripShowQr = $('btnStripShowQr');
  if (btnStripShowQr) {
    btnStripShowQr.addEventListener('click', () => {
      if (!state.activeSession) return;
      const lib = getActiveLib();
      const w = openQrPopupShell();
      renderQrIntoPopupOrModal(w, state.activeSession.code, lib ? lib.name : 'Ultimate Bingo Party');
    });
  }
  const callerRoomSetupToggle = $('callerRoomSetupToggle');
  if (callerRoomSetupToggle) {
    const toggleRoomSetup = () => {
      const body = $('callerPhoneCardsBody');
      const currentlyCollapsed = body ? body.classList.contains('is-collapsed') : false;
      state.roomSetupOverridePhase = getCurrentRoomPhaseKey();
      state.roomSetupManualOverride = currentlyCollapsed ? 'expanded' : 'collapsed';
      renderRoomStripAndCollapse(getActiveLib());
    };
    callerRoomSetupToggle.addEventListener('click', toggleRoomSetup);
    callerRoomSetupToggle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleRoomSetup();
      }
    });
  }

  // Collapsible Paper Card Verifier header
  const callerVerifierToggle = $('callerVerifierToggle');
  if (callerVerifierToggle) {
    const toggleVerifier = () => {
      const body = $('callerVerifierBody');
      const currentlyCollapsed = body ? body.classList.contains('is-collapsed') : true;
      const lib = getActiveLib();
      state.verifierOverrideLibId = lib ? Number(lib.id) : null;
      state.verifierManualOverride = currentlyCollapsed ? 'expanded' : 'collapsed';
      renderVerifierCollapseState(lib);
    };
    callerVerifierToggle.addEventListener('click', toggleVerifier);
    callerVerifierToggle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleVerifier();
      }
    });
  }

  // Collapsible Audience Call Reveal & Timed Draws headers
  const callerRevealToggle = $('callerRevealToggle');
  if (callerRevealToggle) {
    const toggleReveal = () => {
      const body = $('callerRevealBody');
      const currentlyCollapsed = body ? body.classList.contains('is-collapsed') : false;
      state.callRevealOverridePhase = getCurrentRoomPhaseKey();
      state.callRevealManualOverride = currentlyCollapsed ? 'expanded' : 'collapsed';
      renderCallerControlCollapseStates();
    };
    callerRevealToggle.addEventListener('click', toggleReveal);
    callerRevealToggle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleReveal();
      }
    });
  }
  const callerTimedDrawsToggle = $('callerTimedDrawsToggle');
  if (callerTimedDrawsToggle) {
    const toggleTimedDraws = () => {
      const body = $('callerTimedDrawsBody');
      const currentlyCollapsed = body ? body.classList.contains('is-collapsed') : false;
      state.timedDrawsOverridePhase = getCurrentRoomPhaseKey();
      state.timedDrawsManualOverride = currentlyCollapsed ? 'expanded' : 'collapsed';
      renderCallerControlCollapseStates();
    };
    callerTimedDrawsToggle.addEventListener('click', toggleTimedDraws);
    callerTimedDrawsToggle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleTimedDraws();
      }
    });
  }

  // Consolidated Lifecycle Bar + Trophy Summary + Overflow Menu
  const btnEndRoundTop = $('btnEndRoundTop');
  if (btnEndRoundTop) btnEndRoundTop.addEventListener('click', () => triggerEndRoundSummary());
  const btnPlayAgainKeepCards = $('btnPlayAgainKeepCards');
  if (btnPlayAgainKeepCards) btnPlayAgainKeepCards.addEventListener('click', () => handleResetGame(false, { keepCards: true }));
  const btnNewRoundNewCards = $('btnNewRoundNewCards');
  if (btnNewRoundNewCards) btnNewRoundNewCards.addEventListener('click', () => handleResetGame(false, { keepCards: false }));
  const btnChangeGameSummary = $('btnChangeGameSummary');
  if (btnChangeGameSummary) {
    btnChangeGameSummary.addEventListener('click', async () => {
      state.roundSummary = null;
      syncTimedDrawsUi();
      if (isAttachedToActiveLibrary()) {
        await postCallerState({ action: 'clear_round_summary' });
      }
      switchTab('library');
    });
  }
  const btnEndSessionSummary = $('btnEndSessionSummary');
  if (btnEndSessionSummary) {
    btnEndSessionSummary.addEventListener('click', () => {
      if (state.activeSession && state.activeSession.code) {
        endSessionByCode(state.activeSession.code);
      }
    });
  }

  const btnCallerMoreMenu = $('btnCallerMoreMenu');
  const callerMoreMenu = $('callerMoreMenu');
  if (btnCallerMoreMenu && callerMoreMenu) {
    btnCallerMoreMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !callerMoreMenu.classList.contains('open');
      callerMoreMenu.classList.toggle('open', willOpen);
      btnCallerMoreMenu.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
    document.addEventListener('click', (e) => {
      if (!callerMoreMenu.classList.contains('open')) return;
      if (!callerMoreMenu.contains(e.target) && e.target !== btnCallerMoreMenu) {
        closeCallerMoreMenu();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeCallerMoreMenu();
    });
  }
  const menuResetKeepCards = $('menuResetKeepCards');
  if (menuResetKeepCards) {
    menuResetKeepCards.addEventListener('click', () => {
      closeCallerMoreMenu();
      handleResetWithTrophyGuard(true);
    });
  }
  const menuNewRoundNewCards = $('menuNewRoundNewCards');
  if (menuNewRoundNewCards) {
    menuNewRoundNewCards.addEventListener('click', () => {
      closeCallerMoreMenu();
      handleResetWithTrophyGuard(false);
    });
  }
  $('btnVerifyCard').addEventListener('click', () => runCardVerification($('verifySeedInput').value, false, { triggerOverlay: true }));
  $('verifySeedInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runCardVerification($('verifySeedInput').value, false, { triggerOverlay: true }); });
  $('btnClearVerify').addEventListener('click', clearVerification);

  const callerFlashboardToggle = $('callerFlashboardToggle');
  if (callerFlashboardToggle) {
    const toggleFlashboard = () => {
      const card = $('callerFlashboardCard');
      if (!card) return;
      const collapsed = card.classList.toggle('flashboard-collapsed');
      callerFlashboardToggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      const caret = $('callerFlashboardCaret');
      if (caret) caret.textContent = collapsed ? '▸' : '▾';
    };
    callerFlashboardToggle.addEventListener('click', toggleFlashboard);
    callerFlashboardToggle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleFlashboard();
      }
    });
  }

  const callerHistoryToggle = $('callerHistoryToggle');
  if (callerHistoryToggle) {
    const toggleHistory = () => {
      const card = $('callerHistoryCard');
      if (!card) return;
      const collapsed = card.classList.toggle('history-collapsed');
      callerHistoryToggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      const caret = $('callerHistoryCaret');
      if (caret) caret.textContent = collapsed ? '▸' : '▾';
    };
    callerHistoryToggle.addEventListener('click', toggleHistory);
    callerHistoryToggle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleHistory();
      }
    });
  }

  // Phone Digital Cards & Live Session Controls
  $('btnOpenPricingSettings').addEventListener('click', () => {
    switchTab('settings');
    const card = $('settingsPricingCard');
    if (card && card.scrollIntoView) {
      setTimeout(() => card.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40);
    }
  });

  function applyPricingSettingChange(showMinToast) {
    const p = readPricingInputs(true);
    $('gameCardPrice').value = (p.cardPriceCents / 100).toFixed(2);
    $('gameMaxCardsPerPlayer').value = String(p.maxCardsPerPlayer);
    state.displayConfig.cardPriceCents = p.cardPriceCents;
    state.displayConfig.maxCardsPerPlayer = p.maxCardsPerPlayer;
    if (showMinToast && p.belowMin) {
      toast('Paid cards require a minimum price of $1.00 (click Free for $0.00).', 'err');
    }
    updatePricingSummaryHint();
    scheduleDisplaySettingsSave();
    schedulePricingRepublish();
  }

  $('btnSetCardFree').addEventListener('click', () => {
    $('gameCardPrice').value = '0.00';
    applyPricingSettingChange(false);
  });
  $('gameCardPrice').addEventListener('change', () => applyPricingSettingChange(true));
  $('gameCardPrice').addEventListener('input', updatePricingSummaryHint);
  $('gameMaxCardsPerPlayer').addEventListener('change', () => applyPricingSettingChange(false));
  $('gameMaxCardsPerPlayer').addEventListener('input', updatePricingSummaryHint);

  $('btnPublishGameCode').addEventListener('click', () => publishGameCode({ forceNewCode: false, openQrPopup: effectiveShowQrLobby() }));
  $('btnEndGameCode').addEventListener('click', () => {
    if (state.activeSession) endSessionByCode(state.activeSession.code, false);
  });

  $('btnShowQrPopup').addEventListener('click', () => {
    if (!state.activeSession) return;
    const lib = getActiveLib();
    const w = openQrPopupShell();
    renderQrIntoPopupOrModal(w, state.activeSession.code, lib ? lib.name : 'Ultimate Bingo Party');
  });

  function copyActiveJoinLink() {
    if (!state.activeSession) return;
    const url = buildJoinUrlFull(state.activeSession.code);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => toast('Copied join link!', 'ok')).catch(() => toast(url, 'ok'));
    } else {
      window.prompt('Copy Join Link:', url);
    }
  }
  $('btnCopyJoinLink').addEventListener('click', copyActiveJoinLink);
  $('btnQrModalCopy').addEventListener('click', copyActiveJoinLink);
  $('btnCloseQrModal').addEventListener('click', () => { $('qrFallbackModal').style.display = 'none'; });
  $('btnQrModalDone').addEventListener('click', () => { $('qrFallbackModal').style.display = 'none'; });

  $('btnLibResumeSession').addEventListener('click', async () => {
    const code = $('libraryResumeBanner').dataset.code;
    const sess = state.hostSessions.find((s) => s.code === code);
    if (sess) await attachSession(sess, { switchToCaller: true });
  });
  $('btnLibEndSession').addEventListener('click', () => {
    const code = $('libraryResumeBanner').dataset.code;
    if (code) endSessionByCode(code, false);
  });
  $('btnCallerResumeSession').addEventListener('click', async () => {
    const code = $('callerResumeBanner').dataset.code;
    const sess = state.hostSessions.find((s) => s.code === code);
    if (sess) await attachSession(sess, { switchToCaller: false });
  });
  const btnCallerSwitchActiveGame = $('btnCallerSwitchActiveGame');
  if (btnCallerSwitchActiveGame) {
    btnCallerSwitchActiveGame.addEventListener('click', async () => {
      const code = $('callerResumeBanner').dataset.code;
      const lib = getActiveLib();
      const bannerSess = state.hostSessions.find((s) => s.code === code);
      if (!code || !lib || !bannerSess) return;
      const nextRound = Math.max(1, Number(bannerSess.roundNumber || 1)) + 1;
      const ok = window.confirm(
        'Switch Game ' + code + ' to "' + lib.name + '"?\n\n' +
        'Starts Round ' + nextRound + ' on the same Game Code — connected players will automatically receive fresh cards from the new library.'
      );
      if (!ok) return;
      try {
        const res = await Api.request('/sessions/' + encodeURIComponent(code) + '/new-round', {
          method: 'POST',
          body: {
            libraryId: lib.id,
            hasFreeSpace: getEffectiveSessionFreeSpace(lib)
          }
        });
        const updatedSess = (res && res.session) ? res.session : Object.assign({}, bannerSess, {
          libraryId: lib.id,
          libraryName: lib.name,
          roundNumber: nextRound,
          started: false,
          drawnCount: 0,
          drawnKeys: []
        });
        const idx = state.hostSessions.findIndex((s) => s.code === code);
        if (idx >= 0) {
          state.hostSessions[idx] = Object.assign({}, state.hostSessions[idx], updatedSess);
        }
        state.activeSession = Object.assign({}, updatedSess);
        if (res && res.sessionState) {
          await applyAuthoritativeSessionState(res.sessionState);
        } else {
          state.sessionHasFreeSpace = typeof updatedSess.hasFreeSpace === 'boolean'
            ? updatedSess.hasFreeSpace
            : getEffectiveSessionFreeSpace(lib);
          state.drawnKeys = [];
          state.overlayState = null;
        }
        state.sessionSeedCounts = updatedSess.seedCounts || { paper: (lib.paperSeeds || []).length, mobile: 0, total: (lib.paperSeeds || []).length };
        clearVerification();
        saveLocalStudioState();
        renderLibraryTab();
        syncDesignerControls();
        renderCallerTab();
        renderPhoneCardsPanel();
        renderSessionBanners();
        broadcastDisplayState();
        await refreshActiveSessionLedger();
        toast('Game ' + code + ' switched to ' + lib.name + ' — Round ' + (updatedSess.roundNumber || nextRound), 'ok');
      } catch (err) {
        toast('Could not switch game library: ' + (err.message || err), 'err');
      }
    });
  }
  $('btnCallerEndBannerSession').addEventListener('click', () => {
    const code = $('callerResumeBanner').dataset.code;
    if (code) endSessionByCode(code, false);
  });

  // Global Display Settings bindings (saved to MySQL!)
  function bindDisplayCtrl(id, key, parseFn) {
    const el = $(id);
    const evt = (el.tagName === 'SELECT' || el.type === 'checkbox') ? 'change' : 'input';
    el.addEventListener(evt, () => {
      state.displayConfig[key] = parseFn ? parseFn(el) : (el.type === 'checkbox' ? el.checked : el.value);
      if (id === 'dispBoardFontScale') $('valDispBoardFontScale').textContent = Math.round(state.displayConfig.boardFontScale * 100) + '%';
      scheduleDisplaySettingsSave();
      broadcastDisplayState();
    });
  }
  bindDisplayCtrl('dispTheme', 'theme');
  bindDisplayCtrl('dispImageFit', 'imageFit');
  bindDisplayCtrl('dispBoardFontScale', 'boardFontScale', (el) => parseFloat(el.value) || 1);
  $('btnResetBoardFontScale').addEventListener('click', () => {
    state.displayConfig.boardFontScale = 1.0;
    syncDisplaySettingsUI();
    configureCastSender();
    scheduleDisplaySettingsSave();
    broadcastDisplayState();
  });
  bindDisplayCtrl('dispEnableBingoFlash', 'enableBingoFlash');
  if ($('dispShowVerifiedCard')) bindDisplayCtrl('dispShowVerifiedCard', 'showVerifiedCardOnDisplay');
  if ($('chkCallerDisqualifyOnFalseBingo')) bindDisplayCtrl('chkCallerDisqualifyOnFalseBingo', 'disqualifyOnFalseBingo');
  bindDisplayCtrl('dispBingoMsg', 'bingoMessage');
  bindDisplayCtrl('dispFlashSpeed', 'bingoFlashSpeed', (el) => parseFloat(el.value) || 0.65);
  bindDisplayCtrl('dispBingoColor', 'bingoColor');
  bindDisplayCtrl('dispNoBingoMsg', 'noBingoMessage');
  bindDisplayCtrl('dispNoBingoColor', 'noBingoColor');

  $('btnRefreshTokens').addEventListener('click', loadApiTokens);
  function renderAccountEmailStatus() {
    const eLbl = $('accountCurrentEmail');
    const badge = $('accountEmailStatusBadge');
    const resendBtn = $('btnResendAccountVerify');
    const email = (state.user && state.user.email) ? state.user.email : '';
    const verified = Boolean(state.user && state.user.emailVerifiedAt);
    if (eLbl) eLbl.textContent = email || '—';
    if (badge) {
      if (!email) {
        badge.style.display = 'none';
      } else if (verified) {
        badge.textContent = 'Verified ✓';
        badge.style.display = 'inline-block';
        badge.style.background = 'rgba(34,197,94,0.16)';
        badge.style.color = '#86efac';
        badge.style.border = '1px solid rgba(34,197,94,0.4)';
      } else {
        badge.textContent = 'Unverified';
        badge.style.display = 'inline-block';
        badge.style.background = 'rgba(245,158,11,0.18)';
        badge.style.color = '#fde68a';
        badge.style.border = '1px solid rgba(245,158,11,0.45)';
      }
    }
    if (resendBtn) {
      resendBtn.style.display = (email && !verified) ? 'inline-flex' : 'none';
    }
    const optCb = $('accountMarketingOptIn');
    if (optCb) {
      optCb.checked = Boolean(state.user && state.user.marketingOptIn);
    }
  }

  const _acctOptInCb = $('accountMarketingOptIn');
  if (_acctOptInCb) {
    _acctOptInCb.addEventListener('change', async () => {
      const nextVal = Boolean(_acctOptInCb.checked);
      _acctOptInCb.disabled = true;
      try {
        await Api.request('/auth/marketing-opt-in', { method: 'POST', body: { marketingOptIn: nextVal } });
        if (state.user) state.user.marketingOptIn = nextVal;
        toast(nextVal ? 'Email updates enabled.' : 'Unsubscribed from email updates.', 'ok');
      } catch (err) {
        _acctOptInCb.checked = !nextVal;
        toast(err.message, 'err');
      } finally {
        _acctOptInCb.disabled = false;
      }
    });
  }

  const _resendAcctBtn = $('btnResendAccountVerify');
  if (_resendAcctBtn) {
    _resendAcctBtn.addEventListener('click', async () => {
      const email = (state.user && state.user.email) ? state.user.email : '';
      if (!email) return;
      _resendAcctBtn.disabled = true;
      try {
        await Api.request('/auth/resend-verification', { method: 'POST', body: { login: email } });
        toast('Verification email sent! Check your inbox.', 'ok');
      } catch (err) {
        toast(err.message, 'err');
      } finally {
        _resendAcctBtn.disabled = false;
      }
    });
  }

  const _changeEmailForm = $('changeEmailForm');
  if (_changeEmailForm) {
    _changeEmailForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const newEmail = ($('changeEmailNew').value || '').trim().toLowerCase();
      const currentPassword = $('changeEmailPw').value || '';
      if (!newEmail) return toast('Please enter a valid email address.', 'err');
      const btn = $('btnChangeEmailSubmit');
      if (btn) btn.disabled = true;
      try {
        const res = await Api.request('/auth/change-email', {
          method: 'POST',
          body: { newEmail, currentPassword }
        });
        const updatedEmail = (res && res.email) ? res.email : newEmail;
        if (state.user) {
          state.user.email = updatedEmail;
          state.user.emailVerifiedAt = null;
        }
        renderAccountEmailStatus();
        $('changeEmailNew').value = '';
        $('changeEmailPw').value = '';
        toast('Email updated (unverified). Check your inbox to confirm your new address.', 'ok');
      } catch (err) {
        toast(err.message, 'err');
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }
  $('changePwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('newPw').value !== $('newPw2').value) return toast('New passwords do not match.', 'err');
    try {
      await Api.request('/auth/change-password', {
        method: 'POST',
        body: { currentPassword: $('curPw').value, newPassword: $('newPw').value }
      });
      $('curPw').value = ''; $('newPw').value = ''; $('newPw2').value = '';
      toast('Password updated!', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  const _deleteAccountForm = $('deleteAccountForm');
  if (_deleteAccountForm) {
    _deleteAccountForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pw = $('deleteAccountPw').value;
      const confirmed = $('deleteAccountConfirm').checked;
      if (!pw || !confirmed) {
        return toast('Enter your password and confirm deletion.', 'err');
      }
      if (!window.confirm('Permanently delete your Ultimate Bingo Party account and all libraries? This cannot be undone.')) {
        return;
      }
      const btn = $('btnDeleteAccountSubmit');
      if (btn) btn.disabled = true;
      try {
        await Api.request('/account/delete', {
          method: 'POST',
          body: { password: pw }
        });
        toast('Your account has been permanently deleted.', 'ok');
        state.user = null;
        state.libraries = [];
        state.activeLibId = null;
        state.hostSessions = [];
        state.activeSession = null;
        $('deleteAccountPw').value = '';
        $('deleteAccountConfirm').checked = false;
        await boot();
      } catch (err) {
        toast(err.message || 'Could not delete account.', 'err');
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  boot();
})();
