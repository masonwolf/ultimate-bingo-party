#!/usr/bin/env node
/**
 * Live Bingo Bot Simulator for Ultimate Bingo.
 *
 * Uses the exact web/shared/prng.js card generator & Bingo verifier so bots
 * play real Bingo against any live/stage game session:
 *   1. Joins --players virtual players (stores ALL issued card seeds per player).
 *   2. Watches /assets/live/display_<CODE>.json for every new draw you advance.
 *   3. On every draw, updates every bot's cards and checks for real 5-in-a-row Bingos.
 *   4. As soon as a card hits Bingo, that bot submits POST /api/v1/play/claim-bingo
 *      for ONLY that specific card seed (with optional human reaction jitter), then
 *      polls GET /api/v1/play/claim-status every 1s until resolved.
 *   5. Optionally also sends static /assets/live/<CODE>.json heartbeats (--hb) to
 *      match real network load across any player count & card limit.
 *
 * Usage:
 *   node tests/play-bots.mjs --base-url=https://stage.ultimatebingo.party --code=DGG
 *
 * Options:
 *   --players=100            Number of virtual players to join (default 100)
 *   --ramp-sec=5             Seconds to spread joins across; 0 = stampede (default 5)
 *   --poll-ms=1000           Display snapshot poll interval in ms (default 1000)
 *   --hb                     Also poll static heartbeat JSON for every bot (off by default)
 *   --hb-ms=2500             Heartbeat interval in ms when --hb is enabled (default 2500)
 *   --reaction-min-ms=400    Min human-like delay before pressing BINGO (default 400)
 *   --reaction-max-ms=2000   Max human-like delay before pressing BINGO (default 2000)
 *   --false-bingo-pct=0      Chance (0-100) per bot per draw to fire a false claim (default 0)
 *   --max-claims-per-card=1  Only claim once per winning card per round (default 1)
 *   --timeout-ms=15000       Per-request timeout in ms (default 15000)
 *   --leave                  Call /play/leave for all bots on Ctrl+C exit
 */

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadBingoCore() {
  const prngPath = resolve(__dirname, '..', 'web', 'shared', 'prng.js');
  const code = readFileSync(prngPath, 'utf8');
  const sandbox = { window: {}, console, Math, Date, Map, Set, Array, Object, Number, String, Boolean, JSON, RegExp };
  sandbox.self = sandbox.window;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'prng.js' });
  const core = sandbox.window.BingoCore || sandbox.BingoCore;
  if (!core || typeof core.verifyCardBingo !== 'function') {
    throw new Error('Could not load BingoCore.verifyCardBingo from web/shared/prng.js');
  }
  return core;
}

function parseArgs(argv) {
  const out = {
    baseUrl: 'https://stage.ultimatebingo.party',
    code: '',
    players: 100,
    rampSec: 5,
    pollMs: 1000,
    hb: false,
    hbMs: 2500,
    reactionMinMs: 400,
    reactionMaxMs: 2000,
    falseBingoPct: 0,
    minClaimDraw: 0,
    timeoutMs: 15000,
    leaveOnExit: false,
    loadTokens: '',
  };
  for (const raw of argv) {
    if (raw === '--hb') { out.hb = true; continue; }
    if (raw === '--leave') { out.leaveOnExit = true; continue; }
    const m = raw.match(/^--([a-z-]+)=(.*)$/);
    if (!m) continue;
    const [, k, v] = m;
    if (k === 'base-url') out.baseUrl = v.replace(/\/+$/, '');
    else if (k === 'code') out.code = v.trim().toUpperCase();
    else if (k === 'players') out.players = Math.max(1, parseInt(v, 10) || 100);
    else if (k === 'ramp-sec') out.rampSec = Math.max(0, parseFloat(v) || 0);
    else if (k === 'poll-ms') out.pollMs = Math.max(250, parseInt(v, 10) || 1000);
    else if (k === 'hb-ms') out.hbMs = Math.max(500, parseInt(v, 10) || 2500);
    else if (k === 'reaction-min-ms') out.reactionMinMs = Math.max(0, parseInt(v, 10) || 0);
    else if (k === 'reaction-max-ms') out.reactionMaxMs = Math.max(0, parseInt(v, 10) || 0);
    else if (k === 'false-bingo-pct') out.falseBingoPct = Math.max(0, Math.min(100, parseFloat(v) || 0));
    else if (k === 'min-claim-draw') out.minClaimDraw = Math.max(0, parseInt(v, 10) || 0);
    else if (k === 'timeout-ms') out.timeoutMs = Math.max(1000, parseInt(v, 10) || 15000);
    else if (k === 'load-tokens') out.loadTokens = v.trim();
  }
  if (out.reactionMaxMs < out.reactionMinMs) out.reactionMaxMs = out.reactionMinMs;
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (!args.code) {
  console.error('Usage: node tests/play-bots.mjs --base-url=https://stage.ultimatebingo.party --code=ABC [--players=100]');
  process.exit(1);
}

const Core = loadBingoCore();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = (p) => `${args.baseUrl}/api/v1${p}`;
const displayUrl = () => `${args.baseUrl}/assets/live/display_${encodeURIComponent(args.code)}.json?_t=${Date.now()}`;
const hbUrl = () => `${args.baseUrl}/assets/live/${encodeURIComponent(args.code)}.json?t=${Date.now()}`;

function createStats() {
  return { total: 0, ok: 0, failed: 0, statuses: new Map(), latencies: [] };
}
function record(st, status, ms) {
  st.total++; st.latencies.push(ms);
  const k = status > 0 ? String(status) : 'NET_ERR';
  st.statuses.set(k, (st.statuses.get(k) || 0) + 1);
  if (status >= 200 && status < 300) st.ok++;
  else st.failed++;
}
function pct(sorted, p) {
  if (!sorted.length) return 0;
  return Math.round(sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]);
}
function fmtStats(label, st) {
  if (st.total === 0) return `  ${label}: 0 reqs`;
  const s = [...st.latencies].sort((a, b) => a - b);
  const statuses = [...st.statuses.entries()].map(([k, v]) => `${k}:${v}`).join(', ');
  return `  ${label}: ${st.total} reqs (${statuses}) | p50=${pct(s, 50)}ms p95=${pct(s, 95)}ms max=${Math.round(s[s.length - 1])}ms`;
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
    return { status: 0, ok: false, ms: performance.now() - t0, json: null, text: '', err: err.name === 'AbortError' ? `timeout(${args.timeoutMs}ms)` : err.message };
  } finally {
    clearTimeout(timer);
  }
}

function extractSeeds(json) {
  const out = [];
  const raw = json?.cards || json?.issuedSeeds || json?.seeds || [];
  if (Array.isArray(raw)) {
    for (const c of raw) {
      const s = typeof c === 'object' && c !== null ? Number(c.seed) : Number(c);
      if (Number.isFinite(s) && s > 0 && !out.includes(s)) out.push(s);
    }
  }
  if (out.length === 0 && json?.seed) {
    const s = Number(json.seed);
    if (Number.isFinite(s) && s > 0) out.push(s);
  }
  return out;
}

const stats = {
  join: createStats(),
  claimSubmit: createStats(),
  claimStatus: createStats(),
  hb: createStats(),
  outcomes: new Map(),
};
let stopping = false;
let joinedBots = [];

function printSummary() {
  console.log('\n=== Simulation Summary ===');
  const totalCards = joinedBots.reduce((acc, b) => acc + b.cards.length, 0);
  console.log(`  Players joined: ${joinedBots.length} | Total cards: ${totalCards}`);
  console.log(fmtStats('Joins', stats.join));
  console.log(fmtStats('Claim Submits', stats.claimSubmit));
  console.log(fmtStats('Claim Polls', stats.claimStatus));
  if (args.hb) console.log(fmtStats('Heartbeats', stats.hb));
  if (stats.outcomes.size > 0) {
    console.log('  Claim outcomes:', [...stats.outcomes.entries()].map(([k, v]) => `${k}:${v}`).join(', '));
  }
}

async function leaveAll() {
  if (!args.leaveOnExit || joinedBots.length === 0) return;
  console.log(`\nLeaving session (${joinedBots.length} bots)...`);
  await Promise.all(joinedBots.map((b) =>
    timedFetch(api('/play/leave'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: args.code, playerToken: b.token, mode: 'leave' }),
    })
  ));
}

async function submitAndPollClaim(bot, card, linesLabel) {
  card.claiming = true;
  const delay = args.reactionMinMs + Math.floor(Math.random() * (args.reactionMaxMs - args.reactionMinMs + 1));
  if (delay > 0) await sleep(delay);
  if (stopping) return;

  const res = await timedFetch(api('/play/claim-bingo'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: args.code, playerToken: bot.token, seed: card.seed }),
  });
  record(stats.claimSubmit, res.status, res.ms);

  if (!res.ok || !res.json?.ok || !res.json?.claim?.id) {
    card.claiming = false;
    const msg = res.json?.error || res.err || `HTTP ${res.status}`;
    if (res.json?.disqualified) card.disqualified = true;
    console.log(`  [CLAIM FAIL] ${bot.name} card #${card.seed} (${linesLabel}): ${msg}`);
    return;
  }

  const claimId = Number(res.json.claim.id);
  const qPos = Number(res.json.claim.queuePosition || 1);
  console.log(`  [BINGO!] ${bot.name} card #${card.seed} (${linesLabel}) -> claim #${claimId} (queue #${qPos}, ${Math.round(res.ms)}ms)`);

  while (!stopping) {
    await sleep(1000);
    const qs = `?code=${encodeURIComponent(args.code)}&claimId=${claimId}&playerToken=${encodeURIComponent(bot.token)}`;
    const sr = await timedFetch(api('/play/claim-status' + qs));
    record(stats.claimStatus, sr.status, sr.ms);
    if (!sr.ok) continue;
    const cStatus = sr.json?.claim?.status;
    if (cStatus && cStatus !== 'pending' && cStatus !== 'verifying') {
      stats.outcomes.set(cStatus, (stats.outcomes.get(cStatus) || 0) + 1);
      if (cStatus === 'bingo') card.won = true;
      else if (cStatus === 'no_bingo') {
        card.claiming = false;
        if (sr.json?.claim?.disqualified) card.disqualified = true;
      }
      console.log(`  [RESOLVED] ${bot.name} card #${card.seed} -> ${cStatus}`);
      break;
    }
  }
}

async function main() {
  console.log(`=== Live Bingo Bot Simulator ===`);
  console.log(`Target:  ${args.baseUrl} | Code: ${args.code}`);
  console.log(`Config:  players=${args.players}, ramp=${args.rampSec}s, poll=${args.pollMs}ms, reaction=${args.reactionMinMs}..${args.reactionMaxMs}ms, hb=${args.hb ? args.hbMs + 'ms' : 'off'}, falseBingo=${args.falseBingoPct}%`);

  const infoRes = await timedFetch(api(`/play/info?code=${encodeURIComponent(args.code)}`));
  if (!infoRes.ok || !infoRes.json?.ok) {
    console.error(`Preflight /play/info failed (${infoRes.status}):`, infoRes.json?.error || infoRes.err || infoRes.text.slice(0, 200));
    process.exit(1);
  }
  const info = infoRes.json.info || {};
  console.log(`Game:    "${info.libraryName || '?'}" | maxCards/player=${info.maxCardsPerPlayer ?? '?'} | freeSpace=${Boolean(info.hasFreeSpace)} | drawn=${info.drawnCount ?? 0} | minDraws=${info.minDrawsForBingo ?? '?'}`);
  if (info.cardPriceCents > 0) {
    console.error('This game charges per card (cardPriceCents > 0). Use a free game for bot simulation.');
    process.exit(1);
  }

  // 1. Join all bots (or reconnect saved tokens from --load-tokens)
  let bots;
  if (args.loadTokens) {
    const saved = JSON.parse(readFileSync(args.loadTokens, 'utf8'));
    const list = Array.isArray(saved.bots) ? saved.bots : [];
    bots = list.slice(0, args.players).map((b, i) => ({
      name: b.name || `Bot${String(i + 1).padStart(3, '0')}`,
      token: b.token || randomUUID(),
      cards: [],
      joined: false,
    }));
  } else {
    bots = Array.from({ length: args.players }, (_, i) => ({
      name: `Bot${String(i + 1).padStart(3, '0')}`,
      token: randomUUID(),
      cards: [],
      joined: false,
    }));
  }

  console.log(`\n--> Joining ${bots.length} bots over ${args.rampSec}s...`);
  const joinT0 = performance.now();
  await Promise.all(bots.map(async (b, idx) => {
    if (args.rampSec > 0 && bots.length > 1) {
      await sleep((args.rampSec * 1000 * idx) / bots.length);
    }
    const res = await timedFetch(api('/play/issue-card'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: args.code, displayName: b.name, playerToken: b.token, existingSeeds: [] }),
    });
    record(stats.join, res.status, res.ms);
    if (res.ok && res.json?.ok) {
      const seeds = extractSeeds(res.json);
      b.cards = seeds.map((seed, cIdx) => ({ seed, cardNumber: cIdx + 1, won: false, claiming: false, disqualified: false }));
      b.joined = true;
    } else if (res.status === 403 || res.status === 409) {
      console.log(`  [JOIN REJECTED] ${b.name}: ${res.json?.error || res.status}`);
    }
  }));
  joinedBots = bots.filter((b) => b.joined);
  const totalCards = joinedBots.reduce((acc, b) => acc + b.cards.length, 0);
  console.log(`    Joined ${joinedBots.length}/${bots.length} (${totalCards} total cards) in ${Math.round(performance.now() - joinT0)}ms`);
  console.log(fmtStats('Joins', stats.join));

  if (joinedBots.length === 0) {
    console.error('No bots joined; exiting.');
    process.exit(1);
  }

  // Optional background heartbeat load
  if (args.hb) {
    joinedBots.forEach(async (_, idx) => {
      await sleep(Math.floor((args.hbMs * idx) / joinedBots.length));
      while (!stopping) {
        const r = await timedFetch(hbUrl());
        record(stats.hb, r.status, r.ms);
        await sleep(args.hbMs);
      }
    });
  }

  // 2. Watch display snapshot for every new draw & play Bingo!
  console.log(`\n--> Watching ${args.code} for draws (press Ctrl+C to stop & print summary)...`);
  let lastDrawCount = -1;
  let lastRound = info.roundNumber || 1;
  let minDraws = Number(info.minDrawsForBingo) || 4;
  let itemLabelByKey = new Map();

  while (!stopping) {
    const snapRes = await timedFetch(displayUrl());
    if (snapRes.ok && snapRes.json) {
      const outer = snapRes.json;
      const snap = (outer.state && typeof outer.state === 'object') ? outer.state : outer;
      if (outer.ended || snap.ended || snap.inStandby) {
        console.log('\nSession ended or entered standby. Stopping simulator.');
        break;
      }
      const items = Array.isArray(snap.items) ? snap.items : [];
      if (items.length > 0 && itemLabelByKey.size !== items.length) {
        itemLabelByKey = new Map();
        for (const it of items) {
          const k = Core.getItemKey(it);
          itemLabelByKey.set(k, it.label || String(it.number || k));
        }
      }
      const drawnKeys = Array.isArray(snap.drawnKeys) ? snap.drawnKeys : [];
      const hasFree = typeof snap.hasFreeSpace === 'boolean' ? snap.hasFreeSpace : Boolean(info.hasFreeSpace);
      const roundNum = Number(snap.roundNumber || lastRound);

      if (roundNum !== lastRound) {
        console.log(`\n[ROUND ${roundNum}] Round changed — resetting card won/claim states.`);
        lastRound = roundNum;
        lastDrawCount = -1;
        for (const b of joinedBots) {
          for (const c of b.cards) {
            c.won = false;
            c.claiming = false;
            c.disqualified = false;
          }
        }
      }

      if (drawnKeys.length !== lastDrawCount && items.length >= 24) {
        const prev = Math.max(0, lastDrawCount);
        lastDrawCount = drawnKeys.length;
        const newlyDrawn = drawnKeys.slice(prev).map((k) => itemLabelByKey.get(k) || k);
        if (drawnKeys.length === 0) {
          console.log('[LOBBY] 0 tiles drawn — waiting for host to advance...');
        } else {
          console.log(`\n[Draw #${drawnKeys.length}/${items.length}] ${newlyDrawn.slice(-3).join(', ')}`);
          if (args.minClaimDraw > 0 && drawnKeys.length < args.minClaimDraw) {
            console.log(`  (holding claims until draw #${args.minClaimDraw})`);
            await sleep(args.pollMs);
            continue;
          }
          const drawnSet = new Set(drawnKeys);
          let newBingos = 0;

          for (const b of joinedBots) {
            for (const c of b.cards) {
              if (c.won || c.claiming || c.disqualified) continue;
              const check = Core.verifyCardBingo(items, c.seed, drawnSet, { freeSpace: hasFree, freeText: 'FREE' });
              if (check && check.hasBingo) {
                newBingos++;
                const linesLabel = (check.winningLines || []).map((l) => l.name).join(', ') || 'Bingo';
                // Fire concurrently in background so polling stays responsive
                submitAndPollClaim(b, c, linesLabel).catch(() => {});
              } else if (drawnKeys.length >= minDraws && args.falseBingoPct > 0 && Math.random() * 100 < args.falseBingoPct) {
                submitAndPollClaim(b, c, 'FALSE BINGO TEST').catch(() => {});
              }
            }
          }
          if (newBingos > 0) {
            console.log(`  -> ${newBingos} new winning card(s) detected on Draw #${drawnKeys.length}!`);
          }
        }
      }
    }
    await sleep(args.pollMs);
  }

  await leaveAll();
  printSummary();
}

process.on('SIGINT', async () => {
  if (stopping) process.exit(0);
  stopping = true;
  console.log('\nStopping...');
  await leaveAll();
  printSummary();
  process.exit(0);
});

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
