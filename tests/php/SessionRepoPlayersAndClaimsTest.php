<?php
declare(strict_types=1);

namespace BingoStudio\Tests;

use BingoStudio\Auth;
use BingoStudio\LibraryRepo;
use BingoStudio\SessionRepo;
use PHPUnit\Framework\TestCase;

final class SessionRepoPlayersAndClaimsTest extends TestCase
{
    /** @var array<string, mixed> */
    private array $owner;
    /** @var array<string, mixed> */
    private array $seller;
    private int $libraryId;
    private int $sellerLibraryId;

    protected function setUp(): void
    {
        TestHelper::resetDatabase();
        $this->owner = TestHelper::createUser('owner@example.com', 'owneruser', 'owner', 'pro');
        $this->seller = TestHelper::createUser('seller@example.com', 'selleruser', 'user', 'pro');
        TestHelper::pdo()->prepare('UPDATE users SET can_sell_cards = 1 WHERE id = :id')
            ->execute([':id' => (int)$this->seller['id']]);
        $this->seller['can_sell_cards'] = 1;

        $lib = LibraryRepo::saveForUser(TestHelper::pdo(), $this->owner, TestHelper::sampleLibraryPayload('Party Night', 30));
        $this->libraryId = (int)$lib['id'];

        $sLib = LibraryRepo::saveForUser(TestHelper::pdo(), $this->seller, TestHelper::sampleLibraryPayload('Paid Game Lib', 30));
        $this->sellerLibraryId = (int)$sLib['id'];
    }

    /**
     * @param array<string, mixed> $overrides
     * @return array<string, mixed>
     */
    private function publishSession(array $overrides = [], ?array $host = null, ?int $libId = null): array
    {
        $user = $host ?? $this->owner;
        $body = array_merge([
            'libraryId' => $libId ?? $this->libraryId,
            'cardPriceCents' => 0,
            'maxCardsPerPlayer' => 1,
            'hasFreeSpace' => true,
        ], $overrides);
        return SessionRepo::publish(TestHelper::pdo(), $user, $body);
    }

    /**
     * @return array<string, mixed>
     */
    private function publishPaidSession(int $priceCents = 250, int $maxCards = 3): array
    {
        return $this->publishSession([
            'libraryId' => $this->sellerLibraryId,
            'cardPriceCents' => $priceCents,
            'maxCardsPerPlayer' => $maxCards,
            'hasFreeSpace' => true,
        ], $this->seller, $this->sellerLibraryId);
    }

    private function setDrawnCount(string $code, int $count): void
    {
        $keys = [];
        for ($i = 1; $i <= $count; $i++) {
            $keys[] = "{$i}|Item {$i}";
        }
        $stmt = TestHelper::pdo()->prepare(
            'UPDATE game_sessions SET started = :st, started_at = CASE WHEN :st2 = 1 THEN COALESCE(started_at, UTC_TIMESTAMP()) ELSE NULL END, drawn_keys_json = :dk WHERE code = :c'
        );
        $stmt->execute([
            ':st' => $count > 0 ? 1 : 0,
            ':st2' => $count > 0 ? 1 : 0,
            ':dk' => json_encode($keys),
            ':c' => $code,
        ]);
    }

    private function setDisplaySettings(int $userId, array $settings): void
    {
        $stmt = TestHelper::pdo()->prepare('UPDATE users SET display_settings_json = :ds WHERE id = :id');
        $stmt->execute([
            ':ds' => json_encode($settings),
            ':id' => $userId,
        ]);
    }

    private function setShowQrLobby(string $code, bool $enabled): void
    {
        $stmt = TestHelper::pdo()->prepare('UPDATE game_sessions SET show_qr_lobby = :qr WHERE code = :c');
        $stmt->execute([':qr' => $enabled ? 1 : 0, ':c' => $code]);
    }

    private function makeToken(string $suffix): string
    {
        return substr('11111111-2222-4333-8444-' . str_pad($suffix, 12, '0', STR_PAD_LEFT), 0, 36);
    }

    // =========================================================================
    // 1. publicGameInfo
    // =========================================================================

    public function testPublicGameInfoActiveUnstartedAndStarted(): void
    {
        $sess = $this->publishSession(['maxCardsPerPlayer' => 2, 'hasFreeSpace' => true]);
        $code = (string)$sess['code'];

        $info = SessionRepo::publicGameInfo(TestHelper::pdo(), strtolower($code));
        $this->assertSame($code, $info['code']);
        $this->assertSame('Party Night', $info['libraryName']);
        $this->assertSame('Party Night', $info['gameTitle']);
        $this->assertTrue($info['hasFreeSpace']);
        $this->assertFalse($info['started']);
        $this->assertSame(1, $info['roundNumber']);
        $this->assertSame(0, $info['boardResetSeq']);
        $this->assertSame(0, $info['drawnCount']);
        $this->assertSame(4, $info['minDrawsForBingo']);
        $this->assertSame(0, $info['cardPriceCents']);
        $this->assertSame(2, $info['maxCardsPerPlayer']);

        $this->setDrawnCount($code, 3);
        $startedInfo = SessionRepo::publicGameInfo(TestHelper::pdo(), $code);
        $this->assertTrue($startedInfo['started']);
        $this->assertSame(3, $startedInfo['drawnCount']);
    }

    public function testPublicGameInfoPaidAndNoFreeSpace(): void
    {
        $sess = $this->publishSession([
            'libraryId' => $this->sellerLibraryId,
            'cardPriceCents' => 300,
            'maxCardsPerPlayer' => 4,
            'hasFreeSpace' => false,
        ], $this->seller, $this->sellerLibraryId);
        $code = (string)$sess['code'];

        $info = SessionRepo::publicGameInfo(TestHelper::pdo(), $code);
        $this->assertFalse($info['hasFreeSpace']);
        $this->assertSame(5, $info['minDrawsForBingo']);
        $this->assertSame(300, $info['cardPriceCents']);
        $this->assertSame(4, $info['maxCardsPerPlayer']);
    }

    public function testPublicGameInfoErrorPaths(): void
    {
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicGameInfo(TestHelper::pdo(), 'X'));
        $this->assertSame(400, $r['status']);

        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicGameInfo(TestHelper::pdo(), 'ZZZ'));
        $this->assertSame(404, $r['status']);
        $this->assertTrue($r['payload']['ended']);

        $sess = $this->publishSession();
        $code = (string)$sess['code'];

        // Electronic disabled
        $this->setShowQrLobby($code, false);
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicGameInfo(TestHelper::pdo(), $code));
        $this->assertSame(403, $r['status']);
        $this->assertTrue($r['payload']['electronicDisabled']);
        $this->setShowQrLobby($code, true);

        // Ended session
        TestHelper::pdo()->prepare("UPDATE game_sessions SET status = 'ended' WHERE code = :c")->execute([':c' => $code]);
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicGameInfo(TestHelper::pdo(), $code));
        $this->assertSame(410, $r['status']);
        $this->assertTrue($r['payload']['ended']);

        // Expired session
        $sess2 = $this->publishSession();
        $code2 = (string)$sess2['code'];
        TestHelper::pdo()->prepare('UPDATE game_sessions SET expires_at = UTC_TIMESTAMP() - INTERVAL 1 HOUR WHERE code = :c')
            ->execute([':c' => $code2]);
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicGameInfo(TestHelper::pdo(), $code2));
        $this->assertSame(410, $r['status']);

        // Superseded session (older active row exists alongside newer active row for same host)
        $sess3 = $this->publishSession();
        $code3 = (string)$sess3['code'];
        $sess4 = $this->publishSession(['forceNewCode' => true]);
        TestHelper::pdo()->prepare("UPDATE game_sessions SET status = 'active' WHERE code = :c")->execute([':c' => $code3]);
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicGameInfo(TestHelper::pdo(), $code3));
        $this->assertSame(410, $r['status']);
        $this->assertNotSame($code3, $sess4['code']);
        $st = TestHelper::pdo()->prepare('SELECT status FROM game_sessions WHERE code = :c');
        $st->execute([':c' => $code3]);
        $this->assertSame('ended', $st->fetchColumn());
    }

    // =========================================================================
    // 2. publicIssueCard
    // =========================================================================

    public function testPublicIssueCardFreeJoinIssuesUniqueSeedsAndHidesDrawnKeys(): void
    {
        $sess = $this->publishSession(['maxCardsPerPlayer' => 3]);
        $code = (string)$sess['code'];

        $tokA = $this->makeToken('a1');
        $p1 = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], '  Alice  ', $tokA);

        $this->assertTrue($p1['ok']);
        $this->assertFalse($p1['restored']);
        $this->assertSame('Alice', $p1['displayName']);
        $this->assertSame($tokA, $p1['playerToken']);
        $this->assertCount(3, $p1['seeds']);
        $this->assertCount(3, array_unique($p1['seeds']));
        $this->assertSame($p1['seeds'][0], $p1['seed']);
        $this->assertSame([], $p1['wonSeeds']);
        $this->assertArrayNotHasKey('drawnKeys', $p1['game']);
        $this->assertArrayNotHasKey('issuedSeeds', $p1['game']);
        $this->assertCount(30, $p1['game']['items']);

        // Second player with blank name gets auto-generated Player #2 and disjoint seeds
        $tokB = $this->makeToken('b2');
        $p2 = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], '', $tokB);
        $this->assertSame('Player #2', $p2['displayName']);
        $this->assertCount(3, $p2['seeds']);
        $this->assertSame([], array_intersect($p1['seeds'], $p2['seeds']));
    }

    public function testPublicIssueCardRestoresExistingSeedsAndAllowsRefreshAfterStart(): void
    {
        $sess = $this->publishSession(['maxCardsPerPlayer' => 2]);
        $code = (string)$sess['code'];
        $tokA = $this->makeToken('a1');

        $first = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Alice', $tokA);
        $this->assertCount(2, $first['seeds']);

        // Refresh with explicit existing seeds before start
        $second = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, $first['seeds'], 'Alice Updated', $tokA);
        $this->assertTrue($second['restored']);
        $this->assertSame($first['seeds'], $second['seeds']);
        $this->assertSame('Alice Updated', $second['displayName']);

        // Start game — active player can still refresh via playerToken only (no rawExistingSeeds)
        $this->setDrawnCount($code, 4);
        $third = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], null, $tokA);
        $this->assertTrue($third['restored']);
        $this->assertSame($first['seeds'], $third['seeds']);
        $this->assertSame('Alice Updated', $third['displayName']);
        $this->assertTrue($third['game']['started']);
        $this->assertSame(4, $third['drawnCount']);

        // Late joiner is blocked with 409
        $tokLate = $this->makeToken('c3');
        $r = TestHelper::captureHttp(fn () => SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Late', $tokLate));
        $this->assertSame(409, $r['status']);
        $this->assertTrue($r['payload']['started']);

        // Mark one seed won and ensure wonSeeds is returned on refresh
        TestHelper::pdo()->prepare('UPDATE session_issued_seeds SET won_at = UTC_TIMESTAMP() WHERE session_id = :sid AND seed = :seed')
            ->execute([':sid' => (int)$sess['id'], ':seed' => $first['seeds'][0]]);
        $fourth = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], null, $tokA);
        $this->assertSame([$first['seeds'][0]], $fourth['wonSeeds']);
    }

    public function testPublicIssueCardBackfillsLegacyUnlinkedSeedAndBlocksLeftPlayerAfterStart(): void
    {
        $sess = $this->publishSession(['maxCardsPerPlayer' => 1]);
        $code = (string)$sess['code'];
        $sid = (int)$sess['id'];

        // Insert unlinked legacy seed for round 1
        TestHelper::pdo()->prepare(
            "INSERT INTO session_issued_seeds (session_id, seed, source, player_id, round_number) VALUES (:sid, 555666, 'mobile', NULL, 1)"
        )->execute([':sid' => $sid]);

        $tok = $this->makeToken('leg1');
        $res = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [555666], 'Legacy', $tok);
        $this->assertTrue($res['restored']);
        $this->assertSame([555666], $res['seeds']);

        $chk = TestHelper::pdo()->prepare('SELECT player_id FROM session_issued_seeds WHERE session_id = :sid AND seed = 555666');
        $chk->execute([':sid' => $sid]);
        $this->assertSame((int)$res['playerId'], (int)$chk->fetchColumn());

        // Start game, soft-leave player, then try to rejoin -> 409
        $this->setDrawnCount($code, 2);
        SessionRepo::publicLeave(TestHelper::pdo(), $code, $tok, 'leave');
        $r = TestHelper::captureHttp(fn () => SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [555666], 'Legacy', $tok));
        $this->assertSame(409, $r['status']);
        $this->assertTrue($r['payload']['started']);
    }

    public function testPublicIssueCardIgnoresSeedsFromPreviousRound(): void
    {
        $sess = $this->publishSession(['maxCardsPerPlayer' => 1]);
        $code = (string)$sess['code'];
        $tok = $this->makeToken('rnd1');

        $r1 = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Bob', $tok);
        $oldSeed = $r1['seeds'][0];

        SessionRepo::startNewRound(TestHelper::pdo(), (int)$this->owner['id'], $code, ['keepCards' => false]);
        $r2 = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [$oldSeed], 'Bob', $tok);
        $this->assertFalse($r2['restored']);
        $this->assertNotSame($oldSeed, $r2['seeds'][0]);
        $this->assertSame(2, $r2['roundNumber']);
    }

    public function testPublicIssueCardPaidGamePaths(): void
    {
        $sess = $this->publishPaidSession(250, 2);
        $code = (string)$sess['code'];
        $sid = (int)$sess['id'];
        $tok = $this->makeToken('pay1');

        // Paid game without seeds -> 402 paymentRequired
        $r = TestHelper::captureHttp(fn () => SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Buyer', $tok));
        $this->assertSame(402, $r['status']);
        $this->assertTrue($r['payload']['paymentRequired']);
        $this->assertSame(250, $r['payload']['cardPriceCents']);
        $this->assertSame(2, $r['payload']['maxCardsPerPlayer']);

        // Paid game started without seeds -> 409
        $this->setDrawnCount($code, 1);
        $r = TestHelper::captureHttp(fn () => SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Buyer', $tok));
        $this->assertSame(409, $r['status']);
        $this->assertTrue($r['payload']['started']);

        // Paid game with valid seed restores even after start
        TestHelper::pdo()->prepare(
            "INSERT INTO session_issued_seeds (session_id, seed, source, player_id, round_number) VALUES (:sid, 777888, 'mobile', NULL, 1)"
        )->execute([':sid' => $sid]);
        $restored = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [777888], 'Buyer', $tok);
        $this->assertTrue($restored['ok']);
        $this->assertTrue($restored['restored']);
        $this->assertSame([777888], $restored['seeds']);
    }

    public function testPublicIssueCardErrorPathsAndPlayerLimit(): void
    {
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicIssueCard(TestHelper::pdo(), 'A'));
        $this->assertSame(400, $r['status']);

        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicIssueCard(TestHelper::pdo(), 'ZZZ'));
        $this->assertSame(404, $r['status']);

        $sess = $this->publishSession();
        $code = (string)$sess['code'];

        // Electronic disabled
        $this->setShowQrLobby($code, false);
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicIssueCard(TestHelper::pdo(), $code));
        $this->assertSame(403, $r['status']);
        $this->assertTrue($r['payload']['electronicDisabled']);
        $this->setShowQrLobby($code, true);

        // Enforce base maxPlayersPerGame limit via site_settings
        TestHelper::pdo()->prepare(
            "INSERT INTO site_settings (setting_key, setting_value) VALUES ('maxPlayersPerGame', '1')
             ON DUPLICATE KEY UPDATE setting_value = '1'"
        )->execute();
        SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'First', $this->makeToken('lim1'));
        $r = TestHelper::captureHttp(fn () => SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Second', $this->makeToken('lim2')));
        $this->assertSame(403, $r['status']);
        $this->assertTrue($r['payload']['playerLimitReached']);
        $this->assertSame(1, $r['payload']['maxPlayers']);

        // Ended session -> 410
        TestHelper::pdo()->prepare("UPDATE game_sessions SET status = 'ended' WHERE code = :c")->execute([':c' => $code]);
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicIssueCard(TestHelper::pdo(), $code));
        $this->assertSame(410, $r['status']);
    }

    // =========================================================================
    // 3. publicLeave (leave / away / back) & hostJoin
    // =========================================================================

    public function testPublicLeaveAwayBackAndSeedCleanup(): void
    {
        // Graceful no-op on invalid code / empty token / missing session
        $this->assertTrue(SessionRepo::publicLeave(TestHelper::pdo(), 'X', 'tok')['ok']);
        $this->assertTrue(SessionRepo::publicLeave(TestHelper::pdo(), 'ZZZ', '')['ok']);
        $this->assertTrue(SessionRepo::publicLeave(TestHelper::pdo(), 'ZZZ', $this->makeToken('none'))['ok']);

        $sess = $this->publishSession(['maxCardsPerPlayer' => 2]);
        $code = (string)$sess['code'];
        $sid = (int)$sess['id'];
        $tok = $this->makeToken('lv1');
        $joined = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Dana', $tok);
        $pid = (int)$joined['playerId'];

        // Away sets away_since
        SessionRepo::publicLeave(TestHelper::pdo(), $code, $tok, 'away');
        $st = TestHelper::pdo()->prepare('SELECT away_since FROM session_players WHERE id = :id');
        $st->execute([':id' => $pid]);
        $this->assertNotNull($st->fetchColumn());

        // Back clears away_since
        SessionRepo::publicLeave(TestHelper::pdo(), $code, $tok, 'back');
        $st->execute([':id' => $pid]);
        $this->assertNull($st->fetchColumn());

        // Free unstarted leave deletes mobile seeds and sets left_at
        SessionRepo::publicLeave(TestHelper::pdo(), $code, $tok, 'leave');
        $lSt = TestHelper::pdo()->prepare('SELECT left_at FROM session_players WHERE id = :id');
        $lSt->execute([':id' => $pid]);
        $this->assertNotNull($lSt->fetchColumn());

        $cSt = TestHelper::pdo()->prepare('SELECT COUNT(*) FROM session_issued_seeds WHERE session_id = :sid AND player_id = :pid');
        $cSt->execute([':sid' => $sid, ':pid' => $pid]);
        $this->assertSame(0, (int)$cSt->fetchColumn());

        // Once started, leave preserves seeds and supersedes pending claims
        $tok2 = $this->makeToken('lv2');
        $j2 = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Eve', $tok2);
        $pid2 = (int)$j2['playerId'];
        $this->setDrawnCount($code, 4);
        $claim = SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok2, $j2['seeds'][0]);
        SessionRepo::publicLeave(TestHelper::pdo(), $code, $tok2, 'leave');

        $cSt->execute([':sid' => $sid, ':pid' => $pid2]);
        $this->assertSame(2, (int)$cSt->fetchColumn());

        $clSt = TestHelper::pdo()->prepare('SELECT status FROM session_bingo_claims WHERE id = :cid');
        $clSt->execute([':cid' => (int)$claim['claim']['id']]);
        $this->assertSame('superseded', $clSt->fetchColumn());
    }

    public function testPublicLeaveAwayIsIgnoredForPaidGames(): void
    {
        $sess = $this->publishPaidSession(200, 2);
        $code = (string)$sess['code'];
        $sid = (int)$sess['id'];
        $tok = $this->makeToken('pa1');

        TestHelper::pdo()->prepare(
            "INSERT INTO session_players (session_id, player_token, display_name, is_host, round_number) VALUES (:sid, :tok, 'PaidGuy', 0, 1)"
        )->execute([':sid' => $sid, ':tok' => $tok]);
        $pid = (int)TestHelper::pdo()->lastInsertId();

        SessionRepo::publicLeave(TestHelper::pdo(), $code, $tok, 'away');
        $st = TestHelper::pdo()->prepare('SELECT away_since FROM session_players WHERE id = :id');
        $st->execute([':id' => $pid]);
        $this->assertNull($st->fetchColumn());
    }

    public function testHostJoinPlayAlongPaths(): void
    {
        $r = TestHelper::captureHttp(fn () => SessionRepo::hostJoin(TestHelper::pdo(), $this->owner, 'X'));
        $this->assertSame(400, $r['status']);

        $r = TestHelper::captureHttp(fn () => SessionRepo::hostJoin(TestHelper::pdo(), $this->owner, 'ZZZ'));
        $this->assertSame(404, $r['status']);

        // Paid game rejects Play-Along
        $paid = $this->publishPaidSession(200, 1);
        $r = TestHelper::captureHttp(fn () => SessionRepo::hostJoin(TestHelper::pdo(), $this->seller, (string)$paid['code']));
        $this->assertSame(400, $r['status']);

        $sess = $this->publishSession(['maxCardsPerPlayer' => 2]);
        $code = (string)$sess['code'];

        // Electronic disabled -> 403
        $this->setShowQrLobby($code, false);
        $r = TestHelper::captureHttp(fn () => SessionRepo::hostJoin(TestHelper::pdo(), $this->owner, $code));
        $this->assertSame(403, $r['status']);
        $this->setShowQrLobby($code, true);

        // Started game blocks NEW host Play-Along join -> 409
        $this->setDrawnCount($code, 1);
        $r = TestHelper::captureHttp(fn () => SessionRepo::hostJoin(TestHelper::pdo(), $this->owner, $code, 'Caller'));
        $this->assertSame(409, $r['status']);
        $this->assertTrue($r['payload']['started']);

        // Reset to unstarted, join host with blank name -> defaults to 'Host'
        $this->setDrawnCount($code, 0);
        $hj = SessionRepo::hostJoin(TestHelper::pdo(), $this->owner, $code, '');
        $this->assertTrue($hj['ok']);
        $this->assertSame('Host', $hj['displayName']);
        $this->assertCount(2, $hj['seeds']);

        // Re-joining after start preserves existing seeds & token
        $this->setDrawnCount($code, 4);
        $hj2 = SessionRepo::hostJoin(TestHelper::pdo(), $this->owner, $code, 'MC Host');
        $this->assertSame($hj['playerToken'], $hj2['playerToken']);
        $this->assertSame($hj['seeds'], $hj2['seeds']);
        $this->assertSame('MC Host', $hj2['displayName']);

        // Poll surfaces hostWonSeeds after host card wins
        TestHelper::pdo()->prepare('UPDATE session_issued_seeds SET won_at = UTC_TIMESTAMP() WHERE session_id = :sid AND seed = :seed')
            ->execute([':sid' => (int)$sess['id'], ':seed' => $hj['seeds'][0]]);
        $poll = SessionRepo::pollForHost(TestHelper::pdo(), (int)$this->owner['id'], $code);
        $this->assertSame([$hj['seeds'][0]], $poll['hostWonSeeds']);
    }

    // =========================================================================
    // 4. publicClaimBingo & publicClaimStatus
    // =========================================================================

    public function testPublicClaimBingoValidationAndFifoOrdering(): void
    {
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicClaimBingo(TestHelper::pdo(), 'X', 'tok'));
        $this->assertSame(400, $r['status']);

        $r = TestHelper::captureHttp(fn () => SessionRepo::publicClaimBingo(TestHelper::pdo(), 'ZZZ', $this->makeToken('z')));
        $this->assertSame(404, $r['status']);

        $sess = $this->publishSession(['maxCardsPerPlayer' => 2, 'hasFreeSpace' => true]);
        $code = (string)$sess['code'];
        $tok1 = $this->makeToken('cl1');
        $tok2 = $this->makeToken('cl2');
        $tok3 = $this->makeToken('cl3');

        $p1 = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Alice', $tok1);
        $p2 = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Bob', $tok2);
        $p3 = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Carol', $tok3);

        // Before minDraws (4 for free space) -> 400
        $this->setDrawnCount($code, 3);
        $r = TestHelper::captureHttp(fn () => SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok1, $p1['seeds'][0]));
        $this->assertSame(400, $r['status']);

        // Unregistered player -> 404
        $this->setDrawnCount($code, 4);
        $r = TestHelper::captureHttp(fn () => SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $this->makeToken('ghost')));
        $this->assertSame(404, $r['status']);

        // FIFO queue ordering across 3 players
        $c1 = SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok1, $p1['seeds'][0]);
        $c2 = SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok2, $p2['seeds'][0]);
        $c3 = SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok3, $p3['seeds'][0]);

        $this->assertSame(1, $c1['claim']['queuePosition']);
        $this->assertSame(2, $c2['claim']['queuePosition']);
        $this->assertSame(3, $c3['claim']['queuePosition']);
        $this->assertSame(4, $c1['claim']['drawnCountAtClaim']);

        // Verify winning_seed persisted on claim row
        $ws = TestHelper::pdo()->prepare('SELECT winning_seed FROM session_bingo_claims WHERE id = :id');
        $ws->execute([':id' => (int)$c1['claim']['id']]);
        $this->assertSame($p1['seeds'][0], (int)$ws->fetchColumn());

        // Duplicate claim on same draw -> 409
        $r = TestHelper::captureHttp(fn () => SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok1, $p1['seeds'][1]));
        $this->assertSame(409, $r['status']);

        // Next draw allows another claim from same player
        $this->setDrawnCount($code, 5);
        $c1b = SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok1, $p1['seeds'][1]);
        $this->assertTrue($c1b['ok']);
        $this->assertSame(5, $c1b['claim']['drawnCountAtClaim']);

        // End round summary blocks further claims with 409 roundEnded=true
        SessionRepo::updateCallerState(TestHelper::pdo(), (int)$this->owner['id'], $code, [
            'action' => 'end_round_summary',
            'roundSummary' => ['winners' => []],
        ]);
        $r = TestHelper::captureHttp(fn () => SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok1, $p1['seeds'][0]));
        $this->assertSame(409, $r['status']);
        $this->assertTrue($r['payload']['roundEnded']);
    }

    public function testPublicClaimBingoRejectsAllCardsWon(): void
    {
        $sess = $this->publishSession(['maxCardsPerPlayer' => 2]);
        $code = (string)$sess['code'];
        $sid = (int)$sess['id'];
        $tok = $this->makeToken('win1');
        $p = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Winner', $tok);
        $this->setDrawnCount($code, 4);

        // Mark ALL of player's cards won
        TestHelper::pdo()->prepare('UPDATE session_issued_seeds SET won_at = UTC_TIMESTAMP() WHERE session_id = :sid AND player_id = :pid')
            ->execute([':sid' => $sid, ':pid' => (int)$p['playerId']]);

        $r = TestHelper::captureHttp(fn () => SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok, $p['seeds'][0]));
        $this->assertSame(409, $r['status']);
        $this->assertTrue($r['payload']['allCardsWon']);
    }

    public function testPublicClaimStatusErrorsAndPayload(): void
    {
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicClaimStatus(TestHelper::pdo(), 'X', 0));
        $this->assertSame(400, $r['status']);

        $sess = $this->publishSession(['maxCardsPerPlayer' => 1]);
        $code = (string)$sess['code'];
        $tok = $this->makeToken('st1');
        $p = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Sam', $tok);
        $this->setDrawnCount($code, 4);

        $r = TestHelper::captureHttp(fn () => SessionRepo::publicClaimStatus(TestHelper::pdo(), $code, 99999, $tok));
        $this->assertSame(404, $r['status']);

        $cl = SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok, $p['seeds'][0]);
        $cid = (int)$cl['claim']['id'];

        $r = TestHelper::captureHttp(fn () => SessionRepo::publicClaimStatus(TestHelper::pdo(), $code, $cid, $this->makeToken('other')));
        $this->assertSame(403, $r['status']);

        $st = SessionRepo::publicClaimStatus(TestHelper::pdo(), $code, $cid, $tok);
        $this->assertTrue($st['ok']);
        $this->assertFalse($st['disqualified']);
        $this->assertNull($st['disqualifiedSeed']);
        $this->assertSame([], $st['disqualifiedSeeds']);
        $this->assertSame([], $st['wonSeeds']);
        $this->assertSame('pending', $st['claim']['status']);
        $this->assertSame($p['seeds'][0], $st['claim']['winningSeed']);
    }

    // =========================================================================
    // 5. pollForHost & resolveClaim (verifying, bingo, no_bingo + disqualify)
    // =========================================================================

    public function testResolveClaimVerifyingPausesTimerAndPreventsDoubleClaim(): void
    {
        $sess = $this->publishSession(['maxCardsPerPlayer' => 1]);
        $code = (string)$sess['code'];
        $ownerId = (int)$this->owner['id'];

        $tok1 = $this->makeToken('v1');
        $tok2 = $this->makeToken('v2');
        $p1 = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Alice', $tok1);
        $p2 = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Bob', $tok2);

        $this->setDrawnCount($code, 4);
        // Enable active auto-draw timer
        SessionRepo::updateCallerState(TestHelper::pdo(), $ownerId, $code, [
            'timedDrawsEnabled' => true,
            'autoDrawSeconds' => 20,
        ]);

        $c1 = (int)SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok1, $p1['seeds'][0])['claim']['id'];
        $c2 = (int)SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok2, $p2['seeds'][0])['claim']['id'];

        // Trying to verify c2 out-of-order while c1 is earlier pending -> alreadyClaimed=true
        $outOfOrder = SessionRepo::resolveClaim(TestHelper::pdo(), $ownerId, $code, ['claimId' => $c2, 'result' => 'verifying']);
        $this->assertTrue($outOfOrder['alreadyClaimed']);

        // Verify c1 -> pauses timer and sets overlayState=verifying
        $res = SessionRepo::resolveClaim(TestHelper::pdo(), $ownerId, $code, ['claimId' => $c1, 'result' => 'verifying']);
        $this->assertTrue($res['ok']);
        $this->assertArrayNotHasKey('alreadyClaimed', $res);
        $cs = $res['sessionState']['callerState'];
        $this->assertSame($c1, $cs['verifyingClaimId']);
        $this->assertTrue($cs['wasRunningBeforeOverlay']);
        $this->assertTrue($cs['timerPaused']);
        $this->assertNotNull($cs['timerRemainingMs']);
        $this->assertSame('verifying', $cs['overlayState']['status']);

        // Double-verifying c1 -> alreadyClaimed=true
        $dup = SessionRepo::resolveClaim(TestHelper::pdo(), $ownerId, $code, ['claimId' => $c1, 'result' => 'verifying']);
        $this->assertTrue($dup['alreadyClaimed']);

        // Validation errors on resolveClaim
        $r = TestHelper::captureHttp(fn () => SessionRepo::resolveClaim(TestHelper::pdo(), $ownerId, 'X', ['claimId' => $c1, 'result' => 'bingo']));
        $this->assertSame(400, $r['status']);
        $r = TestHelper::captureHttp(fn () => SessionRepo::resolveClaim(TestHelper::pdo(), $ownerId, $code, ['claimId' => $c1, 'result' => 'bogus']));
        $this->assertSame(400, $r['status']);
        $r = TestHelper::captureHttp(fn () => SessionRepo::resolveClaim(TestHelper::pdo(), $ownerId, $code, ['claimId' => 99999, 'result' => 'bingo']));
        $this->assertSame(404, $r['status']);
        $r = TestHelper::captureHttp(fn () => SessionRepo::resolveClaim(TestHelper::pdo(), (int)$this->seller['id'], $code, ['claimId' => $c1, 'result' => 'bingo']));
        $this->assertSame(404, $r['status']);
    }

    public function testResolveClaimBingoMarksWonSeedsOverlayAndSupersedes(): void
    {
        $sess = $this->publishSession(['maxCardsPerPlayer' => 2]);
        $code = (string)$sess['code'];
        $sid = (int)$sess['id'];
        $ownerId = (int)$this->owner['id'];

        $tok1 = $this->makeToken('bg1');
        $tok2 = $this->makeToken('bg2');
        $p1 = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Alice', $tok1);
        $p2 = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Bob', $tok2);
        $this->setDrawnCount($code, 5);

        $c1 = (int)SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok1, $p1['seeds'][0])['claim']['id'];
        $c2 = (int)SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok2, $p2['seeds'][0])['claim']['id'];

        $res = SessionRepo::resolveClaim(TestHelper::pdo(), $ownerId, $code, [
            'claimId' => $c1,
            'result' => 'bingo',
            'winningCards' => [
                ['seed' => $p1['seeds'][0], 'linesText' => 'Row 1', 'cardNumber' => 1],
                ['seed' => $p1['seeds'][1], 'linesText' => 'Diagonal', 'cardNumber' => 2],
            ],
            'supersedeRemaining' => true,
        ]);

        $this->assertTrue($res['ok']);
        $this->assertSame('bingo', $res['claim']['status']);
        $this->assertSame($p1['seeds'][0], $res['claim']['winningSeed']);
        $this->assertSame('bingo', $res['sessionState']['callerState']['overlayState']['status']);
        $this->assertNull($res['sessionState']['callerState']['verifyingClaimId']);

        // Both winning seeds marked won_at in session_issued_seeds
        $st = TestHelper::pdo()->prepare('SELECT seed, won_at, winning_detail FROM session_issued_seeds WHERE session_id = :sid AND player_id = :pid ORDER BY id ASC');
        $st->execute([':sid' => $sid, ':pid' => (int)$p1['playerId']]);
        $rows = $st->fetchAll();
        $this->assertNotNull($rows[0]['won_at']);
        $this->assertSame('Row 1', $rows[0]['winning_detail']);
        $this->assertNotNull($rows[1]['won_at']);
        $this->assertSame('Diagonal', $rows[1]['winning_detail']);

        // c2 superseded
        $c2St = TestHelper::pdo()->prepare('SELECT status FROM session_bingo_claims WHERE id = :id');
        $c2St->execute([':id' => $c2]);
        $this->assertSame('superseded', $c2St->fetchColumn());

        // publicClaimStatus reflects wonSeeds & winningCards
        $status = SessionRepo::publicClaimStatus(TestHelper::pdo(), $code, $c1, $tok1);
        $this->assertSame('bingo', $status['claim']['status']);
        $this->assertEqualsCanonicalizing($p1['seeds'], $status['wonSeeds']);
        $this->assertCount(2, $status['claim']['winningCards']);

        // pollForHost expands roundWinners to one entry per winning card
        $poll = SessionRepo::pollForHost(TestHelper::pdo(), $ownerId, $code);
        $this->assertCount(2, $poll['roundWinners']);
        $this->assertSame(1, $poll['roundWinners'][0]['cardNumber']);
        $this->assertSame(2, $poll['roundWinners'][1]['cardNumber']);
        $this->assertSame([], $poll['pendingClaims']);
    }

    public function testResolveClaimNoBingoWithoutAndWithPerCardDisqualification(): void
    {
        $ownerId = (int)$this->owner['id'];

        // --- Case A: disqualifyOnFalseBingo = false ---
        $this->setDisplaySettings($ownerId, ['disqualifyOnFalseBingo' => false]);
        $sess = $this->publishSession(['maxCardsPerPlayer' => 2]);
        $code = (string)$sess['code'];
        $tok = $this->makeToken('nb1');
        $p = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Mia', $tok);
        $card1 = $p['seeds'][0];
        $card2 = $p['seeds'][1];

        $this->setDrawnCount($code, 4);
        $c1 = (int)SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok, $card1)['claim']['id'];

        $res = SessionRepo::resolveClaim(TestHelper::pdo(), $ownerId, $code, [
            'claimId' => $c1,
            'result' => 'no-bingo', // hyphen alias
        ]);
        $this->assertSame('no_bingo', $res['claim']['status']);
        $this->assertFalse($res['sessionState']['callerState']['overlayState']['disqualified']);
        $this->assertSame([], $res['sessionState']['callerState']['disqualifiedSeeds']);
        $this->assertNotNull($res['sessionState']['callerState']['overlayExpiresAtMs']);

        $st1 = SessionRepo::publicClaimStatus(TestHelper::pdo(), $code, $c1, $tok);
        $this->assertFalse($st1['disqualified']);
        $this->assertNull($st1['disqualifiedSeed']);
        $this->assertSame([], $st1['disqualifiedSeeds']);

        // --- Case B: disqualifyOnFalseBingo = true ---
        $this->setDisplaySettings($ownerId, ['disqualifyOnFalseBingo' => true]);
        $this->setDrawnCount($code, 5);
        $c2 = (int)SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok, $card1)['claim']['id'];

        $res2 = SessionRepo::resolveClaim(TestHelper::pdo(), $ownerId, $code, [
            'claimId' => $c2,
            'result' => 'no_bingo',
        ]);
        $this->assertTrue($res2['sessionState']['callerState']['overlayState']['disqualified']);
        $this->assertSame([$card1], $res2['sessionState']['callerState']['disqualifiedSeeds']);

        // publicClaimStatus reports disqualified=true for card1
        $st2 = SessionRepo::publicClaimStatus(TestHelper::pdo(), $code, $c2, $tok);
        $this->assertTrue($st2['disqualified']);
        $this->assertSame($card1, $st2['disqualifiedSeed']);
        $this->assertSame([$card1], $st2['disqualifiedSeeds']);

        // On next draw, claiming disqualified card1 is rejected (403)
        $this->setDrawnCount($code, 6);
        $r = TestHelper::captureHttp(fn () => SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok, $card1));
        $this->assertSame(403, $r['status']);
        $this->assertTrue($r['payload']['disqualified']);
        $this->assertSame($card1, $r['payload']['disqualifiedSeed']);

        // Player's OTHER card (card2) is STILL allowed to claim!
        $c3 = SessionRepo::publicClaimBingo(TestHelper::pdo(), $code, $tok, $card2);
        $this->assertTrue($c3['ok']);
        $st3 = SessionRepo::publicClaimStatus(TestHelper::pdo(), $code, (int)$c3['claim']['id'], $tok);
        $this->assertFalse($st3['disqualified']);
        $this->assertNull($st3['disqualifiedSeed']);
        $this->assertSame([$card1], $st3['disqualifiedSeeds']);
    }

    public function testPollForHostAwayFilteringAndLazyOverlayExpiry(): void
    {
        $ownerId = (int)$this->owner['id'];
        $sess = $this->publishSession(['maxCardsPerPlayer' => 1]);
        $code = (string)$sess['code'];
        $tokActive = $this->makeToken('pa1');
        $tokAway = $this->makeToken('pa2');

        $pActive = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Active', $tokActive);
        $pAway = SessionRepo::publicIssueCard(TestHelper::pdo(), $code, [], 'Away', $tokAway);

        // Set pAway's away_since to 120 seconds ago
        TestHelper::pdo()->prepare('UPDATE session_players SET away_since = UTC_TIMESTAMP() - INTERVAL 120 SECOND WHERE id = :id')
            ->execute([':id' => (int)$pAway['playerId']]);

        // Between rounds on free game: away player hidden
        $poll1 = SessionRepo::pollForHost(TestHelper::pdo(), $ownerId, $code);
        $names1 = array_column($poll1['players'], 'displayName');
        $this->assertContains('Active', $names1);
        $this->assertNotContains('Away', $names1);

        // During active round: away player stays visible
        $this->setDrawnCount($code, 4);
        $poll2 = SessionRepo::pollForHost(TestHelper::pdo(), $ownerId, $code);
        $names2 = array_column($poll2['players'], 'displayName');
        $this->assertContains('Active', $names2);
        $this->assertContains('Away', $names2);

        // Expired overlay lazily cleared during pollForHost
        $expiredCs = SessionRepo::defaultCallerState(15, true);
        $expiredCs['timedDrawsEnabled'] = true;
        $expiredCs['timerActive'] = true;
        $expiredCs['timerPaused'] = true;
        $expiredCs['timerRemainingMs'] = 10000;
        $expiredCs['wasRunningBeforeOverlay'] = true;
        $expiredCs['overlayId'] = 'expired-ov';
        $expiredCs['overlayState'] = ['status' => 'no-bingo', 'type' => 'no-bingo'];
        $expiredCs['overlayExpiresAtMs'] = SessionRepo::nowMs() - 5000;
        TestHelper::pdo()->prepare('UPDATE game_sessions SET caller_state_json = :cs WHERE code = :c')
            ->execute([':cs' => json_encode($expiredCs), ':c' => $code]);

        $poll3 = SessionRepo::pollForHost(TestHelper::pdo(), $ownerId, $code);
        $this->assertNull($poll3['callerState']['overlayState']);
        $this->assertFalse($poll3['callerState']['timerPaused']);
        $this->assertNotNull($poll3['callerState']['timerNextAtMs']);

        // Poll errors
        $r = TestHelper::captureHttp(fn () => SessionRepo::pollForHost(TestHelper::pdo(), $ownerId, 'X'));
        $this->assertSame(400, $r['status']);
        $r = TestHelper::captureHttp(fn () => SessionRepo::pollForHost(TestHelper::pdo(), $ownerId, 'ZZZ'));
        $this->assertSame(404, $r['status']);
        $this->assertNotEmpty($pActive['seeds']);
    }

    // =========================================================================
    // 6. Paid Card Helpers: publicCreateCheckout, fulfillStripeOrder, publicOrderStatus
    // =========================================================================

    public function testPublicCreateCheckoutValidationPaths(): void
    {
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicCreateCheckout(TestHelper::pdo(), ['code' => 'X']));
        $this->assertSame(400, $r['status']);

        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicCreateCheckout(TestHelper::pdo(), ['code' => 'ZZZ']));
        $this->assertSame(404, $r['status']);

        // Free game -> 400
        $free = $this->publishSession();
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicCreateCheckout(TestHelper::pdo(), ['code' => (string)$free['code']]));
        $this->assertSame(400, $r['status']);

        // Paid game
        $paid = $this->publishPaidSession(250, 2);
        $code = (string)$paid['code'];
        $sid = (int)$paid['id'];

        // Electronic disabled -> 403
        $this->setShowQrLobby($code, false);
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicCreateCheckout(TestHelper::pdo(), ['code' => $code]));
        $this->assertSame(403, $r['status']);
        $this->setShowQrLobby($code, true);

        // Quantity exceeds maxCardsPerPlayer -> 400
        $tok = $this->makeToken('chk1');
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicCreateCheckout(TestHelper::pdo(), [
            'code' => $code,
            'playerToken' => $tok,
            'displayName' => 'Buyer',
            'quantity' => 3,
        ]));
        $this->assertSame(400, $r['status']);

        // Already owns 1 card, requesting 2 more -> 400
        TestHelper::pdo()->prepare("INSERT INTO session_players (session_id, player_token, display_name, is_host, round_number) VALUES (:sid, :tok, 'Buyer', 0, 1)")
            ->execute([':sid' => $sid, ':tok' => $tok]);
        $pid = (int)TestHelper::pdo()->lastInsertId();
        TestHelper::pdo()->prepare("INSERT INTO session_issued_seeds (session_id, seed, source, player_id, round_number) VALUES (:sid, 123456, 'mobile', :pid, 1)")
            ->execute([':sid' => $sid, ':pid' => $pid]);
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicCreateCheckout(TestHelper::pdo(), [
            'code' => $code,
            'playerToken' => $tok,
            'quantity' => 2,
        ]));
        $this->assertSame(400, $r['status']);

        // Stripe not configured -> 503
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicCreateCheckout(TestHelper::pdo(), [
            'code' => $code,
            'playerToken' => $tok,
            'quantity' => 1,
        ]));
        $this->assertSame(503, $r['status']);
        $this->assertTrue($r['payload']['stripeNotConfigured']);

        // Started paid game -> 409
        $this->setDrawnCount($code, 1);
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicCreateCheckout(TestHelper::pdo(), [
            'code' => $code,
            'playerToken' => $tok,
            'quantity' => 1,
        ]));
        $this->assertSame(409, $r['status']);
        $this->assertTrue($r['payload']['started']);
    }

    public function testFulfillStripeOrderAndPublicOrderStatus(): void
    {
        $paid = $this->publishPaidSession(300, 3);
        $code = (string)$paid['code'];
        $sid = (int)$paid['id'];
        $tok = $this->makeToken('ord1');

        // Edge cases
        $this->assertFalse(SessionRepo::fulfillStripeOrder(TestHelper::pdo(), '')['ok']);
        $ign = SessionRepo::fulfillStripeOrder(TestHelper::pdo(), 'cs_test_missing');
        $this->assertTrue($ign['ok']);
        $this->assertTrue($ign['ignored']);

        // Insert pending order
        TestHelper::pdo()->prepare(
            "INSERT INTO stripe_card_orders
                (game_session_id, round_number, player_token, display_name, card_count, unit_price_cents, total_cents, stripe_session_id, status)
             VALUES (:sid, 1, :tok, 'PaidPlayer', 2, 300, 600, 'cs_test_123', 'pending')"
        )->execute([':sid' => $sid, ':tok' => $tok]);
        $orderId = (int)TestHelper::pdo()->lastInsertId();

        // Status validation errors
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicOrderStatus(TestHelper::pdo(), 'X', 0, ''));
        $this->assertSame(400, $r['status']);
        $r = TestHelper::captureHttp(static fn () => SessionRepo::publicOrderStatus(TestHelper::pdo(), $code, 99999, $tok));
        $this->assertSame(404, $r['status']);
        $r = TestHelper::captureHttp(fn () => SessionRepo::publicOrderStatus(TestHelper::pdo(), $code, $orderId, $this->makeToken('wrong')));
        $this->assertSame(403, $r['status']);

        // Before fulfillment: pending, no seeds
        $before = SessionRepo::publicOrderStatus(TestHelper::pdo(), $code, $orderId, $tok);
        $this->assertSame('pending', $before['status']);
        $this->assertSame([], $before['seeds']);

        // Fulfill order -> creates player & issues 2 unique seeds
        $ful = SessionRepo::fulfillStripeOrder(TestHelper::pdo(), 'cs_test_123');
        $this->assertTrue($ful['ok']);
        $this->assertSame($orderId, $ful['orderId']);
        $this->assertCount(2, $ful['seeds']);
        $this->assertCount(2, array_unique($ful['seeds']));

        // Idempotent duplicate webhook call
        $dup = SessionRepo::fulfillStripeOrder(TestHelper::pdo(), 'cs_test_123');
        $this->assertTrue($dup['ok']);
        $this->assertTrue($dup['duplicate']);

        // After fulfillment: paid, returns issued seeds
        $after = SessionRepo::publicOrderStatus(TestHelper::pdo(), $code, $orderId, $tok);
        $this->assertSame('paid', $after['status']);
        $this->assertSame($ful['seeds'], $after['seeds']);

        // Second order for same existing player adds 1 more card (hits update branch in fulfillStripeOrder)
        TestHelper::pdo()->prepare(
            "INSERT INTO stripe_card_orders
                (game_session_id, round_number, player_token, display_name, card_count, unit_price_cents, total_cents, stripe_session_id, status)
             VALUES (:sid, 1, :tok, 'PaidPlayer2', 1, 300, 300, 'cs_test_456', 'pending')"
        )->execute([':sid' => $sid, ':tok' => $tok]);
        $ful2 = SessionRepo::fulfillStripeOrder(TestHelper::pdo(), 'cs_test_456');
        $this->assertTrue($ful2['ok']);
        $this->assertCount(1, $ful2['seeds']);
        $this->assertNotContains($ful2['seeds'][0], $ful['seeds']);
    }

    public function testPlatformFeeCalculations(): void
    {
        $this->assertSame(0, SessionRepo::platformFeePerCardCents(0, 'user'));
        $this->assertSame(0, SessionRepo::platformFeePerCardCents(499, 'user'));
        $this->assertSame(50, SessionRepo::platformFeePerCardCents(500, 'user'));
        $this->assertSame(0, SessionRepo::platformFeePerCardCents(1000, 'owner'));
        $this->assertSame(150, SessionRepo::calculateApplicationFeeCents(500, 3, 'user'));
        $this->assertSame(0, SessionRepo::calculateApplicationFeeCents(500, -2, 'user'));
    }
}
