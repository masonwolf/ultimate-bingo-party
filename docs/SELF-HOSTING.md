# Self-Hosting Guide — Ultimate Bingo Party (Open-Core / No-Pro)

This guide covers deploying **Ultimate Bingo Party** (`bingo-studio`) on your own server **without** the commercial `ultimate-bingo-pro` plugin, verifying the deployment with automated smoke tests, and building the standalone Android Caller APK pointed at your domain.

## 1. Requirements

- PHP 8.2+ with `pdo_mysql`, `openssl`, `mbstring`, `json`, `curl`, and `zip` extensions
- MySQL 8.0+ / MariaDB 10.6+ (`utf8mb4` InnoDB)
- Apache with `mod_rewrite` enabled (for `.htaccess` routing) and HTTPS / TLS certificate
- Node.js 18+ (optional, for running automated smoke tests)
- JDK 17 + Android SDK (optional, for building your own Android Caller APK)

## 2. Server Layout & Secrets Setup

Keep database credentials and encryption keys **outside** your public web root (`public_html/`).

1. Create a secrets folder above your web root:
   ```text
   /home/<user>/bingo-secrets/config.php   (chmod 0600)
   ```
   `backend/src/Config.php` searches up to 6 parent directories above `DOCUMENT_ROOT` and `__DIR__` for `bingo-secrets/config.php`. You can also set the Apache env var `BINGO_CONFIG_PATH` to point directly to your file (fail-closed: if `BINGO_CONFIG_PATH` is set and missing, it will **not** fall back to a parent `bingo-secrets/config.php` — important on shared hosting accounts hosting multiple UBP instances), or use `backend/config.local.php` for local dev.
2. Copy [`backend/config.example.php`](../backend/config.example.php) into `config.php` and fill in:
   - `db_host`, `db_port`, `db_name`, `db_user`, `db_pass`
   - `app_secret` — 64-hex-character random key (`php -r "echo bin2hex(random_bytes(32));"`)
   - `app_encryption_key` — 64-hex-character random key for AES-256-GCM encryption of SMTP/Stripe secrets stored in `site_settings`
   - Optional: `cast_app_id` (if you register your own Google Cast Custom Web Receiver)

## 3. Upload Application Files

Upload the following directories/files to your domain's web root (do **not** upload a `plugins/pro/` directory):

| Local Path | Remote Path |
| --- | --- |
| `backend/src/` | `src/` |
| `backend/public/api/v1/` | `api/v1/` |
| `web/shared/` | `shared/` |
| `web/studio/` | `studio/` |
| `web/display/` | `display/` |
| `web/cast-receiver/` | `cast-receiver/` |
| `web/admin/` | `admin/` |
| `web/assets/badges/` | `assets/badges/` |
| `web/assets/curated/` | `assets/curated/` |
| `web/.htaccess` | `.htaccess` |
| `web/.well-known/assetlinks.json` | `.well-known/assetlinks.json` |
| `web/favicon.svg` | `favicon.svg` |
| `web/delete-account.html` | `delete-account.html` |
| `web/play/play.html` | `play.html` |
| `web/play/play.css` | `play/play.css` |
| `web/play/play.js` | `play/play.js` |

### First-Run Setup

1. Visit `https://<your-domain>/api/v1/health` — it automatically creates all required InnoDB tables (`001`–`014`) and returns `"ok": true, "database": "connected"`.
2. Visit `https://<your-domain>/login` — the first account registered becomes the **Owner** account.
3. Complete mandatory Authenticator App (TOTP 2FA) setup for the Owner account.
4. Open **Admin → Settings → Site Branding** and confirm your **Primary Domain** (`<your-domain>`), Site Name, Tagline, Logo, and Colors.

## 4. Domain & Hardcoded Locations Reference

Most URLs automatically follow your **Primary Domain** setting (defaulting to the request's `HTTP_HOST` / browser `window.location.host`). The few places that require manual configuration when changing domains are:

| Location | What to Update |
| --- | --- |
| **Admin → Settings → Site Branding** | Set `Primary Domain`, `Site Name`, `Tagline`, `Email From` |
| `web/.well-known/assetlinks.json` | Update Android `package_name` and `sha256_cert_fingerprints` for your signed APK |
| `web/cast-receiver/` & `config.php` (`cast_app_id`) | Optional: register your own Google Cast Custom Web Receiver App ID pointing to `https://<your-domain>/cast-receiver/` |
| `android/app/build.gradle.kts` (`selfHosted` build type) | Pass Gradle properties (`-PubpHost`, `-PubpAppName`, `-PubpAppIdSuffix`, `-PubpCastAppId`) — see Section 6 |
| `web/play/play.html` (`Powered by Ultimate Bingo Party`) | Required attribution per [`NOTICE`](../NOTICE) — leave intact |

## 5. Smoke Testing (No-Pro Mode)

Run the API & functional smoke suite with `EXPECT_PRO=false`:

```powershell
$env:EXPECT_PRO = "false"
$env:BASE_URL = "https://spotlightbingo.com"
node tests/smoke.mjs
```

In no-Pro mode, the suite verifies that:
- All core static routes, health checks, branding, auth guardrails, and protected endpoints work.
- All `/api/v1/pro/*` commercial plugin routes return `404` (confirming no Pro plugin is installed).

## 6. Building the Standalone Android App (No Pro Features)

Use [`build-selfhosted-apk.ps1`](../build-selfhosted-apk.ps1) to compile the `selfHosted` build type (`PRO_FEATURES_ENABLED = false`) pointed at any domain:

```powershell
powershell.exe -ExecutionPolicy Bypass -File .\build-selfhosted-apk.ps1 `
  -Domain "spotlightbingo.com" `
  -AppName "Spotlight Bingo" `
  -AppIdSuffix ".spotlight"
```

Output APK: `android/app/build/outputs/apk/selfHosted/app-selfHosted.apk`

Optional flags:
- `-CastAppId "<id>"` — embeds your Google Cast Custom Web Receiver App ID.
- `-Install` — installs directly onto a connected `adb` device.

### Release Signing for Distribution

The `selfHosted` build type inherits from `release` (currently using the debug keystore for local sideload testing). Before distributing to end users or publishing to Google Play, configure your own release keystore in `android/app/build.gradle.kts` and update `web/.well-known/assetlinks.json` with your signing certificate's SHA-256 fingerprint.
