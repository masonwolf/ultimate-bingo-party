/**
 * Local regression tests for tonight's frontend fixes & features:
 *  - display.js: guards background event-apply when local Studio is active,
 *                retains preloadedImageCache Map, defers timer until image loads,
 *                renders verified 5x5 card using resolveColumnLabels/resolveColumnColors
 *  - receiver.js: starts deferredTimer from now (no stale _receivedAt),
 *                 renders verified 5x5 card, 25s preload safety timer
 *  - play.js: disables BINGO button on round end (hb.re) & disqualification,
 *             draws red X overlay when disqualified
 *  - studio.html / studio.js: renamed to Gameplay Settings, bundle picker, toggles
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

let passed = 0;
let failed = 0;

function check(cond, name) {
  if (cond) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failed++;
    console.error(`  FAIL  ${name}`);
  }
}

console.log('=== JS / HTML Regression Tests ===');

const displayJs = read('web/display/display.js');
check(displayJs.includes('const localStudioActive = isLocalStudioConnected() && receivedCallerState;'), 'display.js computes localStudioActive guard');
check(displayJs.includes('if (!localStudioActive) {\n          if (remoteState.items.length === 0') || displayJs.includes('if (!localStudioActive) {'), 'display.js guards else-if event apply with !localStudioActive');
check(displayJs.includes('const preloadedImageCache = new Map();'), 'display.js retains decoded Image objects in preloadedImageCache');
check(displayJs.includes('pendingDisplayTimer = state.autoDrawTimer;'), 'display.js defers visual timer until image finishes loading');
check(displayJs.includes('resolveColumnLabels(lastState.columnLabels)') && !displayJs.includes('resolveColLabels('), 'display.js uses resolveColumnLabels helper');
check(displayJs.includes('resolveColumnColors(lastState.columnColors)') && !displayJs.includes('resolveColColors('), 'display.js uses resolveColumnColors helper');
check(displayJs.includes('function renderOverlayVerifiedCard('), 'display.js defines renderOverlayVerifiedCard');
check(!displayJs.includes("crossOrigin = 'anonymous'"), 'display.js does not force crossOrigin anonymous on external images');

const receiverJs = read('web/cast-receiver/receiver.js');
check(!receiverJs.includes('{ _receivedAt: deferredTimerSavedAt }'), 'receiver.js does not backdate deferredTimer _receivedAt');
check(receiverJs.includes('setTimeout(hidePreload, 25000)'), 'receiver.js uses 25s preload safety timer');
check(receiverJs.includes('function renderOverlayVerifiedCard('), 'receiver.js defines renderOverlayVerifiedCard');

const playJs = read('web/play/play.js');
check(playJs.includes('let isRoundEnded = false;'), 'play.js tracks isRoundEnded');
check(playJs.includes('isRoundEnded = Boolean(hb.re);'), 'play.js reads hb.re round-ended flag from heartbeat');
check(playJs.includes('if (isRoundEnded || isHostPaused)') || playJs.includes('if (isDisqualified || isRoundEnded || isHostPaused)'), 'play.js blocks submitBingoClaim when round ended or disqualified');
check(playJs.includes('let disqualifiedSeeds = new Set();'), 'play.js tracks per-card disqualifiedSeeds');
check(playJs.includes('if (disqualifiedSeeds.has(cardEntry.card.seed >>> 0)) {') && playJs.includes("ctx.strokeStyle = '#dc2626';"), 'play.js draws red X overlay only on disqualified card seed');
check(playJs.includes('btn-card-bingo-vertical'), 'play.js renders vertical per-card B/I/N/G/O button');
check(playJs.includes("Disqualified — False Bingo"), 'play.js disables BINGO button with Disqualified label');

const studioHtml = read('web/studio/index.html');
const studioJs = read('web/studio/studio.js');
check(studioHtml.includes('Gameplay Settings') && !studioHtml.includes('Audience Display Settings</h2>'), 'studio/index.html renamed heading to Gameplay Settings');
check(studioHtml.includes('id="verifyBundlePicker"'), 'studio/index.html has verifyBundlePicker');
check(studioHtml.includes('id="dispShowVerifiedCard"'), 'studio/index.html has dispShowVerifiedCard toggle');
check(studioHtml.includes('id="chkCallerDisqualifyOnFalseBingo"') && !studioHtml.includes('id="dispDisqualifyOnFalseBingo"'), 'studio/index.html places disqualifyOnFalseBingo only in Room Code & Players');
check(studioJs.includes("action: 'set_active_paper_batches'"), 'studio.js persists active paper bundles to server');
check((studioJs.match(/function renderVerifyBundlePicker\(/g) || []).length === 1, 'studio.js defines renderVerifyBundlePicker exactly once');
check(studioJs.includes("bindDisplayCtrl('dispShowVerifiedCard', 'showVerifiedCardOnDisplay')"), 'studio.js binds showVerifiedCardOnDisplay');
check(studioJs.includes("bindDisplayCtrl('chkCallerDisqualifyOnFalseBingo', 'disqualifyOnFalseBingo')"), 'studio.js binds disqualifyOnFalseBingo');

const adminHtml = read('web/admin/index.html');
check(!adminHtml.includes('id="setGuestMaxPlayers"') && !adminHtml.includes('id="setFreeMaxPlayers"'), 'base admin/index.html does not contain Pro-only player limit fields');
const proAdminPath = path.resolve(root, '..', 'ultimate-bingo-pro', 'web', 'plugins', 'pro', 'admin-pro.js');
if (fs.existsSync(proAdminPath)) {
  const proAdminJs = fs.readFileSync(proAdminPath, 'utf8');
  check(proAdminJs.includes('id="ubpSetGuestMaxPlayers"') && proAdminJs.includes('id="ubpSetFreeMaxPlayers"'), 'admin-pro.js renders guest/free player limit inputs');
  check(proAdminJs.includes('guestMaxPlayers:') && proAdminJs.includes('freeMaxPlayers:'), 'admin-pro.js saves guestMaxPlayers/freeMaxPlayers');
}

console.log(`\nTotal: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
