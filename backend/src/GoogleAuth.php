<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Zero-dependency Google ID Token (JWT) verifier using Google's public JWKS certs
 * and PHP's OpenSSL extension. Supports caching Google's public keys in sys_get_temp_dir().
 */
final class GoogleAuth
{
    private const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
    private const JWKS_CACHE_TTL = 3600; // 1 hour

    /**
     * Returns the configured Google OAuth 2.0 Web Client ID, or empty string if disabled.
     */
    public static function clientId(?PDO $pdo = null): string
    {
        if ($pdo instanceof PDO) {
            return SettingsRepo::getEffectiveGoogleClientId($pdo);
        }
        return trim((string)Config::get('google_client_id', ''));
    }

    /**
     * Verifies a Google Sign-In ID token (JWT) and returns normalized claims.
     * Throws / responds with HTTP 401/503 on failure.
     *
     * @return array{sub: string, email: string, emailVerified: bool, name: string, picture: string}
     */
    public static function verifyIdToken(string $idToken, string $expectedClientId): array
    {
        $expectedClientId = trim($expectedClientId);
        if ($expectedClientId === '') {
            Http::json(503, ['ok' => false, 'error' => 'Google Sign-In is not configured on this server.']);
        }

        $idToken = trim($idToken);
        $parts = explode('.', $idToken);
        if (count($parts) !== 3) {
            Http::json(401, ['ok' => false, 'error' => 'Invalid Google sign-in token format.']);
        }

        [$headerB64, $payloadB64, $sigB64] = $parts;
        $header = json_decode(self::base64UrlDecode($headerB64), true);
        $payload = json_decode(self::base64UrlDecode($payloadB64), true);
        $signature = self::base64UrlDecode($sigB64);

        if (!is_array($header) || !is_array($payload) || $signature === '') {
            Http::json(401, ['ok' => false, 'error' => 'Malformed Google sign-in token.']);
        }

        $alg = (string)($header['alg'] ?? '');
        $kid = (string)($header['kid'] ?? '');
        if ($alg !== 'RS256' || $kid === '') {
            Http::json(401, ['ok' => false, 'error' => 'Unsupported Google token algorithm or key ID.']);
        }

        // Verify signature against Google's JWKS (retry once with forced refresh on key rotation)
        $verified = self::verifySignatureWithJwks($headerB64 . '.' . $payloadB64, $signature, $kid, false);
        if (!$verified) {
            $verified = self::verifySignatureWithJwks($headerB64 . '.' . $payloadB64, $signature, $kid, true);
        }
        if (!$verified) {
            Http::json(401, ['ok' => false, 'error' => 'Google sign-in token signature could not be verified.']);
        }

        // Validate standard OIDC claims
        $iss = (string)($payload['iss'] ?? '');
        if ($iss !== 'https://accounts.google.com' && $iss !== 'accounts.google.com') {
            Http::json(401, ['ok' => false, 'error' => 'Invalid Google token issuer.']);
        }

        $aud = (string)($payload['aud'] ?? '');
        if (!hash_equals($expectedClientId, $aud)) {
            Http::json(401, ['ok' => false, 'error' => 'Google token audience does not match this application.']);
        }

        $now = time();
        $exp = isset($payload['exp']) ? (int)$payload['exp'] : 0;
        if ($exp <= ($now - 30)) {
            Http::json(401, ['ok' => false, 'error' => 'Google sign-in token has expired. Please try again.']);
        }

        $nbf = isset($payload['nbf']) ? (int)$payload['nbf'] : 0;
        if ($nbf > 0 && $nbf > ($now + 60)) {
            Http::json(401, ['ok' => false, 'error' => 'Google sign-in token is not valid yet.']);
        }

        $sub = trim((string)($payload['sub'] ?? ''));
        $email = strtolower(trim((string)($payload['email'] ?? '')));
        $emailVerified = !empty($payload['email_verified']) && $payload['email_verified'] !== 'false';

        if ($sub === '' || $email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            Http::json(401, ['ok' => false, 'error' => 'Google account did not return a valid email address.']);
        }
        if (!$emailVerified) {
            Http::json(403, ['ok' => false, 'error' => 'Your Google email address must be verified before signing in.']);
        }

        return [
            'sub' => $sub,
            'email' => $email,
            'emailVerified' => true,
            'name' => trim((string)($payload['name'] ?? '')),
            'picture' => trim((string)($payload['picture'] ?? '')),
        ];
    }

    private static function verifySignatureWithJwks(string $signedData, string $signature, string $kid, bool $forceRefresh): bool
    {
        $keys = self::fetchJwks($forceRefresh);
        foreach ($keys as $jwk) {
            if (!is_array($jwk) || (string)($jwk['kid'] ?? '') !== $kid) {
                continue;
            }
            if ((string)($jwk['kty'] ?? '') !== 'RSA' || empty($jwk['n']) || empty($jwk['e'])) {
                continue;
            }
            $pem = self::rsaJwkToPem((string)$jwk['n'], (string)$jwk['e']);
            if ($pem === null) {
                continue;
            }
            $res = openssl_verify($signedData, $signature, $pem, OPENSSL_ALGO_SHA256);
            return $res === 1;
        }
        return false;
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private static function fetchJwks(bool $forceRefresh): array
    {
        $cacheFile = rtrim(sys_get_temp_dir(), "/\\") . DIRECTORY_SEPARATOR . 'bingo_studio_google_jwks.json';

        if (!$forceRefresh && @is_file($cacheFile)) {
            $mtime = @filemtime($cacheFile);
            if ($mtime !== false && (time() - $mtime) < self::JWKS_CACHE_TTL) {
                $cached = @file_get_contents($cacheFile);
                if (is_string($cached) && $cached !== '') {
                    $decoded = json_decode($cached, true);
                    if (is_array($decoded) && isset($decoded['keys']) && is_array($decoded['keys'])) {
                        return $decoded['keys'];
                    }
                }
            }
        }

        $body = self::httpGet(self::JWKS_URL);
        if ($body === null || $body === '') {
            // Fall back to stale cache if Google's cert endpoint is momentarily unreachable
            if (@is_file($cacheFile)) {
                $cached = @file_get_contents($cacheFile);
                $decoded = is_string($cached) ? json_decode($cached, true) : null;
                if (is_array($decoded) && isset($decoded['keys']) && is_array($decoded['keys'])) {
                    return $decoded['keys'];
                }
            }
            Http::json(503, ['ok' => false, 'error' => 'Could not reach Google to verify your sign-in. Please try again.']);
        }

        $decoded = json_decode($body, true);
        if (!is_array($decoded) || !isset($decoded['keys']) || !is_array($decoded['keys'])) {
            Http::json(503, ['ok' => false, 'error' => 'Invalid key response from Google.']);
        }

        @file_put_contents($cacheFile, $body, LOCK_EX);
        return $decoded['keys'];
    }

    private static function httpGet(string $url): ?string
    {
        if (function_exists('curl_init')) {
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 10,
                CURLOPT_CONNECTTIMEOUT => 5,
                CURLOPT_FOLLOWLOCATION => true,
                CURLOPT_MAXREDIRS => 3,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_USERAGENT => 'BingoStudio-GoogleAuth/1.0',
            ]);
            $res = curl_exec($ch);
            $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);
            if (is_string($res) && $code >= 200 && $code < 300) {
                return $res;
            }
            return null;
        }

        $ctx = stream_context_create([
            'http' => [
                'method' => 'GET',
                'timeout' => 10,
                'header' => "User-Agent: BingoStudio-GoogleAuth/1.0\r\n",
            ],
            'ssl' => [
                'verify_peer' => true,
                'verify_peer_name' => true,
            ],
        ]);
        $res = @file_get_contents($url, false, $ctx);
        return is_string($res) ? $res : null;
    }

    /**
     * Converts an RSA JWK modulus (n) and exponent (e) into a SubjectPublicKeyInfo PEM string.
     */
    private static function rsaJwkToPem(string $nB64, string $eB64): ?string
    {
        $n = self::base64UrlDecode($nB64);
        $e = self::base64UrlDecode($eB64);
        if ($n === '' || $e === '') {
            return null;
        }

        $modulus = self::asn1EncodeInteger($n);
        $exponent = self::asn1EncodeInteger($e);
        $rsaPublicKey = self::asn1EncodeSequence($modulus . $exponent);

        // OID 1.2.840.113549.1.1.1 (rsaEncryption) + NULL
        $algorithmId = "\x30\x0d\x06\x09\x2a\x86\x48\x86\xf7\x0d\x01\x01\x01\x05\x00";
        $bitString = "\x03" . self::asn1EncodeLength(strlen($rsaPublicKey) + 1) . "\x00" . $rsaPublicKey;
        $spki = self::asn1EncodeSequence($algorithmId . $bitString);

        return "-----BEGIN PUBLIC KEY-----\n"
            . chunk_split(base64_encode($spki), 64, "\n")
            . "-----END PUBLIC KEY-----\n";
    }

    private static function asn1EncodeInteger(string $value): string
    {
        // Ensure positive integer (prepend 0x00 if MSB is set)
        if ($value === '' || (ord($value[0]) & 0x80) !== 0) {
            $value = "\x00" . $value;
        }
        return "\x02" . self::asn1EncodeLength(strlen($value)) . $value;
    }

    private static function asn1EncodeSequence(string $data): string
    {
        return "\x30" . self::asn1EncodeLength(strlen($data)) . $data;
    }

    private static function asn1EncodeLength(int $length): string
    {
        if ($length <= 0x7f) {
            return chr($length);
        }
        $temp = ltrim(pack('N', $length), "\x00");
        return chr(0x80 | strlen($temp)) . $temp;
    }

    private static function base64UrlDecode(string $input): string
    {
        $remainder = strlen($input) % 4;
        if ($remainder > 0) {
            $input .= str_repeat('=', 4 - $remainder);
        }
        $decoded = base64_decode(strtr($input, '-_', '+/'), true);
        return is_string($decoded) ? $decoded : '';
    }
}
