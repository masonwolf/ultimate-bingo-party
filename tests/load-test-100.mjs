#!/usr/bin/env node
/**
 * Concurrent player load test for Spotlight Bingo (default: 100 players).
 *
 * Models real browser traffic from web/play/play.js:
 *   1. Info check:   GET  /api/v1/play/info?code=XXX
 *   2. Join ramp:    POST /api/v1/play/issue-card  (staggered over --ramp-sec, or 0 for stampede)
 *   3. Steady state: GET  /assets/live/XXX.json?t=... every --hb-ms (default 2500ms)
 *   4. Claim storm:  POST /api/v1/play/claim-bingo for --storm players within --storm-window-ms
 *                    + GET /api/v1/play/claim-status every 1000ms until resolved or --storm-poll-sec
 *   5. Optional:     POST /api/v1/play/leave when --leave is passed
 *
 * Usage:
 *   node tests/load-test-100.mjs --base-url=https://stage.spotlightbingo.com --code=ABC
 *
 * Optional flags:
 *   --players=100          Number of virtual players to join (default 100)
 *   --ramp-sec=15          Seconds to spread joins across; 0 = simultaneous stampede (default 15)
 *   --steady-sec=30        Seconds of steady-state heartbeat polling (default 30)
 *   --hb-ms=2500           Heartbeat polling interval in ms (default 2500)
 *   --storm=25             Number of players submitting simultaneous BINGO claims; 0 to skip (default 25)
 *   --storm-window-ms=1000 Spread of claim storm submissions in ms (default 1000)
 *   --storm-poll-sec=12    Seconds claimants poll /play/claim-status (default 12)
 *   --timeout-ms=15000     Per-request timeout in ms (default 15000)
 *   --leave                Have all joined virtual players call /play/leave at the end
 */

import { randomUUID } from 'node:crypto';

function parseArgs(argv) {
  const out = {
    baseUrl: '',
    code: '',
    players: 100,
    rampSec: 15,
    steadySec: 30,
    hbMs: 2500,
    storm: 25,
    stormWindowMs: 1000,
    stormPollSec: 12,
    timeoutMs: 15000,
    leave: false,
  };
  for (const raw of argv) {
    if (raw === '--leave') {
      out.leave = true;
      continue;
    }
    const m = raw.match(/^--([a-z-]+)=(.*)$/);
    if (!m) continue;
    const [, k, v] = m;
    if (k === 'base-url') out.baseUrl = v.replace(/\/+$/, '');
    else if (k === 'code') out.code = v.trim().toUpperCase();
    else if (k === 'players') out.players = Math.max(1, parseInt(v, 10) || 100);
    else if (k === 'ramp-sec') out.rampSec = Math.max(0, parseFloat(v) || 0);
    else if (k === 'steady-sec') out.steadySec = Math.max(0, parseFloat(v) || 0);
    else if (k === 'hb-ms') out.hbMs = Math.max(250, parseInt(v, 10) || 2500);
    else if (k === 'storm') out.storm = Math.max(0, parseInt(v, 10) || 0);
    else if (k === 'storm-window-ms') out.stormWindowMs = Math.max(0, parseInt(v, 10) || 0);
    else if (k === 'storm-poll-sec') out.stormPollSec = Math.max(0, parseFloat(v) || 0);
    else if (k === 'timeout-ms') out.timeoutMs = Math.max(1000, parseInt(v, 10) || 15000);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (!args.baseUrl || !args.code) {
  console.error('Usage: node tests/load-test-100.mjs --base-url=https://stage.example.com --code=ABC');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function createStats() {
  return {
    total: 0,
    ok: 0,
    failed: 0,
    statuses: new Map(),
    errors: new Map(),
    latencies: [],
  };
}

function record(stats, status, latencyMs, errMsg) {
  stats.total++;
  stats.latencies.push(latencyMs);
  const key = status > 0 ? String(status) : 'NET_ERR';
  stats.statuses.set(key, (stats.statuses.get(key) || 0) + 1);
  if (status >= 200 && status < 300) {
    stats.ok++;
  } else {
    stats.failed++;
    if (errMsg) {
      const short = String(errMsg).slice(0, 120);
      stats.errors.set(short, (stats.errors.get(short) || 0) + 1);
    }
  }
}

function pct(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx]);
}

function printStats(label, stats) {
  const s = [...stats.latencies].sort((a, b) => a - b);
  const statusStr = [...stats.statuses.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}:${v}`)
    .join(', ');
  console.log(`\n[${label}]`);
  console.log(`  Requests: ${stats.total} total | ${stats.ok} ok | ${stats.failed} non-2xx/err`);
  console.log(`  Statuses: ${statusStr || 'none'}`);
  if (s.length > 0) {
    console.log(`  Latency:  p50=${pct(s, 50)}ms  p95=${pct(s, 95)}ms  p99=${pct(s, 99)}ms  max=${Math.round(s[s.length - 1])}ms`);
  }
  if (stats.errors.size > 0) {
    console.log('  Sample errors:');
    for (const [msg, count] of [...stats.errors.entries()].slice(0, 6)) {
      console.log(`    (${count}x) ${msg}`);
    }
  }
}

async function timedFetch(url, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), args.timeoutMs);
  const t0 = performance.now();
  try {
    const resp = await fetch(url, { ...opts, signal: ctrl.signal, cache: 'no-store' });
    const text = await resp.text();
    const ms = performance.now() - t0;
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: resp.status, ok: resp.ok, ms, json, text };
  } catch (err) {
    const ms = performance.now() - t0;
    return { status: 0, ok: false, ms, json: null, text: '', err: err.name === 'AbortError' ? `timeout(${args.timeoutMs}ms)` : err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const api = (p) => `${args.baseUrl}/api/v1${p}`;
  const hbUrl = () => `${args.baseUrl}/assets/live/${encodeURIComponent(args.code)}.json?t=${Date.now()}`;

  console.log(`=== Spotlight Bingo Load Test ===`);
  console.log(`Target:   ${args.baseUrl} | Code: ${args.code}`);
  console.log(`Config:   players=${args.players}, ramp=${args.rampSec}s, steady=${args.steadySec}s, hb=${args.hbMs}ms, storm=${args.storm}, stormWindow=${args.stormWindowMs}ms`);

  // 0. Preflight game info
  const infoRes = await timedFetch(api(`/play/info?code=${encodeURIComponent(args.code)}`));
  if (!infoRes.ok || !infoRes.json?.ok) {
    console.error(`\nPreflight /play/info failed (${infoRes.status}):`, infoRes.json?.error || infoRes.err || infoRes.text.slice(0, 200));
    process.exit(1);
  }
  const info = infoRes.json.info || {};
  console.log(`Game:     "${info.libraryName || '?'}" | started=${Boolean(info.started)} | drawn=${info.drawnCount ?? 0} | minDrawsForBingo=${info.minDrawsForBingo ?? '?'}`);
  if (info.cardPriceCents > 0) {
    console.error('This game charges per card (cardPriceCents > 0). Use a free game for load testing.');
    process.exit(1);
  }

  // 1. Join ramp
  const joinStats = createStats();
  const players = Array.from({ length: args.players }, (_, i) => ({
    index: i + 1,
    token: randomUUID(),
    name: `LoadBot${String(i + 1).padStart(3, '0')}`,
    seed: 0,
    joined: false,
  }));

  console.log(`\n--> Phase 1: Joining ${players.length} players over ${args.rampSec}s...`);
  const joinStart = performance.now();
  await Promise.all(players.map(async (p, idx) => {
    if (args.rampSec > 0 && players.length > 1) {
      await sleep((args.rampSec * 1000 * idx) / players.length);
    }
    const res = await timedFetch(api('/play/issue-card'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: args.code,
        displayName: p.name,
        playerToken: p.token,
        existingSeeds: [],
      }),
    });
    const errMsg = res.ok ? '' : (res.json?.error || res.err || res.text);
    record(joinStats, res.status, res.ms, errMsg);
    if (res.ok && res.json?.ok) {
      p.joined = true;
      const cards = res.json.cards || res.json.issuedSeeds || [];
      if (Array.isArray(cards) && cards.length > 0) {
        const first = cards[0];
        p.seed = typeof first === 'object' ? (Number(first.seed) || 0) : (Number(first) || 0);
      } else if (res.json.seed) {
        p.seed = Number(res.json.seed) || 0;
      }
    }
  }));
  const joined = players.filter((p) => p.joined);
  console.log(`    Joined ${joined.length}/${players.length} in ${Math.round(performance.now() - joinStart)}ms`);
  printStats('Phase 1: Join (/play/issue-card)', joinStats);

  if (joined.length === 0) {
    console.error('\nNo players joined; aborting.');
    process.exit(1);
  }

  // 2. Steady-state static heartbeat polling
  const hbStats = createStats();
  let lastHbDrawn = info.drawnCount ?? 0;
  let lastHbMinDraws = info.minDrawsForBingo ?? 5;
  if (args.steadySec > 0) {
    console.log(`\n--> Phase 2: Steady-state heartbeats for ${args.steadySec}s (${joined.length} players every ${args.hbMs}ms)...`);
    const endAt = performance.now() + args.steadySec * 1000;
    await Promise.all(joined.map(async (p, idx) => {
      // Stagger initial tick across one interval so we don't artificially align all polls at t=0
      await sleep(Math.floor((args.hbMs * idx) / joined.length));
      while (performance.now() < endAt) {
        const res = await timedFetch(hbUrl());
        record(hbStats, res.status, res.ms, res.ok ? '' : (res.err || `HTTP ${res.status}`));
        if (res.ok && res.json) {
          if (Number.isFinite(Number(res.json.dc))) lastHbDrawn = Number(res.json.dc);
          if (Number.isFinite(Number(res.json.drawnCount))) lastHbDrawn = Number(res.json.drawnCount);
          if (Number.isFinite(Number(res.json.md))) lastHbMinDraws = Number(res.json.md);
        }
        await sleep(args.hbMs);
      }
    }));
    printStats('Phase 2: Heartbeat (static JSON)', hbStats);
  }

  // 3. Bingo claim storm (+ background heartbeats)
  const claimStats = createStats();
  const statusStats = createStats();
  if (args.storm > 0) {
    const claimants = joined.slice(0, Math.min(args.storm, joined.length));
    console.log(`\n--> Phase 3: Claim storm (${claimants.length} players within ${args.stormWindowMs}ms; last drawnCount=${lastHbDrawn}, minDraws=${lastHbMinDraws})...`);
    if (lastHbDrawn < lastHbMinDraws) {
      console.log(`    Note: drawnCount (${lastHbDrawn}) < minDrawsForBingo (${lastHbMinDraws}); claims will likely return HTTP 400 (still exercises PHP/MySQL).`);
    }

    const stormEndAt = performance.now() + args.stormPollSec * 1000;
    const hbDuringStorm = createStats();

    const bgTask = Promise.all(joined.map(async (p, idx) => {
      await sleep(Math.floor((args.hbMs * idx) / joined.length));
      while (performance.now() < stormEndAt) {
        const res = await timedFetch(hbUrl());
        record(hbDuringStorm, res.status, res.ms, res.ok ? '' : (res.err || `HTTP ${res.status}`));
        await sleep(args.hbMs);
      }
    }));

    const stormTask = Promise.all(claimants.map(async (p, idx) => {
      if (args.stormWindowMs > 0 && claimants.length > 1) {
        await sleep((args.stormWindowMs * idx) / claimants.length);
      }
      const payload = { code: args.code, playerToken: p.token };
      if (p.seed > 0) payload.seed = p.seed;
      const res = await timedFetch(api('/play/claim-bingo'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      record(claimStats, res.status, res.ms, res.ok ? '' : (res.json?.error || res.err || res.text));
      const claimId = Number(res.json?.claim?.id || 0);
      if (res.ok && claimId > 0) {
        while (performance.now() < stormEndAt) {
          await sleep(1000);
          const qs = `?code=${encodeURIComponent(args.code)}&claimId=${claimId}&playerToken=${encodeURIComponent(p.token)}`;
          const st = await timedFetch(api('/play/claim-status' + qs));
          record(statusStats, st.status, st.ms, st.ok ? '' : (st.json?.error || st.err || st.text));
          const cStatus = st.json?.claim?.status;
          if (cStatus && cStatus !== 'pending' && cStatus !== 'verifying') {
            break;
          }
        }
      }
    }));

    await Promise.all([bgTask, stormTask]);
    printStats('Phase 3a: Claim Submit (/play/claim-bingo)', claimStats);
    if (statusStats.total > 0) {
      printStats('Phase 3b: Claim Status Poll (/play/claim-status)', statusStats);
    }
    printStats('Phase 3c: Background Heartbeat during storm', hbDuringStorm);
  }

  // 4. Optional cleanup (/play/leave)
  if (args.leave) {
    console.log(`\n--> Phase 4: Leaving session (${joined.length} players)...`);
    const leaveStats = createStats();
    await Promise.all(joined.map(async (p) => {
      const res = await timedFetch(api('/play/leave'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: args.code, playerToken: p.token, mode: 'leave' }),
      });
      record(leaveStats, res.status, res.ms, res.ok ? '' : (res.json?.error || res.err || res.text));
    }));
    printStats('Phase 4: Leave (/play/leave)', leaveStats);
  }

  console.log('\n=== Load test complete ===');
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
