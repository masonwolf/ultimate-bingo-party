<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Multi-tenant CRUD for user-owned playable & printable Libraries.
 * Every query is strictly scoped to owner_user_id.
 */
final class LibraryRepo
{
    /**
     * @return array<int, array<string, mixed>>
     */
    public static function listForUser(PDO $pdo, int $userId): array
    {
        $stmt = $pdo->prepare(
            'SELECT l.*, cp.default_call_reveal_json AS source_default_call_reveal_json, cp.slug AS source_pack_slug, cp.allow_shuffle AS source_allow_shuffle
             FROM libraries l
             LEFT JOIN catalog_packs cp ON cp.id = l.source_pack_id
             WHERE l.owner_user_id = :uid
             ORDER BY l.updated_at DESC, l.id DESC'
        );
        $stmt->execute([':uid' => $userId]);
        $libs = $stmt->fetchAll();
        if (empty($libs)) {
            return [];
        }

        $libIds = array_map(static fn (array $r): int => (int)$r['id'], $libs);
        $inClause = implode(',', $libIds);

        $itemsByLib = [];
        foreach ($pdo->query("SELECT * FROM library_items WHERE library_id IN ($inClause) ORDER BY library_id ASC, sort_order ASC, id ASC")->fetchAll() as $row) {
            $lid = (int)$row['library_id'];
            $itemsByLib[$lid][] = [
                'id' => (int)$row['id'],
                'number' => (int)$row['item_number'],
                'label' => (string)$row['label'],
                'column' => $row['pinned_column'] !== null ? (int)$row['pinned_column'] : null,
                'imageRef' => $row['image_ref'] !== null ? (string)$row['image_ref'] : '',
            ];
        }

        $seedsByLib = [];
        $seedMetaByLib = [];
        foreach ($pdo->query("SELECT library_id, seed, batch_label, has_free_space FROM library_paper_seeds WHERE library_id IN ($inClause) AND expired_at IS NULL ORDER BY library_id ASC, id ASC")->fetchAll() as $row) {
            $lid = (int)$row['library_id'];
            $seedInt = (int)$row['seed'];
            $seedsByLib[$lid][] = $seedInt;
            $seedMetaByLib[$lid][(string)$seedInt] = [
                'hasFreeSpace' => !isset($row['has_free_space']) || !empty($row['has_free_space']),
                'batchLabel' => trim((string)($row['batch_label'] ?? '')),
            ];
        }

        $out = [];
        foreach ($libs as $l) {
            $lid = (int)$l['id'];
            $out[] = self::formatLibraryRow($l, $itemsByLib[$lid] ?? [], $seedsByLib[$lid] ?? [], $seedMetaByLib[$lid] ?? []);
        }
        return $out;
    }

    /**
     * @return array<string, mixed>|null
     */
    public static function getForUser(PDO $pdo, int $userId, int $libraryId): ?array
    {
        $stmt = $pdo->prepare(
            'SELECT l.*, cp.default_call_reveal_json AS source_default_call_reveal_json, cp.slug AS source_pack_slug, cp.allow_shuffle AS source_allow_shuffle
             FROM libraries l
             LEFT JOIN catalog_packs cp ON cp.id = l.source_pack_id
             WHERE l.id = :id AND l.owner_user_id = :uid
             LIMIT 1'
        );
        $stmt->execute([':id' => $libraryId, ':uid' => $userId]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            return null;
        }

        $itemStmt = $pdo->prepare('SELECT * FROM library_items WHERE library_id = :lid ORDER BY sort_order ASC, id ASC');
        $itemStmt->execute([':lid' => $libraryId]);
        $items = [];
        foreach ($itemStmt->fetchAll() as $r) {
            $items[] = [
                'id' => (int)$r['id'],
                'number' => (int)$r['item_number'],
                'label' => (string)$r['label'],
                'column' => $r['pinned_column'] !== null ? (int)$r['pinned_column'] : null,
                'imageRef' => $r['image_ref'] !== null ? (string)$r['image_ref'] : '',
            ];
        }

        $seedStmt = $pdo->prepare('SELECT seed, batch_label, has_free_space FROM library_paper_seeds WHERE library_id = :lid AND expired_at IS NULL ORDER BY id ASC');
        $seedStmt->execute([':lid' => $libraryId]);
        $seeds = [];
        $seedMeta = [];
        foreach ($seedStmt->fetchAll() as $sr) {
            $seedInt = (int)$sr['seed'];
            $seeds[] = $seedInt;
            $seedMeta[(string)$seedInt] = [
                'hasFreeSpace' => !isset($sr['has_free_space']) || !empty($sr['has_free_space']),
                'batchLabel' => trim((string)($sr['batch_label'] ?? '')),
            ];
        }

        return self::formatLibraryRow($row, $items, $seeds, $seedMeta);
    }

    /**
     * @param array<string, mixed> $row
     * @param array<int, array<string, mixed>> $items
     * @param array<int, int> $paperSeeds
     * @param array<string, array{hasFreeSpace: bool}> $paperSeedMeta
     * @return array<string, mixed>
     */
    private static function formatLibraryRow(array $row, array $items, array $paperSeeds, array $paperSeedMeta = []): array
    {
        $colsRaw = !empty($row['columns_json']) && is_string($row['columns_json'])
            ? json_decode($row['columns_json'], true)
            : null;
        $tplRaw = !empty($row['template_json']) && is_string($row['template_json'])
            ? json_decode($row['template_json'], true)
            : null;
        $slug = (string)$row['slug'];
        $sourcePackSlug = isset($row['source_pack_slug']) ? (string)$row['source_pack_slug'] : '';
        $isClassic = ($slug === 'classic-75-ball-bingo' || $sourcePackSlug === 'classic-75-ball-bingo');
        $fallbackReveal = $isClassic ? LibraryValidation::CLASSIC_CALL_REVEAL : LibraryValidation::DEFAULT_CALL_REVEAL;
        if (!empty($row['source_default_call_reveal_json']) && is_string($row['source_default_call_reveal_json'])) {
            $srcReveal = json_decode($row['source_default_call_reveal_json'], true);
            if (is_array($srcReveal)) {
                $fallbackReveal = LibraryValidation::normalizeCallReveal($srcReveal, $fallbackReveal);
            }
        }
        $callRevealRaw = !empty($row['call_reveal_json']) && is_string($row['call_reveal_json'])
            ? json_decode($row['call_reveal_json'], true)
            : null;
        $callReveal = LibraryValidation::normalizeCallReveal(
            is_array($callRevealRaw) ? $callRevealRaw : null,
            $fallbackReveal
        );

        $bundleMap = [];
        foreach ($paperSeedMeta as $meta) {
            $rawLbl = trim((string)($meta['batchLabel'] ?? ''));
            if (!isset($bundleMap[$rawLbl])) {
                $bundleMap[$rawLbl] = [
                    'batchLabel' => $rawLbl,
                    'displayLabel' => $rawLbl !== '' ? $rawLbl : '(Unlabeled Batch)',
                    'seedCount' => 0,
                    'hasFreeSpace' => true,
                ];
            }
            $bundleMap[$rawLbl]['seedCount']++;
            if (empty($meta['hasFreeSpace'])) {
                $bundleMap[$rawLbl]['hasFreeSpace'] = false;
            }
        }
        $paperBundles = array_values($bundleMap);

        return [
            'id' => (int)$row['id'],
            'ownerUserId' => (int)$row['owner_user_id'],
            'sourcePackId' => $row['source_pack_id'] !== null ? (int)$row['source_pack_id'] : null,
            'sourceCatalogPackId' => $row['source_pack_id'] !== null ? (int)$row['source_pack_id'] : null,
            'allowShuffle' => $row['source_pack_id'] === null ? true : !empty($row['source_allow_shuffle']),
            'slug' => $slug,
            'name' => (string)$row['name'],
            'imageMode' => (string)$row['image_mode'],
            'hasFreeSpace' => !empty($row['has_free_space']),
            'columns' => LibraryValidation::normalizeColumns(is_array($colsRaw) ? $colsRaw : null),
            'template' => is_array($tplRaw) ? $tplRaw : [],
            'callReveal' => $callReveal,
            'fingerprint' => (string)$row['fingerprint'],
            'itemCount' => count($items),
            'paperSeedCount' => count($paperSeeds),
            'items' => $items,
            'paperSeeds' => $paperSeeds,
            'paperSeedMeta' => (object)$paperSeedMeta,
            'paperBundles' => $paperBundles,
            'createdAt' => $row['created_at'],
            'updatedAt' => $row['updated_at'],
        ];
    }

    private static function generateUniqueSlug(PDO $pdo, int $userId, string $name, ?int $excludeLibId = null): string
    {
        $base = LibraryValidation::slugify($name, 'library');
        $slug = $base;
        for ($n = 2; $n <= 99; $n++) {
            $sql = 'SELECT id FROM libraries WHERE owner_user_id = :uid AND slug = :slug';
            $params = [':uid' => $userId, ':slug' => $slug];
            if ($excludeLibId !== null) {
                $sql .= ' AND id <> :ex';
                $params[':ex'] = $excludeLibId;
            }
            $stmt = $pdo->prepare($sql . ' LIMIT 1');
            $stmt->execute($params);
            if ($stmt->fetch() === false) {
                return $slug;
            }
            $slug = substr($base, 0, 72) . '-' . $n;
        }
        return substr($base, 0, 68) . '-' . bin2hex(random_bytes(3));
    }

    /**
     * Returns current library and active paper seed quota usage for a user.
     *
     * @param array<string, mixed> $user
     * @return array{librariesUsed: int, librariesMax: int, activePaperSeeds: int, paperSeedsMax: ?int}
     */
    public static function getQuotaUsage(PDO $pdo, array $user): array
    {
        $uid = (int)$user['id'];
        if (class_exists('\\BingoStudioPro\\ProStoreRepo') && method_exists('\\BingoStudioPro\\ProStoreRepo', 'getEffectiveMaxLibraries')) {
            $maxLibs = (int)\BingoStudioPro\ProStoreRepo::getEffectiveMaxLibraries($pdo, $user);
        } else {
            $baseLimits = SettingsRepo::getBaseLimits($pdo);
            $maxLibs = max(1, (int)$baseLimits['maxLibrariesPerUser']);
        }

        $libStmt = $pdo->prepare('SELECT COUNT(*) FROM libraries WHERE owner_user_id = :uid');
        $libStmt->execute([':uid' => $uid]);
        $libsUsed = (int)$libStmt->fetchColumn();

        $seedStmt = $pdo->prepare('SELECT COUNT(*) FROM library_paper_seeds WHERE owner_user_id = :uid AND expired_at IS NULL');
        $seedStmt->execute([':uid' => $uid]);
        $activeSeeds = (int)$seedStmt->fetchColumn();

        $paperSeedsMax = null;
        if (class_exists('\\BingoStudioPro\\ProStoreRepo') && method_exists('\\BingoStudioPro\\ProStoreRepo', 'getEffectivePaperSeedLimit')) {
            $paperSeedsMax = (int)\BingoStudioPro\ProStoreRepo::getEffectivePaperSeedLimit($pdo, $user, 0);
        }

        return [
            'librariesUsed' => $libsUsed,
            'librariesMax' => $maxLibs,
            'activePaperSeeds' => $activeSeeds,
            'paperSeedsMax' => $paperSeedsMax,
        ];
    }

    public static function assertQuota(PDO $pdo, array $user): void
    {
        if (class_exists('\\BingoStudioPro\\ProStoreRepo') && method_exists('\\BingoStudioPro\\ProStoreRepo', 'getEffectiveMaxLibraries')) {
            $maxLibs = (int)\BingoStudioPro\ProStoreRepo::getEffectiveMaxLibraries($pdo, $user);
        } else {
            $baseLimits = SettingsRepo::getBaseLimits($pdo);
            $maxLibs = max(1, (int)$baseLimits['maxLibrariesPerUser']);
        }
        $stmt = $pdo->prepare('SELECT COUNT(*) FROM libraries WHERE owner_user_id = :uid');
        $stmt->execute([':uid' => (int)$user['id']]);
        $current = (int)$stmt->fetchColumn();
        if ($current >= $maxLibs) {
            Http::json(403, [
                'ok' => false,
                'error' => 'Library limit reached (' . $current . ' / ' . $maxLibs . '). Delete an unused library or upgrade your plan.',
            ]);
        }
    }

    /**
     * Creates or updates a user-owned library inside a single transaction.
     *
     * @param array<string, mixed> $user
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function saveForUser(PDO $pdo, array $user, array $body): array
    {
        $userId = (int)$user['id'];
        $isOwner = ($user['role'] ?? 'user') === 'owner';
        $libraryId = isset($body['id']) ? (int)$body['id'] : 0;

        $name = trim((string)($body['name'] ?? ''));
        if ($name === '') {
            Http::json(400, ['ok' => false, 'error' => 'Library name is required.']);
        }
        $name = mb_substr($name, 0, 160);

        $hasFreeSpace = array_key_exists('hasFreeSpace', $body) ? (bool)$body['hasFreeSpace'] : true;
        $columns = LibraryValidation::normalizeColumns(is_array($body['columns'] ?? null) ? $body['columns'] : null);
        $template = LibraryValidation::sanitizeTemplate(is_array($body['template'] ?? null) ? $body['template'] : []);
        if ($libraryId === 0 && trim((string)($template['headerTitle'] ?? '')) === '') {
            $template['headerTitle'] = strtoupper($name);
        }
        $clearPaperSeeds = !empty($body['clearPaperSeeds']);

        // Allow curated relative paths if owner OR if library was imported from a curated catalog pack
        $existing = null;
        if ($libraryId > 0) {
            $sel = $pdo->prepare('SELECT * FROM libraries WHERE id = :id AND owner_user_id = :uid LIMIT 1');
            $sel->execute([':id' => $libraryId, ':uid' => $userId]);
            $existing = $sel->fetch();
            if (!is_array($existing)) {
                Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
            }
        } else {
            self::assertQuota($pdo, $user);
        }

        $isAdmin = Auth::isAdmin($user);
        $isImported = ($existing !== null && $existing['source_pack_id'] !== null);

        // Read-only imported catalog libraries: non-admins may only update Card Designer styling (template), has_free_space, and callReveal.
        if ($isImported && !$isAdmin) {
            $callRevealJson = $existing['call_reveal_json'] ?? null;
            if (array_key_exists('callReveal', $body) && is_array($body['callReveal'])) {
                $existingCr = !empty($existing['call_reveal_json']) && is_string($existing['call_reveal_json'])
                    ? json_decode($existing['call_reveal_json'], true)
                    : null;
                $crFallback = is_array($existingCr)
                    ? $existingCr
                    : (((string)$existing['slug'] === 'classic-75-ball-bingo')
                        ? LibraryValidation::CLASSIC_CALL_REVEAL
                        : LibraryValidation::DEFAULT_CALL_REVEAL);
                $callRevealJson = json_encode(
                    LibraryValidation::normalizeCallReveal($body['callReveal'], $crFallback),
                    JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE
                );
            }
            $upd = $pdo->prepare(
                'UPDATE libraries SET template_json = :tpl, has_free_space = :free, call_reveal_json = :cr WHERE id = :id AND owner_user_id = :uid'
            );
            $upd->execute([
                ':tpl' => json_encode($template, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ':free' => $hasFreeSpace ? 1 : 0,
                ':cr' => $callRevealJson,
                ':id' => $libraryId,
                ':uid' => $userId,
            ]);
            $saved = self::getForUser($pdo, $userId, $libraryId);
            if ($saved === null) {
                throw new \RuntimeException('Failed to reload saved library.');
            }
            return $saved;
        }

        $allowCurated = $isAdmin || $isImported;
        $rawItems = is_array($body['items'] ?? null) ? $body['items'] : [];
        $items = LibraryValidation::normalizeItems($rawItems, $allowCurated);
        $baseLimits = SettingsRepo::getBaseLimits($pdo);
        $maxItems = max(1, (int)$baseLimits['maxItemsPerLibrary']);
        if (count($items) > $maxItems) {
            Http::json(400, [
                'ok' => false,
                'error' => 'Item limit reached (' . count($items) . ' / ' . $maxItems . '). Libraries may contain at most ' . $maxItems . ' items.',
            ]);
        }

        $hasAnyExternal = false;
        $hasAnyCurated = false;
        foreach ($items as $it) {
            if (!empty($it['imageRef'])) {
                if (preg_match('/^https:\/\//i', $it['imageRef'])) {
                    $hasAnyExternal = true;
                } else {
                    $hasAnyCurated = true;
                }
            }
        }
        $imageMode = $hasAnyExternal ? 'external_url' : ($hasAnyCurated ? 'curated' : 'text_only');
        $fingerprint = LibraryValidation::computeFingerprint($items, $hasFreeSpace);

        $colsJson = json_encode($columns, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        $tplJson = json_encode($template, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        $hasCallRevealInBody = array_key_exists('callReveal', $body) && is_array($body['callReveal']);
        if ($hasCallRevealInBody) {
            $existingCr = ($existing !== null && !empty($existing['call_reveal_json']) && is_string($existing['call_reveal_json']))
                ? json_decode($existing['call_reveal_json'], true)
                : null;
            $crFallback = is_array($existingCr)
                ? $existingCr
                : (($existing !== null && (string)$existing['slug'] === 'classic-75-ball-bingo')
                    ? LibraryValidation::CLASSIC_CALL_REVEAL
                    : LibraryValidation::DEFAULT_CALL_REVEAL);
            $callRevealJson = json_encode(
                LibraryValidation::normalizeCallReveal($body['callReveal'], $crFallback),
                JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE
            );
        } else {
            $callRevealJson = ($existing !== null) ? ($existing['call_reveal_json'] ?? null) : null;
        }

        $pdo->beginTransaction();
        try {
            if ($existing === null) {
                $slug = self::generateUniqueSlug($pdo, $userId, $name);
                $ins = $pdo->prepare(
                    'INSERT INTO libraries (owner_user_id, source_pack_id, slug, name, image_mode, has_free_space, columns_json, template_json, call_reveal_json, fingerprint)
                     VALUES (:uid, NULL, :slug, :name, :mode, :free, :cols, :tpl, :cr, :fp)'
                );
                $ins->execute([
                    ':uid' => $userId,
                    ':slug' => $slug,
                    ':name' => $name,
                    ':mode' => $imageMode,
                    ':free' => $hasFreeSpace ? 1 : 0,
                    ':cols' => $colsJson,
                    ':tpl' => $tplJson,
                    ':cr' => $callRevealJson,
                    ':fp' => $fingerprint,
                ]);
                $libraryId = (int)$pdo->lastInsertId();
            } else {
                $slug = ((string)$existing['name'] !== $name)
                    ? self::generateUniqueSlug($pdo, $userId, $name, $libraryId)
                    : (string)$existing['slug'];

                $upd = $pdo->prepare(
                    'UPDATE libraries
                     SET slug = :slug, name = :name, image_mode = :mode, has_free_space = :free,
                         columns_json = :cols, template_json = :tpl, call_reveal_json = :cr, fingerprint = :fp
                     WHERE id = :id AND owner_user_id = :uid'
                );
                $upd->execute([
                    ':slug' => $slug,
                    ':name' => $name,
                    ':mode' => $imageMode,
                    ':free' => $hasFreeSpace ? 1 : 0,
                    ':cols' => $colsJson,
                    ':tpl' => $tplJson,
                    ':cr' => $callRevealJson,
                    ':fp' => $fingerprint,
                    ':id' => $libraryId,
                    ':uid' => $userId,
                ]);

                // Replace items cleanly
                $delItems = $pdo->prepare('DELETE FROM library_items WHERE library_id = :lid');
                $delItems->execute([':lid' => $libraryId]);

                // Clear paper seeds if explicitly requested OR if deterministic fingerprint changed
                if ($clearPaperSeeds || ((string)$existing['fingerprint'] !== '' && (string)$existing['fingerprint'] !== $fingerprint)) {
                    $delSeeds = $pdo->prepare('DELETE FROM library_paper_seeds WHERE library_id = :lid');
                    $delSeeds->execute([':lid' => $libraryId]);
                }
            }

            if (!empty($items)) {
                $insItem = $pdo->prepare(
                    'INSERT INTO library_items (library_id, item_number, label, pinned_column, image_ref, sort_order)
                     VALUES (:lid, :num, :lbl, :col, :img, :ord)'
                );
                foreach ($items as $idx => $it) {
                    $insItem->execute([
                        ':lid' => $libraryId,
                        ':num' => $it['number'],
                        ':lbl' => $it['label'],
                        ':col' => $it['column'],
                        ':img' => $it['imageRef'],
                        ':ord' => $idx + 1,
                    ]);
                }
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        $saved = self::getForUser($pdo, $userId, $libraryId);
        if ($saved === null) {
            throw new \RuntimeException('Failed to reload saved library.');
        }

        // Refresh live display snapshots for any active sessions using this library
        // so updated columns, labels, or title propagate immediately to Audience Display / Cast.
        try {
            $sessStmt = $pdo->prepare(
                "SELECT id FROM game_sessions
                 WHERE library_id = :lid AND status = 'active' AND expires_at > UTC_TIMESTAMP()"
            );
            $sessStmt->execute([':lid' => $libraryId]);
            foreach ($sessStmt->fetchAll(\PDO::FETCH_COLUMN) as $sid) {
                SessionRepo::writeDisplaySnapshot($pdo, (int)$sid, 'STATE_SYNC');
            }
        } catch (\Throwable $e) {
            // Non-fatal: library save already committed
        }

        return $saved;
    }

    /**
     * Server-side Fisher-Yates shuffle of a library's items into randomized order (1..N)
     * with auto columns (pinned_column = NULL). Allowed for user-owned libraries and for
     * imported catalog libraries whose source pack has allow_shuffle = 1 (or admins).
     *
     * @param array<string, mixed> $user
     * @return array<string, mixed>
     */
    public static function shuffleForUser(PDO $pdo, array $user, int $libraryId, bool $clearPaperSeeds = false): array
    {
        $userId = (int)$user['id'];
        $existing = self::getForUser($pdo, $userId, $libraryId);
        if ($existing === null) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }

        $isImported = $existing['sourcePackId'] !== null;
        if ($isImported && empty($existing['allowShuffle']) && !Auth::isAdmin($user)) {
            Http::json(403, ['ok' => false, 'error' => 'This catalog pack does not allow shuffling.']);
        }

        $items = is_array($existing['items'] ?? null) ? $existing['items'] : [];
        if (count($items) < 2) {
            return $existing;
        }

        for ($i = count($items) - 1; $i > 0; $i--) {
            $j = random_int(0, $i);
            $tmp = $items[$i];
            $items[$i] = $items[$j];
            $items[$j] = $tmp;
        }

        $shuffled = [];
        foreach ($items as $idx => $it) {
            $imgRef = trim((string)($it['imageRef'] ?? ''));
            $shuffled[] = [
                'number' => $idx + 1,
                'label' => (string)$it['label'],
                'column' => null,
                'imageRef' => $imgRef !== '' ? $imgRef : null,
            ];
        }

        $hasFreeSpace = !empty($existing['hasFreeSpace']);
        $fingerprint = LibraryValidation::computeFingerprint($shuffled, $hasFreeSpace);

        $pdo->beginTransaction();
        try {
            $upd = $pdo->prepare('UPDATE libraries SET fingerprint = :fp WHERE id = :id AND owner_user_id = :uid');
            $upd->execute([
                ':fp' => $fingerprint,
                ':id' => $libraryId,
                ':uid' => $userId,
            ]);

            $pdo->prepare('DELETE FROM library_items WHERE library_id = :lid')->execute([':lid' => $libraryId]);

            $insItem = $pdo->prepare(
                'INSERT INTO library_items (library_id, item_number, label, pinned_column, image_ref, sort_order)
                 VALUES (:lid, :num, :lbl, :col, :img, :ord)'
            );
            foreach ($shuffled as $idx => $it) {
                $insItem->execute([
                    ':lid' => $libraryId,
                    ':num' => $it['number'],
                    ':lbl' => $it['label'],
                    ':col' => null,
                    ':img' => $it['imageRef'],
                    ':ord' => $idx + 1,
                ]);
            }

            if ($clearPaperSeeds || ((string)$existing['fingerprint'] !== '' && (string)$existing['fingerprint'] !== $fingerprint)) {
                $pdo->prepare('DELETE FROM library_paper_seeds WHERE library_id = :lid')->execute([':lid' => $libraryId]);
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        $saved = self::getForUser($pdo, $userId, $libraryId);
        if ($saved === null) {
            throw new \RuntimeException('Failed to reload shuffled library.');
        }

        try {
            $sessStmt = $pdo->prepare(
                "SELECT id FROM game_sessions
                 WHERE library_id = :lid AND status = 'active' AND expires_at > UTC_TIMESTAMP()"
            );
            $sessStmt->execute([':lid' => $libraryId]);
            foreach ($sessStmt->fetchAll(\PDO::FETCH_COLUMN) as $sid) {
                SessionRepo::writeDisplaySnapshot($pdo, (int)$sid, 'STATE_SYNC');
            }
        } catch (\Throwable $e) {
            // Non-fatal
        }

        return $saved;
    }

    /**
     * Duplicates a user-owned library with zero paper seeds so edits never invalidate prior printed cards.
     *
     * @param array<string, mixed> $user
     * @return array<string, mixed>
     */
    public static function duplicateForUser(PDO $pdo, array $user, int $sourceLibraryId, ?string $newName = null): array
    {
        $userId = (int)$user['id'];
        self::assertQuota($pdo, $user);

        $src = self::getForUser($pdo, $userId, $sourceLibraryId);
        if ($src === null) {
            Http::json(404, ['ok' => false, 'error' => 'Source library not found.']);
        }
        if ($src['sourcePackId'] !== null && !Auth::isAdmin($user)) {
            Http::json(403, ['ok' => false, 'error' => 'Imported catalog libraries cannot be duplicated.']);
        }

        $copyName = trim((string)($newName ?? ''));
        if ($copyName === '') {
            $copyName = $src['name'] . ' (Copy)';
        }
        $copyName = mb_substr($copyName, 0, 160);
        $slug = self::generateUniqueSlug($pdo, $userId, $copyName);

        $pdo->beginTransaction();
        try {
            $ins = $pdo->prepare(
                'INSERT INTO libraries (owner_user_id, source_pack_id, slug, name, image_mode, has_free_space, columns_json, template_json, call_reveal_json, fingerprint)
                 VALUES (:uid, :spid, :slug, :name, :mode, :free, :cols, :tpl, :cr, :fp)'
            );
            $ins->execute([
                ':uid' => $userId,
                ':spid' => $src['sourcePackId'],
                ':slug' => $slug,
                ':name' => $copyName,
                ':mode' => $src['imageMode'],
                ':free' => $src['hasFreeSpace'] ? 1 : 0,
                ':cols' => json_encode($src['columns'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ':tpl' => json_encode($src['template'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ':cr' => json_encode($src['callReveal'] ?? LibraryValidation::DEFAULT_CALL_REVEAL, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ':fp' => $src['fingerprint'],
            ]);
            $newId = (int)$pdo->lastInsertId();

            if (!empty($src['items'])) {
                $insItem = $pdo->prepare(
                    'INSERT INTO library_items (library_id, item_number, label, pinned_column, image_ref, sort_order)
                     VALUES (:lid, :num, :lbl, :col, :img, :ord)'
                );
                foreach ($src['items'] as $idx => $it) {
                    $insItem->execute([
                        ':lid' => $newId,
                        ':num' => (int)$it['number'],
                        ':lbl' => (string)$it['label'],
                        ':col' => $it['column'],
                        ':img' => $it['imageRef'] !== '' ? $it['imageRef'] : null,
                        ':ord' => $idx + 1,
                    ]);
                }
            }
            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        $copy = self::getForUser($pdo, $userId, $newId);
        if ($copy === null) {
            throw new \RuntimeException('Failed to load duplicated library.');
        }
        return $copy;
    }

    public static function deleteForUser(PDO $pdo, int $userId, int $libraryId): void
    {
        $stmt = $pdo->prepare('DELETE FROM libraries WHERE id = :id AND owner_user_id = :uid');
        $stmt->execute([':id' => $libraryId, ':uid' => $userId]);
        if ($stmt->rowCount() === 0) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }
    }

    /**
     * @param array<int, mixed> $rawSeeds
     * @return array{added: int, total: int, paperSeeds: array<int, int>, paperSeedMeta: object, activePaperSeeds: int, paperSeedsMax: ?int}
     */
    public static function registerPaperSeeds(
        PDO $pdo,
        int $userId,
        int $libraryId,
        array $rawSeeds,
        ?string $batchLabel = null,
        bool $hasFreeSpace = true,
        ?int $maxActiveSeeds = null
    ): array {
        $chk = $pdo->prepare('SELECT id FROM libraries WHERE id = :id AND owner_user_id = :uid LIMIT 1');
        $chk->execute([':id' => $libraryId, ':uid' => $userId]);
        if ($chk->fetch() === false) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }

        $cleanSeeds = [];
        foreach ($rawSeeds as $s) {
            $n = (int)$s;
            if ($n > 0) {
                $cleanSeeds[$n] = true;
            }
        }
        $batch = $batchLabel !== null ? mb_substr(trim($batchLabel), 0, 160) : null;
        if ($batch === '') {
            $batch = null;
        }
        $freeInt = $hasFreeSpace ? 1 : 0;

        if ($maxActiveSeeds !== null && !empty($cleanSeeds)) {
            $cntStmt = $pdo->prepare('SELECT COUNT(*) FROM library_paper_seeds WHERE owner_user_id = :uid AND expired_at IS NULL');
            $cntStmt->execute([':uid' => $userId]);
            $currentActive = (int)$cntStmt->fetchColumn();

            $seedKeys = array_keys($cleanSeeds);
            $placeholders = implode(',', array_fill(0, count($seedKeys), '?'));
            $ovStmt = $pdo->prepare(
                "SELECT COUNT(*) FROM library_paper_seeds WHERE library_id = ? AND owner_user_id = ? AND expired_at IS NULL AND seed IN ($placeholders)"
            );
            $ovStmt->execute(array_merge([$libraryId, $userId], $seedKeys));
            $overlapActive = (int)$ovStmt->fetchColumn();

            $netNew = count($seedKeys) - $overlapActive;
            if ($currentActive + $netNew > $maxActiveSeeds) {
                Http::json(403, [
                    'ok' => false,
                    'error' => "Active paper seed limit reached ($currentActive / $maxActiveSeeds). Expire an old bundle to free up space.",
                ]);
            }
        }

        $added = 0;
        if (!empty($cleanSeeds)) {
            $pdo->beginTransaction();
            try {
                $ins = $pdo->prepare(
                    'INSERT IGNORE INTO library_paper_seeds (library_id, owner_user_id, seed, batch_label, has_free_space) VALUES (:lid, :uid, :seed, :batch, :free)'
                );
                foreach (array_keys($cleanSeeds) as $seed) {
                    $ins->execute([':lid' => $libraryId, ':uid' => $userId, ':seed' => $seed, ':batch' => $batch, ':free' => $freeInt]);
                    $added += $ins->rowCount();
                }
                $pdo->commit();
            } catch (\Throwable $e) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                throw $e;
            }
        }

        $sel = $pdo->prepare('SELECT seed, has_free_space FROM library_paper_seeds WHERE library_id = :lid AND expired_at IS NULL ORDER BY id ASC');
        $sel->execute([':lid' => $libraryId]);
        $all = [];
        $meta = [];
        foreach ($sel->fetchAll() as $r) {
            $sInt = (int)$r['seed'];
            $all[] = $sInt;
            $meta[(string)$sInt] = ['hasFreeSpace' => !isset($r['has_free_space']) || !empty($r['has_free_space'])];
        }

        $activeCntStmt = $pdo->prepare('SELECT COUNT(*) FROM library_paper_seeds WHERE owner_user_id = :uid AND expired_at IS NULL');
        $activeCntStmt->execute([':uid' => $userId]);
        $activePaperSeeds = (int)$activeCntStmt->fetchColumn();

        return [
            'added' => $added,
            'total' => count($all),
            'paperSeeds' => $all,
            'paperSeedMeta' => (object)$meta,
            'activePaperSeeds' => $activePaperSeeds,
            'paperSeedsMax' => $maxActiveSeeds,
        ];
    }

    /**
     * Lists paper seed bundles grouped by batch_label for a user-owned library.
     *
     * @return array<int, array<string, mixed>>
     */
    public static function listPaperSeedBundles(PDO $pdo, int $userId, int $libraryId): array
    {
        $chk = $pdo->prepare('SELECT id FROM libraries WHERE id = :id AND owner_user_id = :uid LIMIT 1');
        $chk->execute([':id' => $libraryId, ':uid' => $userId]);
        if ($chk->fetch() === false) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }

        $stmt = $pdo->prepare(
            "SELECT
                COALESCE(NULLIF(TRIM(batch_label), ''), '(Unlabeled Batch)') AS display_label,
                COALESCE(NULLIF(TRIM(batch_label), ''), '') AS raw_label,
                COUNT(*) AS seed_count,
                MIN(has_free_space) AS has_free_space,
                MIN(created_at) AS created_at
             FROM library_paper_seeds
             WHERE library_id = :lid AND owner_user_id = :uid AND expired_at IS NULL
             GROUP BY
                COALESCE(NULLIF(TRIM(batch_label), ''), '(Unlabeled Batch)'),
                COALESCE(NULLIF(TRIM(batch_label), ''), '')
             ORDER BY created_at DESC, display_label ASC"
        );
        $stmt->execute([':lid' => $libraryId, ':uid' => $userId]);

        $out = [];
        foreach ($stmt->fetchAll() as $r) {
            $out[] = [
                'batchLabel' => (string)$r['raw_label'],
                'displayLabel' => (string)$r['display_label'],
                'seedCount' => (int)$r['seed_count'],
                'hasFreeSpace' => !empty($r['has_free_space']),
                'createdAt' => $r['created_at'],
                'expiredAt' => null,
                'isExpired' => false,
            ];
        }
        return $out;
    }

    /**
     * Returns the exact deterministic seed IDs and metadata for a single paper seed bundle.
     *
     * @return array{batchLabel: string, displayLabel: string, hasFreeSpace: bool, seeds: array<int, int>, isExpired: bool}
     */
    public static function getPaperSeedBundleSeeds(
        PDO $pdo,
        int $userId,
        int $libraryId,
        string $batchLabel
    ): array {
        $chk = $pdo->prepare('SELECT id FROM libraries WHERE id = :id AND owner_user_id = :uid LIMIT 1');
        $chk->execute([':id' => $libraryId, ':uid' => $userId]);
        if ($chk->fetch() === false) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }

        $trim = trim($batchLabel);
        $isUnlabeled = ($trim === '' || $trim === '(Unlabeled Batch)');

        if ($isUnlabeled) {
            $stmt = $pdo->prepare(
                "SELECT seed, has_free_space, expired_at
                 FROM library_paper_seeds
                 WHERE library_id = :lid AND owner_user_id = :uid
                   AND (batch_label IS NULL OR TRIM(batch_label) = '')
                 ORDER BY id ASC"
            );
            $stmt->execute([':lid' => $libraryId, ':uid' => $userId]);
        } else {
            $stmt = $pdo->prepare(
                "SELECT seed, has_free_space, expired_at
                 FROM library_paper_seeds
                 WHERE library_id = :lid AND owner_user_id = :uid
                   AND TRIM(batch_label) = :lbl
                 ORDER BY id ASC"
            );
            $stmt->execute([':lid' => $libraryId, ':uid' => $userId, ':lbl' => $trim]);
        }

        $rows = $stmt->fetchAll();
        if (empty($rows)) {
            Http::json(404, ['ok' => false, 'error' => 'Paper seed bundle not found.']);
        }

        $seeds = [];
        $hasFreeSpace = true;
        $allExpired = true;
        foreach ($rows as $idx => $r) {
            $seeds[] = (int)$r['seed'];
            if ($idx === 0) {
                $hasFreeSpace = !isset($r['has_free_space']) || !empty($r['has_free_space']);
            }
            if ($r['expired_at'] === null) {
                $allExpired = false;
            }
        }

        return [
            'batchLabel' => $isUnlabeled ? '' : $trim,
            'displayLabel' => $isUnlabeled ? '(Unlabeled Batch)' : $trim,
            'hasFreeSpace' => $hasFreeSpace,
            'seeds' => $seeds,
            'isExpired' => $allExpired,
        ];
    }

    /**
     * Renames an active paper seed bundle for a user-owned library.
     */
    public static function renamePaperSeedBundle(
        PDO $pdo,
        int $userId,
        int $libraryId,
        string $oldLabel,
        string $newLabel
    ): int {
        $chk = $pdo->prepare('SELECT id FROM libraries WHERE id = :id AND owner_user_id = :uid LIMIT 1');
        $chk->execute([':id' => $libraryId, ':uid' => $userId]);
        if ($chk->fetch() === false) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }

        $oldTrim = trim($oldLabel);
        $newTrim = mb_substr(trim($newLabel), 0, 160);
        if ($newTrim === '') {
            Http::json(400, ['ok' => false, 'error' => 'New bundle label is required.']);
        }

        if ($oldTrim === '' || $oldTrim === '(Unlabeled Batch)') {
            $upd = $pdo->prepare(
                "UPDATE library_paper_seeds
                 SET batch_label = :newLabel
                 WHERE library_id = :lid AND owner_user_id = :uid AND expired_at IS NULL
                   AND (batch_label IS NULL OR TRIM(batch_label) = '')"
            );
            $upd->execute([
                ':newLabel' => $newTrim,
                ':lid' => $libraryId,
                ':uid' => $userId,
            ]);
        } else {
            $upd = $pdo->prepare(
                "UPDATE library_paper_seeds
                 SET batch_label = :newLabel
                 WHERE library_id = :lid AND owner_user_id = :uid AND expired_at IS NULL
                   AND TRIM(batch_label) = :oldLabel"
            );
            $upd->execute([
                ':newLabel' => $newTrim,
                ':lid' => $libraryId,
                ':uid' => $userId,
                ':oldLabel' => $oldTrim,
            ]);
        }
        return $upd->rowCount();
    }

    /**
     * Permanently deletes all rows for a single paper seed bundle owned by $userId.
     * Soft-expire / restore is intentionally unsupported.
     *
     * @return array{deletedCount: int, updated: int, expired: bool, activePaperSeeds: int, paperSeedsMax: ?int, paperSeeds: array<int, int>, paperSeedMeta: object}
     */
    public static function setPaperSeedBundleExpired(
        PDO $pdo,
        int $userId,
        int $libraryId,
        string $batchLabel,
        bool $expired,
        ?int $maxActiveSeeds = null
    ): array {
        if (!$expired) {
            Http::json(400, [
                'ok' => false,
                'error' => 'Expired bundles are permanently deleted and cannot be restored.',
            ]);
        }

        $chk = $pdo->prepare('SELECT id FROM libraries WHERE id = :id AND owner_user_id = :uid LIMIT 1');
        $chk->execute([':id' => $libraryId, ':uid' => $userId]);
        if ($chk->fetch() === false) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }

        $trim = trim($batchLabel);
        $isUnlabeled = ($trim === '' || $trim === '(Unlabeled Batch)');

        if ($isUnlabeled) {
            $del = $pdo->prepare(
                "DELETE FROM library_paper_seeds
                 WHERE library_id = :lid AND owner_user_id = :uid
                   AND (batch_label IS NULL OR TRIM(batch_label) = '')"
            );
            $del->execute([':lid' => $libraryId, ':uid' => $userId]);
        } else {
            $del = $pdo->prepare(
                "DELETE FROM library_paper_seeds
                 WHERE library_id = :lid AND owner_user_id = :uid
                   AND TRIM(batch_label) = :lbl"
            );
            $del->execute([':lid' => $libraryId, ':uid' => $userId, ':lbl' => $trim]);
        }
        $deletedCount = $del->rowCount();

        $sel = $pdo->prepare('SELECT seed, has_free_space FROM library_paper_seeds WHERE library_id = :lid AND expired_at IS NULL ORDER BY id ASC');
        $sel->execute([':lid' => $libraryId]);
        $all = [];
        $meta = [];
        foreach ($sel->fetchAll() as $r) {
            $sInt = (int)$r['seed'];
            $all[] = $sInt;
            $meta[(string)$sInt] = ['hasFreeSpace' => !isset($r['has_free_space']) || !empty($r['has_free_space'])];
        }

        $activeCntStmt = $pdo->prepare('SELECT COUNT(*) FROM library_paper_seeds WHERE owner_user_id = :uid AND expired_at IS NULL');
        $activeCntStmt->execute([':uid' => $userId]);
        $activePaperSeeds = (int)$activeCntStmt->fetchColumn();

        return [
            'deletedCount' => $deletedCount,
            'updated' => $deletedCount,
            'expired' => true,
            'activePaperSeeds' => $activePaperSeeds,
            'paperSeedsMax' => $maxActiveSeeds,
            'paperSeeds' => $all,
            'paperSeedMeta' => (object)$meta,
        ];
    }

    public static function clearPaperSeeds(PDO $pdo, int $userId, int $libraryId): int
    {
        $chk = $pdo->prepare('SELECT id FROM libraries WHERE id = :id AND owner_user_id = :uid LIMIT 1');
        $chk->execute([':id' => $libraryId, ':uid' => $userId]);
        if ($chk->fetch() === false) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }
        $del = $pdo->prepare('DELETE FROM library_paper_seeds WHERE library_id = :lid');
        $del->execute([':lid' => $libraryId]);
        return $del->rowCount();
    }

    /**
     * Updates only call_reveal_json for a library owned by $userId (works for both owned and imported catalog libraries).
     *
     * @param array<string, mixed> $input
     * @return array{libraryId: int, callReveal: array<string, bool>}
     */
    public static function updateCallReveal(PDO $pdo, int $userId, int $libraryId, array $input): array
    {
        $lib = self::getForUser($pdo, $userId, $libraryId);
        if ($lib === null) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }
        $current = is_array($lib['callReveal'] ?? null)
            ? $lib['callReveal']
            : LibraryValidation::DEFAULT_CALL_REVEAL;
        $patch = is_array($input['callReveal'] ?? null) ? $input['callReveal'] : $input;
        $normalized = LibraryValidation::normalizeCallReveal($patch, $current);

        $upd = $pdo->prepare('UPDATE libraries SET call_reveal_json = :cr WHERE id = :id AND owner_user_id = :uid');
        $upd->execute([
            ':cr' => json_encode($normalized, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
            ':id' => $libraryId,
            ':uid' => $userId,
        ]);

        return [
            'libraryId' => $libraryId,
            'callReveal' => $normalized,
        ];
    }
}
