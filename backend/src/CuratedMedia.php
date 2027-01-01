<?php
declare(strict_types=1);

namespace BingoStudio;

/**
 * Owner-only curated image uploader for Shared Catalog Packs.
 * Regular users (role='user') are strictly blocked from calling these methods.
 * Stores vetted images in public assets/curated/<folder>/ with PHP execution disabled.
 */
final class CuratedMedia
{
    private const MAX_FILE_BYTES = 8 * 1024 * 1024; // 8 MB per image
    public const ALLOWED_MAX_RESOLUTIONS = [0, 480, 720, 1080, 1440, 2160];
    public const DEFAULT_MAX_RESOLUTION = 1080;
    private const ALLOWED_MIME_EXT = [
        'image/jpeg' => 'jpg',
        'image/png' => 'png',
        'image/webp' => 'webp',
        'image/gif' => 'gif',
    ];

    /**
     * Validates a configured max longest-edge resolution (in pixels).
     * 0 means no limit (keep original dimensions).
     */
    public static function normalizeMaxResolution(mixed $raw): int
    {
        if ($raw === null || $raw === '') {
            return self::DEFAULT_MAX_RESOLUTION;
        }
        $val = (int)$raw;
        return in_array($val, self::ALLOWED_MAX_RESOLUTIONS, true)
            ? $val
            : self::DEFAULT_MAX_RESOLUTION;
    }

    /**
     * Resolves the web-accessible root directory (bingo/ on HostMonster, or web/ in repo).
     */
    public static function webRoot(): string
    {
        // Deployed layout: bingo/src/CuratedMedia.php -> webRoot is bingo/
        $parent = dirname(__DIR__);
        if (is_dir($parent . DIRECTORY_SEPARATOR . 'api')) {
            return $parent;
        }
        // Monorepo layout: backend/src/CuratedMedia.php -> webRoot is web/
        return dirname(__DIR__, 2) . DIRECTORY_SEPARATOR . 'web';
    }

    public static function curatedBaseDir(): string
    {
        return self::webRoot() . DIRECTORY_SEPARATOR . 'assets' . DIRECTORY_SEPARATOR . 'curated';
    }

    public static function ensureCuratedDir(string $folderSlug): string
    {
        $base = self::curatedBaseDir();
        if (!is_dir($base)) {
            if (!@mkdir($base, 0755, true) && !is_dir($base)) {
                Http::json(500, ['ok' => false, 'error' => 'Could not create assets/curated directory.']);
            }
        }

        // Write hardened .htaccess disabling script execution inside assets/curated/
        $hta = $base . DIRECTORY_SEPARATOR . '.htaccess';
        if (!is_file($hta)) {
            $rules = implode("\n", [
                'Options -Indexes -ExecCGI',
                '<IfModule mod_php.c>',
                '  php_flag engine off',
                '</IfModule>',
                '<IfModule mod_headers.c>',
                '  Header set X-Content-Type-Options "nosniff"',
                '  Header set Access-Control-Allow-Origin "*"',
                '</IfModule>',
                '<FilesMatch "\.(?i:php|phtml|phar|cgi|pl|py|sh|exe|html|htm|svg)$">',
                '  Require all denied',
                '</FilesMatch>',
                '',
            ]);
            @file_put_contents($hta, $rules);
        }

        $safeFolder = LibraryValidation::slugify($folderSlug, 'curated');
        $target = $base . DIRECTORY_SEPARATOR . $safeFolder;
        if (!is_dir($target)) {
            if (!@mkdir($target, 0755, true) && !is_dir($target)) {
                Http::json(500, ['ok' => false, 'error' => 'Could not create folder for curated images.']);
            }
        }
        return $target;
    }

    private static function sanitizeFilename(string $origName, string $ext): string
    {
        $base = pathinfo($origName, PATHINFO_FILENAME);
        $clean = preg_replace('/[^a-zA-Z0-9._-]+/', '-', $base) ?? '';
        $clean = trim($clean, '.-_');
        if ($clean === '') {
            $clean = 'img-' . bin2hex(random_bytes(4));
        }
        $clean = substr($clean, 0, 80);
        return $clean . '.' . $ext;
    }

    /**
     * Detects whether a GIF file has multiple frames (animated).
     */
    private static function isAnimatedGif(string $path): bool
    {
        $fh = @fopen($path, 'rb');
        if ($fh === false) {
            return false;
        }
        $count = 0;
        while (!feof($fh) && $count < 2) {
            $chunk = fread($fh, 1024 * 100);
            if ($chunk === false) {
                break;
            }
            $count += preg_match_all('#\x00\x21\xF9\x04.{4}\x00[\x2C\x21]#s', $chunk);
        }
        fclose($fh);
        return $count > 1;
    }

    /**
     * Reads EXIF orientation for JPEGs (1 = normal, 3 = 180, 6 = 90 CW, 8 = 90 CCW).
     */
    private static function readJpegOrientation(string $path): int
    {
        if (!function_exists('exif_read_data')) {
            return 1;
        }
        $exif = @exif_read_data($path);
        if (!is_array($exif) || !isset($exif['Orientation'])) {
            return 1;
        }
        return (int)$exif['Orientation'];
    }

    /**
     * Downsamples $srcPath to fit within $targetW x $targetH and writes to $destPath.
     * Supports GD (JPEG, PNG, WebP, GIF) with Imagick fallback (and Imagick for animated GIFs).
     */
    private static function downsampleImage(
        string $srcPath,
        string $destPath,
        string $mime,
        int $targetW,
        int $targetH,
        int $exifOrientation = 1
    ): bool {
        $preferImagick = ($mime === 'image/gif' && self::isAnimatedGif($srcPath) && class_exists('Imagick'));

        if (!$preferImagick && function_exists('imagecreatetruecolor') && function_exists('imagecopyresampled')) {
            $src = match ($mime) {
                'image/jpeg' => function_exists('imagecreatefromjpeg') ? @imagecreatefromjpeg($srcPath) : false,
                'image/png' => function_exists('imagecreatefrompng') ? @imagecreatefrompng($srcPath) : false,
                'image/webp' => function_exists('imagecreatefromwebp') ? @imagecreatefromwebp($srcPath) : false,
                'image/gif' => function_exists('imagecreatefromgif') ? @imagecreatefromgif($srcPath) : false,
                default => false,
            };

            if ($src !== false) {
                try {
                    if ($mime === 'image/jpeg' && function_exists('imagerotate')) {
                        $rotated = match ($exifOrientation) {
                            3 => @imagerotate($src, 180, 0),
                            6 => @imagerotate($src, -90, 0),
                            8 => @imagerotate($src, 90, 0),
                            default => false,
                        };
                        if ($rotated !== false) {
                            imagedestroy($src);
                            $src = $rotated;
                        }
                    }

                    $srcW = imagesx($src);
                    $srcH = imagesy($src);
                    $dst = @imagecreatetruecolor($targetW, $targetH);
                    if ($dst !== false) {
                        try {
                            if ($mime === 'image/png' || $mime === 'image/webp') {
                                imagealphablending($dst, false);
                                imagesavealpha($dst, true);
                                $transparent = imagecolorallocatealpha($dst, 0, 0, 0, 127);
                                if ($transparent !== false) {
                                    imagefilledrectangle($dst, 0, 0, $targetW, $targetH, $transparent);
                                }
                            } elseif ($mime === 'image/gif') {
                                $transIdx = imagecolortransparent($src);
                                if ($transIdx >= 0) {
                                    $transColor = @imagecolorsforindex($src, $transIdx);
                                    if (is_array($transColor)) {
                                        $newIdx = imagecolorallocate(
                                            $dst,
                                            (int)$transColor['red'],
                                            (int)$transColor['green'],
                                            (int)$transColor['blue']
                                        );
                                        if ($newIdx !== false) {
                                            imagefill($dst, 0, 0, $newIdx);
                                            imagecolortransparent($dst, $newIdx);
                                        }
                                    }
                                }
                            }

                            imagecopyresampled($dst, $src, 0, 0, 0, 0, $targetW, $targetH, $srcW, $srcH);

                            $written = match ($mime) {
                                'image/jpeg' => function_exists('imagejpeg') && @imagejpeg($dst, $destPath, 85),
                                'image/png' => function_exists('imagepng') && @imagepng($dst, $destPath, 6),
                                'image/webp' => function_exists('imagewebp') && @imagewebp($dst, $destPath, 85),
                                'image/gif' => function_exists('imagegif') && @imagegif($dst, $destPath),
                                default => false,
                            };
                            if ($written && is_file($destPath)) {
                                return true;
                            }
                        } finally {
                            imagedestroy($dst);
                        }
                    }
                } finally {
                    imagedestroy($src);
                }
            }
        }

        if (class_exists('Imagick')) {
            try {
                $im = new \Imagick($srcPath);
                try {
                    if ($mime === 'image/gif' && $im->getNumberImages() > 1) {
                        $im = $im->coalesceImages();
                        foreach ($im as $frame) {
                            $frame->thumbnailImage($targetW, $targetH, true);
                        }
                        $im = $im->deconstructImages();
                        $im->writeImages($destPath, true);
                    } else {
                        if (method_exists($im, 'autoOrient')) {
                            $im->autoOrient();
                        }
                        $im->thumbnailImage($targetW, $targetH, true);
                        if ($mime === 'image/jpeg' || $mime === 'image/webp') {
                            $im->setImageCompressionQuality(85);
                        }
                        $im->writeImage($destPath);
                    }
                    if (is_file($destPath)) {
                        return true;
                    }
                } finally {
                    $im->clear();
                    $im->destroy();
                }
            } catch (\Throwable $e) {
                error_log('[bingo-studio curated downsample] Imagick failed: ' . $e->getMessage());
            }
        }

        return false;
    }

    /**
     * Stores an image into $targetDir/$filename.
     * When $maxResolution > 0 and max(width, height) > $maxResolution, saves the full-res
     * file into $targetDir/originals/$filename and writes a downsampled copy to $targetDir/$filename.
     *
     * @return array{
     *   destPath: string,
     *   size: int,
     *   downsampled: bool,
     *   width: int,
     *   height: int,
     *   originalWidth: int,
     *   originalHeight: int,
     *   originalPath: ?string
     * }
     */
    public static function processAndStoreImage(
        string $srcPath,
        string $targetDir,
        string $filename,
        string $mime,
        int $maxResolution = 0,
        bool $isUploadedFile = false
    ): array {
        $destPath = $targetDir . DIRECTORY_SEPARATOR . $filename;
        $info = function_exists('getimagesize') ? @getimagesize($srcPath) : false;
        $origW = is_array($info) ? (int)($info[0] ?? 0) : 0;
        $origH = is_array($info) ? (int)($info[1] ?? 0) : 0;

        $exifOrientation = ($mime === 'image/jpeg') ? self::readJpegOrientation($srcPath) : 1;
        if (in_array($exifOrientation, [5, 6, 7, 8], true)) {
            [$origW, $origH] = [$origH, $origW];
        }

        $needsDownsample = ($maxResolution > 0 && $origW > 0 && $origH > 0 && max($origW, $origH) > $maxResolution);

        $moveOrCopy = static function (string $from, string $to) use ($isUploadedFile): bool {
            return $isUploadedFile ? @move_uploaded_file($from, $to) : @copy($from, $to);
        };
        $makeReadable = static function (string $path): void {
            @chmod($path, 0644); // NOSONAR: public curated image asset served directly by Apache
        };

        if ($needsDownsample) {
            $originalsDir = $targetDir . DIRECTORY_SEPARATOR . 'originals';
            if (!is_dir($originalsDir) && !@mkdir($originalsDir, 0755, true) && !is_dir($originalsDir)) {
                Http::json(500, ['ok' => false, 'error' => 'Could not create originals folder for curated images.']);
            }
            $origDest = $originalsDir . DIRECTORY_SEPARATOR . $filename;
            if (!$moveOrCopy($srcPath, $origDest)) {
                Http::json(500, ['ok' => false, 'error' => 'Failed to save original image "' . $filename . '".']);
            }
            $makeReadable($origDest);

            $scale = $maxResolution / max($origW, $origH);
            $targetW = max(1, (int)round($origW * $scale));
            $targetH = max(1, (int)round($origH * $scale));

            if (self::downsampleImage($origDest, $destPath, $mime, $targetW, $targetH, $exifOrientation)) {
                $makeReadable($destPath);
                return [
                    'destPath' => $destPath,
                    'size' => (int)@filesize($destPath),
                    'downsampled' => true,
                    'width' => $targetW,
                    'height' => $targetH,
                    'originalWidth' => $origW,
                    'originalHeight' => $origH,
                    'originalPath' => $origDest,
                ];
            }

            // Downsampling unavailable or failed — fall back to storing the full image directly
            if (!@rename($origDest, $destPath)) {
                @copy($origDest, $destPath);
                @unlink($origDest);
            }
            $makeReadable($destPath);
            return [
                'destPath' => $destPath,
                'size' => (int)@filesize($destPath),
                'downsampled' => false,
                'width' => $origW,
                'height' => $origH,
                'originalWidth' => $origW,
                'originalHeight' => $origH,
                'originalPath' => null,
            ];
        }

        if (!$moveOrCopy($srcPath, $destPath)) {
            Http::json(500, ['ok' => false, 'error' => 'Failed to save uploaded image "' . $filename . '".']);
        }
        $makeReadable($destPath);

        return [
            'destPath' => $destPath,
            'size' => (int)@filesize($destPath),
            'downsampled' => false,
            'width' => $origW,
            'height' => $origH,
            'originalWidth' => $origW,
            'originalHeight' => $origH,
            'originalPath' => null,
        ];
    }

    /**
     * Handles single or multi-file upload from $_FILES['files'] (or $_FILES['file']).
     *
     * @return array<int, array<string, mixed>>
     */
    public static function handleUpload(string $folderSlug, int $maxResolution = 0): array
    {
        $safeFolder = LibraryValidation::slugify($folderSlug, 'curated');
        $targetDir = self::ensureCuratedDir($safeFolder);

        $normalized = [];
        if (isset($_FILES['files']) && is_array($_FILES['files']['name'])) {
            $count = count($_FILES['files']['name']);
            for ($i = 0; $i < $count; $i++) {
                $normalized[] = [
                    'name' => (string)$_FILES['files']['name'][$i],
                    'tmp_name' => (string)$_FILES['files']['tmp_name'][$i],
                    'error' => (int)$_FILES['files']['error'][$i],
                    'size' => (int)$_FILES['files']['size'][$i],
                ];
            }
        } elseif (isset($_FILES['file']) && is_array($_FILES['file'])) {
            $normalized[] = [
                'name' => (string)($_FILES['file']['name'] ?? ''),
                'tmp_name' => (string)($_FILES['file']['tmp_name'] ?? ''),
                'error' => (int)($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE),
                'size' => (int)($_FILES['file']['size'] ?? 0),
            ];
        }

        if (empty($normalized)) {
            Http::json(400, ['ok' => false, 'error' => 'No image files received.']);
        }
        if (count($normalized) > 60) {
            Http::json(400, ['ok' => false, 'error' => 'Upload at most 60 images per batch.']);
        }

        $finfo = function_exists('finfo_open') ? @finfo_open(FILEINFO_MIME_TYPE) : false;
        $uploaded = [];

        foreach ($normalized as $f) {
            if ($f['error'] !== UPLOAD_ERR_OK || !is_uploaded_file($f['tmp_name'])) {
                continue;
            }
            if ($f['size'] <= 0 || $f['size'] > self::MAX_FILE_BYTES) {
                Http::json(400, ['ok' => false, 'error' => 'Image "' . $f['name'] . '" exceeds 8 MB limit.']);
            }

            // Magic-byte MIME verification (never trust client header/extension)
            $mime = '';
            if ($finfo !== false) {
                $detected = @finfo_file($finfo, $f['tmp_name']);
                if (is_string($detected)) {
                    $mime = strtolower(trim($detected));
                }
            }
            if ($mime === '' && function_exists('getimagesize')) {
                $info = @getimagesize($f['tmp_name']);
                if (is_array($info) && !empty($info['mime'])) {
                    $mime = strtolower((string)$info['mime']);
                }
            }
            if (!isset(self::ALLOWED_MIME_EXT[$mime])) {
                Http::json(400, ['ok' => false, 'error' => 'Unsupported image type for "' . $f['name'] . '". Only JPG, PNG, WebP, and GIF are allowed.']);
            }

            $ext = self::ALLOWED_MIME_EXT[$mime];
            $filename = self::sanitizeFilename($f['name'], $ext);
            $stored = self::processAndStoreImage(
                $f['tmp_name'],
                $targetDir,
                $filename,
                $mime,
                $maxResolution,
                true
            );

            $entry = [
                'filename' => $filename,
                'originalName' => $f['name'],
                'imageRef' => 'assets/curated/' . $safeFolder . '/' . $filename,
                'size' => $stored['size'],
                'downsampled' => $stored['downsampled'],
                'width' => $stored['width'],
                'height' => $stored['height'],
            ];
            if ($stored['downsampled']) {
                $entry['originalRef'] = 'assets/curated/' . $safeFolder . '/originals/' . $filename;
                $entry['originalWidth'] = $stored['originalWidth'];
                $entry['originalHeight'] = $stored['originalHeight'];
            }
            $uploaded[] = $entry;
        }

        if ($finfo !== false) {
            @finfo_close($finfo);
        }

        if (empty($uploaded)) {
            Http::json(400, ['ok' => false, 'error' => 'No valid image files were uploaded.']);
        }

        return $uploaded;
    }

    /**
     * Lists uploaded curated images inside a folder (or across all folders if empty).
     *
     * @return array<int, array{folder: string, filename: string, imageRef: string, size: int}>
     */
    public static function listImages(string $folderSlug = ''): array
    {
        $base = self::curatedBaseDir();
        if (!is_dir($base)) {
            return [];
        }

        $folders = [];
        if ($folderSlug !== '') {
            $safe = LibraryValidation::slugify($folderSlug, 'curated');
            if (is_dir($base . DIRECTORY_SEPARATOR . $safe)) {
                $folders[] = $safe;
            }
        } else {
            foreach (@scandir($base) ?: [] as $entry) {
                if ($entry === '.' || $entry === '..') {
                    continue;
                }
                if (is_dir($base . DIRECTORY_SEPARATOR . $entry)) {
                    $folders[] = $entry;
                }
            }
        }

        $out = [];
        foreach ($folders as $f) {
            $dir = $base . DIRECTORY_SEPARATOR . $f;
            foreach (@scandir($dir) ?: [] as $name) {
                if ($name === '.' || $name === '..' || !preg_match('/\.(?:jpe?g|png|webp|gif)$/i', $name)) {
                    continue;
                }
                $full = $dir . DIRECTORY_SEPARATOR . $name;
                if (!is_file($full)) {
                    continue;
                }
                $out[] = [
                    'folder' => $f,
                    'filename' => $name,
                    'imageRef' => 'assets/curated/' . $f . '/' . $name,
                    'size' => (int)@filesize($full),
                ];
            }
        }
        return $out;
    }
}
