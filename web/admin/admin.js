(function () {
  'use strict';

  const API_BASE = '../api/v1';
  const $ = (id) => document.getElementById(id);

  const THEME_PRESETS = {
    midnight: {
      label: 'Midnight Blue',
      colors: { primary: '#3b82f6', bg: '#0b1020', card: '#121a2f', elev: '#192440', text: '#f1f5f9', muted: '#94a3b8' }
    },
    emerald: {
      label: 'Emerald Hall',
      colors: { primary: '#10b981', bg: '#071612', card: '#0d231d', elev: '#14332b', text: '#ecfdf5', muted: '#86b8a8' }
    },
    violet: {
      label: 'Royal Violet',
      colors: { primary: '#8b5cf6', bg: '#0f0a1d', card: '#19112f', elev: '#251a44', text: '#f5f3ff', muted: '#a99dc9' }
    },
    sunset: {
      label: 'Sunset Gold',
      colors: { primary: '#f59e0b', bg: '#161108', card: '#231b0e', elev: '#322714', text: '#fffbeb', muted: '#c7b287' }
    },
    bordeaux: {
      label: 'Red Wine',
      colors: { primary: '#be123c', bg: '#14090e', card: '#1f0f17', elev: '#2d1622', text: '#fff1f2', muted: '#caa5b0' }
    }
  };

  const COLOR_KEYS = [
    ['primary', 'Primary'],
    ['bg', 'Background'],
    ['card', 'Card'],
    ['elev', 'Elevated'],
    ['text', 'Text'],
    ['muted', 'Muted']
  ];

  const state = {
    actor: null,
    csrfToken: null,
    pending2faChallengeToken: null,
    totpSetupSecret: '',
    recoveryCodes: [],
    users: [],
    userFilter: 'all',
    userSearch: '',
    userPage: 1,
    userPageSize: 25,
    userTotal: 0,
    userTotalPages: 1,
    selectedUserDetail: null,
    packs: [],
    activePack: null,
    catFilter: 'all',
    catSearch: '',
    catPage: 1,
    catPageSize: 10,
    selectedPackIds: new Set(),
    uploadLimits: null,
    pendingZipFile: null,
    settings: null,
    draftPreset: 'midnight',
    draftColors: Object.assign({}, THEME_PRESETS.midnight.colors),
    inspUserId: null,
    inspUsername: '',
    inspLib: null,
    inspEditing: false,
    confirmCallback: null
  };

  function toast(msg, kind) {
    const el = document.createElement('div');
    el.className = 'toast' + (kind === 'ok' ? ' ok' : (kind === 'err' ? ' err' : ''));
    el.textContent = msg;
    $('toastStack').appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function isActorAdmin(user) {
    return Boolean(user && (user.isAdmin || user.role === 'owner' || user.role === 'admin'));
  }

  async function api(route, opts) {
    const o = Object.assign({ method: 'GET', credentials: 'same-origin', headers: {} }, opts || {});
    if (o.body && typeof o.body !== 'string' && !(o.body instanceof FormData)) {
      o.headers['Content-Type'] = 'application/json';
      o.body = JSON.stringify(o.body);
    }
    if (o.method !== 'GET' && state.csrfToken) {
      o.headers['X-CSRF-Token'] = state.csrfToken;
    }
    const resp = await fetch(API_BASE + route, o);
    const data = await resp.json().catch(() => ({ ok: false, error: 'Invalid server response.' }));
    if (!resp.ok || !data.ok) {
      const err = new Error((data && data.error) || ('Request failed (' + resp.status + ')'));
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    if (data.csrfToken) {
      state.csrfToken = data.csrfToken;
    }
    return data;
  }

  function openConfirm(title, message, okLabel, onConfirm, danger = true) {
    $('confirmTitle').textContent = title;
    $('confirmMessage').textContent = message;
    const btn = $('btnConfirmOk');
    btn.textContent = okLabel || 'Confirm';
    btn.className = 'btn btn-sm ' + (danger ? 'btn-danger' : 'btn-primary');
    state.confirmCallback = onConfirm;
    $('confirmModal').style.display = 'flex';
  }

  function closeConfirm() {
    $('confirmModal').style.display = 'none';
    state.confirmCallback = null;
  }

  $('btnConfirmClose').addEventListener('click', closeConfirm);
  $('btnConfirmCancel').addEventListener('click', closeConfirm);
  $('btnConfirmOk').addEventListener('click', async () => {
    const fn = state.confirmCallback;
    closeConfirm();
    if (typeof fn === 'function') {
      try {
        await fn();
      } catch (err) {
        toast(err.message, 'err');
      }
    }
  });

  function applyBrandEmblems(branding) {
    const url = branding && branding.logoUrl ? ('../' + branding.logoUrl.replace(/^\/+/, '')) : '';
    ['gateBrandEmblem', 'topbarBrandEmblem'].forEach((id) => {
      const el = $(id);
      if (!el) return;
      if (url && !/^https?:/i.test(branding.logoUrl)) {
        el.innerHTML = '<img src="' + esc(url) + '" alt="Logo" />';
      } else if (branding && branding.logoUrl && /^https?:/i.test(branding.logoUrl)) {
        el.innerHTML = '<img src="' + esc(branding.logoUrl) + '" alt="Logo" />';
      } else {
        el.textContent = (branding && branding.siteName ? branding.siteName.trim().charAt(0).toUpperCase() : 'B') || 'B';
      }
    });
  }

  // ==================== AUTH GATE ====================
  function showAuthError(msg) {
    const el = $('authError');
    if (!msg) {
      el.style.display = 'none';
      el.textContent = '';
    } else {
      el.style.display = 'block';
      el.textContent = msg;
    }
  }

  function showGate(mode, extra) {
    $('dashboardApp').style.display = 'none';
    $('authGate').style.display = 'flex';
    $('ownerSetupForm').style.display = mode === 'setup' ? 'flex' : 'none';
    $('adminLoginForm').style.display = mode === 'login' ? 'flex' : 'none';
    $('admin2faVerifyForm').style.display = mode === '2fa-verify' ? 'flex' : 'none';
    $('admin2faSetupCard').style.display = mode === '2fa-setup' ? 'block' : 'none';
    $('notAdminBox').style.display = mode === 'not-admin' ? 'block' : 'none';
    showAuthError('');

    if (mode === 'setup') {
      $('authTitle').textContent = 'Create Platform Owner Account';
      $('authSubtitle').textContent = 'First-time setup: the first account created becomes the Owner.';
    } else if (mode === 'login') {
      $('authTitle').textContent = 'Ultimate Bingo — Admin';
      $('authSubtitle').textContent = 'Sign in with an Owner or Admin account.';
    } else if (mode === '2fa-verify') {
      $('authTitle').textContent = 'Two-Factor Verification';
      $('authSubtitle').textContent = 'Enter the 6-digit code from your authenticator app or a one-time recovery code.';
    } else if (mode === '2fa-setup') {
      $('authTitle').textContent = 'Set Up Two-Factor Auth';
      $('authSubtitle').textContent = '2FA is required for all Owner and Admin accounts.';
    } else if (mode === 'not-admin') {
      $('authTitle').textContent = 'Admin Access Required';
      $('authSubtitle').textContent = '';
      $('notAdminUser').textContent = extra || 'user';
    }
  }

  function proTiersEnabled() {
    return Boolean((state.actor && state.actor.proTiersEnabled) || (state.settings && state.settings.proTiersEnabled));
  }

  let proPluginLoaded = false;

  function loadProAdminPlugin() {
    if (proPluginLoaded) return;
    proPluginLoaded = true;
    window.__UBP_ADMIN_HOOK__ = {
      api: api,
      showToast: toast,
      esc: esc,
      state: state,
      reloadSettings: loadSettings,
      reloadCatalogs: loadCatalogs
    };
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '../plugins/pro/pro.css?v=1';
    document.head.appendChild(link);
    const script = document.createElement('script');
    script.src = '../plugins/pro/admin-pro.js?v=1';
    document.body.appendChild(script);
  }

  function syncProTiersUi() {
    const enabled = proTiersEnabled();
    if (enabled) {
      loadProAdminPlugin();
    }
    const statProEl = $('statPro');
    if (statProEl && statProEl.closest('.stat-card')) {
      statProEl.closest('.stat-card').style.display = enabled ? '' : 'none';
    }
    document.querySelectorAll('.chip[data-filter="pro"], .chip[data-filter="free"]').forEach((el) => {
      el.style.display = enabled ? '' : 'none';
    });
    const planTh = document.querySelector('#usersListView table thead th[data-col="plan"]');
    if (planTh) planTh.style.display = enabled ? '' : 'none';
    const detailPlanWrap = $('detailPlanToggle') ? $('detailPlanToggle').closest('.switch-wrap') : null;
    if (detailPlanWrap) detailPlanWrap.style.display = enabled ? '' : 'none';
    document.querySelectorAll('.cat-filter-chip[data-cat-filter="pro"]').forEach((el) => {
      el.style.display = enabled ? '' : 'none';
    });
    const proOpt = document.querySelector('#catPackTier option[value="pro"]');
    if (proOpt) {
      proOpt.style.display = enabled ? '' : 'none';
      proOpt.disabled = !enabled;
    }
    if (!enabled && (state.userFilter === 'pro' || state.userFilter === 'free')) {
      state.userFilter = 'all';
    }
  }

  // ==================== TAB 1: USERS ====================
  let userSearchDebounceTimer = null;

  async function loadUsersList() {
    const params = new URLSearchParams();
    params.set('filter', state.userFilter || 'all');
    params.set('page', String(state.userPage || 1));
    params.set('pageSize', String(state.userPageSize || 25));
    const q = (state.userSearch || '').trim();
    if (q) params.set('q', q);

    const us = await api('/admin/users?' + params.toString());
    state.users = us.users || [];
    const pg = us.pagination || {};
    state.userPage = Number(pg.page) || 1;
    state.userPageSize = Number(pg.pageSize) || state.userPageSize || 25;
    state.userTotal = Number(pg.total) || state.users.length;
    state.userTotalPages = Math.max(1, Number(pg.totalPages) || 1);
    renderUsersTable();
  }

  async function loadOverviewAndUsers() {
    const [ov] = await Promise.all([
      api('/admin/overview'),
      loadUsersList()
    ]);
    syncProTiersUi();
    const o = ov.overview || {};
    $('statUsers').textContent = String(o.usersTotal || 0);
    $('statUsersSub').textContent = (o.usersActive || 0) + ' active · ' + (o.usersSuspended || 0) + ' suspended';
    $('statPro').textContent = String(o.usersPro || 0);
    $('statLiveNow').textContent = String(o.activeSessionsTotal || 0);
    $('statTokensSub').textContent = (o.activeApiTokens || 0) + ' Android tokens active';
    $('statTotalGames').textContent = String(o.totalGamesPlayed || 0);
    $('statLibrariesSub').textContent = (o.librariesTotal || 0) + ' libraries created';
  }

  function confirmDeleteUser(u, onDeleted) {
    openConfirm(
      '⚠️ Permanently Delete User?',
      'This will permanently delete @' + u.username + ' (' + u.email + '), including ALL their custom libraries, paper card seeds, active sessions, and app tokens. Any active Pro subscription will be cancelled immediately. This action CANNOT be undone.',
      'Permanently Delete',
      async () => {
        await api('/admin/users/delete', { method: 'POST', body: { userId: u.id } });
        toast('Deleted user ' + u.username + ' (' + u.email + ')', 'ok');
        if (typeof onDeleted === 'function') await onDeleted();
      },
      true
    );
  }

  function renderUsersTable() {
    const showProCol = proTiersEnabled();
    const list = state.users || [];

    const total = state.userTotal || 0;
    const page = state.userPage || 1;
    const pageSize = state.userPageSize || 25;
    const totalPages = Math.max(1, state.userTotalPages || 1);
    const startIdx = total === 0 ? 0 : ((page - 1) * pageSize + 1);
    const endIdx = total === 0 ? 0 : Math.min(total, startIdx + list.length - 1);
    if ($('usersPageSummary')) {
      $('usersPageSummary').textContent = total === 0
        ? 'Showing 0 users'
        : ('Showing ' + startIdx + '–' + endIdx + ' of ' + total + ' user' + (total === 1 ? '' : 's'));
    }
    if ($('usersPageIndicator')) {
      $('usersPageIndicator').textContent = 'Page ' + page + ' of ' + totalPages;
    }
    if ($('btnUsersPrevPage')) $('btnUsersPrevPage').disabled = page <= 1;
    if ($('btnUsersNextPage')) $('btnUsersNextPage').disabled = page >= totalPages;

    const tbody = $('usersTableBody');
    if (list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="' + (showProCol ? '8' : '7') + '" class="empty-cell">No matching users.</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    list.forEach((u) => {
      const isOwner = u.role === 'owner';
      const isAdmin = u.role === 'admin';
      const isSelf = state.actor && Number(state.actor.id) === Number(u.id);
      const isPro = isOwner || u.plan === 'pro';
      const canSell = Boolean(u.canSellCards);
      const roleClass = isOwner ? 'pill-owner' : (isAdmin ? 'pill-admin' : 'pill-user');
      const liveHtml = u.activeSession
        ? '<span class="pill pill-live">🟢 LIVE · ' + esc(u.activeSession.code) + '</span>'
        : '<span class="muted">—</span>';

      const planCellHtml = showProCol
        ? ('<td><label class="switch-wrap" title="Toggle Free ↔ Pro">' +
          '<span class="switch-lbl">Free</span>' +
          '<input type="checkbox" class="toggle-input plan-toggle"' + (isPro ? ' checked' : '') + (isOwner ? ' disabled' : '') + ' />' +
          '<span class="toggle-slider"></span>' +
          '<span class="switch-lbl">Pro</span></label></td>')
        : '';

      const sellerCellHtml =
        '<td><label class="switch-wrap" title="Authorize or revoke card selling">' +
        '<input type="checkbox" class="toggle-input seller-toggle"' + (canSell ? ' checked' : '') + ' />' +
        '<span class="toggle-slider"></span>' +
        '<span class="switch-lbl">' + (canSell ? 'Yes' : 'No') + '</span></label></td>';

      const deleteBtnHtml = (!isOwner && !isSelf)
        ? '<button class="btn btn-sm btn-danger btn-delete-user" type="button" title="Permanently delete user">🗑</button>'
        : '';

      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td><button class="user-link" type="button">' + esc(u.username) + '</button>' +
          '<div class="muted" style="font-size:12px;">' + esc(u.email) + '</div></td>' +
        '<td><span class="pill ' + roleClass + '">' + esc(u.role) + '</span></td>' +
        planCellHtml +
        sellerCellHtml +
        '<td><span class="pill ' + (u.status === 'active' ? 'pill-active' : 'pill-suspended') + '">' + esc(u.status) + '</span></td>' +
        '<td>' + liveHtml + '</td>' +
        '<td>' + String(u.gamesPlayed || 0) + '</td>' +
        '<td><div class="row-actions">' +
          '<button class="btn btn-sm btn-send-reset" type="button"' + (state.settings && state.settings.emailConfigured ? '' : ' disabled') + ' title="' + (state.settings && state.settings.emailConfigured ? 'Send password reset link' : 'Configure Email Gateway in Settings') + '">🔑 Send Reset</button>' +
          '<button class="btn btn-sm btn-primary btn-details" type="button">Details →</button>' +
          deleteBtnHtml +
        '</div></td>';

      tr.querySelector('.user-link').addEventListener('click', () => openUserDetail(u.id));
      tr.querySelector('.btn-details').addEventListener('click', () => openUserDetail(u.id));
      const delBtn = tr.querySelector('.btn-delete-user');
      if (delBtn) {
        delBtn.addEventListener('click', () => {
          confirmDeleteUser(u, loadOverviewAndUsers);
        });
      }
      const resetBtn = tr.querySelector('.btn-send-reset');
      resetBtn.addEventListener('click', () => {
        openConfirm(
          'Send Password Reset Link?',
          'Email a 30-minute single-use password reset link to ' + u.username + ' (' + u.email + ')?',
          'Send Reset Email',
          async () => {
            const res = await api('/admin/users/' + u.id + '/send-reset', { method: 'POST', body: {} });
            toast('Password reset link sent to ' + (res.sentTo || u.email), 'ok');
          },
          false
        );
      });
      const toggle = tr.querySelector('.plan-toggle');
      if (toggle) {
        toggle.addEventListener('change', async () => {
          const nextPlan = toggle.checked ? 'pro' : 'free';
          toggle.disabled = true;
          try {
            await api('/admin/users/' + u.id, { method: 'PATCH', body: { plan: nextPlan } });
            u.plan = nextPlan;
            toast(u.username + ' switched to ' + nextPlan.toUpperCase(), 'ok');
            await loadOverviewAndUsers();
          } catch (err) {
            toggle.checked = !toggle.checked;
            toast(err.message, 'err');
          } finally {
            if (!isOwner) toggle.disabled = false;
          }
        });
      }

      const sellerToggle = tr.querySelector('.seller-toggle');
      if (sellerToggle && !isOwner && !isAdmin) {
        sellerToggle.addEventListener('change', async () => {
          const nextSell = Boolean(sellerToggle.checked);
          sellerToggle.disabled = true;
          try {
            await api('/admin/users/' + u.id + '/seller', { method: 'POST', body: { canSellCards: nextSell } });
            u.canSellCards = nextSell;
            toast(u.username + (nextSell ? ' authorized as a Card Seller' : ' removed from Card Sellers'), 'ok');
            await loadOverviewAndUsers();
          } catch (err) {
            sellerToggle.checked = !nextSell;
            toast(err.message, 'err');
          } finally {
            sellerToggle.disabled = false;
          }
        });
      }

      tbody.appendChild(tr);
    });
  }

  async function openUserDetail(userId) {
    try {
      const data = await api('/admin/users/' + userId);
      state.selectedUserDetail = data;
      renderUserDetail(data);
      $('usersListView').style.display = 'none';
      $('userDetailView').style.display = 'block';
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function renderUserDetail(data) {
    const u = data.user;
    const stats = data.stats || {};
    const isSelf = state.actor && u.id === state.actor.id;
    const isOwner = u.role === 'owner';
    const isAdmin = u.role === 'admin';
    const isPro = isOwner || u.plan === 'pro';

    $('detailUsername').textContent = u.username;
    $('detailEmail').textContent = u.email;
    $('detailRoleBadge').textContent = u.role;
    $('detailRoleBadge').className = 'pill ' + (isOwner ? 'pill-owner' : (isAdmin ? 'pill-admin' : 'pill-user'));
    $('detailStatusBadge').textContent = u.status;
    $('detailStatusBadge').className = 'pill ' + (u.status === 'active' ? 'pill-active' : 'pill-suspended');

    const pt = $('detailPlanToggle');
    pt.checked = isPro;
    pt.disabled = isOwner;

    const st = $('detailSellerToggle');
    const stLbl = $('detailSellerLabel');
    if (st) {
      const canSell = Boolean(u.canSellCards);
      st.checked = canSell;
      st.disabled = false;
      if (stLbl) {
        stLbl.textContent = 'Card Seller';
      }
    }

    const roleBtn = $('btnDetailRoleToggle');
    if (isOwner || isSelf) {
      roleBtn.style.display = 'none';
    } else {
      roleBtn.style.display = 'inline-flex';
      roleBtn.textContent = isAdmin ? 'Revoke Admin' : 'Promote to Admin';
      roleBtn.className = 'btn btn-sm ' + (isAdmin ? 'btn-warn' : '');
    }

    const suspBtn = $('btnDetailSuspendToggle');
    if (isOwner || isSelf) {
      suspBtn.style.display = 'none';
    } else {
      suspBtn.style.display = 'inline-flex';
      suspBtn.textContent = u.status === 'active' ? 'Suspend' : 'Unsuspend';
      suspBtn.className = 'btn btn-sm ' + (u.status === 'active' ? 'btn-danger' : 'btn-success');
    }

    const delDetailBtn = $('btnDetailDeleteUser');
    if (delDetailBtn) {
      delDetailBtn.style.display = (isOwner || isSelf) ? 'none' : 'inline-flex';
    }

    const detailResetBtn = $('btnDetailResetPw');
    if (detailResetBtn) {
      const canEmail = Boolean(state.settings && state.settings.emailConfigured);
      detailResetBtn.disabled = !canEmail;
      detailResetBtn.title = canEmail ? 'Send password reset link' : 'Configure Email Gateway in Settings';
    }

    // Active Session Card
    const sess = data.activeSession;
    if (sess) {
      $('detailActiveSessionCard').style.display = 'block';
      $('detailSessionCode').textContent = sess.code;
      $('detailSessionLibName').textContent = sess.libraryName;
      $('detailSessionMeta').textContent = 'Round ' + sess.roundNumber + ' · ' + sess.drawnCount + ' drawn · ' + sess.playerCount + ' player(s)';
    } else {
      $('detailActiveSessionCard').style.display = 'none';
    }

    $('detailStatGames').textContent = String(stats.gamesPlayed || 0);
    $('detailStatRounds').textContent = String(stats.totalRounds || 0);
    $('detailStatLibraries').textContent = String(stats.libraryCount || 0);
    $('detailStatLastActive').textContent = stats.lastLoginAt ? String(stats.lastLoginAt).slice(0, 16) : 'Never';

    const tbody = $('detailLibrariesBody');
    const libs = data.libraries || [];
    if (libs.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">This user has no libraries yet.</td></tr>';
      return;
    }
    tbody.innerHTML = '';
    libs.forEach((l) => {
      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td><strong>' + esc(l.name) + '</strong></td>' +
        '<td>' + l.itemCount + '</td>' +
        '<td>' + (l.hasFreeSpace ? 'Yes' : 'No') + '</td>' +
        '<td>' + (l.paperSeedCount || 0) + '</td>' +
        '<td>' + (l.sourceCatalogPackId ? '<span class="pill pill-user">Catalog</span>' : '<span class="muted">Custom</span>') + '</td>' +
        '<td style="font-size:12px; color:var(--muted);">' + esc((l.updatedAt || '').slice(0, 16)) + '</td>' +
        '<td><button class="btn btn-sm btn-inspect" type="button">Inspect →</button></td>';
      tr.querySelector('.btn-inspect').addEventListener('click', () => openLibraryInspector(u.id, u.username, l.id));
      tbody.appendChild(tr);
    });
  }

  $('btnBackToUsers').addEventListener('click', () => {
    $('userDetailView').style.display = 'none';
    $('usersListView').style.display = 'block';
    loadOverviewAndUsers().catch((err) => toast(err.message, 'err'));
  });

  $('detailPlanToggle').addEventListener('change', async () => {
    const d = state.selectedUserDetail;
    if (!d) return;
    const nextPlan = $('detailPlanToggle').checked ? 'pro' : 'free';
    try {
      await api('/admin/users/' + d.user.id, { method: 'PATCH', body: { plan: nextPlan } });
      toast(d.user.username + ' switched to ' + nextPlan.toUpperCase(), 'ok');
      await openUserDetail(d.user.id);
    } catch (err) {
      $('detailPlanToggle').checked = !($('detailPlanToggle').checked);
      toast(err.message, 'err');
    }
  });

  if ($('detailSellerToggle')) {
    $('detailSellerToggle').addEventListener('change', async () => {
      const d = state.selectedUserDetail;
      if (!d) return;
      const nextSell = Boolean($('detailSellerToggle').checked);
      try {
        await api('/admin/users/' + d.user.id + '/seller', { method: 'POST', body: { canSellCards: nextSell } });
        toast(d.user.username + (nextSell ? ' authorized as a Card Seller' : ' removed from Card Sellers'), 'ok');
        await openUserDetail(d.user.id);
      } catch (err) {
        $('detailSellerToggle').checked = !nextSell;
        toast(err.message, 'err');
      }
    });
  }

  $('btnDetailRoleToggle').addEventListener('click', () => {
    const d = state.selectedUserDetail;
    if (!d) return;
    const promoting = d.user.role !== 'admin';
    openConfirm(
      promoting ? 'Promote to Admin?' : 'Revoke Admin Role?',
      promoting
        ? 'Give ' + d.user.username + ' full access to Users, Catalogs, and Site Settings?'
        : 'Remove Admin privileges from ' + d.user.username + ' and return them to standard User role?',
      promoting ? 'Promote to Admin' : 'Revoke Admin',
      async () => {
        await api('/admin/users/' + d.user.id, { method: 'PATCH', body: { role: promoting ? 'admin' : 'user' } });
        toast('Updated role for ' + d.user.username, 'ok');
        await openUserDetail(d.user.id);
      },
      !promoting
    );
  });

  $('btnDetailSuspendToggle').addEventListener('click', () => {
    const d = state.selectedUserDetail;
    if (!d) return;
    const suspending = d.user.status === 'active';
    openConfirm(
      suspending ? 'Suspend Account?' : 'Unsuspend Account?',
      suspending
        ? 'Suspend ' + d.user.username + '? Their active web sessions and Android API tokens will be revoked immediately.'
        : 'Restore access for ' + d.user.username + '?',
      suspending ? 'Suspend User' : 'Unsuspend User',
      async () => {
        await api('/admin/users/' + d.user.id, { method: 'PATCH', body: { status: suspending ? 'suspended' : 'active' } });
        toast((suspending ? 'Suspended ' : 'Unsuspended ') + d.user.username, 'ok');
        await openUserDetail(d.user.id);
      },
      suspending
    );
  });

  const _btnDetailDeleteUser = $('btnDetailDeleteUser');
  if (_btnDetailDeleteUser) {
    _btnDetailDeleteUser.addEventListener('click', () => {
      const d = state.selectedUserDetail;
      if (!d || !d.user) return;
      confirmDeleteUser(d.user, async () => {
        state.selectedUserDetail = null;
        $('userDetailView').style.display = 'none';
        $('usersListView').style.display = 'block';
        await loadOverviewAndUsers();
      });
    });
  }

  $('btnDetailResetPw').addEventListener('click', () => {
    const d = state.selectedUserDetail;
    if (!d) return;
    openConfirm(
      'Send Password Reset Link?',
      'Email a 30-minute single-use password reset link to ' + d.user.username + ' (' + d.user.email + ')?',
      'Send Reset Email',
      async () => {
        const res = await api('/admin/users/' + d.user.id + '/send-reset', { method: 'POST', body: {} });
        toast('Password reset link sent to ' + (res.sentTo || d.user.email), 'ok');
      },
      false
    );
  });

  $('btnDetailEndSession').addEventListener('click', () => {
    const d = state.selectedUserDetail;
    if (!d || !d.activeSession) return;
    const s = d.activeSession;
    openConfirm(
      'End Live Session ' + s.code + '?',
      'Game Code ' + s.code + ' hosted by ' + d.user.username + ' currently has ' + s.playerCount + ' active player(s). Ending it will immediately disconnect the display and players.',
      'End Session',
      async () => {
        await api('/admin/sessions/' + encodeURIComponent(s.code) + '/end', { method: 'POST', body: {} });
        toast('Ended session ' + s.code, 'ok');
        await openUserDetail(d.user.id);
      },
      true
    );
  });

  // ==================== LIBRARY INSPECTOR (READ-ONLY + GUARDED EDIT) ====================
  async function openLibraryInspector(userId, username, libraryId) {
    try {
      const res = await api('/admin/users/' + userId + '/libraries/' + libraryId);
      state.inspUserId = userId;
      state.inspUsername = username;
      state.inspLib = res.library;
      state.inspEditing = false;
      renderLibraryInspector();
      $('libraryInspectorModal').style.display = 'flex';
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function renderLibraryInspector() {
    const lib = state.inspLib;
    if (!lib) return;
    const ed = state.inspEditing;

    $('inspModalTitle').textContent = lib.name + ' (' + state.inspUsername + ')';
    $('inspModalSub').textContent = ed ? 'Editing enabled — changes affect this user directly.' : 'Read-only tech-support inspection';
    $('btnInspEnableEdit').style.display = ed ? 'none' : 'inline-flex';
    $('inspEditBanner').style.display = ed ? 'block' : 'none';
    $('inspEditUsername').textContent = state.inspUsername;
    $('inspEditActions').style.display = ed ? 'flex' : 'none';

    $('inspLibName').value = lib.name;
    $('inspLibName').readOnly = !ed;
    $('inspFreeSpace').checked = Boolean(lib.hasFreeSpace);
    $('inspFreeSpace').disabled = !ed;
    $('inspPaperSeedsBadge').textContent = (lib.paperSeedCount || 0) + ' paper seeds';

    // Columns
    const colRow = $('inspColumnsRow');
    colRow.innerHTML = '';
    const labels = (lib.columns && lib.columns.labels) || ['B', 'I', 'N', 'G', 'O'];
    const colors = (lib.columns && lib.columns.colors) || ['#2563eb', '#7c3aed', '#db2777', '#ea580c', '#059669'];
    for (let i = 0; i < 5; i++) {
      const box = document.createElement('div');
      box.className = 'cat-col-chip';
      box.innerHTML =
        '<input type="color" class="insp-col-color" data-idx="' + i + '" value="' + esc(colors[i] || '#3b82f6') + '"' + (ed ? '' : ' disabled') + ' />' +
        '<input type="text" class="input insp-col-lbl" data-idx="' + i + '" value="' + esc(labels[i] || '') + '"' + (ed ? '' : ' readonly') + ' style="padding:4px 6px; font-size:12px;" />';
      colRow.appendChild(box);
    }

    // Items
    const tbody = $('inspItemsBody');
    tbody.innerHTML = '';
    (lib.items || []).forEach((it, idx) => {
      const tr = document.createElement('tr');
      if (ed) {
        tr.innerHTML =
          '<td><input type="number" class="input insp-it-num" data-idx="' + idx + '" value="' + esc(it.number) + '" style="padding:5px 6px;" /></td>' +
          '<td><input type="text" class="input insp-it-lbl" data-idx="' + idx + '" value="' + esc(it.label) + '" style="padding:5px 6px;" /></td>' +
          '<td><input type="number" min="1" max="5" class="input insp-it-col" data-idx="' + idx + '" value="' + esc(it.column || '') + '" placeholder="Auto" style="padding:5px 6px;" /></td>' +
          '<td><input type="text" class="input insp-it-img" data-idx="' + idx + '" value="' + esc(it.imageRef || '') + '" style="padding:5px 6px;" /></td>';
      } else {
        const imgHtml = it.imageRef
          ? '<span style="font-size:11.5px; color:var(--muted);">' + esc(it.imageRef.slice(0, 48)) + '</span>'
          : '<span class="muted">—</span>';
        tr.innerHTML =
          '<td>' + esc(it.number) + '</td>' +
          '<td><strong>' + esc(it.label) + '</strong></td>' +
          '<td>' + (it.column ? 'Col ' + it.column : 'Auto') + '</td>' +
          '<td>' + imgHtml + '</td>';
      }
      tbody.appendChild(tr);
    });
  }

  $('btnInspEnableEdit').addEventListener('click', () => {
    const lib = state.inspLib;
    if (!lib) return;
    const warnings = [];
    if (lib.hasActiveSession) warnings.push('This library has a LIVE game session (' + lib.activeSessionCode + ').');
    if (lib.paperSeedCount > 0) warnings.push('This library has ' + lib.paperSeedCount + ' registered printed paper card seed(s) that could be affected.');
    const msg = (warnings.length > 0 ? warnings.join(' ') + ' ' : '') +
      'Are you sure you want to unlock and edit ' + state.inspUsername + '\'s library "' + lib.name + '"?';
    openConfirm('Enable Editing?', msg, 'Unlock Editing', () => {
      state.inspEditing = true;
      renderLibraryInspector();
    }, true);
  });

  $('btnInspCancelEdit').addEventListener('click', () => {
    state.inspEditing = false;
    renderLibraryInspector();
  });

  $('btnInspClose').addEventListener('click', () => {
    $('libraryInspectorModal').style.display = 'none';
    state.inspEditing = false;
  });

  $('btnInspSaveEdit').addEventListener('click', async () => {
    const lib = state.inspLib;
    if (!lib) return;
    const labels = [];
    const colors = [];
    document.querySelectorAll('.insp-col-lbl').forEach((el) => { labels.push(el.value.trim()); });
    document.querySelectorAll('.insp-col-color').forEach((el) => { colors.push(el.value); });

    const items = (lib.items || []).map((it, idx) => {
      const nEl = document.querySelector('.insp-it-num[data-idx="' + idx + '"]');
      const lEl = document.querySelector('.insp-it-lbl[data-idx="' + idx + '"]');
      const cEl = document.querySelector('.insp-it-col[data-idx="' + idx + '"]');
      const iEl = document.querySelector('.insp-it-img[data-idx="' + idx + '"]');
      const colVal = cEl && cEl.value.trim() !== '' ? Number.parseInt(cEl.value, 10) : null;
      return {
        number: nEl ? Number.parseInt(nEl.value, 10) : it.number,
        label: lEl ? lEl.value.trim() : it.label,
        column: (colVal >= 1 && colVal <= 5) ? colVal : null,
        imageRef: iEl ? iEl.value.trim() : (it.imageRef || '')
      };
    });

    try {
      const res = await api('/admin/users/' + state.inspUserId + '/libraries/' + lib.id, {
        method: 'PUT',
        body: {
          name: $('inspLibName').value.trim(),
          hasFreeSpace: $('inspFreeSpace').checked,
          columns: { labels, colors, fullNames: (lib.columns && lib.columns.fullNames) || ['', '', '', '', ''] },
          items
        }
      });
      state.inspLib = res.library;
      state.inspEditing = false;
      renderLibraryInspector();
      toast('Saved changes to ' + state.inspUsername + '\'s library.', 'ok');
      await openUserDetail(state.inspUserId);
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // ==================== TAB 2: CATALOGS (OS-2 OVERHAUL) ====================
  function getFilteredPacks() {
    const q = (state.catSearch || '').trim().toLowerCase();
    return (state.packs || []).filter((p) => {
      const tier = p.accessTier || (p.isPublished ? 'published' : 'draft');
      if (state.catFilter === 'published' && tier !== 'published') return false;
      if (state.catFilter === 'pro' && tier !== 'pro') return false;
      if (state.catFilter === 'draft' && tier !== 'draft') return false;
      if (q && !String(p.name || '').toLowerCase().includes(q) && !String(p.slug || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function updateCatBulkToolbar() {
    const count = state.selectedPackIds.size;
    ['btnCatExportZip', 'btnCatBulkPublish', 'btnCatBulkUnpublish', 'btnCatBulkDelete'].forEach((id) => {
      const el = $(id);
      if (el) el.disabled = count === 0;
    });
  }

  function renderCatalogList() {
    const filtered = getFilteredPacks();
    const total = filtered.length;
    const pageSize = state.catPageSize || 10;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    if (state.catPage > totalPages) state.catPage = totalPages;
    if (state.catPage < 1) state.catPage = 1;

    const start = (state.catPage - 1) * pageSize;
    const pageItems = filtered.slice(start, start + pageSize);

    const tbody = $('catPacksTableBody');
    const emptyEl = $('catEmptyState');
    const tableWrap = $('catPacksTableWrap');
    const pagBar = $('catPaginationBar');

    if (state.packs.length === 0) {
      tableWrap.style.display = 'none';
      pagBar.style.display = 'none';
      $('catEditorShell').style.display = 'none';
      emptyEl.style.display = 'block';
      $('catSelectBanner').style.display = 'none';
      updateCatBulkToolbar();
      return;
    }

    emptyEl.style.display = 'none';
    tableWrap.style.display = 'block';
    pagBar.style.display = 'flex';
    $('catPageInfo').textContent = 'Page ' + state.catPage + ' of ' + totalPages + ' (' + total + ' pack' + (total === 1 ? '' : 's') + ')';
    $('btnCatPrevPage').disabled = state.catPage <= 1;
    $('btnCatNextPage').disabled = state.catPage >= totalPages;

    tbody.innerHTML = '';
    if (pageItems.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-cell">No packs match your search or filter.</td></tr>';
    } else {
      pageItems.forEach((p) => {
        const tier = p.accessTier || (p.isPublished ? 'published' : 'draft');
        const tierClass = tier === 'pro' ? 'pill-pro' : (tier === 'published' ? 'pill-active' : 'pill-free');
        const tierLabel = tier === 'pro' ? '🔒 Pro' : (tier === 'published' ? 'Published' : (tier === 'licensed' ? 'Licensed' : 'Draft'));
        const users = Number(p.uniqueUserCount || 0);
        const adoption = tier === 'draft'
          ? (p.itemCount + ' items')
          : (p.itemCount + ' items · ' + users + ' user' + (users === 1 ? '' : 's'));
        const isChecked = state.selectedPackIds.has(Number(p.id));
        const isActive = state.activePack && Number(state.activePack.id) === Number(p.id);

        const tr = document.createElement('tr');
        if (isActive) tr.classList.add('is-active');
        tr.innerHTML =
          '<td><input type="checkbox" class="cat-row-chk" data-id="' + p.id + '"' + (isChecked ? ' checked' : '') + ' /></td>' +
          '<td><strong>' + esc(p.name) + '</strong><div class="muted" style="font-size:11.5px;">' + esc(p.slug) + '</div></td>' +
          '<td><span class="pill ' + tierClass + '">' + tierLabel + '</span></td>' +
          '<td style="font-size:12.5px; color:var(--muted);">' + esc(adoption) + '</td>';

        const chk = tr.querySelector('.cat-row-chk');
        chk.addEventListener('click', (e) => {
          e.stopPropagation();
          const id = Number(p.id);
          if (chk.checked) state.selectedPackIds.add(id);
          else state.selectedPackIds.delete(id);
          updateCatBulkToolbar();
          syncSelectAllHeaderAndBanner(pageItems, filtered);
        });
        tr.addEventListener('click', () => {
          loadCatalogPackDetail(p.id).catch((err) => toast(err.message, 'err'));
        });
        tbody.appendChild(tr);
      });
    }

    updateCatBulkToolbar();
    syncSelectAllHeaderAndBanner(pageItems, filtered);
  }

  function syncSelectAllHeaderAndBanner(pageItems, filtered) {
    const selAll = $('catSelectAll');
    const banner = $('catSelectBanner');
    const pageChecked = pageItems.filter((p) => state.selectedPackIds.has(Number(p.id))).length;
    const allFilteredChecked = filtered.length > 0 && filtered.every((p) => state.selectedPackIds.has(Number(p.id)));

    if (pageItems.length === 0) {
      selAll.checked = false;
      selAll.indeterminate = false;
      banner.style.display = 'none';
      return;
    }

    selAll.checked = pageChecked === pageItems.length;
    selAll.indeterminate = pageChecked > 0 && pageChecked < pageItems.length;

    if (allFilteredChecked && filtered.length > pageItems.length) {
      banner.style.display = 'block';
      banner.innerHTML = 'All <strong>' + filtered.length + '</strong> packs matching this filter are selected. <button id="btnCatClearAllSel" type="button">Clear selection</button>';
      const btn = $('btnCatClearAllSel');
      if (btn) btn.addEventListener('click', () => {
        state.selectedPackIds.clear();
        renderCatalogList();
      });
    } else if (pageChecked === pageItems.length && filtered.length > pageItems.length) {
      banner.style.display = 'block';
      banner.innerHTML = 'All <strong>' + pageItems.length + '</strong> packs on this page are selected. <button id="btnCatSelectAllFilter" type="button">Select all ' + filtered.length + ' packs matching this filter</button>';
      const btn = $('btnCatSelectAllFilter');
      if (btn) btn.addEventListener('click', () => {
        filtered.forEach((p) => state.selectedPackIds.add(Number(p.id)));
        renderCatalogList();
      });
    } else {
      banner.style.display = 'none';
    }
  }

  async function loadUploadLimits() {
    try {
      const res = await api('/admin/catalog/limits');
      state.uploadLimits = res;
    } catch (e) {
      state.uploadLimits = null;
    }
  }

  async function loadCatalogs(selectId) {
    const res = await api('/catalog');
    state.packs = res.packs || [];
    // Prune deleted IDs from selection
    const validIds = new Set(state.packs.map((p) => Number(p.id)));
    Array.from(state.selectedPackIds).forEach((id) => {
      if (!validIds.has(id)) state.selectedPackIds.delete(id);
    });

    if (state.packs.length === 0) {
      state.activePack = null;
      renderCatalogList();
      return;
    }

    const targetId = selectId || (state.activePack ? state.activePack.id : state.packs[0].id);
    const exists = state.packs.some((p) => Number(p.id) === Number(targetId));
    renderCatalogList();
    if (targetId && exists) {
      await loadCatalogPackDetail(Number(targetId));
    } else if (!state.activePack && state.packs.length > 0) {
      await loadCatalogPackDetail(Number(state.packs[0].id));
    }
  }

  async function loadCatalogPackDetail(packId) {
    const res = await api('/catalog/' + packId);
    state.activePack = res.pack;
    renderCatalogEditor();
    renderCatalogList();
  }

  let catSaveInFlight = false;
  let catSaveQueued = false;

  function syncCatCallRevealDisabled() {
    const showCol = $('catShowCallColumn') ? $('catShowCallColumn').checked : true;
    const showLbl = $('catShowCallLabel') ? $('catShowCallLabel').checked : true;
    if ($('catWaitShowCallColumn')) $('catWaitShowCallColumn').disabled = !showCol;
    if ($('catWaitShowCallLabel')) $('catWaitShowCallLabel').disabled = !showLbl;
  }

  function populateCatCallReveal(dcr) {
    const raw = (dcr && typeof dcr === 'object') ? dcr : {};
    if ($('catShowCallColumn')) $('catShowCallColumn').checked = typeof raw.showColumn === 'boolean' ? raw.showColumn : true;
    if ($('catWaitShowCallColumn')) $('catWaitShowCallColumn').checked = Boolean(raw.waitToShowColumn);
    if ($('catShowCallLabel')) $('catShowCallLabel').checked = typeof raw.showLabel === 'boolean' ? raw.showLabel : true;
    if ($('catWaitShowCallLabel')) $('catWaitShowCallLabel').checked = Boolean(raw.waitToShowLabel);
    if ($('catShowCallNumber')) $('catShowCallNumber').checked = Boolean(raw.showNumber);
    if ($('catIncludeCurrentInHistory')) $('catIncludeCurrentInHistory').checked = typeof raw.includeCurrentInHistory === 'boolean' ? raw.includeCurrentInHistory : true;
    syncCatCallRevealDisabled();
  }

  function readCatCallReveal() {
    return {
      showColumn: $('catShowCallColumn') ? Boolean($('catShowCallColumn').checked) : true,
      waitToShowColumn: $('catWaitShowCallColumn') ? Boolean($('catWaitShowCallColumn').checked) : false,
      showLabel: $('catShowCallLabel') ? Boolean($('catShowCallLabel').checked) : true,
      waitToShowLabel: $('catWaitShowCallLabel') ? Boolean($('catWaitShowCallLabel').checked) : false,
      showNumber: $('catShowCallNumber') ? Boolean($('catShowCallNumber').checked) : false,
      includeCurrentInHistory: $('catIncludeCurrentInHistory') ? Boolean($('catIncludeCurrentInHistory').checked) : true
    };
  }

  function renderCatalogEditor() {
    const p = state.activePack;
    if (!p) {
      $('catEditorShell').style.display = 'none';
      return;
    }
    $('catEditorShell').style.display = 'block';
    $('catEditorHeading').textContent = p.name || 'Pack Editor';
    $('catPackName').value = p.name || '';
    $('catPackDesc').value = p.description || '';
    const tier = p.accessTier || (p.isPublished ? 'published' : 'draft');
    $('catPackTier').value = (tier === 'published' || tier === 'pro' || tier === 'draft') ? tier : 'draft';
    if ($('catAllowShuffle')) $('catAllowShuffle').checked = Boolean(p.allowShuffle);
    const users = Number(p.uniqueUserCount || 0);
    $('catSlugHint').textContent = 'Slug: ' + (p.slug || '') + ' · ' + users + ' user' + (users === 1 ? '' : 's') + ' (' + (p.libraryCount || p.importCount || 0) + ' libraries)';

    const colsGrid = $('catColumnsGrid');
    colsGrid.innerHTML = '';
    const labels = (p.defaultColumns && p.defaultColumns.labels) || ['B', 'I', 'N', 'G', 'O'];
    const colors = (p.defaultColumns && p.defaultColumns.colors) || ['#2563eb', '#7c3aed', '#db2777', '#ea580c', '#059669'];
    const fullNames = (p.defaultColumns && p.defaultColumns.fullNames) || ['', '', '', '', ''];
    for (let i = 0; i < 5; i++) {
      const div = document.createElement('div');
      div.className = 'cat-col-chip';
      div.innerHTML =
        '<div class="cat-col-chip-top">' +
          '<input type="color" class="cat-col-color" data-idx="' + i + '" value="' + esc(colors[i] || '#3b82f6') + '" title="Column color" />' +
          '<input type="text" class="input cat-col-lbl" data-idx="' + i + '" value="' + esc(labels[i] || '') + '" placeholder="Short" title="Short name (e.g. B)" style="padding:4px 6px; font-size:12px;" />' +
        '</div>' +
        '<input type="text" class="input cat-col-fullname" data-idx="' + i + '" value="' + esc(fullNames[i] || '') + '" placeholder="Full name" title="Column full name (optional)" style="padding:4px 6px; font-size:11.5px;" />';
      colsGrid.appendChild(div);
    }

    populateCatCallReveal(p.defaultCallReveal);
    syncNextCatItemNum();
    updateCatAddImgPreview();
    renderCatalogItems();
  }

  function resolveAdminImageUrl(ref) {
    const s = String(ref || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || /^data:image\//i.test(s)) return s;
    return '../' + s.replace(/^\/+/, '');
  }

  function syncNextCatItemNum() {
    const p = state.activePack;
    const numEl = $('catItemNum');
    if (!p || !numEl) return;
    let maxNum = 0;
    (p.items || []).forEach((it) => {
      const n = Number.parseInt(it.number, 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    });
    numEl.value = String(maxNum + 1);
  }

  function updateCatAddImgPreview() {
    const wrap = $('catAddImgPreviewWrap');
    const imgEl = $('catAddImgPreview');
    const statusEl = $('catAddImgPreviewStatus');
    const inputEl = $('catItemImg');
    if (!wrap || !imgEl || !statusEl || !inputEl) return;
    const val = inputEl.value.trim();
    if (!val) {
      wrap.style.display = 'none';
      imgEl.removeAttribute('src');
      return;
    }
    const resolved = resolveAdminImageUrl(val);
    wrap.style.display = 'flex';
    statusEl.textContent = 'Loading preview…';
    imgEl.onload = () => { statusEl.textContent = 'Image ready (' + imgEl.naturalWidth + '×' + imgEl.naturalHeight + ')'; };
    imgEl.onerror = () => { statusEl.textContent = 'Could not load image preview'; };
    imgEl.src = resolved;
  }

  async function uploadSingleCuratedImage(file) {
    const p = state.activePack;
    if (!p) throw new Error('Select a catalog pack first.');
    const fd = new FormData();
    fd.append('folder', p.slug || 'curated');
    fd.append('files[]', file);
    const res = await api('/curated/upload', { method: 'POST', body: fd });
    const uploaded = res.uploaded || [];
    const item = uploaded.length ? uploaded[0] : null;
    const imgPath = item ? (item.imageRef || item.relativePath || '') : '';
    if (!imgPath) {
      throw new Error('Upload succeeded but server returned no image path.');
    }
    return {
      imageRef: imgPath,
      downsampled: Boolean(item && item.downsampled),
      width: item ? Number(item.width || 0) : 0,
      height: item ? Number(item.height || 0) : 0
    };
  }

  let pendingRowUploadIdx = -1;

  function renderCatalogItems() {
    const p = state.activePack;
    if (!p) return;
    const q = ($('catItemSearch').value || '').trim().toLowerCase();
    const items = p.items || [];
    $('catItemsCount').textContent = String(items.length);
    if ($('btnCatShuffleItems')) $('btnCatShuffleItems').disabled = items.length < 2;
    const tbody = $('catItemsBody');
    tbody.innerHTML = '';

    const filtered = items
      .map((it, idx) => ({ it, idx }))
      .filter(({ it }) => !q || String(it.label || '').toLowerCase().includes(q) || String(it.number).includes(q));

    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">' + (items.length === 0 ? 'No items yet. Add items on the left or import a CSV.' : 'No items match.') + '</td></tr>';
      return;
    }

    filtered.forEach(({ it, idx }) => {
      const tr = document.createElement('tr');
      const imgUrl = resolveAdminImageUrl(it.imageRef);
      const colVal = it.column ? String(it.column) : '';

      tr.innerHTML =
        '<td><input type="number" class="input cat-row-input cat-row-num" value="' + esc(it.number) + '" /></td>' +
        '<td><input type="text" class="input cat-row-input cat-row-label" maxlength="200" value="' + esc(it.label || '') + '" /></td>' +
        '<td>' +
          '<select class="input cat-row-input cat-row-col">' +
            '<option value=""' + (colVal === '' ? ' selected' : '') + '>Auto</option>' +
            '<option value="1"' + (colVal === '1' ? ' selected' : '') + '>Col 1</option>' +
            '<option value="2"' + (colVal === '2' ? ' selected' : '') + '>Col 2</option>' +
            '<option value="3"' + (colVal === '3' ? ' selected' : '') + '>Col 3</option>' +
            '<option value="4"' + (colVal === '4' ? ' selected' : '') + '>Col 4</option>' +
            '<option value="5"' + (colVal === '5' ? ' selected' : '') + '>Col 5</option>' +
          '</select>' +
        '</td>' +
        '<td>' +
          '<div class="cat-row-img-cell">' +
            (imgUrl
              ? '<img class="cat-row-thumb" src="' + esc(imgUrl) + '" alt="" loading="lazy" />'
              : '<span class="cat-row-thumb-empty" title="No image">—</span>') +
            '<input type="text" class="input cat-row-input cat-row-img" maxlength="512" placeholder="Upload or https://..." value="' + esc(it.imageRef || '') + '" style="flex:1; min-width:0;" />' +
            '<button class="btn btn-sm btn-row-upload" type="button" title="Upload image for this item">📤</button>' +
          '</div>' +
        '</td>' +
        '<td><button class="btn btn-sm btn-danger btn-del-item" type="button" title="Delete item">✕</button></td>';

      tr.querySelector('.cat-row-num').addEventListener('change', (e) => {
        const n = Number.parseInt(e.target.value, 10);
        if (Number.isFinite(n)) {
          it.number = n;
          queueSaveActivePack();
        } else {
          e.target.value = String(it.number);
        }
      });

      tr.querySelector('.cat-row-label').addEventListener('input', (e) => {
        it.label = e.target.value;
      });
      tr.querySelector('.cat-row-label').addEventListener('change', (e) => {
        it.label = e.target.value;
        queueSaveActivePack();
      });

      tr.querySelector('.cat-row-col').addEventListener('change', (e) => {
        it.column = e.target.value ? Number.parseInt(e.target.value, 10) : null;
        queueSaveActivePack();
      });

      const imgInput = tr.querySelector('.cat-row-img');
      imgInput.addEventListener('change', (e) => {
        const next = e.target.value.trim();
        if (next && !/^https:\/\//i.test(next) && !/^assets\/curated\//i.test(next)) {
          toast('Image must be a curated upload or start with https://', 'err');
          e.target.value = it.imageRef || '';
          return;
        }
        it.imageRef = next;
        renderCatalogItems();
        queueSaveActivePack();
      });

      tr.querySelector('.btn-row-upload').addEventListener('click', () => {
        pendingRowUploadIdx = idx;
        $('catRowImgFile').click();
      });

      tr.querySelector('.btn-del-item').addEventListener('click', () => {
        p.items.splice(idx, 1);
        renderCatalogItems();
        queueSaveActivePack();
      });
      tbody.appendChild(tr);
    });
  }

  function queueSaveActivePack() {
    if (!state.activePack) return;
    if (catSaveInFlight) {
      catSaveQueued = true;
      return;
    }
    saveActivePack().catch((err) => toast('Could not save catalog pack: ' + err.message, 'err'));
  }

  async function saveActivePack() {
    const p = state.activePack;
    if (!p) return;
    const packId = Number(p.id);
    const labels = [];
    const colors = [];
    const fullNames = [];
    document.querySelectorAll('#catColumnsGrid .cat-col-lbl').forEach((el) => labels.push(el.value.trim()));
    document.querySelectorAll('#catColumnsGrid .cat-col-color').forEach((el) => colors.push(el.value));
    document.querySelectorAll('#catColumnsGrid .cat-col-fullname').forEach((el) => fullNames.push(el.value.trim()));

    const tier = $('catPackTier').value || 'draft';
    catSaveInFlight = true;
    catSaveQueued = false;
    try {
      const res = await api('/catalog/save', {
        method: 'POST',
        body: {
          id: packId,
          name: $('catPackName').value.trim(),
          description: $('catPackDesc').value.trim(),
          accessTier: tier,
          isPublished: tier !== 'draft',
          allowShuffle: Boolean($('catAllowShuffle') && $('catAllowShuffle').checked),
          defaultColumns: { labels, colors, fullNames },
          defaultCallReveal: readCatCallReveal(),
          items: p.items || []
        }
      });
      if (res.pack) {
        const idx = state.packs.findIndex((item) => Number(item.id) === packId);
        if (idx !== -1) {
          state.packs[idx] = Object.assign({}, state.packs[idx], res.pack, {
            itemCount: Array.isArray(res.pack.items) ? res.pack.items.length : (res.pack.itemCount ?? state.packs[idx].itemCount)
          });
        }
        if (state.activePack && Number(state.activePack.id) === packId) {
          // Update metadata in place so mounted row input listeners keep mutating the live items array.
          state.activePack.name = res.pack.name;
          state.activePack.slug = res.pack.slug;
          state.activePack.description = res.pack.description;
          state.activePack.accessTier = res.pack.accessTier;
          state.activePack.isPublished = res.pack.isPublished;
          state.activePack.allowShuffle = res.pack.allowShuffle;
          state.activePack.defaultColumns = res.pack.defaultColumns;
          state.activePack.defaultCallReveal = res.pack.defaultCallReveal;
          $('catEditorHeading').textContent = res.pack.name || 'Pack Editor';
        }
        renderCatalogList();
      }
    } finally {
      catSaveInFlight = false;
      if (catSaveQueued && state.activePack && Number(state.activePack.id) === packId) {
        catSaveQueued = false;
        saveActivePack().catch((err) => toast('Could not save catalog pack: ' + err.message, 'err'));
      } else {
        catSaveQueued = false;
      }
    }
  }

  $('catSelectAll').addEventListener('change', (e) => {
    const filtered = getFilteredPacks();
    const start = (state.catPage - 1) * state.catPageSize;
    const pageItems = filtered.slice(start, start + state.catPageSize);
    if (e.target.checked) {
      pageItems.forEach((p) => state.selectedPackIds.add(Number(p.id)));
    } else {
      pageItems.forEach((p) => state.selectedPackIds.delete(Number(p.id)));
    }
    renderCatalogList();
  });

  document.querySelectorAll('.cat-filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.catFilter = btn.dataset.catFilter;
      state.catPage = 1;
      document.querySelectorAll('.cat-filter-chip').forEach((b) => b.classList.toggle('active', b === btn));
      renderCatalogList();
    });
  });

  $('catSearchInput').addEventListener('input', (e) => {
    state.catSearch = e.target.value || '';
    state.catPage = 1;
    renderCatalogList();
  });
  if ($('catMaxImageRes')) {
    $('catMaxImageRes').addEventListener('change', (e) => {
      const val = Number.parseInt(e.target.value, 10);
      const label = e.target.options && e.target.selectedIndex >= 0
        ? e.target.options[e.target.selectedIndex].textContent
        : String(val);
      saveSettingsPatch(
        { catalogMaxImageResolution: Number.isFinite(val) ? val : 1080 },
        'Max catalog image resolution set to ' + label + '.'
      ).catch((err) => toast(err.message, 'err'));
    });
  }

  $('catPageSize').addEventListener('change', (e) => {
    state.catPageSize = Number.parseInt(e.target.value, 10) || 10;
    state.catPage = 1;
    renderCatalogList();
  });
  $('btnCatPrevPage').addEventListener('click', () => { state.catPage = Math.max(1, state.catPage - 1); renderCatalogList(); });
  $('btnCatNextPage').addEventListener('click', () => { state.catPage = state.catPage + 1; renderCatalogList(); });

  $('catItemSearch').addEventListener('input', renderCatalogItems);
  $('catPackName').addEventListener('change', () => queueSaveActivePack());
  $('catPackDesc').addEventListener('change', () => queueSaveActivePack());
  $('catPackTier').addEventListener('change', () => queueSaveActivePack());
  if ($('catAllowShuffle')) $('catAllowShuffle').addEventListener('change', () => queueSaveActivePack());
  $('catColumnsGrid').addEventListener('change', () => queueSaveActivePack());
  if ($('catCallRevealSection')) {
    $('catCallRevealSection').addEventListener('change', () => {
      syncCatCallRevealDisabled();
      queueSaveActivePack();
    });
  }

  $('btnCatNewPack').addEventListener('click', async () => {
    const name = window.prompt('New Catalog Pack Name:', 'New Curated Pack');
    if (!name || !name.trim()) return;
    try {
      const res = await api('/catalog/save', {
        method: 'POST',
        body: { name: name.trim(), description: '', accessTier: 'draft', isPublished: false, items: [] }
      });
      toast('Created "' + res.pack.name + '"', 'ok');
      await loadCatalogs(res.pack.id);
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  async function runBulkDelete(ids) {
    const preview = await api('/admin/catalog/delete-preview', { method: 'POST', body: { packIds: ids } });
    const lines = [
      'Permanently delete ' + preview.packCount + ' pack(s)?',
      'This will delete ' + preview.affectedLibraryCount + ' imported user librar' + (preview.affectedLibraryCount === 1 ? 'y' : 'ies') +
      ' and immediately end ' + preview.affectedActiveSessionCount + ' active live game' + (preview.affectedActiveSessionCount === 1 ? '' : 's') + '.',
      'Curated image folders will also be removed.'
    ];
    openConfirm(
      'Delete ' + preview.packCount + ' Pack(s)?',
      lines.join(' '),
      'Permanently Delete',
      async () => {
        const res = await api('/admin/catalog/bulk-delete', { method: 'POST', body: { packIds: ids } });
        ids.forEach((id) => state.selectedPackIds.delete(Number(id)));
        if (state.activePack && ids.includes(Number(state.activePack.id))) state.activePack = null;
        toast('Deleted ' + res.deletedPacks + ' pack(s), ' + res.deletedLibraries + ' libraries, ended ' + res.endedSessions + ' session(s).', 'ok');
        await loadCatalogs();
      },
      true
    );
  }

  $('btnCatDeletePack').addEventListener('click', () => {
    const p = state.activePack;
    if (!p) return;
    runBulkDelete([Number(p.id)]).catch((err) => toast(err.message, 'err'));
  });

  $('btnCatBulkDelete').addEventListener('click', () => {
    const ids = Array.from(state.selectedPackIds);
    if (!ids.length) return;
    runBulkDelete(ids).catch((err) => toast(err.message, 'err'));
  });

  $('btnCatBulkPublish').addEventListener('click', async () => {
    const ids = Array.from(state.selectedPackIds);
    if (!ids.length) return;
    try {
      const res = await api('/admin/catalog/bulk-tier', { method: 'POST', body: { packIds: ids, accessTier: 'published' } });
      toast('Published ' + res.updatedCount + ' pack(s).', 'ok');
      await loadCatalogs(state.activePack ? state.activePack.id : undefined);
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('btnCatBulkUnpublish').addEventListener('click', async () => {
    const ids = Array.from(state.selectedPackIds);
    if (!ids.length) return;
    try {
      const res = await api('/admin/catalog/bulk-tier', { method: 'POST', body: { packIds: ids, accessTier: 'draft' } });
      toast('Moved ' + res.updatedCount + ' pack(s) to Draft.', 'ok');
      await loadCatalogs(state.activePack ? state.activePack.id : undefined);
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  let exportInProgress = false;

  function showExportBusy(packCount) {
    const msg = $('exportProgressMsg');
    if (msg) {
      msg.textContent =
        'Building your .zip archive for ' +
        packCount +
        ' pack(s). Your download will start automatically when ready — please wait.';
    }
    const modal = $('exportProgressModal');
    if (modal) modal.style.display = 'flex';
    const btn = $('btnCatExportZip');
    if (btn) btn.disabled = true;
  }

  function hideExportBusy() {
    const modal = $('exportProgressModal');
    if (modal) modal.style.display = 'none';
    const btn = $('btnCatExportZip');
    if (btn) btn.disabled = state.selectedPackIds.size === 0;
  }

  async function downloadExportZip(ids) {
    if (exportInProgress) return;
    exportInProgress = true;
    showExportBusy(ids.length);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (state.csrfToken) headers['X-CSRF-Token'] = state.csrfToken;
      const resp = await fetch(API_BASE + '/admin/catalog/export', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify({ packIds: ids })
      });
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error || ('Export failed (' + resp.status + ')'));
      }
      const blob = await resp.blob();
      const disp = resp.headers.get('Content-Disposition') || '';
      const m = disp.match(/filename="?([^"]+)"?/i);
      const filename = m ? m[1] : 'bingo-packs-export.zip';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Archive ready — download started.', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      exportInProgress = false;
      hideExportBusy();
    }
  }

  $('btnCatExportZip').addEventListener('click', async () => {
    if (exportInProgress) return;
    const ids = Array.from(state.selectedPackIds);
    if (!ids.length) return;
    exportInProgress = true;
    showExportBusy(ids.length);
    try {
      const dry = await api('/admin/catalog/export', { method: 'POST', body: { packIds: ids, dryRun: true } });
      const mb = (dry.totalBytes || 0) / (1024 * 1024);
      if (mb > 100) {
        exportInProgress = false;
        hideExportBusy();
        openConfirm(
          'Large Export (' + mb.toFixed(0) + ' MB)',
          'This export contains ' + dry.packCount + ' pack(s) totaling approximately ' + mb.toFixed(1) + ' MB. Continue downloading?',
          'Download .zip',
          () => downloadExportZip(ids),
          false
        );
      } else {
        exportInProgress = false;
        await downloadExportZip(ids);
      }
    } catch (err) {
      exportInProgress = false;
      hideExportBusy();
      toast(err.message, 'err');
    }
  });

  async function uploadPackZip(file, conflictMode) {
    const fd = new FormData();
    fd.append('archive', file);
    fd.append('conflictMode', conflictMode || 'ask');
    const headers = {};
    if (state.csrfToken) headers['X-CSRF-Token'] = state.csrfToken;
    const resp = await fetch(API_BASE + '/admin/catalog/import-zip', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: fd
    });
    const data = await resp.json().catch(() => ({ ok: false, error: 'Invalid server response.' }));
    if (resp.status === 409 && data.needsConflictResolution) {
      state.pendingZipFile = file;
      const ul = $('zipConflictList');
      ul.innerHTML = '';
      (data.conflicts || []).forEach((c) => {
        const li = document.createElement('li');
        li.innerHTML = '<strong>' + esc(c.name) + '</strong> (<code>' + esc(c.slug) + '</code>) — exists as "' + esc(c.existingName) + '" (' + (c.uniqueUserCount || 0) + ' user' + (c.uniqueUserCount === 1 ? '' : 's') + ')';
        ul.appendChild(li);
      });
      $('zipConflictModal').style.display = 'flex';
      return;
    }
    if (!resp.ok || !data.ok) {
      throw new Error((data && data.error) || ('Import failed (' + resp.status + ')'));
    }
    state.pendingZipFile = null;
    const impCnt = (data.imported || []).length;
    const skpCnt = (data.skipped || []).length;
    toast('Imported ' + impCnt + ' pack(s)' + (skpCnt ? (' · skipped ' + skpCnt) : '') + '.', 'ok');
    const firstId = impCnt > 0 ? data.imported[0].id : undefined;
    await loadCatalogs(firstId);
  }

  $('btnCatImportZip').addEventListener('click', () => $('catZipImportInput').click());
  $('catZipImportInput').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (state.uploadLimits && state.uploadLimits.effectiveMaxUploadBytes > 0 && f.size > state.uploadLimits.effectiveMaxUploadBytes) {
      const fileMb = (f.size / (1024 * 1024)).toFixed(1);
      const maxMb = (state.uploadLimits.effectiveMaxUploadBytes / (1024 * 1024)).toFixed(1);
      toast('Archive (' + fileMb + ' MB) exceeds host PHP upload limit (' + maxMb + ' MB).', 'err');
      return;
    }
    try {
      await uploadPackZip(f, 'ask');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  function closeConflictModal() {
    $('zipConflictModal').style.display = 'none';
    state.pendingZipFile = null;
  }
  $('btnConflictClose').addEventListener('click', closeConflictModal);
  ['Skip', 'Copy', 'Overwrite'].forEach((label) => {
    $('btnConflict' + label).addEventListener('click', async () => {
      const file = state.pendingZipFile;
      $('zipConflictModal').style.display = 'none';
      if (!file) return;
      try {
        await uploadPackZip(file, label.toLowerCase());
      } catch (err) {
        toast(err.message, 'err');
      }
    });
  });

  $('btnBulkDataHelp').addEventListener('click', () => { $('bulkDataHelpModal').style.display = 'flex'; });
  $('btnBulkHelpClose').addEventListener('click', () => { $('bulkDataHelpModal').style.display = 'none'; });
  $('btnBulkHelpOk').addEventListener('click', () => { $('bulkDataHelpModal').style.display = 'none'; });

  $('catItemImg').addEventListener('input', updateCatAddImgPreview);

  $('btnCatAddImgUpload').addEventListener('click', () => {
    if (!state.activePack) return toast('Select a catalog pack first.', 'err');
    $('catAddImgFile').click();
  });

  $('catAddImgFile').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const btn = $('btnCatAddImgUpload');
    if (btn) btn.disabled = true;
    try {
      const info = await uploadSingleCuratedImage(f);
      $('catItemImg').value = info.imageRef;
      updateCatAddImgPreview();
      toast(
        info.downsampled && info.width && info.height
          ? ('Image uploaded (downsampled to ' + info.width + '×' + info.height + '; original saved).')
          : 'Image uploaded!',
        'ok'
      );
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  $('catRowImgFile').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    const idx = pendingRowUploadIdx;
    pendingRowUploadIdx = -1;
    if (!f || idx < 0 || !state.activePack || !state.activePack.items || !state.activePack.items[idx]) return;
    try {
      const info = await uploadSingleCuratedImage(f);
      state.activePack.items[idx].imageRef = info.imageRef;
      renderCatalogItems();
      const suffix = info.downsampled && info.width && info.height
        ? (' — downsampled to ' + info.width + '×' + info.height + ', original saved')
        : '';
      toast('Image uploaded for "' + (state.activePack.items[idx].label || ('Item #' + state.activePack.items[idx].number)) + '"' + suffix + '.', 'ok');
      queueSaveActivePack();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('catAddItemForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const p = state.activePack;
    if (!p) return;
    const num = Number.parseInt($('catItemNum').value, 10);
    const lbl = $('catItemLabel').value.trim();
    const colVal = $('catItemCol').value ? Number.parseInt($('catItemCol').value, 10) : null;
    const img = $('catItemImg').value.trim();
    if (!Number.isFinite(num) || !lbl) return;
    if (img && !/^https:\/\//i.test(img) && !/^assets\/curated\//i.test(img)) {
      return toast('Image must be a curated upload or start with https://', 'err');
    }
    p.items = p.items || [];
    p.items.push({ number: num, label: lbl, column: colVal, imageRef: img });
    $('catItemNum').value = String(num + 1);
    $('catItemLabel').value = '';
    $('catItemImg').value = '';
    updateCatAddImgPreview();
    renderCatalogItems();
    queueSaveActivePack();
  });

  $('btnCatExportCsv').addEventListener('click', () => {
    const p = state.activePack;
    if (!p) return;
    const rows = ['number,label,image_url,column'];
    (p.items || []).forEach((it) => {
      const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      rows.push([it.number, q(it.label), q(it.imageRef || ''), it.column || ''].join(','));
    });
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (p.slug || 'catalog-pack') + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  $('btnCatCsvTemplate').addEventListener('click', () => {
    const sample = 'number,label,image_url,column\n1,"Example Item 1","",1\n2,"Example Item 2","https://example.com/photo.jpg",2\n';
    const blob = new Blob([sample], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'catalog-template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  if ($('btnCatShuffleItems')) {
    $('btnCatShuffleItems').addEventListener('click', () => {
      const p = state.activePack;
      if (!p || !Array.isArray(p.items) || p.items.length < 2) return;
      const items = p.items;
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
      syncNextCatItemNum();
      renderCatalogItems();
      toast('Shuffled ' + items.length + ' items into randomized columns.', 'ok');
      queueSaveActivePack();
    });
  }

  $('btnCatClearItems').addEventListener('click', () => {
    const p = state.activePack;
    if (!p || !(p.items && p.items.length)) return;
    openConfirm(
      'Clear All Items?',
      'Remove all ' + p.items.length + ' items from "' + (p.name || 'this pack') + '"?',
      'Clear All',
      () => {
        p.items = [];
        syncNextCatItemNum();
        renderCatalogItems();
        queueSaveActivePack();
      },
      true
    );
  });

  $('btnCatImportCsv').addEventListener('click', () => $('catCsvInput').click());
  $('catCsvInput').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f || !state.activePack) return;
    const text = await f.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    let added = 0;
    for (let i = 0; i < lines.length; i++) {
      const parts = lines[i].split(',').map((s) => s.replace(/^"|"$/g, '').trim());
      if (i === 0 && Number.isNaN(Number.parseInt(parts[0], 10))) continue;
      const num = Number.parseInt(parts[0], 10);
      const lbl = parts[1] || '';
      if (!Number.isFinite(num) || !lbl) continue;
      const img = parts[2] || '';
      const col = parts[3] ? Number.parseInt(parts[3], 10) : null;
      state.activePack.items.push({ number: num, label: lbl, imageRef: img, column: (col >= 1 && col <= 5) ? col : null });
      added++;
    }
    e.target.value = '';
    if (added > 0) queueSaveActivePack();
    syncNextCatItemNum();
    renderCatalogItems();
    toast('Added ' + added + ' items from CSV.', 'ok');
  });

  $('btnCatBatchImg').addEventListener('click', () => $('catBatchImgInput').click());
  $('catBatchImgInput').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length || !state.activePack) return;
    try {
      const fd = new FormData();
      fd.append('folder', state.activePack.slug || 'curated');
      files.forEach((f) => fd.append('files[]', f));
      const res = await api('/curated/upload', { method: 'POST', body: fd });
      const uploaded = res.uploaded || [];
      let matched = 0;
      const downsampledCount = uploaded.filter((u) => Boolean(u && u.downsampled)).length;
      (state.activePack.items || []).forEach((it) => {
        const curName = (it.imageRef || '').split('/').pop().toLowerCase();
        const hit = uploaded.find((u) => (u.originalName || '').toLowerCase() === curName || (u.filename || '').toLowerCase() === curName);
        const hitPath = hit ? (hit.imageRef || hit.relativePath || '') : '';
        if (hitPath) {
          it.imageRef = hitPath;
          matched++;
        }
      });
      if (matched > 0) queueSaveActivePack();
      renderCatalogItems();
      toast(
        'Uploaded ' + uploaded.length + ' image(s)' +
        (downsampledCount ? (' · ' + downsampledCount + ' downsampled') : '') +
        (matched ? (' · linked ' + matched) : ''),
        'ok'
      );
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      e.target.value = '';
    }
  });

  // ==================== TAB 3: SETTINGS ====================
  function renderPresetButtons() {
    const row = $('themePresetsRow');
    row.innerHTML = '';
    Object.keys(THEME_PRESETS).forEach((key) => {
      const preset = THEME_PRESETS[key];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn' + (state.draftPreset === key ? ' active' : '');
      btn.innerHTML = '<span class="preset-swatch" style="background:' + esc(preset.colors.primary) + ';"></span><span>' + esc(preset.label) + '</span>';
      btn.addEventListener('click', () => {
        state.draftPreset = key;
        state.draftColors = Object.assign({}, preset.colors);
        renderPresetButtons();
        renderColorPickers();
        if (window.BingoBranding) window.BingoBranding.applyColors({ colors: state.draftColors });
      });
      row.appendChild(btn);
    });
  }

  function renderColorPickers() {
    const grid = $('colorPickersGrid');
    grid.innerHTML = '';
    COLOR_KEYS.forEach(([key, label]) => {
      const val = state.draftColors[key] || '#3b82f6';
      const box = document.createElement('div');
      box.className = 'color-field';
      box.innerHTML =
        '<label>' + esc(label) + '</label>' +
        '<div class="color-input-row">' +
          '<input type="color" value="' + esc(val) + '" />' +
          '<input type="text" class="input" maxlength="7" value="' + esc(val) + '" />' +
        '</div>';
      const cPick = box.querySelector('input[type="color"]');
      const hInp = box.querySelector('input[type="text"]');
      const sync = (next) => {
        if (!/^#[0-9a-fA-F]{6}$/.test(next)) return;
        state.draftPreset = 'custom';
        state.draftColors[key] = next.toLowerCase();
        cPick.value = next.toLowerCase();
        hInp.value = next.toLowerCase();
        renderPresetButtons();
        if (window.BingoBranding) window.BingoBranding.applyColors({ colors: state.draftColors });
      };
      cPick.addEventListener('input', () => sync(cPick.value));
      hInp.addEventListener('input', () => sync(hInp.value.trim()));
      grid.appendChild(box);
    });
  }

  function populateSettingsUI(s) {
    state.settings = s;
    state.draftPreset = s.themePreset || 'midnight';
    state.draftColors = Object.assign({}, THEME_PRESETS.midnight.colors, s.colors || {});

    $('setSiteName').value = s.siteName || '';
    $('setTagline').value = s.tagline || '';
    $('setPrimaryDomain').value = s.primaryDomain || '';

    if (s.logoUrl) {
      const src = /^https?:/i.test(s.logoUrl) ? s.logoUrl : ('../' + s.logoUrl.replace(/^\/+/, ''));
      $('setLogoPreview').src = src;
      $('setLogoPreview').style.display = 'block';
      $('btnClearLogo').style.display = 'inline-flex';
      $('setLogoStatus').textContent = s.logoUrl;
    } else {
      $('setLogoPreview').style.display = 'none';
      $('btnClearLogo').style.display = 'none';
      $('setLogoStatus').textContent = 'No custom logo uploaded';
    }

    if (s.faviconUrl) {
      const fsrc = /^https?:/i.test(s.faviconUrl) ? s.faviconUrl : ('../' + s.faviconUrl.replace(/^\/+/, ''));
      $('setFaviconPreview').src = fsrc;
      $('setFaviconPreview').style.display = 'block';
      $('btnClearFavicon').style.display = 'inline-flex';
      $('setFaviconStatus').textContent = s.faviconUrl;
    } else {
      $('setFaviconPreview').style.display = 'none';
      $('btnClearFavicon').style.display = 'none';
      $('setFaviconStatus').textContent = 'No custom favicon uploaded';
    }

    renderPresetButtons();
    renderColorPickers();

    const encBadge = $('encKeyStatusBadge');
    encBadge.textContent = s.encryptionKeyConfigured ? 'Configured' : 'Not Configured';
    encBadge.className = 'pill ' + (s.encryptionKeyConfigured ? 'pill-active' : 'pill-suspended');

    $('setEmailProvider').value = s.emailProvider || 'smtp';
    $('setEmailHost').value = s.emailHost || '';
    $('setEmailPort').value = String(s.emailPort || 587);
    $('setEmailEncryption').value = s.emailEncryption || 'tls';
    $('setEmailFromName').value = s.emailFromName || '';
    $('setEmailFromAddress').value = s.emailFromAddress || '';
    $('setEmailUsername').value = s.emailUsername || '';
    $('setEmailPassword').value = '';
    $('emailPwFlag').textContent = s.emailPasswordConfigured ? '(Saved)' : '';

    $('setStripeMode').value = s.stripeMode || 'test';
    $('setMinCardPrice').value = ((s.minCardPriceCents || 100) / 100).toFixed(2);
    syncStripeModeUI();
    renderTopbarStripePill(s);

    $('setAllowSignups').checked = s.allowPublicSignups !== false;
    if ($('setMaxLibrariesPerUser')) $('setMaxLibrariesPerUser').value = String(s.maxLibrariesPerUser != null ? s.maxLibrariesPerUser : 10);
    if ($('setMaxItemsPerLibrary')) $('setMaxItemsPerLibrary').value = String(s.maxItemsPerLibrary != null ? s.maxItemsPerLibrary : 100);
    if ($('setMaxPlayersPerGame')) $('setMaxPlayersPerGame').value = String(s.maxPlayersPerGame != null ? s.maxPlayersPerGame : 100);
    if ($('catMaxImageRes')) $('catMaxImageRes').value = String(s.catalogMaxImageResolution != null ? s.catalogMaxImageResolution : 1080);
    $('setRequireEmailConfirm').checked = Boolean(s.requireEmailConfirmation);
    const emailConfigured = Boolean(s.emailConfigured);
    $('setRequireEmailConfirmNote').style.display = emailConfigured ? 'none' : 'block';
    const whEl = $('stripeWebhookEndpointUrl');
    if (whEl) {
      const fallbackHost = (window.location && window.location.hostname) ? window.location.hostname : 'ultimatebingo.party';
      let dom = String(s.primaryDomain || fallbackHost).replace(/^https?:\/\//i, '');
      while (dom.endsWith('/')) dom = dom.slice(0, -1);
      whEl.textContent = 'https://' + (dom || fallbackHost) + '/api/v1/webhooks/stripe';
    }
    $('setGooglePlayUrl').value = s.googlePlayUrl || '';
    $('setAppleAppStoreUrl').value = s.appleAppStoreUrl || '';
    $('setAndroidPackage').value = s.androidPackageName || 'party.ultimatebingo.caller';
    if ($('setCastAppId')) $('setCastAppId').value = s.castAppId || '';
    if ($('setCastReceiverUrl')) $('setCastReceiverUrl').value = window.location.origin + '/cast-receiver/';

    applyBrandEmblems(s);
    renderUsersTable();
  }

  async function loadSettings() {
    const res = await api('/admin/settings');
    populateSettingsUI(res.settings || {});
  }

  async function saveSettingsPatch(payload, msg) {
    const res = await api('/admin/settings', { method: 'PUT', body: payload });
    populateSettingsUI(res.settings || {});
    if (window.BingoBranding && window.BingoBranding.refresh) {
      await window.BingoBranding.refresh();
    }
    toast(msg || 'Settings saved!', 'ok');
  }

  $('btnSaveBranding').addEventListener('click', () => {
    saveSettingsPatch({
      siteName: $('setSiteName').value.trim(),
      tagline: $('setTagline').value.trim(),
      primaryDomain: $('setPrimaryDomain').value.trim(),
      themePreset: state.draftPreset,
      colors: state.draftColors
    }, 'Site branding saved & applied!').catch((err) => toast(err.message, 'err'));
  });

  $('btnUploadLogo').addEventListener('click', () => $('setLogoFileInput').click());
  $('setLogoFileInput').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const fd = new FormData();
      fd.append('logo', f);
      await api('/admin/settings/logo', { method: 'POST', body: fd });
      await loadSettings();
      if (window.BingoBranding && window.BingoBranding.refresh) await window.BingoBranding.refresh();
      toast('Site logo uploaded!', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      e.target.value = '';
    }
  });

  $('btnClearLogo').addEventListener('click', () => {
    saveSettingsPatch({ logoUrl: '' }, 'Logo removed.').catch((err) => toast(err.message, 'err'));
  });

  $('btnUploadFavicon').addEventListener('click', () => $('setFaviconFile').click());
  $('setFaviconFile').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const fd = new FormData();
      fd.append('favicon', f);
      await api('/admin/settings/favicon', { method: 'POST', body: fd });
      await loadSettings();
      if (window.BingoBranding && window.BingoBranding.refresh) await window.BingoBranding.refresh();
      toast('Site favicon uploaded!', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      e.target.value = '';
    }
  });

  $('btnClearFavicon').addEventListener('click', () => {
    saveSettingsPatch({ clearFavicon: true }, 'Favicon removed.').catch((err) => toast(err.message, 'err'));
  });

  $('btnGenerateEncKey').addEventListener('click', () => {
    const run = async () => {
      const res = await api('/admin/settings/generate-encryption-key', { method: 'POST', body: {} });
      $('encKeySnippet').textContent = res.snippet;
      $('encKeyOutputBox').style.display = 'block';
      toast('Generated encryption key snippet!', 'ok');
    };
    if (state.settings && state.settings.encryptionKeyConfigured) {
      openConfirm(
        'Generate New Encryption Key?',
        'An encryption key is already configured. Replacing it in config.php will make previously encrypted SMTP/Stripe secrets unreadable until re-saved.',
        'Generate Anyway',
        run,
        true
      );
    } else {
      run().catch((err) => toast(err.message, 'err'));
    }
  });

  $('btnCopyEncKey').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('encKeySnippet').textContent);
      toast('Copied snippet to clipboard!', 'ok');
    } catch (e) {
      toast('Select and copy the snippet manually.', 'err');
    }
  });

  $('btnTestEmail').addEventListener('click', async () => {
    const defaultAddr = (state.actor && state.actor.email) ? state.actor.email : '';
    const toEmail = window.prompt('Send test email to:', defaultAddr);
    if (!toEmail || !toEmail.trim()) return;
    $('btnTestEmail').disabled = true;
    try {
      const res = await api('/admin/settings/test-email', {
        method: 'POST',
        body: { toEmail: toEmail.trim() }
      });
      toast('Test email sent to ' + (res.sentTo || toEmail.trim()), 'ok');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      $('btnTestEmail').disabled = false;
    }
  });

  $('btnSaveEmail').addEventListener('click', () => {
    saveSettingsPatch({
      emailProvider: $('setEmailProvider').value,
      emailHost: $('setEmailHost').value.trim(),
      emailPort: Number.parseInt($('setEmailPort').value, 10) || 587,
      emailEncryption: $('setEmailEncryption').value,
      emailFromName: $('setEmailFromName').value.trim(),
      emailFromAddress: $('setEmailFromAddress').value.trim(),
      emailUsername: $('setEmailUsername').value.trim(),
      emailPassword: $('setEmailPassword').value
    }, 'Email gateway settings saved!').catch((err) => toast(err.message, 'err'));
  });

  function renderTopbarStripePill(s) {
    const pill = $('topbarStripePill');
    if (!pill) return;
    const cfg = s || state.settings || {};
    const connected = Boolean(cfg.stripeConfigured);
    const isLive = cfg.stripeMode === 'live';
    if (!connected) {
      pill.textContent = 'not connected';
      pill.className = 'pill stripe-mode-pill stripe-pill-disconnected';
      pill.title = 'Stripe is not connected for the active mode';
    } else if (isLive) {
      pill.textContent = 'live';
      pill.className = 'pill stripe-mode-pill stripe-pill-live';
      pill.title = 'Stripe is active in Live (Production) mode';
    } else {
      pill.textContent = 'sandbox';
      pill.className = 'pill stripe-mode-pill stripe-pill-sandbox';
      pill.title = 'Stripe is active in Test (Sandbox) mode';
    }
    pill.style.display = 'inline-flex';
  }

  function syncStripeModeUI() {
    const s = state.settings || {};
    const mode = $('setStripeMode').value === 'live' ? 'live' : 'test';
    const isLive = mode === 'live';

    const pk = isLive ? (s.stripeLivePublishableKey || '') : (s.stripeTestPublishableKey || '');
    const skSaved = isLive ? Boolean(s.stripeLiveSecretKeyConfigured) : Boolean(s.stripeTestSecretKeyConfigured);
    const whSaved = isLive ? Boolean(s.stripeLiveWebhookSecretConfigured) : Boolean(s.stripeTestWebhookSecretConfigured);

    $('setStripePubKey').value = pk;
    $('setStripePubKey').placeholder = isLive ? 'pk_live_...' : 'pk_test_...';
    $('setStripeSecretKey').value = '';
    $('setStripeSecretKey').placeholder = 'Leave blank to keep existing';
    $('setStripeWebhookSecret').value = '';
    $('setStripeWebhookSecret').placeholder = 'Leave blank to keep existing';
    $('stripeSecFlag').textContent = skSaved ? '(Saved)' : '';
    $('stripeWhFlag').textContent = whSaved ? '(Saved)' : '';

    const statusBar = $('stripeModeStatusBar');
    if (statusBar) {
      const testReady = Boolean(s.stripeTestPublishableKey && s.stripeTestSecretKeyConfigured);
      const liveReady = Boolean(s.stripeLivePublishableKey && s.stripeLiveSecretKeyConfigured);
      const editingLabel = isLive ? 'Live (Production) Keys' : 'Test (Sandbox) Keys';
      statusBar.innerHTML =
        'Editing: <strong>' + esc(editingLabel) + '</strong>' +
        ' &nbsp;·&nbsp; Test: <strong style="color:' + (testReady ? '#86efac' : '#94a3b8') + ';">' + (testReady ? 'Configured' : 'Not configured') + '</strong>' +
        ' &nbsp;·&nbsp; Live: <strong style="color:' + (liveReady ? '#86efac' : '#94a3b8') + ';">' + (liveReady ? 'Configured' : 'Not configured') + '</strong>';
    }
  }

  $('setStripeMode').addEventListener('change', syncStripeModeUI);

  $('btnSaveStripe').addEventListener('click', () => {
    const mode = $('setStripeMode').value === 'live' ? 'live' : 'test';
    const minCents = Math.max(50, Math.round((Number.parseFloat($('setMinCardPrice').value) || 1.0) * 100));
    const payload = {
      stripeMode: mode,
      minCardPriceCents: minCents
    };
    if (mode === 'live') {
      payload.stripeLivePublishableKey = $('setStripePubKey').value.trim();
      payload.stripeLiveSecretKey = $('setStripeSecretKey').value;
      payload.stripeLiveWebhookSecret = $('setStripeWebhookSecret').value;
    } else {
      payload.stripeTestPublishableKey = $('setStripePubKey').value.trim();
      payload.stripeTestSecretKey = $('setStripeSecretKey').value;
      payload.stripeTestWebhookSecret = $('setStripeWebhookSecret').value;
    }
    saveSettingsPatch(payload, (mode === 'live' ? 'Live' : 'Test (Sandbox)') + ' Stripe settings saved!').catch((err) => toast(err.message, 'err'));
  });

  $('btnSavePlatform').addEventListener('click', () => {
    saveSettingsPatch({
      allowPublicSignups: $('setAllowSignups').checked,
      requireEmailConfirmation: $('setRequireEmailConfirm').checked,
      googlePlayUrl: $('setGooglePlayUrl').value.trim(),
      appleAppStoreUrl: $('setAppleAppStoreUrl').value.trim(),
      androidPackageName: $('setAndroidPackage').value.trim() || 'party.ultimatebingo.caller'
    }, 'Platform defaults & app links saved!').catch((err) => toast(err.message, 'err'));
  });

  if ($('btnSaveSiteLimits')) {
    $('btnSaveSiteLimits').addEventListener('click', () => {
      saveSettingsPatch({
        maxLibrariesPerUser: $('setMaxLibrariesPerUser') ? Number($('setMaxLibrariesPerUser').value || 10) : 10,
        maxItemsPerLibrary: $('setMaxItemsPerLibrary') ? Number($('setMaxItemsPerLibrary').value || 100) : 100,
        maxPlayersPerGame: $('setMaxPlayersPerGame') ? Number($('setMaxPlayersPerGame').value || 100) : 100
      }, 'Site limits saved!').catch((err) => toast(err.message, 'err'));
    });
  }

  if ($('setCastAppId')) {
    $('setCastAppId').addEventListener('change', () => {
      $('setCastAppId').value = $('setCastAppId').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
    });
  }

  if ($('btnSaveCast')) {
    $('btnSaveCast').addEventListener('click', () => {
      const raw = $('setCastAppId') ? $('setCastAppId').value : '';
      const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
      if ($('setCastAppId')) $('setCastAppId').value = clean;
      saveSettingsPatch({
        castAppId: clean
      }, 'Google Cast settings saved!').catch((err) => toast(err.message, 'err'));
    });
  }

  document.querySelectorAll('.btn-eye').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inp = $(btn.dataset.target);
      if (!inp) return;
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  });

  // ==================== NAVIGATION & BOOT ====================
  document.querySelectorAll('.tab[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.tab[data-tab]').forEach((b) => {
        const on = b.dataset.tab === target;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + target));
      if (target === 'catalogs' && state.packs.length === 0) {
        loadCatalogs().catch((err) => toast(err.message, 'err'));
      }
      if (target === 'settings' && !state.settings) {
        loadSettings().catch((err) => toast(err.message, 'err'));
      }
    });
  });

  document.querySelectorAll('.chip[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.userFilter = btn.dataset.filter;
      state.userPage = 1;
      document.querySelectorAll('.chip[data-filter]').forEach((b) => b.classList.toggle('active', b === btn));
      loadUsersList().catch((err) => toast(err.message, 'err'));
    });
  });

  $('userSearchInput').addEventListener('input', () => {
    state.userSearch = ($('userSearchInput').value || '').trim();
    state.userPage = 1;
    clearTimeout(userSearchDebounceTimer);
    userSearchDebounceTimer = setTimeout(() => {
      loadUsersList().catch((err) => toast(err.message, 'err'));
    }, 250);
  });

  if ($('usersPageSizeSelect')) {
    $('usersPageSizeSelect').addEventListener('change', () => {
      state.userPageSize = Number.parseInt($('usersPageSizeSelect').value, 10) || 25;
      state.userPage = 1;
      loadUsersList().catch((err) => toast(err.message, 'err'));
    });
  }

  if ($('btnUsersPrevPage')) {
    $('btnUsersPrevPage').addEventListener('click', () => {
      if (state.userPage > 1) {
        state.userPage -= 1;
        loadUsersList().catch((err) => toast(err.message, 'err'));
      }
    });
  }

  if ($('btnUsersNextPage')) {
    $('btnUsersNextPage').addEventListener('click', () => {
      if (state.userPage < state.userTotalPages) {
        state.userPage += 1;
        loadUsersList().catch((err) => toast(err.message, 'err'));
      }
    });
  }

  $('btnRefreshUsers').addEventListener('click', () => loadOverviewAndUsers().then(() => toast('Refreshed', 'ok')).catch((err) => toast(err.message, 'err')));

  async function startAdmin2faSetup() {
    showGate('2fa-setup');
    $('admin2faSetupStep1').style.display = 'block';
    $('admin2faRecoveryStep').style.display = 'none';
    $('admin2faSetupCode').value = '';
    $('admin2faSecretText').textContent = 'Generating…';
    $('admin2faQrBox').innerHTML = '';
    try {
      const res = await api('/auth/2fa/setup/start', { method: 'POST' });
      state.totpSetupSecret = res.secret || '';
      $('admin2faSecretText').textContent = state.totpSetupSecret;
      if (window.BingoQR && typeof window.BingoQR.toSvgString === 'function' && res.otpauthUri) {
        const svg = window.BingoQR.toSvgString(res.otpauthUri, { quietZone: 2 });
        $('admin2faQrBox').innerHTML = svg;
        const svgEl = $('admin2faQrBox').querySelector('svg');
        if (svgEl) {
          svgEl.style.width = '100%';
          svgEl.style.height = '100%';
          svgEl.style.display = 'block';
        }
      }
      setTimeout(() => $('admin2faSetupCode').focus(), 50);
    } catch (err) {
      showAuthError(err.message);
    }
  }

  async function enterDashboard() {
    if (state.actor && state.actor.requires2faSetup) {
      await startAdmin2faSetup();
      return;
    }
    $('authGate').style.display = 'none';
    $('dashboardApp').style.display = 'block';
    const isOwner = state.actor.role === 'owner';
    $('actorBadge').textContent = (isOwner ? '👑 ' : '🛡️ ') + state.actor.username;
    $('actorBadge').className = 'pill ' + (isOwner ? 'pill-owner' : 'pill-admin');
    try {
      await Promise.all([loadOverviewAndUsers(), loadCatalogs(), loadSettings(), loadUploadLimits()]);
    } catch (err) {
      if (err && err.data && err.data.requires2faSetup) {
        await startAdmin2faSetup();
        return;
      }
      toast(err.message || 'Failed to load dashboard.', 'err');
    }
  }

  async function boot() {
    if (window.BingoBranding && window.BingoBranding.ready) {
      window.BingoBranding.ready.then(applyBrandEmblems).catch(() => {});
    }
    try {
      const me = await api('/auth/me');
      state.csrfToken = me.csrfToken || null;
      if (me.authenticated && me.user) {
        state.actor = me.user;
        if (isActorAdmin(me.user)) {
          if (me.user.requires2faSetup) {
            await startAdmin2faSetup();
          } else {
            await enterDashboard();
          }
        } else {
          showGate('not-admin', me.user.username);
        }
      } else if (me.needsOwnerSetup) {
        showGate('setup');
      } else {
        showGate('login');
      }
    } catch (err) {
      showGate('login');
      showAuthError(err.message);
    }
  }

  $('ownerSetupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthError('');
    if ($('setupPassword').value !== $('setupPasswordConfirm').value) {
      showAuthError('Passwords do not match.');
      return;
    }
    try {
      const res = await api('/auth/register', {
        method: 'POST',
        body: {
          email: $('setupEmail').value.trim(),
          username: $('setupUsername').value.trim(),
          password: $('setupPassword').value
        }
      });
      state.actor = res.user;
      state.csrfToken = res.csrfToken || null;
      if (res.user && res.user.requires2faSetup) {
        await startAdmin2faSetup();
      } else {
        await enterDashboard();
      }
    } catch (err) {
      showAuthError(err.message);
    }
  });

  $('adminLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthError('');
    try {
      const res = await api('/auth/login', {
        method: 'POST',
        body: {
          login: $('loginIdentifier').value.trim(),
          password: $('loginPassword').value
        }
      });
      $('loginPassword').value = '';
      if (res.requires2fa && res.challengeToken) {
        state.pending2faChallengeToken = res.challengeToken;
        $('admin2faCodeInput').value = '';
        showGate('2fa-verify');
        setTimeout(() => $('admin2faCodeInput').focus(), 50);
        return;
      }
      state.actor = res.user;
      state.csrfToken = res.csrfToken || state.csrfToken;
      if (!isActorAdmin(res.user)) {
        showGate('not-admin', res.user.username);
        return;
      }
      if (res.requires2faSetup || (res.user && res.user.requires2faSetup)) {
        await startAdmin2faSetup();
        return;
      }
      await enterDashboard();
    } catch (err) {
      showAuthError(err.message);
    }
  });

  $('admin2faVerifyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthError('');
    const code = $('admin2faCodeInput').value.trim();
    if (!state.pending2faChallengeToken || !code) {
      showAuthError('Enter your 6-digit authentication code or recovery code.');
      return;
    }
    const btn = $('btnAdmin2faVerify');
    btn.disabled = true;
    try {
      const res = await api('/auth/2fa/verify', {
        method: 'POST',
        body: { challengeToken: state.pending2faChallengeToken, code: code }
      });
      state.pending2faChallengeToken = null;
      state.actor = res.user;
      state.csrfToken = res.csrfToken || state.csrfToken;
      $('admin2faCodeInput').value = '';
      if (!isActorAdmin(res.user)) {
        showGate('not-admin', res.user.username);
        return;
      }
      if (res.usedRecoveryCode) {
        toast('Signed in with a one-time recovery code.', 'ok');
      }
      await enterDashboard();
    } catch (err) {
      showAuthError(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  $('btnAdmin2faBack').addEventListener('click', () => {
    state.pending2faChallengeToken = null;
    $('admin2faCodeInput').value = '';
    showGate('login');
  });

  $('btnAdmin2faCopySecret').addEventListener('click', async () => {
    if (!state.totpSetupSecret) return;
    try {
      await navigator.clipboard.writeText(state.totpSetupSecret);
      toast('Secret key copied!', 'ok');
    } catch (e) {
      toast('Copy failed — select and copy manually.', 'err');
    }
  });

  $('admin2faSetupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthError('');
    const code = $('admin2faSetupCode').value.trim();
    if (!code) {
      showAuthError('Enter the 6-digit code shown in your authenticator app.');
      return;
    }
    const btn = $('btnAdmin2faSetupConfirm');
    btn.disabled = true;
    try {
      const res = await api('/auth/2fa/setup/confirm', {
        method: 'POST',
        body: { code: code }
      });
      state.actor = res.user;
      state.recoveryCodes = Array.isArray(res.recoveryCodes) ? res.recoveryCodes : [];
      $('admin2faRecoveryGrid').innerHTML = state.recoveryCodes
        .map((c) => '<div style="background:rgba(15,23,42,0.85); border:1px solid rgba(148,163,184,0.28); border-radius:6px; padding:7px 8px; text-align:center; letter-spacing:0.06em;">' + esc(c) + '</div>')
        .join('');
      $('chkAdmin2faSaved').checked = false;
      $('btnAdmin2faContinue').disabled = true;
      $('admin2faSetupStep1').style.display = 'none';
      $('admin2faRecoveryStep').style.display = 'block';
    } catch (err) {
      showAuthError(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  $('btnAdmin2faCopyCodes').addEventListener('click', async () => {
    const txt = state.recoveryCodes.join('\n');
    try {
      await navigator.clipboard.writeText(txt);
      toast('Recovery codes copied!', 'ok');
    } catch (e) {
      toast('Copy failed — use Download .txt instead.', 'err');
    }
  });

  $('btnAdmin2faDownloadCodes').addEventListener('click', () => {
    const content = 'Ultimate Bingo Party — Admin 2FA Recovery Codes\n'
      + 'Account: ' + (state.actor ? (state.actor.email || state.actor.username) : 'admin') + '\n'
      + 'Each code can be used once.\n\n'
      + state.recoveryCodes.join('\n') + '\n';
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ultimate-bingo-2fa-recovery-codes.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  $('chkAdmin2faSaved').addEventListener('change', (e) => {
    $('btnAdmin2faContinue').disabled = !e.target.checked;
  });

  $('btnAdmin2faContinue').addEventListener('click', async () => {
    await enterDashboard();
  });

  async function doLogout() {
    try { await api('/auth/logout', { method: 'POST' }); } catch (e) {}
    state.actor = null;
    state.pending2faChallengeToken = null;
    state.recoveryCodes = [];
    await boot();
  }
  $('btnSignOut').addEventListener('click', doLogout);
  $('btnNotAdminLogout').addEventListener('click', doLogout);
  $('btnAdmin2faSetupSignOut').addEventListener('click', doLogout);

  void boot();
})();
