<?php
declare(strict_types=1);

/**
 * Local regression tests (no DB required) for tonight's backend changes:
 *  - Auth::normalizeDisplaySettings(): showVerifiedCardOnDisplay, disqualifyOnFalseBingo
 *  - SessionRepo::normalizeCallerState(): activePaperBatches, disqualifiedPlayerIds
 *  - Database.php: ensurePerformanceIndexesSchema() wired into ensureAllSchemas() at v16
 *  - LibraryRepo.php: paperBundles, batchLabel, and active session snapshot refresh
 *  - SessionRepo.php: roundEnded heartbeat flag ('re'), 409 roundEnded claim guard, 403 disqualified claim guard
 */

$root = dirname(__DIR__);
if (!function_exists('mb_substr')) {
    function mb_substr(string $string, int $start, ?int $length = null, ?string $encoding = null): string
    {
        return $length === null ? substr($string, $start) : substr($string, $start, $length);
    }
}
require_once $root . '/backend/src/Config.php';
require_once $root . '/backend/src/Http.php';
require_once $root . '/backend/src/Database.php';
require_once $root . '/backend/src/LibraryValidation.php';
require_once $root . '/backend/src/Auth.php';
require_once $root . '/backend/src/SessionRepo.php';

use BingoStudio\Auth;
use BingoStudio\SessionRepo;

$passed = 0;
$failed = 0;

function assertTrue(bool $cond, string $name): void
{
    global $passed, $failed;
    if ($cond) {
        $passed++;
        echo "  PASS  {$name}\n";
    } else {
        $failed++;
        echo "  FAIL  {$name}\n";
    }
}

echo "=== PHP Regression Tests ===\n";

// 1. Auth::normalizeDisplaySettings defaults & overrides
$dsDefault = Auth::normalizeDisplaySettings([]);
assertTrue($dsDefault['showVerifiedCardOnDisplay'] === false, 'showVerifiedCardOnDisplay defaults to false');
assertTrue($dsDefault['disqualifyOnFalseBingo'] === false, 'disqualifyOnFalseBingo defaults to false');

$dsEnabled = Auth::normalizeDisplaySettings([
    'showVerifiedCardOnDisplay' => true,
    'disqualifyOnFalseBingo' => 1,
    'theme' => 'light',
    'imageFit' => 'cover',
]);
assertTrue($dsEnabled['showVerifiedCardOnDisplay'] === true, 'showVerifiedCardOnDisplay accepts true');
assertTrue($dsEnabled['disqualifyOnFalseBingo'] === true, 'disqualifyOnFalseBingo accepts truthy int');

// 2. SessionRepo::normalizeCallerState defaults & sanitization
$csDefault = SessionRepo::normalizeCallerState(null);
assertTrue($csDefault['activePaperBatches'] === null, 'activePaperBatches defaults to null');
assertTrue($csDefault['disqualifiedSeeds'] === [], 'disqualifiedSeeds defaults to empty array');

$csBatches = SessionRepo::normalizeCallerState([
    'activePaperBatches' => [' Bundle A ', 'Bundle B', 'Bundle A', ''],
]);
assertTrue(
    $csBatches['activePaperBatches'] === ['Bundle A', 'Bundle B', ''],
    'activePaperBatches trims and deduplicates labels while preserving unlabeled batch ""'
);

$csBatchNull = SessionRepo::normalizeCallerState(['activePaperBatches' => null]);
assertTrue($csBatchNull['activePaperBatches'] === null, 'activePaperBatches preserves explicit null');

$csDq = SessionRepo::normalizeCallerState([
    'disqualifiedSeeds' => [123456, '123456', 0, -5, '482917', 7],
]);
assertTrue(
    $csDq['disqualifiedSeeds'] === [123456, 482917, 7],
    'disqualifiedSeeds keeps unique positive card seed integers only'
);

// 3. Static schema/contract checks on source files
$dbSrc = (string)file_get_contents($root . '/backend/src/Database.php');
assertTrue(str_contains($dbSrc, 'function ensurePerformanceIndexesSchema'), 'Database.php defines ensurePerformanceIndexesSchema');
assertTrue(str_contains($dbSrc, "if (\$ver === '16')"), 'Database::ensureAllSchemas checks schema_version 16');
assertTrue(str_contains($dbSrc, 'self::ensurePerformanceIndexesSchema($pdo);'), 'ensureAllSchemas calls ensurePerformanceIndexesSchema');

$libSrc = (string)file_get_contents($root . '/backend/src/LibraryRepo.php');
assertTrue(str_contains($libSrc, "'paperBundles' => \$paperBundles"), 'LibraryRepo exposes paperBundles');
assertTrue(str_contains($libSrc, "'batchLabel' => trim((string)(\$row['batch_label']"), 'LibraryRepo includes batchLabel in listForUser');
assertTrue(str_contains($libSrc, "SessionRepo::writeDisplaySnapshot(\$pdo, (int)\$sid, 'STATE_SYNC');"), 'LibraryRepo refreshes active display snapshots on save');

$sessSrc = (string)file_get_contents($root . '/backend/src/SessionRepo.php');
assertTrue(str_contains($sessSrc, "'re' => \$roundEnded"), 'SessionRepo::writeLiveHeartbeat emits re (roundEnded) flag');
assertTrue(str_contains($sessSrc, "'roundEnded' => true"), 'publicClaimBingo rejects claims after round end with roundEnded: true');
assertTrue(str_contains($sessSrc, "'disqualified' => true"), 'publicClaimBingo rejects disqualified players with disqualified: true');
assertTrue(str_contains($sessSrc, "case 'set_active_paper_batches':"), 'callerAction supports set_active_paper_batches');
assertTrue(str_contains($sessSrc, "disqualifiedSeeds'] = [];"), 'startNewRound clears disqualifiedSeeds');
assertTrue(str_contains($sessSrc, "'playerLimitReached' => true"), 'publicIssueCard returns playerLimitReached: true when cap hit');
assertTrue(str_contains($sessSrc, 'ProStoreRepo::getEffectiveMaxPlayers($pdo, $sessionRow)'), 'resolveMaxPlayers delegates to ProStoreRepo::getEffectiveMaxPlayers');

$proRepoPath = dirname($root) . '/ultimate-bingo-pro/backend/plugins/pro/ProStoreRepo.php';
if (is_file($proRepoPath)) {
    $proSrc = (string)file_get_contents($proRepoPath);
    assertTrue(str_contains($proSrc, 'function getEffectiveMaxPlayers'), 'ProStoreRepo defines getEffectiveMaxPlayers');
    assertTrue(str_contains($proSrc, "'pro_guest_max_players'"), 'ProStoreRepo persists pro_guest_max_players');
    assertTrue(str_contains($proSrc, "'pro_free_max_players'"), 'ProStoreRepo persists pro_free_max_players');
}

echo "\nTotal: {$passed} passed, {$failed} failed\n";
exit($failed > 0 ? 1 : 0);
