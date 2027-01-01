<?php
declare(strict_types=1);

namespace BingoStudio\Tests;

use BingoStudio\Http;
use BingoStudio\LibraryRepo;
use BingoStudio\SessionRepo;
use PDO;
use PHPUnit\Framework\TestCase;

final class SessionRepoGameplayTest extends TestCase
{
    private PDO $pdo;

    /** @var array<int, string> */
    private array $createdCodes = [];

    protected function setUp(): void
    {
        TestHelper::resetDatabase();
        $this->pdo = TestHelper::pdo();
        $this->createdCodes = [];
    }

    protected function tearDown(): void
    {
        $dir = SessionRepo::liveHeartbeatDir();
        foreach (array_unique($this->createdCodes) as $code) {
            foreach ([
                $dir . DIRECTORY_SEPARATOR . $code . '.json',
                $dir . DIRECTORY_SEPARATOR . 'display_' . $code . '.json',
                $dir . DIRECTORY_SEPARATOR . 'display_' . $code . '.lock',
            ] as $path) {
                if (is_file($path)) {
                    @unlink($path);
                }
            }
        }
        $this->createdCodes = [];
        Http::$throwOnJson = true;
        Http::$rawBodyOverride = null;
    }

    private function trackCode(string $code): string
    {
        $clean = SessionRepo::sanitizeCode($code);
        if ($clean !== null) {
            $this->createdCodes[] = $clean;
        }
        return $code;
    }

    /**
     * @param array<string, mixed> $user
     * @return array<string, mixed>
     */
    private function createLibrary(array $user, string $name = 'Test Library', int $count = 25, bool $hasFreeSpace = true, array $extra = []): array
    {
        $payload = TestHelper::sampleLibraryPayload($name, $count);
        $payload['hasFreeSpace'] = $hasFreeSpace;
        $payload = array_merge($payload, $extra);
        return LibraryRepo::saveForUser($this->pdo, $user, $payload);
    }

    /**
     * @param array<string, mixed> $user
     * @param array<string, mixed> $lib
     * @param array<string, mixed> $overrides
     * @return array<string, mixed>
     */
    private function publishSession(array $user, array $lib, array $overrides = [], ?int $hostTokenId = null): array
    {
        $body = array_merge(['libraryId' => (int)$lib['id']], $overrides);
        $session = SessionRepo::publish($this->pdo, $user, $body, $hostTokenId);
        $this->trackCode((string)$session['code']);
        return $session;
    }

    /**
     * @return array<string, mixed>|null
     */
    private function readHeartbeat(string $code): ?array
    {
        $path = SessionRepo::liveHeartbeatDir() . DIRECTORY_SEPARATOR . strtoupper($code) . '.json';
        if (!is_file($path)) {
            return null;
        }
        $raw = file_get_contents($path);
        $decoded = is_string($raw) ? json_decode($raw, true) : null;
        return is_array($decoded) ? $decoded : null;
    }

    /**
     * @return array<string, mixed>|null
     */
    private function readDisplaySnapshot(string $code): ?array
    {
        $path = SessionRepo::liveHeartbeatDir() . DIRECTORY_SEPARATOR . 'display_' . strtoupper($code) . '.json';
        if (!is_file($path)) {
            return null;
        }
        $raw = file_get_contents($path);
        $decoded = is_string($raw) ? json_decode($raw, true) : null;
        return is_array($decoded) ? $decoded : null;
    }

    private function insertGuestHostToken(): int
    {
        return 9001;
    }

    private function insertPlayer(int $sessionId, string $name = 'Alice', int $round = 1, ?string $awaySql = null): int
    {
        $tok = SessionRepo::normalizePlayerToken(null);
        $sql = 'INSERT INTO session_players (session_id, player_token, display_name, is_host, round_number, away_since)
                VALUES (:sid, :tok, :name, 0, :rnd, ' . ($awaySql ?? 'NULL') . ')';
        $this->pdo->prepare($sql)->execute([
            ':sid' => $sessionId,
            ':tok' => $tok,
            ':name' => $name,
            ':rnd' => $round,
        ]);
        return (int)$this->pdo->lastInsertId();
    }

    private function insertClaim(int $sessionId, int $playerId, int $round = 1, string $name = 'Alice', string $status = 'pending', int $drawnCount = 5): int
    {
        $this->pdo->prepare(
            'INSERT INTO session_bingo_claims (session_id, round_number, player_id, display_name, status, drawn_count_at_claim)
             VALUES (:sid, :rnd, :pid, :name, :st, :dc)'
        )->execute([
            ':sid' => $sessionId,
            ':rnd' => $round,
            ':pid' => $playerId,
            ':name' => $name,
            ':st' => $status,
            ':dc' => $drawnCount,
        ]);
        return (int)$this->pdo->lastInsertId();
    }

    // -------------------------------------------------------------------------
    // 1. Static helpers
    // -------------------------------------------------------------------------

    public function testPlatformFeePerCardCents(): void
    {
        $this->assertSame(0, SessionRepo::platformFeePerCardCents(0, 'user'));
        $this->assertSame(0, SessionRepo::platformFeePerCardCents(0, 'owner'));
        $this->assertSame(0, SessionRepo::platformFeePerCardCents(100, 'user'));
        $this->assertSame(0, SessionRepo::platformFeePerCardCents(499, 'user'));
        $this->assertSame(0, SessionRepo::platformFeePerCardCents(500, 'owner'));
        $this->assertSame(0, SessionRepo::platformFeePerCardCents(2500, 'owner'));
        $this->assertSame(50, SessionRepo::platformFeePerCardCents(500, 'user'));
        $this->assertSame(75, SessionRepo::platformFeePerCardCents(750, 'user'));
        $this->assertSame(100, SessionRepo::platformFeePerCardCents(1000, 'admin'));
        $this->assertSame(51, SessionRepo::platformFeePerCardCents(505, 'user'));
    }

    public function testCalculateApplicationFeeCents(): void
    {
        $this->assertSame(0, SessionRepo::calculateApplicationFeeCents(500, 0, 'user'));
        $this->assertSame(0, SessionRepo::calculateApplicationFeeCents(500, -3, 'user'));
        $this->assertSame(0, SessionRepo::calculateApplicationFeeCents(499, 10, 'user'));
        $this->assertSame(0, SessionRepo::calculateApplicationFeeCents(1000, 5, 'owner'));
        $this->assertSame(200, SessionRepo::calculateApplicationFeeCents(500, 4, 'user'));
        $this->assertSame(225, SessionRepo::calculateApplicationFeeCents(750, 3, 'user'));
    }

    public function testSanitizeCode(): void
    {
        $this->assertNull(SessionRepo::sanitizeCode(''));
        $this->assertNull(SessionRepo::sanitizeCode('AB'));
        $this->assertNull(SessionRepo::sanitizeCode('a-b'));
        $this->assertNull(SessionRepo::sanitizeCode('ABCDEFGHIJK'));
        $this->assertSame('ABC', SessionRepo::sanitizeCode('abc'));
        $this->assertSame('AB12', SessionRepo::sanitizeCode(' a b-1_2! '));
        $this->assertSame('ABCDEFGHIJ', SessionRepo::sanitizeCode('abcdefghij'));
    }

    public function testSanitizeDisplayName(): void
    {
        $this->assertSame('', SessionRepo::sanitizeDisplayName(null));
        $this->assertSame('', SessionRepo::sanitizeDisplayName('   '));
        $this->assertSame('Alice Bob', SessionRepo::sanitizeDisplayName("  Alice\x00\x1F   Bob\x7F  "));
        $this->assertSame('123456789012345', SessionRepo::sanitizeDisplayName('12345678901234567890'));
        $this->assertSame(15, mb_strlen(SessionRepo::sanitizeDisplayName('🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉', ), 'UTF-8'));
    }

    public function testNormalizePlayerTokenAndMinDraws(): void
    {
        $valid = 'AABBCCDD-1122-3344-5566-77889900AABB';
        $this->assertSame(strtolower($valid), SessionRepo::normalizePlayerToken('  ' . $valid . '  '));

        $generated = SessionRepo::normalizePlayerToken('short');
        $this->assertMatchesRegularExpression('/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/', $generated);

        $generatedNull = SessionRepo::normalizePlayerToken(null);
        $this->assertNotSame($generated, $generatedNull);

        $this->assertSame(4, SessionRepo::minDrawsForFreeSpace(true));
        $this->assertSame(5, SessionRepo::minDrawsForFreeSpace(false));
    }

    public function testNormalizeCallerStateCoversAllKeysAndConstraints(): void
    {
        $defaults = SessionRepo::normalizeCallerState(null, null, false);
        $this->assertFalse($defaults['showQrLobby']);
        $this->assertFalse($defaults['timedDrawsEnabled']);
        $this->assertSame(15, $defaults['autoDrawSeconds']);
        $this->assertNull($defaults['activePaperBatches']);
        $this->assertSame([], $defaults['disqualifiedSeeds']);
        $this->assertSame(0, $defaults['boardResetSeq']);

        $fallbackTimed = SessionRepo::normalizeCallerState(null, 30, true);
        $this->assertTrue($fallbackTimed['timedDrawsEnabled']);
        $this->assertSame(30, $fallbackTimed['autoDrawSeconds']);
        $this->assertTrue($fallbackTimed['showQrLobby']);

        $fallbackClampedHigh = SessionRepo::normalizeCallerState(null, 999, true);
        $this->assertSame(120, $fallbackClampedHigh['autoDrawSeconds']);

        $fallbackLowIgnored = SessionRepo::normalizeCallerState(null, 3, true);
        $this->assertFalse($fallbackLowIgnored['timedDrawsEnabled']);
        $this->assertSame(15, $fallbackLowIgnored['autoDrawSeconds']);

        $raw = [
            'showColumn' => 1,
            'waitToShowColumn' => 1,
            'showLabel' => 0,
            'waitToShowLabel' => 1,
            'showNumber' => 0,
            'includeCurrentInHistory' => 1,
            'showQrLobby' => 0,
            'timedDrawsEnabled' => 1,
            'autoDrawSeconds' => 2, // clamped to 5
            'timerActive' => 1,
            'timerPaused' => 1,
            'timerNextAtMs' => '1700000000000',
            'timerRemainingMs' => -500, // clamped to 0
            'finalDrawCompleted' => 1,
            'finalDrawCompletedAtMs' => '1700000005000',
            'pauseOverlayVisible' => 1,
            'wasRunningBeforeOverlay' => 1,
            'verifyingClaimId' => '42',
            'overlayId' => '  ov-123  ',
            'overlayState' => ['status' => 'verifying'],
            'overlayExpiresAtMs' => '1700000009000',
            'roundSummary' => ['winners' => []],
            'boardResetSeq' => -4, // clamped to 0
            'activePaperBatches' => ['  Batch A ', 'Batch A', 2, ['ignored'], null],
            'disqualifiedSeeds' => [1001, '1001', 0, -5, '2002', 'abc'],
        ];
        $norm = SessionRepo::normalizeCallerState($raw);
        $this->assertTrue($norm['showColumn']);
        $this->assertTrue($norm['waitToShowColumn']);
        $this->assertFalse($norm['showLabel']);
        $this->assertTrue($norm['waitToShowLabel']);
        $this->assertFalse($norm['showNumber']);
        $this->assertTrue($norm['includeCurrentInHistory']);
        $this->assertFalse($norm['showQrLobby']);
        $this->assertTrue($norm['timedDrawsEnabled']);
        $this->assertSame(5, $norm['autoDrawSeconds']);
        $this->assertTrue($norm['timerActive']);
        $this->assertTrue($norm['timerPaused']);
        $this->assertSame(1700000000000, $norm['timerNextAtMs']);
        $this->assertSame(0, $norm['timerRemainingMs']);
        $this->assertTrue($norm['finalDrawCompleted']);
        $this->assertSame(1700000005000, $norm['finalDrawCompletedAtMs']);
        $this->assertTrue($norm['pauseOverlayVisible']);
        $this->assertTrue($norm['wasRunningBeforeOverlay']);
        $this->assertSame(42, $norm['verifyingClaimId']);
        $this->assertSame('ov-123', $norm['overlayId']);
        $this->assertSame(['status' => 'verifying'], $norm['overlayState']);
        $this->assertSame(1700000009000, $norm['overlayExpiresAtMs']);
        $this->assertSame(['winners' => []], $norm['roundSummary']);
        $this->assertSame(0, $norm['boardResetSeq']);
        $this->assertSame(['Batch A', '2'], $norm['activePaperBatches']);
        $this->assertSame([1001, 2002], $norm['disqualifiedSeeds']);

        // Explicitly null activePaperBatches
        $normNull = SessionRepo::normalizeCallerState(['activePaperBatches' => null]);
        $this->assertNull($normNull['activePaperBatches']);
    }

    public function testLazyExpireOverlayResumesTimer(): void
    {
        $now = 1_700_000_010_000;
        $cs = SessionRepo::defaultCallerState(20, true);
        $cs['overlayState'] = ['status' => 'no-bingo'];
        $cs['overlayId'] = 'abc';
        $cs['overlayExpiresAtMs'] = $now + 5000;
        $this->assertFalse(SessionRepo::lazyExpireOverlay($cs, $now));

        $cs['overlayExpiresAtMs'] = $now;
        $cs['wasRunningBeforeOverlay'] = true;
        $cs['timerActive'] = true;
        $cs['timerPaused'] = true;
        $cs['timerRemainingMs'] = 7500;
        $this->assertTrue(SessionRepo::lazyExpireOverlay($cs, $now));
        $this->assertNull($cs['overlayState']);
        $this->assertNull($cs['overlayId']);
        $this->assertNull($cs['overlayExpiresAtMs']);
        $this->assertFalse($cs['wasRunningBeforeOverlay']);
        $this->assertFalse($cs['timerPaused']);
        $this->assertSame($now + 7500, $cs['timerNextAtMs']);
        $this->assertNull($cs['timerRemainingMs']);
    }

    // -------------------------------------------------------------------------
    // 2. Session creation & lifecycle
    // -------------------------------------------------------------------------

    public function testPublishStandardUserAndGuestSessionCodesAndTtl(): void
    {
        $host = TestHelper::createUser('host1@example.com', 'host1', 'owner', 'pro');
        $this->pdo->prepare('UPDATE users SET can_sell_cards = 1 WHERE id = :id')->execute([':id' => (int)$host['id']]);
        $host['can_sell_cards'] = 1;
        $lib = $this->createLibrary($host, 'Standard Lib', 30);

        $beforeMs = SessionRepo::nowMs();
        $session = $this->publishSession($host, $lib, [
            'cardPriceCents' => 250,
            'maxCardsPerPlayer' => 3,
        ]);

        $this->assertMatchesRegularExpression('/^[ABCDEFGHJKMNPQRSTUVWXYZ]{3}$/', $session['code']);
        $this->assertSame(1, $session['roundNumber']);
        $this->assertSame(1, $session['stateVersion']);
        $this->assertSame(250, $session['cardPriceCents']);
        $this->assertSame(3, $session['maxCardsPerPlayer']);
        $this->assertSame(4, $session['minDrawsForBingo']);
        $this->assertFalse($session['started']);
        $this->assertNotNull($session['expiresAtMs']);

        // Standard TTL ~ 72 hours
        $ttlHours = ($session['expiresAtMs'] - $beforeMs) / 3600000;
        $this->assertGreaterThan(71.5, $ttlHours);
        $this->assertLessThan(72.5, $ttlHours);

        // Heartbeat & display snapshot written
        $hb = $this->readHeartbeat($session['code']);
        $this->assertNotNull($hb);
        $this->assertSame('active', $hb['status']);
        $this->assertSame(0, $hb['d']);
        $this->assertFalse($hb['re']);
        $this->assertNotNull($this->readDisplaySnapshot($session['code']));

        // Guest session: 4-char code, ~1h TTL, forced free ($0)
        $guestHost = TestHelper::createUser('guest@example.com', 'guest1', 'user', 'free');
        $guestLib = $this->createLibrary($guestHost, 'Guest Lib', 25);
        $tokenId = $this->insertGuestHostToken();
        $gBefore = SessionRepo::nowMs();
        $guestSess = $this->publishSession($guestHost, $guestLib, ['cardPriceCents' => 500], $tokenId);

        $this->assertMatchesRegularExpression('/^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/', $guestSess['code']);
        $this->assertSame(0, $guestSess['cardPriceCents']);
        $gTtlHours = ($guestSess['expiresAtMs'] - $gBefore) / 3600000;
        $this->assertGreaterThan(0.8, $gTtlHours);
        $this->assertLessThan(1.2, $gTtlHours);

        // Guest isolation in listForHost
        $guestList = SessionRepo::listForHost($this->pdo, (int)$guestHost['id'], null, $tokenId);
        $this->assertCount(1, $guestList);
        $this->assertSame($guestSess['code'], $guestList[0]['code']);

        $otherList = SessionRepo::listForHost($this->pdo, (int)$guestHost['id'], null, $tokenId + 999);
        $this->assertSame([], $otherList);
    }

    public function testPublishForceNewCodeSupersedesOldSessionAndInPlaceUpdate(): void
    {
        $host = TestHelper::createUser('sup@example.com', 'supuser', 'user', 'free');
        $lib = $this->createLibrary($host, 'Rollover Lib', 25);

        $s1 = $this->publishSession($host, $lib);
        $code1 = $s1['code'];

        // In-place update preserves code & bumps stateVersion
        $s1Updated = $this->publishSession($host, $lib, [
            'code' => $code1,
            'maxCardsPerPlayer' => 4,
            'hasFreeSpace' => false,
        ]);
        $this->assertSame($code1, $s1Updated['code']);
        $this->assertSame(2, $s1Updated['stateVersion']);
        $this->assertSame(4, $s1Updated['maxCardsPerPlayer']);
        $this->assertFalse($s1Updated['hasFreeSpace']);
        $this->assertSame(5, $s1Updated['minDrawsForBingo']);

        // Force new code supersedes code1
        $s2 = $this->publishSession($host, $lib, [
            'forceNewCode' => true,
            'oldCode' => $code1,
        ]);
        $this->assertNotSame($code1, $s2['code']);

        $hbOld = $this->readHeartbeat($code1);
        $this->assertNotNull($hbOld);
        $this->assertTrue($hbOld['ended']);
        $this->assertSame('ended', $hbOld['status']);

        $dispOld = $this->readDisplaySnapshot($code1);
        $this->assertNotNull($dispOld);
        $this->assertTrue($dispOld['ended']);

        $active = SessionRepo::listForHost($this->pdo, (int)$host['id'], (int)$lib['id']);
        $this->assertCount(1, $active);
        $this->assertSame($s2['code'], $active[0]['code']);
    }

    public function testPublishValidationErrors(): void
    {
        $host = TestHelper::createUser('err@example.com', 'erruser', 'user', 'free');
        $smallLib = $this->createLibrary($host, 'Too Small', 10);
        $validLib = $this->createLibrary($host, 'Valid Lib', 25);

        $r1 = TestHelper::captureHttp(fn () => SessionRepo::publish($this->pdo, $host, ['libraryId' => 0]));
        $this->assertSame(400, $r1['status']);

        $r2 = TestHelper::captureHttp(fn () => SessionRepo::publish($this->pdo, $host, ['libraryId' => 999999]));
        $this->assertSame(404, $r2['status']);

        $r3 = TestHelper::captureHttp(fn () => SessionRepo::publish($this->pdo, $host, ['libraryId' => (int)$smallLib['id']]));
        $this->assertSame(400, $r3['status']);

        $r4 = TestHelper::captureHttp(fn () => SessionRepo::publish($this->pdo, $host, [
            'libraryId' => (int)$validLib['id'],
            'cardPriceCents' => 200,
        ]));
        $this->assertSame(403, $r4['status']);
    }

    public function testGetLedgerUpdateProgressPollEndAndPrune(): void
    {
        $host = TestHelper::createUser('life@example.com', 'lifeuser', 'user', 'free');
        $lib = $this->createLibrary($host, 'Lifecycle Lib', 25);
        $s = $this->publishSession($host, $lib);
        $code = $s['code'];

        SessionRepo::syncPaperSeedsToActiveSessions($this->pdo, (int)$host['id'], (int)$lib['id'], [111222, 333444]);

        $ledger = SessionRepo::getLedger($this->pdo, (int)$host['id'], $code);
        $this->assertSame(2, $ledger['seedCounts']['paper']);
        $this->assertArrayHasKey('111222', $ledger['issuedSeeds']);
        $this->assertArrayHasKey('333444', $ledger['issuedSeeds']);

        $prog = SessionRepo::updateProgress($this->pdo, (int)$host['id'], $code, ['1:Item 1', '2:Item 2']);
        $this->assertTrue($prog['started']);
        $this->assertSame(2, $prog['drawnCount']);

        $poll = SessionRepo::pollForHost($this->pdo, (int)$host['id'], $code);
        $this->assertTrue($poll['ok']);
        $this->assertSame(2, $poll['drawnCount']);
        $this->assertSame(['1:Item 1', '2:Item 2'], $poll['drawnKeys']);

        $badCode = TestHelper::captureHttp(fn () => SessionRepo::getLedger($this->pdo, (int)$host['id'], 'X'));
        $this->assertSame(400, $badCode['status']);

        $missing = TestHelper::captureHttp(fn () => SessionRepo::pollForHost($this->pdo, (int)$host['id'], 'ZZZ'));
        $this->assertSame(404, $missing['status']);

        SessionRepo::endForHost($this->pdo, (int)$host['id'], $code);
        $hb = $this->readHeartbeat($code);
        $this->assertNotNull($hb);
        $this->assertTrue($hb['ended']);
        $this->assertSame([], SessionRepo::listForHost($this->pdo, (int)$host['id']));

        // pruneExpired cleans up expired session and marks heartbeat ended
        $s2 = $this->publishSession($host, $lib);
        $code2 = $s2['code'];
        $this->pdo->prepare('UPDATE game_sessions SET expires_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE WHERE id = :id')
            ->execute([':id' => (int)$s2['id']]);
        SessionRepo::pruneExpired($this->pdo);
        $this->assertSame([], SessionRepo::listForHost($this->pdo, (int)$host['id']));
        $hb2 = $this->readHeartbeat($code2);
        $this->assertNotNull($hb2);
        $this->assertTrue($hb2['ended']);
    }

    // -------------------------------------------------------------------------
    // 3. drawNext & undoLastDraw
    // -------------------------------------------------------------------------

    public function testDrawNextDrawsWithoutReplacementUntilDeckEmpty(): void
    {
        $host = TestHelper::createUser('draw@example.com', 'drawuser', 'user', 'free');
        $lib = $this->createLibrary($host, 'Deck 24', 24, true);
        $s = $this->publishSession($host, $lib);
        $code = $s['code'];

        $seen = [];
        $lastVersion = 1;
        for ($i = 1; $i <= 24; $i++) {
            $res = SessionRepo::drawNext($this->pdo, (int)$host['id'], $code, ['expectedVersion' => $lastVersion]);
            $this->assertTrue($res['ok']);
            $this->assertFalse($res['noop']);
            $this->assertNotEmpty($res['drawnKey']);
            $this->assertArrayNotHasKey($res['drawnKey'], $seen);
            $seen[$res['drawnKey']] = true;

            $state = $res['sessionState'];
            $this->assertSame($i, $state['drawnCount']);
            $this->assertTrue($state['started']);
            $this->assertSame($lastVersion + 1, $state['stateVersion']);
            $lastVersion = $state['stateVersion'];

            if ($i < 24) {
                $this->assertFalse($state['callerState']['finalDrawCompleted']);
            } else {
                $this->assertTrue($state['callerState']['finalDrawCompleted']);
                $this->assertNotNull($state['callerState']['finalDrawCompletedAtMs']);
            }
        }

        // 25th draw returns deck_empty noop
        $empty = SessionRepo::drawNext($this->pdo, (int)$host['id'], $code);
        $this->assertTrue($empty['ok']);
        $this->assertTrue($empty['noop']);
        $this->assertSame('deck_empty', $empty['reason']);
        $this->assertTrue($empty['allDrawn']);
        $this->assertSame(24, $empty['sessionState']['drawnCount']);
    }

    public function testDrawNextTimedDrawsAndAutoDrawDueCheck(): void
    {
        $host = TestHelper::createUser('timed@example.com', 'timeduser', 'user', 'free');
        $lib = $this->createLibrary($host, 'Timed Lib', 25);
        $s = $this->publishSession($host, $lib);
        $code = $s['code'];

        SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, [
            'timedDrawsEnabled' => true,
            'autoDrawSeconds' => 10,
        ]);

        $before = SessionRepo::nowMs();
        $res = SessionRepo::drawNext($this->pdo, (int)$host['id'], $code);
        $cs = $res['sessionState']['callerState'];
        $this->assertTrue($cs['timerActive']);
        $this->assertFalse($cs['timerPaused']);
        $this->assertNotNull($cs['timerNextAtMs']);
        $this->assertGreaterThanOrEqual($before + 9500, $cs['timerNextAtMs']);
        $this->assertLessThanOrEqual($before + 12000, $cs['timerNextAtMs']);

        // auto_draw before timer is due is a noop
        $early = SessionRepo::drawNext($this->pdo, (int)$host['id'], $code, ['reason' => 'auto_draw']);
        $this->assertTrue($early['noop']);
        $this->assertSame(1, $early['sessionState']['drawnCount']);

        // Move timerNextAtMs into the past so auto_draw proceeds
        $cs['timerNextAtMs'] = SessionRepo::nowMs() - 500;
        $this->pdo->prepare('UPDATE game_sessions SET caller_state_json = :cs WHERE id = :id')
            ->execute([':cs' => json_encode($cs), ':id' => (int)$s['id']]);

        $due = SessionRepo::drawNext($this->pdo, (int)$host['id'], $code, ['reason' => 'auto_draw']);
        $this->assertFalse($due['noop']);
        $this->assertSame(2, $due['sessionState']['drawnCount']);
    }

    public function testDrawNextConflictsAndOverlayBlock(): void
    {
        $host = TestHelper::createUser('conf@example.com', 'confuser', 'user', 'free');
        $lib = $this->createLibrary($host, 'Conflict Lib', 25);
        $s = $this->publishSession($host, $lib);
        $code = $s['code'];

        $conflict = TestHelper::captureHttp(fn () => SessionRepo::drawNext($this->pdo, (int)$host['id'], $code, ['expectedVersion' => 999]));
        $this->assertSame(409, $conflict['status']);
        $this->assertTrue($conflict['payload']['conflict']);

        // Active overlay blocks drawNext
        SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, [
            'action' => 'set_overlay',
            'overlayState' => ['status' => 'verifying', 'playerName' => 'Alice'],
        ]);
        $blocked = SessionRepo::drawNext($this->pdo, (int)$host['id'], $code);
        $this->assertTrue($blocked['noop']);
        $this->assertSame('overlay_active', $blocked['reason']);

        $badCode = TestHelper::captureHttp(fn () => SessionRepo::drawNext($this->pdo, (int)$host['id'], 'A'));
        $this->assertSame(400, $badCode['status']);

        $missing = TestHelper::captureHttp(fn () => SessionRepo::drawNext($this->pdo, (int)$host['id'], 'QQQ'));
        $this->assertSame(404, $missing['status']);
    }

    public function testUndoLastDrawAndConflicts(): void
    {
        $host = TestHelper::createUser('undo@example.com', 'undouser', 'user', 'free');
        $lib = $this->createLibrary($host, 'Undo Lib', 25);
        $s = $this->publishSession($host, $lib);
        $code = $s['code'];

        // Undo on empty deck is noop
        $noop = SessionRepo::undoLastDraw($this->pdo, (int)$host['id'], $code);
        $this->assertTrue($noop['ok']);
        $this->assertTrue($noop['noop']);
        $this->assertSame(0, $noop['sessionState']['drawnCount']);

        $d1 = SessionRepo::drawNext($this->pdo, (int)$host['id'], $code);
        $d2 = SessionRepo::drawNext($this->pdo, (int)$host['id'], $code);

        // Version conflict returns 409
        $conflict = TestHelper::captureHttp(fn () => SessionRepo::undoLastDraw($this->pdo, (int)$host['id'], $code, ['expectedVersion' => 1]));
        $this->assertSame(409, $conflict['status']);
        $this->assertTrue($conflict['payload']['conflict']);

        // Undo second draw
        $u1 = SessionRepo::undoLastDraw($this->pdo, (int)$host['id'], $code, ['expectedVersion' => $d2['sessionState']['stateVersion']]);
        $this->assertFalse($u1['noop']);
        $this->assertSame($d2['drawnKey'], $u1['undoneKey']);
        $this->assertSame(1, $u1['sessionState']['drawnCount']);
        $this->assertTrue($u1['sessionState']['started']);

        // Undo first draw resets started & timer
        $u2 = SessionRepo::undoLastDraw($this->pdo, (int)$host['id'], $code);
        $this->assertFalse($u2['noop']);
        $this->assertSame($d1['drawnKey'], $u2['undoneKey']);
        $this->assertSame(0, $u2['sessionState']['drawnCount']);
        $this->assertFalse($u2['sessionState']['started']);
        $this->assertFalse($u2['sessionState']['callerState']['timerActive']);
    }

    // -------------------------------------------------------------------------
    // 4. updateCallerState (callerAction)
    // -------------------------------------------------------------------------

    public function testCallerActionPauseResumeAndDismissPauseOverlay(): void
    {
        $host = TestHelper::createUser('pause@example.com', 'pauseuser', 'user', 'free');
        $lib = $this->createLibrary($host, 'Pause Lib', 25);
        $s = $this->publishSession($host, $lib);
        $code = $s['code'];

        SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, [
            'timedDrawsEnabled' => true,
            'autoDrawSeconds' => 15,
        ]);
        SessionRepo::drawNext($this->pdo, (int)$host['id'], $code);

        $paused = SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, ['action' => 'pause']);
        $pcs = $paused['sessionState']['callerState'];
        $this->assertTrue($pcs['timerPaused']);
        $this->assertTrue($pcs['pauseOverlayVisible']);
        $this->assertNotNull($pcs['timerRemainingMs']);

        $hbPaused = $this->readHeartbeat($code);
        $this->assertNotNull($hbPaused);
        $this->assertTrue($hbPaused['ps']);

        $dispPaused = $this->readDisplaySnapshot($code);
        $this->assertSame('PAUSE_STATE', $dispPaused['lastEvent']['type']);
        $this->assertTrue($dispPaused['state']['pauseState']['paused']);
        $this->assertTrue($dispPaused['state']['pauseState']['showOverlay']);

        $dismissed = SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, ['action' => 'dismiss_pause_overlay']);
        $this->assertFalse($dismissed['sessionState']['callerState']['pauseOverlayVisible']);
        $this->assertTrue($dismissed['sessionState']['callerState']['timerPaused']);

        $resumed = SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, ['action' => 'resume']);
        $rcs = $resumed['sessionState']['callerState'];
        $this->assertFalse($rcs['timerPaused']);
        $this->assertFalse($rcs['pauseOverlayVisible']);
        $this->assertNotNull($rcs['timerNextAtMs']);
        $this->assertNull($rcs['timerRemainingMs']);

        $hbResumed = $this->readHeartbeat($code);
        $this->assertFalse($hbResumed['ps']);
    }

    public function testCallerActionOverlaySetAndDismiss(): void
    {
        $host = TestHelper::createUser('ov@example.com', 'ovuser', 'user', 'free');
        $lib = $this->createLibrary($host, 'Overlay Lib', 25);
        $s = $this->publishSession($host, $lib);
        $code = $s['code'];

        $before = SessionRepo::nowMs();
        $set = SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, [
            'action' => 'set_overlay',
            'overlayState' => ['status' => 'no_bingo', 'playerName' => 'Bob'],
        ]);
        $cs = $set['sessionState']['callerState'];
        $this->assertSame('no-bingo', $cs['overlayState']['status']);
        $this->assertSame('no-bingo', $cs['overlayState']['type']);
        $this->assertNotEmpty($cs['overlayId']);
        $this->assertGreaterThanOrEqual($before + 3500, $cs['overlayExpiresAtMs']);

        // Mismatched overlayId does not clear
        $keep = SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, [
            'action' => 'dismiss_overlay',
            'overlayId' => 'wrong-id',
        ]);
        $this->assertNotNull($keep['sessionState']['callerState']['overlayState']);

        // Matching overlayId clears
        $cleared = SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, [
            'action' => 'dismiss_overlay',
            'overlayId' => $cs['overlayId'],
        ]);
        $this->assertNull($cleared['sessionState']['callerState']['overlayState']);
        $this->assertNull($cleared['sessionState']['callerState']['overlayId']);
        $this->assertNull($cleared['sessionState']['callerState']['overlayExpiresAtMs']);
    }

    public function testCallerActionEndRoundSummaryWritesHeartbeatReTrueAndClearRoundSummary(): void
    {
        $host = TestHelper::createUser('ers@example.com', 'ersuser', 'user', 'free');
        $lib = $this->createLibrary($host, 'Summary Lib', 25);
        $s = $this->publishSession($host, $lib);
        $code = $s['code'];

        $pid = $this->insertPlayer((int)$s['id'], 'Alice', 1);
        $cid = $this->insertClaim((int)$s['id'], $pid, 1, 'Alice', 'pending', 5);

        $summaryPayload = ['winners' => [['displayName' => 'Alice', 'winningSeed' => 123456]]];
        $ended = SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, [
            'action' => 'end_round_summary',
            'roundSummary' => $summaryPayload,
        ]);
        $cs = $ended['sessionState']['callerState'];
        $this->assertSame($summaryPayload, $cs['roundSummary']);
        $this->assertFalse($cs['timerActive']);
        $this->assertNull($cs['overlayState']);

        // CRITICAL: live/<CODE>.json MUST have re: true
        $hb = $this->readHeartbeat($code);
        $this->assertNotNull($hb);
        $this->assertTrue($hb['re']);

        // Pending claim must be superseded
        $claimStatus = $this->pdo->query("SELECT status FROM session_bingo_claims WHERE id = {$cid}")->fetchColumn();
        $this->assertSame('superseded', $claimStatus);

        // Display snapshot records ROUND_SUMMARY
        $disp = $this->readDisplaySnapshot($code);
        $this->assertSame('ROUND_SUMMARY', $disp['lastEvent']['type']);

        // Clearing round summary flips heartbeat re back to false
        $cleared = SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, [
            'action' => 'clear_round_summary',
        ]);
        $this->assertNull($cleared['sessionState']['callerState']['roundSummary']);
        $hbAfter = $this->readHeartbeat($code);
        $this->assertNotNull($hbAfter);
        $this->assertFalse($hbAfter['re']);
    }

    public function testCallerActionActivePaperBatchesAndRevealAndQrToggles(): void
    {
        $host = TestHelper::createUser('tog@example.com', 'toguser', 'user', 'free');
        $lib = $this->createLibrary($host, 'Toggle Lib', 25);
        $s = $this->publishSession($host, $lib);
        $code = $s['code'];

        $res = SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, [
            'action' => 'set_active_paper_batches',
            'batches' => ['  Set 1 ', 'Set 1', 'Set 2', 3],
            'showQrLobby' => false,
            'showColumn' => false,
            'waitToShowColumn' => true,
            'showLabel' => false,
            'waitToShowLabel' => true,
            'showNumber' => false,
            'includeCurrentInHistory' => true,
        ]);
        $cs = $res['sessionState']['callerState'];
        $this->assertSame(['Set 1', 'Set 2', '3'], $cs['activePaperBatches']);
        $this->assertFalse($cs['showQrLobby']);
        $this->assertFalse($cs['showColumn']);
        $this->assertTrue($cs['waitToShowColumn']);
        $this->assertFalse($cs['showLabel']);
        $this->assertTrue($cs['waitToShowLabel']);
        $this->assertFalse($cs['showNumber']);
        $this->assertTrue($cs['includeCurrentInHistory']);

        // Persisted to libraries.call_reveal_json
        $reloadedLib = LibraryRepo::getForUser($this->pdo, (int)$host['id'], (int)$lib['id']);
        $this->assertFalse($reloadedLib['callReveal']['showColumn']);
        $this->assertTrue($reloadedLib['callReveal']['waitToShowLabel']);

        // Reset batches to null
        $resNull = SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, [
            'action' => 'set_active_paper_batches',
            'batches' => null,
        ]);
        $this->assertNull($resNull['sessionState']['callerState']['activePaperBatches']);

        // Invalid batches type returns 400
        $badBatches = TestHelper::captureHttp(fn () => SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, [
            'action' => 'set_active_paper_batches',
            'batches' => 'not-an-array',
        ]));
        $this->assertSame(400, $badBatches['status']);

        // Free space toggle works before start, blocked after draw
        $hfsOk = SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, ['hasFreeSpace' => false]);
        $this->assertFalse($hfsOk['sessionState']['hasFreeSpace']);
        SessionRepo::drawNext($this->pdo, (int)$host['id'], $code);
        $hfsConflict = TestHelper::captureHttp(fn () => SessionRepo::updateCallerState($this->pdo, (int)$host['id'], $code, ['hasFreeSpace' => true]));
        $this->assertSame(409, $hfsConflict['status']);
    }

    // -------------------------------------------------------------------------
    // 5. startNewRound
    // -------------------------------------------------------------------------

    public function testStartNewRoundKeepCardsTrueAndFalse(): void
    {
        $host = TestHelper::createUser('rnd@example.com', 'rnduser', 'user', 'free');
        $lib = $this->createLibrary($host, 'Round Lib', 25);
        $s = $this->publishSession($host, $lib);
        $code = $s['code'];
        $sid = (int)$s['id'];

        $pActive = $this->insertPlayer($sid, 'Active', 1);
        $pAway = $this->insertPlayer($sid, 'Away', 1, 'UTC_TIMESTAMP() - INTERVAL 120 SECOND');

        $this->pdo->prepare(
            "INSERT INTO session_issued_seeds (session_id, seed, source, player_id, round_number, won_at, winning_detail)
             VALUES (:sid, 555111, 'mobile', :pid, 1, UTC_TIMESTAMP(), 'Row 1')"
        )->execute([':sid' => $sid, ':pid' => $pActive]);

        // Seed a disqualifiedSeed and draw a key
        $cs = SessionRepo::normalizeCallerState(['disqualifiedSeeds' => [999000]]);
        $this->pdo->prepare('UPDATE game_sessions SET caller_state_json = :cs WHERE id = :id')
            ->execute([':cs' => json_encode($cs), ':id' => $sid]);
        SessionRepo::drawNext($this->pdo, (int)$host['id'], $code);
        $cid = $this->insertClaim($sid, $pActive, 1, 'Active', 'bingo', 1);

        // keepCards=true increments boardResetSeq and round_number, carries seeds, clears won_at & disqualifiedSeeds
        $r2 = SessionRepo::startNewRound($this->pdo, (int)$host['id'], $code, ['keepCards' => true]);
        $this->assertSame(2, $r2['roundNumber']);
        $this->assertSame(0, $r2['drawnCount']);
        $this->assertFalse($r2['started']);
        $this->assertSame(1, $r2['callerState']['boardResetSeq']);
        $this->assertSame([], $r2['callerState']['disqualifiedSeeds']);

        $hb2 = $this->readHeartbeat($code);
        $this->assertSame(2, $hb2['r']);
        $this->assertSame(1, $hb2['br']);
        $this->assertFalse($hb2['re']);

        $seedRow = $this->pdo->query("SELECT round_number, won_at, winning_detail FROM session_issued_seeds WHERE session_id = {$sid} AND seed = 555111")->fetch();
        $this->assertSame(2, (int)$seedRow['round_number']);
        $this->assertNull($seedRow['won_at']);
        $this->assertNull($seedRow['winning_detail']);

        $awayLeft = $this->pdo->query("SELECT left_at FROM session_players WHERE id = {$pAway}")->fetchColumn();
        $this->assertNotNull($awayLeft);

        $oldClaimSt = $this->pdo->query("SELECT status FROM session_bingo_claims WHERE id = {$cid}")->fetchColumn();
        $this->assertSame('superseded', $oldClaimSt);

        // keepCards=false increments round_number, keeps boardResetSeq at 1, clears disqualifiedSeeds, does not carry seeds
        $cs2 = SessionRepo::normalizeCallerState(['boardResetSeq' => 1, 'disqualifiedSeeds' => [888777]]);
        $this->pdo->prepare('UPDATE game_sessions SET caller_state_json = :cs WHERE id = :id')
            ->execute([':cs' => json_encode($cs2), ':id' => $sid]);

        $r3 = SessionRepo::startNewRound($this->pdo, (int)$host['id'], $code, ['keepCards' => false]);
        $this->assertSame(3, $r3['roundNumber']);
        $this->assertSame(1, $r3['callerState']['boardResetSeq']);
        $this->assertSame([], $r3['callerState']['disqualifiedSeeds']);

        $carriedCount = (int)$this->pdo->query("SELECT COUNT(*) FROM session_issued_seeds WHERE session_id = {$sid} AND round_number = 3 AND source = 'mobile'")->fetchColumn();
        $this->assertSame(0, $carriedCount);
    }

    public function testStartNewRoundSwitchLibraryAndErrors(): void
    {
        $host = TestHelper::createUser('sw@example.com', 'swuser', 'user', 'free');
        $libA = $this->createLibrary($host, 'Lib A', 25, true);
        $libB = $this->createLibrary($host, 'Lib B', 30, false, ['callReveal' => ['showColumn' => false, 'showLabel' => true]]);
        $libSmall = $this->createLibrary($host, 'Lib Small', 10, true);

        $s = $this->publishSession($host, $libA);
        $code = $s['code'];

        $r2 = SessionRepo::startNewRound($this->pdo, (int)$host['id'], $code, [
            'libraryId' => (int)$libB['id'],
            'keepCards' => true, // forced false when switching library
        ]);
        $this->assertSame((int)$libB['id'], $r2['libraryId']);
        $this->assertSame('Lib B', $r2['libraryName']);
        $this->assertFalse($r2['hasFreeSpace']);
        $this->assertSame(5, $r2['minDrawsForBingo']);
        $this->assertSame(0, $r2['callerState']['boardResetSeq']);
        $this->assertFalse($r2['callerState']['showColumn']);

        $notFound = TestHelper::captureHttp(fn () => SessionRepo::startNewRound($this->pdo, (int)$host['id'], $code, ['libraryId' => 999999]));
        $this->assertSame(404, $notFound['status']);

        $tooSmall = TestHelper::captureHttp(fn () => SessionRepo::startNewRound($this->pdo, (int)$host['id'], $code, ['libraryId' => (int)$libSmall['id']]));
        $this->assertSame(400, $tooSmall['status']);
    }

    // -------------------------------------------------------------------------
    // 6. writeLiveHeartbeat, writeDisplaySnapshot, pushDisplaySync
    // -------------------------------------------------------------------------

    public function testWriteDisplaySnapshotVersionGuardAndHeartbeatFields(): void
    {
        $host = TestHelper::createUser('snap@example.com', 'snapuser', 'user', 'free');
        $lib = $this->createLibrary($host, 'Snapshot Lib', 25);
        $s = $this->publishSession($host, $lib);
        $code = $s['code'];
        $sid = (int)$s['id'];
        $this->insertPlayer($sid, 'Charlie', 1);

        SessionRepo::writeLiveHeartbeat($code, 7, 4, 2, 300, 'active', true, 3, true);
        $hb = $this->readHeartbeat($code);
        $this->assertSame([
            'd' => 7,
            'min' => 4,
            'r' => 2,
            'p' => 300,
            'ps' => true,
            're' => true,
            'br' => 3,
            'st' => 'active',
            'status' => 'active',
            'ended' => false,
        ], $hb);

        SessionRepo::writeDisplaySnapshotForHost($this->pdo, (int)$host['id'], 'DRAW_UPDATE');
        $snap = $this->readDisplaySnapshot($code);
        $this->assertNotNull($snap);
        $this->assertSame($code, $snap['code']);
        $this->assertFalse($snap['ended']);
        $this->assertSame('DRAW_UPDATE', $snap['lastEvent']['type']);
        $this->assertCount(25, $snap['state']['items']);
        $this->assertCount(1, $snap['state']['players']);
        $this->assertSame('Charlie', $snap['state']['players'][0]['displayName']);

        // Version guard: existing stateVersion > DB stateVersion prevents overwrite
        $target = SessionRepo::liveHeartbeatDir() . DIRECTORY_SEPARATOR . 'display_' . $code . '.json';
        $snap['stateVersion'] = 999;
        file_put_contents($target, json_encode($snap));
        $seqBefore = $snap['eventSeq'];

        SessionRepo::writeDisplaySnapshot($this->pdo, $sid, 'STATE_SYNC');
        $after = $this->readDisplaySnapshot($code);
        $this->assertSame(999, $after['stateVersion']);
        $this->assertSame($seqBefore, $after['eventSeq']);

        // pushDisplaySync works and validates inputs
        $pushed = SessionRepo::pushDisplaySync($this->pdo, (int)$host['id'], $code, 'PAUSE_STATE', ['paused' => true, 'showOverlay' => true]);
        $this->assertTrue($pushed['ok']);
        $this->assertGreaterThan($seqBefore, $pushed['eventSeq']);

        $badType = TestHelper::captureHttp(fn () => SessionRepo::pushDisplaySync($this->pdo, (int)$host['id'], $code, 'INVALID_TYPE', []));
        $this->assertSame(400, $badType['status']);

        $badCode = TestHelper::captureHttp(fn () => SessionRepo::pushDisplaySync($this->pdo, (int)$host['id'], 'X', 'STATE_SYNC', []));
        $this->assertSame(400, $badCode['status']);

        $notFound = TestHelper::captureHttp(fn () => SessionRepo::pushDisplaySync($this->pdo, (int)$host['id'], 'ZZZ', 'STATE_SYNC', []));
        $this->assertSame(404, $notFound['status']);
    }
}
