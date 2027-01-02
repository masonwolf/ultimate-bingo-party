<?php
declare(strict_types=1);

namespace BingoStudio\Tests;

use BingoStudio\Auth;
use BingoStudio\CatalogRepo;
use BingoStudio\CuratedMedia;
use BingoStudio\LibraryRepo;
use BingoStudio\LibraryValidation;
use BingoStudio\SessionRepo;
use PHPUnit\Framework\TestCase;
use ZipArchive;

final class LibraryAndCatalogTest extends TestCase
{
    protected function setUp(): void
    {
        TestHelper::resetDatabase();
    }

    /**
     * Helper to build valid catalog pack items.
     *
     * @return array<int, array<string, mixed>>
     */
    private function makeItems(int $count = 24, string $prefix = 'Item', ?string $imageRef = ''): array
    {
        $items = [];
        for ($i = 1; $i <= $count; $i++) {
            $items[] = [
                'number' => $i,
                'label' => $prefix . ' ' . $i,
                'column' => null,
                'imageRef' => $imageRef ?? '',
            ];
        }
        return $items;
    }

    /**
     * Helper to mark classic_pack_seeded=1 so CatalogRepo::listPacks() doesn't
     * unexpectedly auto-seed 75-ball bingo in tests that assert exact pack counts.
     */
    private function suppressClassicAutoSeed(): void
    {
        $pdo = TestHelper::pdo();
        $pdo->exec(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('classic_pack_seeded', '1', 0)
             ON DUPLICATE KEY UPDATE setting_value = '1'"
        );
    }

    // =========================================================================
    // LibraryValidation
    // =========================================================================

    public function testSlugify(): void
    {
        $this->assertSame('hello-world-2026', LibraryValidation::slugify('  Hello, World!! 2026  '));
        $this->assertSame('library', LibraryValidation::slugify('!!!---   '));
        $this->assertSame('custom-fb', LibraryValidation::slugify('', 'custom-fb'));
        $long = str_repeat('a', 120);
        $this->assertSame(80, strlen(LibraryValidation::slugify($long)));
    }

    public function testNormalizeColumns(): void
    {
        $defaults = LibraryValidation::normalizeColumns(null);
        $this->assertSame(['', '', '', '', ''], $defaults['labels']);
        $this->assertSame(['', '', '', '', ''], $defaults['fullNames']);
        $this->assertSame(LibraryValidation::DEFAULT_COL_COLORS, $defaults['colors']);

        $custom = LibraryValidation::normalizeColumns([
            'labels' => ['  B1  ', str_repeat('X', 30), 'N', 'G', 'O'],
            'fullNames' => ['  First  ', str_repeat('F', 40), '', '', ''],
            'colors' => ['#ABCDEF', 'not-a-hex', '#123', '#00ff99', 'red'],
        ]);
        $this->assertSame('B1', $custom['labels'][0]);
        $this->assertSame(20, mb_strlen($custom['labels'][1]));
        $this->assertSame('First', $custom['fullNames'][0]);
        $this->assertSame(32, mb_strlen($custom['fullNames'][1]));
        $this->assertSame('#abcdef', $custom['colors'][0]);
        $this->assertSame(LibraryValidation::DEFAULT_COL_COLORS[1], $custom['colors'][1]);
        $this->assertSame(LibraryValidation::DEFAULT_COL_COLORS[2], $custom['colors'][2]);
        $this->assertSame('#00ff99', $custom['colors'][3]);
        $this->assertSame(LibraryValidation::DEFAULT_COL_COLORS[4], $custom['colors'][4]);
    }

    public function testNormalizeCallReveal(): void
    {
        $this->assertSame(LibraryValidation::DEFAULT_CALL_REVEAL, LibraryValidation::normalizeCallReveal(null));

        $classicFallback = LibraryValidation::normalizeCallReveal(null, LibraryValidation::CLASSIC_CALL_REVEAL);
        $this->assertSame(LibraryValidation::CLASSIC_CALL_REVEAL, $classicFallback);

        $merged = LibraryValidation::normalizeCallReveal(
            ['showLabel' => 1, 'waitToShowColumn' => 'yes', 'includeCurrentInHistory' => 0],
            LibraryValidation::CLASSIC_CALL_REVEAL
        );
        $this->assertTrue($merged['showColumn']);
        $this->assertTrue($merged['waitToShowColumn']);
        $this->assertTrue($merged['showLabel']);
        $this->assertFalse($merged['waitToShowLabel']);
        $this->assertTrue($merged['showNumber']);
        $this->assertFalse($merged['includeCurrentInHistory']);
    }

    public function testSanitizeImageRef(): void
    {
        $this->assertNull(LibraryValidation::sanitizeImageRef(null));
        $this->assertNull(LibraryValidation::sanitizeImageRef('   '));
        $this->assertSame(
            'https://cdn.example.com/img/ball1.png',
            LibraryValidation::sanitizeImageRef('  https://cdn.example.com/img/ball1.png  ')
        );

        // Curated relative paths
        $curated = 'assets/curated/classic-75-ball-bingo/B1.png';
        $this->assertSame($curated, LibraryValidation::sanitizeImageRef($curated, true));

        $resCuratedBlocked = TestHelper::captureHttp(static fn () => LibraryValidation::sanitizeImageRef($curated, false));
        $this->assertSame(400, $resCuratedBlocked['status']);

        // Blocked schemes & traversal & malformed & too long
        foreach ([
            'http://example.com/a.png',
            'data:image/png;base64,abc',
            'javascript:alert(1)',
            'assets/curated/pack/../evil.png',
            'https://not valid url/img.png',
            'https://example.com/' . str_repeat('a', 510) . '.png',
        ] as $bad) {
            $res = TestHelper::captureHttp(static fn () => LibraryValidation::sanitizeImageRef($bad, true));
            $this->assertSame(400, $res['status'], 'Expected 400 for imageRef: ' . $bad);
        }
    }

    public function testNormalizeItems(): void
    {
        $items = LibraryValidation::normalizeItems([
            'not-an-array',
            ['number' => 1, 'label' => '   '],
            ['label' => '  Auto Num  ', 'column' => 2, 'imageUrl' => 'https://example.com/a.png'],
            ['number' => 10, 'label' => str_repeat('L', 250), 'column' => 9, 'imageRef' => ''],
            ['number' => 11, 'label' => 'Curated', 'column' => 0, 'imageRef' => 'assets/curated/demo/item.webp'],
            ['number' => 12, 'label' => 'Pinned 5', 'column' => '5'],
        ], true);

        $this->assertCount(4, $items);
        $this->assertSame(1, $items[0]['number']);
        $this->assertSame('Auto Num', $items[0]['label']);
        $this->assertSame(2, $items[0]['column']);
        $this->assertSame('https://example.com/a.png', $items[0]['imageRef']);

        $this->assertSame(10, $items[1]['number']);
        $this->assertSame(200, mb_strlen($items[1]['label']));
        $this->assertNull($items[1]['column']);
        $this->assertNull($items[1]['imageRef']);

        $this->assertNull($items[2]['column']);
        $this->assertSame('assets/curated/demo/item.webp', $items[2]['imageRef']);

        $this->assertSame(5, $items[3]['column']);

        // > 500 items rejected
        $tooMany = [];
        for ($i = 1; $i <= 501; $i++) {
            $tooMany[] = ['number' => $i, 'label' => 'Item ' . $i];
        }
        $res = TestHelper::captureHttp(static fn () => LibraryValidation::normalizeItems($tooMany));
        $this->assertSame(400, $res['status']);
    }

    public function testComputeFingerprintDeterminism(): void
    {
        $a = [
            ['number' => 2, 'label' => 'Beta', 'column' => 1, 'imageRef' => null],
            ['number' => 1, 'label' => 'Alpha', 'column' => null, 'imageRef' => null],
            ['number' => 1, 'label' => 'aardvark', 'column' => 2, 'imageRef' => 'https://example.com/x.png'],
        ];
        $b = [
            ['number' => 1, 'label' => 'alpha', 'column' => null, 'imageRef' => 'https://other.example/y.png'],
            ['number' => 1, 'label' => 'Aardvark', 'column' => 2, 'imageRef' => null],
            ['number' => 2, 'label' => 'BETA', 'column' => 1, 'imageRef' => null],
        ];
        $fpA = LibraryValidation::computeFingerprint($a, true);
        $fpB = LibraryValidation::computeFingerprint($b, true);
        $this->assertSame($fpA, $fpB);
        $this->assertMatchesRegularExpression('/^[A-F0-9]{12}$/', $fpA);

        $this->assertNotSame($fpA, LibraryValidation::computeFingerprint($a, false));

        $c = $a;
        $c[0]['label'] = 'Gamma';
        $this->assertNotSame($fpA, LibraryValidation::computeFingerprint($c, true));

        $d = $a;
        $d[0]['column'] = 3;
        $this->assertNotSame($fpA, LibraryValidation::computeFingerprint($d, true));
    }

    public function testCanonicalKeySortAndPartition(): void
    {
        $this->assertSame('7|café latte', LibraryValidation::canonicalItemKey(7, '  Café Latte  '));

        $sorted = LibraryValidation::sortLibraryItems([
            ['number' => 3, 'label' => 'b'],
            ['number' => 1, 'label' => 'zebra'],
            ['number' => 1, 'label' => 'Alpha'],
            ['number' => 1, 'label' => 'alpha'],
        ]);
        $this->assertSame(1, $sorted[0]['number']);
        $this->assertSame('Alpha', $sorted[0]['label']);
        $this->assertSame('alpha', $sorted[1]['label']);
        $this->assertSame('zebra', $sorted[2]['label']);
        $this->assertSame(3, $sorted[3]['number']);

        // 24 unpinned -> [5, 5, 4, 5, 5]
        $part24 = LibraryValidation::partitionLibraryIntoColumns($this->makeItems(24));
        $this->assertSame([5, 5, 4, 5, 5], array_column($part24['columnRanges'], 'count'));
        $this->assertSame(1, $part24['columnByKey']['1|item 1']);
        $this->assertSame(1, $part24['columnByNumber'][1]);
        $this->assertSame(5, $part24['columnByNumber'][24]);

        // 26 unpinned -> [6, 5, 5, 5, 5]
        $part26 = LibraryValidation::partitionLibraryIntoColumns($this->makeItems(26));
        $this->assertSame([6, 5, 5, 5, 5], array_column($part26['columnRanges'], 'count'));

        // Pinned + auto water-fill
        $mixed = [
            ['number' => 1, 'label' => 'P1a', 'column' => 1],
            ['number' => 2, 'label' => 'P1b', 'column' => 1],
            ['number' => 3, 'label' => 'AutoA', 'column' => null],
            ['number' => 4, 'label' => 'AutoB', 'column' => ''],
            ['number' => 5, 'label' => 'AutoC', 'column' => null],
        ];
        $partMixed = LibraryValidation::partitionLibraryIntoColumns($mixed);
        $this->assertSame(2, $partMixed['columnRanges'][0]['pinnedCount']);
        $this->assertSame(0, $partMixed['columnRanges'][0]['autoCount']);
        $this->assertSame(1, $partMixed['columnRanges'][1]['autoCount']);
        $this->assertSame(1, $partMixed['columnRanges'][2]['autoCount']);
        $this->assertSame(1, $partMixed['columnRanges'][3]['autoCount']);
        $this->assertSame(0, $partMixed['columnRanges'][4]['autoCount']);

        // All pinned (no auto)
        $allPinned = [
            ['number' => 1, 'label' => 'Only1', 'column' => 3],
        ];
        $partPinned = LibraryValidation::partitionLibraryIntoColumns($allPinned);
        $this->assertSame(1, $partPinned['columnRanges'][2]['count']);
        $this->assertNull($partPinned['columnRanges'][0]['min']);
        $this->assertSame(1, $partPinned['columnRanges'][2]['max']);
    }

    public function testSanitizeTemplate(): void
    {
        $this->assertSame([], LibraryValidation::sanitizeTemplate(null));
        $clean = LibraryValidation::sanitizeTemplate([
            'headerTitle' => 'MY BINGO',
            'themeId' => 'ocean',
            'templateImages' => ['a' => 'data:...'],
            'templateImageDataUrl' => 'data:image/png;base64,xxx',
            'backgroundImageDataUrl' => 'data:image/jpeg;base64,yyy',
        ]);
        $this->assertSame(['headerTitle' => 'MY BINGO', 'themeId' => 'ocean'], $clean);
    }

    // =========================================================================
    // LibraryRepo
    // =========================================================================

    public function testLibrarySaveCreateUpdateSlugUniquenessAndImageModes(): void
    {
        $pdo = TestHelper::pdo();
        $user = TestHelper::createUser('lib1@example.com', 'libuser1');
        $uid = (int)$user['id'];

        $this->assertSame([], LibraryRepo::listForUser($pdo, $uid));

        // Empty name -> 400
        $resEmpty = TestHelper::captureHttp(static fn () => LibraryRepo::saveForUser($pdo, $user, ['name' => '   ']));
        $this->assertSame(400, $resEmpty['status']);

        // Create text_only
        $p1 = TestHelper::sampleLibraryPayload('Friday Night', 25);
        $lib1 = LibraryRepo::saveForUser($pdo, $user, $p1);
        $this->assertSame('friday-night', $lib1['slug']);
        $this->assertSame('text_only', $lib1['imageMode']);
        $this->assertSame(25, $lib1['itemCount']);
        $this->assertSame('FRIDAY NIGHT', $lib1['template']['headerTitle']);
        $this->assertSame(LibraryValidation::DEFAULT_CALL_REVEAL, $lib1['callReveal']);

        // Duplicate name gets unique slug
        $p2 = TestHelper::sampleLibraryPayload('Friday Night', 25);
        $p2['items'][0]['imageRef'] = 'https://cdn.example.com/1.png';
        $p2['callReveal'] = ['showNumber' => true, 'showLabel' => false];
        $lib2 = LibraryRepo::saveForUser($pdo, $user, $p2);
        $this->assertSame('friday-night-2', $lib2['slug']);
        $this->assertSame('external_url', $lib2['imageMode']);
        $this->assertTrue($lib2['callReveal']['showNumber']);
        $this->assertFalse($lib2['callReveal']['showLabel']);

        // Admin can save curated relative images
        $admin = TestHelper::createUser('adminlib@example.com', 'adminlib', 'owner');
        $pCurated = TestHelper::sampleLibraryPayload('Curated Admin Lib', 24);
        $pCurated['items'][0]['imageRef'] = 'assets/curated/classic-75-ball-bingo/B1.png';
        $libCurated = LibraryRepo::saveForUser($pdo, $admin, $pCurated);
        $this->assertSame('curated', $libCurated['imageMode']);

        // Register paper seeds, update with SAME fingerprint keeps seeds
        $reg = LibraryRepo::registerPaperSeeds($pdo, $uid, (int)$lib1['id'], [101, 102], 'Batch A', true);
        $this->assertSame(2, $reg['added']);

        $sameUpdate = $p1;
        $sameUpdate['id'] = $lib1['id'];
        $sameUpdate['name'] = 'Friday Night Renamed';
        $updatedSame = LibraryRepo::saveForUser($pdo, $user, $sameUpdate);
        $this->assertSame('friday-night-renamed', $updatedSame['slug']);
        $this->assertSame(2, $updatedSame['paperSeedCount']);

        // Update with explicit clearPaperSeeds clears seeds even when fingerprint unchanged
        $sameUpdate['clearPaperSeeds'] = true;
        $updatedCleared = LibraryRepo::saveForUser($pdo, $user, $sameUpdate);
        $this->assertSame(0, $updatedCleared['paperSeedCount']);

        // Re-register seeds, then change fingerprint (hasFreeSpace toggle) -> clears seeds
        LibraryRepo::registerPaperSeeds($pdo, $uid, (int)$lib1['id'], [201, 202, 203], 'Batch B', true);
        $fpChange = $sameUpdate;
        $fpChange['clearPaperSeeds'] = false;
        $fpChange['hasFreeSpace'] = false;
        $updatedFp = LibraryRepo::saveForUser($pdo, $user, $fpChange);
        $this->assertSame(0, $updatedFp['paperSeedCount']);

        // Non-existent / other user update -> 404
        $other = TestHelper::createUser('otherlib@example.com', 'otherlib');
        $resMissing = TestHelper::captureHttp(static fn () => LibraryRepo::saveForUser($pdo, $other, $sameUpdate));
        $this->assertSame(404, $resMissing['status']);
    }

    public function testLibrarySaveRefreshesActiveSessionSnapshot(): void
    {
        $pdo = TestHelper::pdo();
        $user = TestHelper::createUser('snap@example.com', 'snapuser');
        $lib = LibraryRepo::saveForUser($pdo, $user, TestHelper::sampleLibraryPayload('Live Lib', 25));

        $session = SessionRepo::publish($pdo, $user, ['libraryId' => (int)$lib['id'], 'title' => 'Initial Game']);
        $code = (string)$session['code'];

        // Save updated library name/columns and verify snapshot refreshes without error
        $payload = TestHelper::sampleLibraryPayload('Updated Live Lib', 25);
        $payload['id'] = $lib['id'];
        $payload['columns']['labels'] = ['A', 'B', 'C', 'D', 'E'];
        $saved = LibraryRepo::saveForUser($pdo, $user, $payload);
        $this->assertSame('Updated Live Lib', $saved['name']);

        $activeSessions = SessionRepo::listForHost($pdo, (int)$user['id']);
        $this->assertNotEmpty($activeSessions);
        $this->assertSame($code, $activeSessions[0]['code']);
    }

    public function testLibraryQuotaAndDeleteAndDuplicate(): void
    {
        $pdo = TestHelper::pdo();
        $pdo->exec(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('maxLibrariesPerUser', '2', 0)
             ON DUPLICATE KEY UPDATE setting_value = '2'"
        );

        $user = TestHelper::createUser('quota@example.com', 'quotauser');
        $uid = (int)$user['id'];

        $lib1 = LibraryRepo::saveForUser($pdo, $user, TestHelper::sampleLibraryPayload('One', 24));
        LibraryRepo::registerPaperSeeds($pdo, $uid, (int)$lib1['id'], [10, 20], 'Printed Set', true);

        $usage = LibraryRepo::getQuotaUsage($pdo, $user);
        $this->assertSame(1, $usage['librariesUsed']);
        $this->assertSame(2, $usage['librariesMax']);
        $this->assertSame(2, $usage['activePaperSeeds']);

        // Duplicate succeeds (hits quota 2/2), copies items, zero paper seeds
        $dup = LibraryRepo::duplicateForUser($pdo, $user, (int)$lib1['id']);
        $this->assertSame('One (Copy)', $dup['name']);
        $this->assertSame(24, $dup['itemCount']);
        $this->assertSame(0, $dup['paperSeedCount']);

        // Third create blocked by assertQuota -> 403
        $resQuota = TestHelper::captureHttp(static fn () => LibraryRepo::assertQuota($pdo, $user));
        $this->assertSame(403, $resQuota['status']);

        // Delete works, deleting again -> 404
        LibraryRepo::deleteForUser($pdo, $uid, (int)$dup['id']);
        $resDel404 = TestHelper::captureHttp(static fn () => LibraryRepo::deleteForUser($pdo, $uid, (int)$dup['id']));
        $this->assertSame(404, $resDel404['status']);

        // Duplicate non-existent -> 404
        $resDup404 = TestHelper::captureHttp(static fn () => LibraryRepo::duplicateForUser($pdo, $user, 999999));
        $this->assertSame(404, $resDup404['status']);
    }

    public function testLibraryPaperSeedBundlesLifecycleAndListMeta(): void
    {
        $pdo = TestHelper::pdo();
        $user = TestHelper::createUser('seeds@example.com', 'seeduser');
        $uid = (int)$user['id'];
        $lib = LibraryRepo::saveForUser($pdo, $user, TestHelper::sampleLibraryPayload('Seed Lib', 24));
        $lid = (int)$lib['id'];

        // Register labeled + unlabeled, ignoring invalid <=0 seeds
        $r1 = LibraryRepo::registerPaperSeeds($pdo, $uid, $lid, [0, -5, 11, 12, 12], 'Spring Gala', true, 4);
        $this->assertSame(2, $r1['added']);
        $this->assertSame(2, $r1['total']);
        $this->assertSame(4, $r1['paperSeedsMax']);

        // Overlap with existing seed does not count against limit
        $rOverlap = LibraryRepo::registerPaperSeeds($pdo, $uid, $lid, [12, 13], 'Spring Gala', true, 4);
        $this->assertSame(1, $rOverlap['added']);
        $this->assertSame(3, $rOverlap['total']);

        // Exceeding maxActiveSeeds -> 403
        $resLimit = TestHelper::captureHttp(
            static fn () => LibraryRepo::registerPaperSeeds($pdo, $uid, $lid, [14, 15], 'Too Many', true, 4)
        );
        $this->assertSame(403, $resLimit['status']);

        // Unlabeled batch (1 seed -> total 4/4)
        $rUnlbl = LibraryRepo::registerPaperSeeds($pdo, $uid, $lid, [99], '   ', false, 4);
        $this->assertSame(1, $rUnlbl['added']);

        // listForUser exposes paperSeedMeta with batchLabel and paperBundles
        $listed = LibraryRepo::listForUser($pdo, $uid);
        $this->assertCount(1, $listed);
        $meta = (array)$listed[0]['paperSeedMeta'];
        $this->assertSame('Spring Gala', $meta['11']['batchLabel']);
        $this->assertTrue($meta['11']['hasFreeSpace']);
        $this->assertSame('', $meta['99']['batchLabel']);
        $this->assertFalse($meta['99']['hasFreeSpace']);
        $this->assertCount(2, $listed[0]['paperBundles']);

        // listPaperSeedBundles
        $bundles = LibraryRepo::listPaperSeedBundles($pdo, $uid, $lid);
        $this->assertCount(2, $bundles);

        // getPaperSeedBundleSeeds (labeled & unlabeled & 404)
        $bSpring = LibraryRepo::getPaperSeedBundleSeeds($pdo, $uid, $lid, 'Spring Gala');
        $this->assertSame([11, 12, 13], $bSpring['seeds']);
        $this->assertTrue($bSpring['hasFreeSpace']);
        $this->assertFalse($bSpring['isExpired']);

        $bUnlbl = LibraryRepo::getPaperSeedBundleSeeds($pdo, $uid, $lid, '(Unlabeled Batch)');
        $this->assertSame([99], $bUnlbl['seeds']);
        $this->assertFalse($bUnlbl['hasFreeSpace']);

        $resB404 = TestHelper::captureHttp(
            static fn () => LibraryRepo::getPaperSeedBundleSeeds($pdo, $uid, $lid, 'No Such Batch')
        );
        $this->assertSame(404, $resB404['status']);

        // renamePaperSeedBundle (labeled, unlabeled, empty -> 400)
        $resRenameEmpty = TestHelper::captureHttp(
            static fn () => LibraryRepo::renamePaperSeedBundle($pdo, $uid, $lid, 'Spring Gala', '   ')
        );
        $this->assertSame(400, $resRenameEmpty['status']);

        $this->assertSame(3, LibraryRepo::renamePaperSeedBundle($pdo, $uid, $lid, 'Spring Gala', 'Summer Gala'));
        $this->assertSame(1, LibraryRepo::renamePaperSeedBundle($pdo, $uid, $lid, '', 'Walk-In Sheet'));

        // setPaperSeedBundleExpired(false) -> 400
        $resNoRestore = TestHelper::captureHttp(
            static fn () => LibraryRepo::setPaperSeedBundleExpired($pdo, $uid, $lid, 'Summer Gala', false)
        );
        $this->assertSame(400, $resNoRestore['status']);

        // setPaperSeedBundleExpired(true) permanently deletes rows
        $expRes = LibraryRepo::setPaperSeedBundleExpired($pdo, $uid, $lid, 'Summer Gala', true, 4);
        $this->assertSame(3, $expRes['deletedCount']);
        $this->assertTrue($expRes['expired']);
        $this->assertSame(1, $expRes['activePaperSeeds']);
        $this->assertSame([99], $expRes['paperSeeds']);

        // clearPaperSeeds removes remaining
        $cleared = LibraryRepo::clearPaperSeeds($pdo, $uid, $lid);
        $this->assertSame(1, $cleared);

        // Missing library 404 guards
        $this->assertSame(404, TestHelper::captureHttp(static fn () => LibraryRepo::registerPaperSeeds($pdo, $uid, 999999, [1]))['status']);
        $this->assertSame(404, TestHelper::captureHttp(static fn () => LibraryRepo::listPaperSeedBundles($pdo, $uid, 999999))['status']);
        $this->assertSame(404, TestHelper::captureHttp(static fn () => LibraryRepo::getPaperSeedBundleSeeds($pdo, $uid, 999999, 'x'))['status']);
        $this->assertSame(404, TestHelper::captureHttp(static fn () => LibraryRepo::renamePaperSeedBundle($pdo, $uid, 999999, 'a', 'b'))['status']);
        $this->assertSame(404, TestHelper::captureHttp(static fn () => LibraryRepo::setPaperSeedBundleExpired($pdo, $uid, 999999, 'a', true))['status']);
        $this->assertSame(404, TestHelper::captureHttp(static fn () => LibraryRepo::clearPaperSeeds($pdo, $uid, 999999))['status']);
        $this->assertSame(404, TestHelper::captureHttp(static fn () => LibraryRepo::updateCallReveal($pdo, $uid, 999999, ['showNumber' => true]))['status']);
    }

    public function testLibraryImportedRestrictionsAndUpdateCallReveal(): void
    {
        $pdo = TestHelper::pdo();
        $owner = TestHelper::createUser('owner@example.com', 'owner1', 'owner');
        $user = TestHelper::createUser('impuser@example.com', 'impuser');

        $pack = CatalogRepo::savePack($pdo, (int)$owner['id'], [
            'name' => 'Holiday Trivia',
            'accessTier' => 'published',
            'items' => $this->makeItems(24, 'Holiday'),
        ]);

        $imported = CatalogRepo::importToUserLibrary($pdo, $user, (int)$pack['id'], true, 'My Holiday', 'festive');
        $lid = (int)$imported['id'];

        // Non-admin cannot duplicate imported library
        $resDup = TestHelper::captureHttp(static fn () => LibraryRepo::duplicateForUser($pdo, $user, $lid));
        $this->assertSame(403, $resDup['status']);

        // Non-admin saveForUser on imported library only updates template, hasFreeSpace, callReveal
        $saved = LibraryRepo::saveForUser($pdo, $user, [
            'id' => $lid,
            'name' => 'Hacked Name',
            'hasFreeSpace' => false,
            'template' => ['headerTitle' => 'CUSTOM HEADER'],
            'callReveal' => ['showNumber' => true],
            'items' => $this->makeItems(24, 'Tampered'),
        ]);
        $this->assertSame('My Holiday', $saved['name']);
        $this->assertFalse($saved['hasFreeSpace']);
        $this->assertSame('CUSTOM HEADER', $saved['template']['headerTitle']);
        $this->assertTrue($saved['callReveal']['showNumber']);
        $this->assertSame('Holiday 1', $saved['items'][0]['label']);

        // updateCallReveal works on imported libraries (flat & nested input)
        $r1 = LibraryRepo::updateCallReveal($pdo, (int)$user['id'], $lid, ['callReveal' => ['showLabel' => false]]);
        $this->assertSame($lid, $r1['libraryId']);
        $this->assertTrue($r1['callReveal']['showNumber']);
        $this->assertFalse($r1['callReveal']['showLabel']);

        $r2 = LibraryRepo::updateCallReveal($pdo, (int)$user['id'], $lid, ['waitToShowLabel' => true]);
        $this->assertTrue($r2['callReveal']['waitToShowLabel']);
    }

    // =========================================================================
    // CatalogRepo
    // =========================================================================

    public function testCatalogTierAndHelperUtilities(): void
    {
        $this->assertSame('draft', CatalogRepo::normalizeTier(null));
        $this->assertSame('published', CatalogRepo::normalizeTier('unknown', true));
        $this->assertSame('pro', CatalogRepo::normalizeTier('  PRO '));
        $this->assertSame('licensed', CatalogRepo::normalizeTier('licensed'));
        $this->assertFalse(CatalogRepo::isTierPublished('draft'));
        $this->assertTrue(CatalogRepo::isTierPublished('published'));
        $this->assertTrue(CatalogRepo::isTierPublished('pro'));

        $this->assertSame(0, CatalogRepo::parseIniBytes(''));
        $this->assertSame(1024, CatalogRepo::parseIniBytes('1K'));
        $this->assertSame(2 * 1024 * 1024, CatalogRepo::parseIniBytes('2M'));
        $this->assertSame(1024 * 1024 * 1024, CatalogRepo::parseIniBytes('1G'));
        $this->assertSame(512, CatalogRepo::parseIniBytes('512'));

        $limits = CatalogRepo::getUploadLimits();
        $this->assertTrue($limits['ok']);
        $this->assertArrayHasKey('zipAvailable', $limits);
        $this->assertArrayHasKey('effectiveMaxUploadBytes', $limits);
    }

    public function testCatalogEnsureClassicBingoSeededAndImportReveal(): void
    {
        $pdo = TestHelper::pdo();
        $owner = TestHelper::createUser('cowner@example.com', 'cowner', 'owner');
        $user = TestHelper::createUser('cuser@example.com', 'cuser');

        CatalogRepo::ensureClassicBingoSeeded($pdo);
        // Second call is idempotent
        CatalogRepo::ensureClassicBingoSeeded($pdo);

        $packs = CatalogRepo::listPacks($pdo, $user);
        $this->assertCount(1, $packs);
        $this->assertSame('classic-75-ball-bingo', $packs[0]['slug']);
        $this->assertSame(75, $packs[0]['itemCount']);
        $this->assertSame(LibraryValidation::CLASSIC_CALL_REVEAL, $packs[0]['defaultCallReveal']);

        $lib = CatalogRepo::importToUserLibrary($pdo, $user, (int)$packs[0]['id']);
        $this->assertSame('curated', $lib['imageMode']);
        $this->assertSame(75, $lib['itemCount']);
        $this->assertSame(LibraryValidation::CLASSIC_CALL_REVEAL, $lib['callReveal']);
    }

    public function testCatalogSaveListGetBulkAndDelete(): void
    {
        $pdo = TestHelper::pdo();
        $this->suppressClassicAutoSeed();

        $owner = TestHelper::createUser('catadmin@example.com', 'catadmin', 'owner');
        $user = TestHelper::createUser('catuser@example.com', 'catuser');
        $ownerId = (int)$owner['id'];

        // Validation errors
        $this->assertSame(400, TestHelper::captureHttp(static fn () => CatalogRepo::savePack($pdo, $ownerId, ['name' => '']))['status']);
        $this->assertSame(400, TestHelper::captureHttp(fn () => CatalogRepo::savePack($pdo, $ownerId, [
            'name' => 'Too Small Published',
            'accessTier' => 'published',
            'items' => $this->makeItems(10),
        ]))['status']);

        // Create draft (<24 items allowed), published, pro
        $draft = CatalogRepo::savePack($pdo, $ownerId, [
            'name' => 'WIP Draft',
            'description' => 'In progress',
            'accessTier' => 'draft',
            'items' => $this->makeItems(5, 'Draft'),
        ]);
        $this->assertSame('draft', $draft['accessTier']);
        $this->assertFalse($draft['isPublished']);

        $pub = CatalogRepo::savePack($pdo, $ownerId, [
            'name' => 'Animals Pack',
            'accessTier' => 'published',
            'items' => $this->makeItems(24, 'Animal', 'https://cdn.example.com/a.png'),
        ]);
        $pubDup = CatalogRepo::savePack($pdo, $ownerId, [
            'name' => 'Animals Pack',
            'accessTier' => 'published',
            'items' => $this->makeItems(24, 'Animal2'),
        ]);
        $this->assertSame('animals-pack', $pub['slug']);
        $this->assertSame('animals-pack-2', $pubDup['slug']);

        $pro = CatalogRepo::savePack($pdo, $ownerId, [
            'name' => 'Pro Trivia',
            'accessTier' => 'pro',
            'priceCents' => 999,
            'proPriceCents' => 499,
            'defaultCallReveal' => ['showNumber' => true, 'showLabel' => false],
            'items' => $this->makeItems(24, 'Trivia'),
        ]);
        $this->assertSame('pro', $pro['accessTier']);
        $this->assertSame(999, $pro['priceCents']);
        $this->assertSame(499, $pro['proPriceCents']);

        // Update existing pack without defaultCallReveal preserves it
        $proUpdated = CatalogRepo::savePack($pdo, $ownerId, [
            'id' => $pro['id'],
            'name' => 'Pro Trivia v2',
            'accessTier' => 'pro',
            'items' => $this->makeItems(24, 'TriviaV2'),
        ]);
        $this->assertSame('Pro Trivia v2', $proUpdated['name']);
        $this->assertTrue($proUpdated['defaultCallReveal']['showNumber']);

        // Update non-existent -> 404
        $this->assertSame(404, TestHelper::captureHttp(static fn () => CatalogRepo::savePack($pdo, $ownerId, [
            'id' => 999999,
            'name' => 'Ghost',
            'accessTier' => 'draft',
            'items' => [],
        ]))['status']);

        // Admin sees all 4; user sees 3 (no draft)
        $this->assertCount(4, CatalogRepo::listPacks($pdo, $owner));
        $this->assertCount(3, CatalogRepo::listPacks($pdo, $user));

        // getPack draft visibility
        $this->assertNull(CatalogRepo::getPack($pdo, (int)$draft['id'], false, $user));
        $this->assertNotNull(CatalogRepo::getPack($pdo, (int)$draft['id'], true, $owner));
        $this->assertNull(CatalogRepo::getPack($pdo, 999999, true, $owner));

        // bulkUpdateTier guards & action
        $this->assertSame(400, TestHelper::captureHttp(static fn () => CatalogRepo::bulkUpdateTier($pdo, $ownerId, [], 'published'))['status']);
        $this->assertSame(400, TestHelper::captureHttp(static fn () => CatalogRepo::bulkUpdateTier($pdo, $ownerId, [$pub['id']], 'bogus'))['status']);
        $this->assertSame(400, TestHelper::captureHttp(static fn () => CatalogRepo::bulkUpdateTier($pdo, $ownerId, [$draft['id']], 'published'))['status']);
        $bulkRes = CatalogRepo::bulkUpdateTier($pdo, $ownerId, [$pubDup['id']], 'draft');
        $this->assertSame(1, $bulkRes['updatedCount']);
        $this->assertSame('draft', $bulkRes['accessTier']);

        // Import & active session so delete preview reports counts
        $impLib = CatalogRepo::importToUserLibrary($pdo, $user, (int)$pub['id'], true, 'User Animals', 'sunset');
        $this->assertSame('external_url', $impLib['imageMode']);
        $this->assertSame('sunset', $impLib['template']['themeId']);

        // Import with customName, then default name, then colliding default name for slug dedupe
        $impLib2 = CatalogRepo::importToUserLibrary($pdo, $user, (int)$pub['id'], false);
        $this->assertSame('animals-pack', $impLib2['slug']);
        $this->assertFalse($impLib2['hasFreeSpace']);
        $impLib3 = CatalogRepo::importToUserLibrary($pdo, $user, (int)$pub['id'], false);
        $this->assertSame('animals-pack-2', $impLib3['slug']);

        SessionRepo::publish($pdo, $user, ['libraryId' => (int)$impLib['id'], 'title' => 'Catalog Session']);

        // Draft import blocked for non-admin, allowed for admin
        $this->assertSame(403, TestHelper::captureHttp(static fn () => CatalogRepo::importToUserLibrary($pdo, $user, (int)$draft['id']))['status']);
        $adminDraftImp = CatalogRepo::importToUserLibrary($pdo, $owner, (int)$draft['id']);
        $this->assertSame($draft['id'], $adminDraftImp['sourcePackId']);

        // Pro gating check matches Auth::proTiersEnabled()
        if (Auth::proTiersEnabled()) {
            $this->assertSame(403, TestHelper::captureHttp(static fn () => CatalogRepo::importToUserLibrary($pdo, $user, (int)$pro['id']))['status']);
        } else {
            $proImp = CatalogRepo::importToUserLibrary($pdo, $user, (int)$pro['id']);
            $this->assertSame($pro['id'], $proImp['sourcePackId']);
        }

        // bulkDeletePreview
        $this->assertSame(400, TestHelper::captureHttp(static fn () => CatalogRepo::bulkDeletePreview($pdo, []))['status']);
        $preview = CatalogRepo::bulkDeletePreview($pdo, [$pub['id']]);
        $this->assertSame(1, $preview['packCount']);
        $this->assertSame(3, $preview['affectedLibraryCount']);
        $this->assertSame(1, $preview['affectedActiveSessionCount']);

        // bulkDeletePacks / deletePack
        $this->assertSame(400, TestHelper::captureHttp(static fn () => CatalogRepo::bulkDeletePacks($pdo, $ownerId, []))['status']);
        $this->assertSame(404, TestHelper::captureHttp(static fn () => CatalogRepo::bulkDeletePacks($pdo, $ownerId, [999999]))['status']);

        $delRes = CatalogRepo::bulkDeletePacks($pdo, $ownerId, [$pub['id']]);
        $this->assertSame(1, $delRes['deletedPacks']);
        $this->assertSame(3, $delRes['deletedLibraries']);
        $this->assertSame(1, $delRes['endedSessions']);

        CatalogRepo::deletePack($pdo, $ownerId, (int)$pubDup['id']);
        $this->assertNull(CatalogRepo::getPack($pdo, (int)$pubDup['id'], true));
    }

    public function testCatalogExportPacksZipAndImportUploadErrors(): void
    {
        $pdo = TestHelper::pdo();
        $this->suppressClassicAutoSeed();

        $owner = TestHelper::createUser('zipowner@example.com', 'zipowner', 'owner');
        $ownerId = (int)$owner['id'];

        $p1 = CatalogRepo::savePack($pdo, $ownerId, [
            'name' => 'Export One',
            'accessTier' => 'published',
            'items' => $this->makeItems(24, 'One', 'https://cdn.example.com/one.png'),
        ]);
        $p2 = CatalogRepo::savePack($pdo, $ownerId, [
            'name' => 'Export Two',
            'accessTier' => 'draft',
            'items' => $this->makeItems(3, 'Two'),
        ]);

        // Validation errors
        $this->assertSame(400, TestHelper::captureHttp(static fn () => CatalogRepo::exportPacksZip($pdo, []))['status']);
        $this->assertSame(404, TestHelper::captureHttp(static fn () => CatalogRepo::exportPacksZip($pdo, [999999]))['status']);

        // Dry run
        $dry = CatalogRepo::exportPacksZip($pdo, [$p1['id'], $p2['id']], true);
        $this->assertSame(2, $dry['packCount']);
        $this->assertArrayNotHasKey('zipPath', $dry);

        if (class_exists(ZipArchive::class)) {
            // Single pack export
            $single = CatalogRepo::exportPacksZip($pdo, [$p1['id']], false);
            $this->assertSame('export-one.zip', $single['filename']);
            $this->assertSame(1, $single['packCount']);
            $this->assertFileExists($single['zipPath']);
            $z1 = new ZipArchive();
            $this->assertTrue($z1->open($single['zipPath']));
            $this->assertNotFalse($z1->locateName('manifest.json'));
            $this->assertNotFalse($z1->locateName('items.csv'));
            $manifestJson = json_decode((string)$z1->getFromName('manifest.json'), true);
            $this->assertSame('export-one', $manifestJson['slug']);
            $csv = (string)$z1->getFromName('items.csv');
            $this->assertStringContainsString('https://cdn.example.com/one.png', $csv);
            $z1->close();
            @unlink($single['zipPath']);

            // Multi pack export uses {slug}/ prefix
            $multi = CatalogRepo::exportPacksZip($pdo, [$p1['id'], $p2['id']], false);
            $this->assertSame('bingo-packs-export.zip', $multi['filename']);
            $this->assertSame(2, $multi['packCount']);
            $z2 = new ZipArchive();
            $this->assertTrue($z2->open($multi['zipPath']));
            $this->assertNotFalse($z2->locateName('export-one/manifest.json'));
            $this->assertNotFalse($z2->locateName('export-two/items.csv'));
            $z2->close();
            @unlink($multi['zipPath']);
        }

        // importPacksZip upload error paths
        $rNoFile = TestHelper::captureHttp(
            static fn () => CatalogRepo::importPacksZip($pdo, $ownerId, ['error' => UPLOAD_ERR_NO_FILE, 'tmp_name' => ''])
        );
        $this->assertSame(400, $rNoFile['status']);

        $rIniSize = TestHelper::captureHttp(
            static fn () => CatalogRepo::importPacksZip($pdo, $ownerId, ['error' => UPLOAD_ERR_INI_SIZE, 'tmp_name' => ''])
        );
        $this->assertSame(400, $rIniSize['status']);

        $rNotUploaded = TestHelper::captureHttp(
            static fn () => CatalogRepo::importPacksZip($pdo, $ownerId, ['error' => UPLOAD_ERR_OK, 'tmp_name' => __FILE__])
        );
        $this->assertSame(400, $rNotUploaded['status']);
    }

    public function testCatalogAllowShuffleAndLibraryShuffleForUser(): void
    {
        $pdo = TestHelper::pdo();
        $this->suppressClassicAutoSeed();

        $owner = TestHelper::createUser('shufowner@example.com', 'shufowner', 'owner');
        $user = TestHelper::createUser('shufuser@example.com', 'shufuser', 'user', 'pro');
        $ownerId = (int)$owner['id'];

        // Default allowShuffle is false
        $fixedPack = CatalogRepo::savePack($pdo, $ownerId, [
            'name' => 'Fixed Order Pack',
            'accessTier' => 'published',
            'items' => $this->makeItems(25, 'Fixed'),
        ]);
        $this->assertFalse($fixedPack['allowShuffle']);

        // Explicit allowShuffle = true
        $shufPack = CatalogRepo::savePack($pdo, $ownerId, [
            'name' => 'Shuffleable Pack',
            'accessTier' => 'published',
            'allowShuffle' => true,
            'items' => $this->makeItems(25, 'Shuf'),
        ]);
        $this->assertTrue($shufPack['allowShuffle']);

        $fixedLib = CatalogRepo::importToUserLibrary($pdo, $user, (int)$fixedPack['id']);
        $this->assertFalse($fixedLib['allowShuffle']);
        // Non-admin cannot shuffle a pack with allowShuffle = false
        $blocked = TestHelper::captureHttp(static fn () => LibraryRepo::shuffleForUser($pdo, $user, (int)$fixedLib['id']));
        $this->assertSame(403, $blocked['status']);

        // Non-admin CAN shuffle a pack with allowShuffle = true, and paper seeds are cleared
        $shufLib = CatalogRepo::importToUserLibrary($pdo, $user, (int)$shufPack['id']);
        $this->assertTrue($shufLib['allowShuffle']);
        LibraryRepo::registerPaperSeeds($pdo, (int)$user['id'], (int)$shufLib['id'], [1001, 1002], 'Batch A', true);

        $shuffled = LibraryRepo::shuffleForUser($pdo, $user, (int)$shufLib['id'], true);
        $this->assertCount(25, $shuffled['items']);
        $this->assertSame(0, $shuffled['paperSeedCount']);
        $this->assertSame(range(1, 25), array_column($shuffled['items'], 'number'));
        foreach ($shuffled['items'] as $it) {
            $this->assertNull($it['column']);
        }

        // Non-existent library returns 404
        $missing = TestHelper::captureHttp(static fn () => LibraryRepo::shuffleForUser($pdo, $user, 999999));
        $this->assertSame(404, $missing['status']);
    }

    public function testImportPacksZipFreshConflictSkipOverwriteCopyAndValidation(): void
    {
        $pdo = TestHelper::pdo();
        $admin = TestHelper::createUser('zip-admin@example.com', 'zipadmin', 'owner', 'pro');
        $adminId = (int)$admin['id'];

        $slug = 'zip-test-pack';
        $tmpZip = tempnam(sys_get_temp_dir(), 'bingo_zimp_') . '.zip';
        $badZip = tempnam(sys_get_temp_dir(), 'bingo_zbad_') . '.zip';
        $slipZip = tempnam(sys_get_temp_dir(), 'bingo_zslip_') . '.zip';
        $noManifestZip = tempnam(sys_get_temp_dir(), 'bingo_zno_') . '.zip';

        $pngBytes = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', true);
        $csvRows = ["number,label,image,column"];
        for ($i = 1; $i <= 25; $i++) {
            $img = ($i === 1) ? 'images/one.png' : (($i === 2) ? 'https://example.com/two.png' : '');
            $col = ($i <= 5) ? $i : '';
            $csvRows[] = "{$i},\"Zip Item {$i}\",\"{$img}\",{$col}";
        }
        $csv = implode("\n", $csvRows) . "\n";

        $makeZip = static function (string $path, array $entries): void {
            $z = new \ZipArchive();
            $res = $z->open($path, \ZipArchive::CREATE | \ZipArchive::OVERWRITE);
            if ($res !== true) {
                throw new \RuntimeException('Could not create test zip: ' . $path);
            }
            foreach ($entries as $name => $content) {
                $z->addFromString($name, $content);
            }
            $z->close();
        };

        $curatedRoot = dirname(__DIR__, 2) . '/web/assets/curated';
        $removeDir = static function (string $dir): void {
            if (!is_dir($dir)) {
                return;
            }
            $it = new \RecursiveIteratorIterator(
                new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS),
                \RecursiveIteratorIterator::CHILD_FIRST
            );
            foreach ($it as $f) {
                $f->isDir() ? @rmdir($f->getPathname()) : @unlink($f->getPathname());
            }
            @rmdir($dir);
        };

        try {
            $makeZip($tmpZip, [
                "{$slug}/manifest.json" => (string)json_encode([
                    'name' => 'Zip Test Pack',
                    'slug' => $slug,
                    'description' => 'Imported from zip',
                    'accessTier' => 'free',
                    'allowShuffle' => true,
                    'defaultColumns' => ['labels' => ['B', 'I', 'N', 'G', 'O']],
                    'defaultCallReveal' => ['showColumn' => true, 'showLabel' => true],
                ]),
                "{$slug}/items.csv" => $csv,
                "{$slug}/images/one.png" => (string)$pngBytes,
                "{$slug}/images/ignored.txt" => 'ignore me',
                "__MACOSX/junk" => 'junk',
            ]);

            // 0. Upload error guards on public importPacksZip
            $noFile = TestHelper::captureHttp(static fn () => CatalogRepo::importPacksZip($pdo, $adminId, ['error' => UPLOAD_ERR_NO_FILE]));
            $this->assertSame(400, $noFile['status']);
            $tooBig = TestHelper::captureHttp(static fn () => CatalogRepo::importPacksZip($pdo, $adminId, ['error' => UPLOAD_ERR_INI_SIZE]));
            $this->assertSame(400, $tooBig['status']);
            $partial = TestHelper::captureHttp(static fn () => CatalogRepo::importPacksZip($pdo, $adminId, ['error' => UPLOAD_ERR_PARTIAL]));
            $this->assertSame(400, $partial['status']);

            $importFromPath = new \ReflectionMethod(CatalogRepo::class, 'importPacksZipFromPath');
            $importFromPath->setAccessible(true);

            // 1. Fresh import succeeds with image stored and HTTPS image preserved
            $res = $importFromPath->invoke(null, $pdo, $adminId, $tmpZip, 'ask');
            $this->assertTrue($res['ok']);
            $this->assertCount(1, $res['imported']);
            $this->assertSame($slug, $res['imported'][0]['slug']);
            $this->assertSame(25, $res['imported'][0]['itemCount']);

            // 2. Ask mode detects conflict -> 409
            $conflict = $importFromPath->invoke(null, $pdo, $adminId, $tmpZip, 'ask');
            $this->assertFalse($conflict['ok']);
            $this->assertSame(409, $conflict['httpStatus']);
            $this->assertTrue($conflict['needsConflictResolution']);
            $this->assertCount(1, $conflict['conflicts']);

            // 3. Skip mode skips duplicate
            $skipRes = $importFromPath->invoke(null, $pdo, $adminId, $tmpZip, 'skip');
            $this->assertTrue($skipRes['ok']);
            $this->assertSame([], $skipRes['imported']);
            $this->assertSame([$slug], $skipRes['skipped']);

            // 4. Overwrite mode updates existing pack
            $overRes = $importFromPath->invoke(null, $pdo, $adminId, $tmpZip, 'overwrite');
            $this->assertTrue($overRes['ok']);
            $this->assertSame($res['imported'][0]['id'], $overRes['imported'][0]['id']);

            // 5. Copy mode creates -copy-2 pack
            $copyRes = $importFromPath->invoke(null, $pdo, $adminId, $tmpZip, 'copy');
            $this->assertTrue($copyRes['ok']);
            $this->assertSame($slug . '-copy-2', $copyRes['imported'][0]['slug']);

            // 6. Export zip single pack & verify valid archive created
            $exp = CatalogRepo::exportPacksZip($pdo, [(int)$res['imported'][0]['id']]);
            $this->assertSame(1, $exp['packCount']);
            $this->assertFileExists($exp['zipPath']);
            @unlink($exp['zipPath']);

            // 7. Corrupted archive -> 400
            file_put_contents($badZip, 'not a zip');
            $badRes = TestHelper::captureHttp(static fn () => $importFromPath->invoke(null, $pdo, $adminId, $badZip, 'ask'));
            $this->assertSame(400, $badRes['status']);

            // 8. Zip-slip entry rejected -> 400
            $makeZip($slipZip, ['../evil.txt' => 'boom']);
            $slipRes = TestHelper::captureHttp(static fn () => $importFromPath->invoke(null, $pdo, $adminId, $slipZip, 'ask'));
            $this->assertSame(400, $slipRes['status']);

            // 9. No manifest.json -> 400
            $makeZip($noManifestZip, ['readme.txt' => 'hello']);
            $noManRes = TestHelper::captureHttp(static fn () => $importFromPath->invoke(null, $pdo, $adminId, $noManifestZip, 'ask'));
            $this->assertSame(400, $noManRes['status']);
        } finally {
            foreach ([$tmpZip, $badZip, $slipZip, $noManifestZip] as $zf) {
                @unlink($zf);
            }
            $removeDir($curatedRoot . '/' . $slug);
            $removeDir($curatedRoot . '/' . $slug . '-copy-2');
        }
    }
}
