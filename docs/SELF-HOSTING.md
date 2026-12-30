# Ultimate Bingo Party — Self-Hosting & Installation Guide

This archive is the complete, standalone (open-core, no-Pro-plugin) server package for **Ultimate Bingo Party**. No Composer install, build step, or manual SQL import is required — the database schema initializes automatically on the first API request.

## License & Attribution

Licensed under the **Ultimate Bingo Party Software License Agreement (EULA)** (see `LICENSE.md` — 1 live production domain per purchased Commercial Self-Hosted License; redistribution, resale, and competing SaaS/hosting services prohibited).
Deployments must keep the `"Powered by Ultimate Bingo Party"` footer on printed cards, link on electronic player cards, and attribution/QR on End Session screens intact unless covered by a written White-Label Addendum (see `NOTICE`).

## 1. Archive Layout

The archive is already structured for your web root. Do **not** upload `config.example.php`, `README.md`, `LICENSE.md`, `NOTICE`, or `docs/` to a public URL if you prefer keeping docs off your web server (leaving `README.md` / `docs/` out of `public_html` is recommended; keep `config.php` strictly outside `public_html`).

```text
.htaccess                  # Apache routing, HTTPS redirect, security headers (DOTFILE — do not skip!)
.well-known/
  assetlinks.json          # Optional Android App Links verification (DOTFILE dir — do not skip!)
admin/                     # Admin Portal (/admin/)
api/v1/                    # Versioned REST API (/api/v1/)
assets/
  badges/                  # Shared UI badges
  curated/                 # Royalty-free starter pack images
cast-receiver/             # Optional Google Cast Custom Web Receiver (/cast-receiver/)
delete-account.html        # Account deletion info page
display/                   # 2-screen Audience / TV Display (/display/)
favicon.svg
play/                      # Player card CSS/JS assets
play.html                  # Player join/card page (/)
shared/                    # Shared JS modules (PRNG, card renderer, PDF builder, sync, branding)
src/                       # Private PHP classes (blocked from direct HTTP access via .htaccess)
studio/                    # Web Studio & Live Caller (/studio/)
config.example.php         # Secrets & DB template (COPY outside public_html as config.php)
```

## 2. Requirements

- **PHP 8.2+** with extensions: `pdo_mysql`, `openssl`, `mbstring`, `json`, `curl`, `zip`
- **MySQL 8.0+** or **MariaDB 10.6+** (`utf8mb4` InnoDB)
- **Apache** with `mod_rewrite` enabled (`.htaccess` required for `/login`, `/studio/`, `/admin/`, `/api/v1/health`, and 3-letter join codes)
- **HTTPS / TLS** certificate for your domain

## 3. Step-by-Step Installation

### Step 1: Create a Database

Create an empty MySQL database and database user with **ALL PRIVILEGES** on that database. You do **not** need to import any `.sql` files — tables are created automatically on the first request to `/api/v1/health`.

### Step 2: Create `config.php` Outside Your Web Root

**Never** place `config.php` inside `public_html/` or commit it to Git.

1. Create a secrets folder above your web root:
   ```bash
   mkdir -p /path/outside/public_html/bingo-secrets
   chmod 700 /path/outside/public_html/bingo-secrets
   ```
   `src/Config.php` automatically searches up to **6 parent directories** above `DOCUMENT_ROOT` and `__DIR__` for `bingo-secrets/config.php`.
2. Generate two random 64-hex-character keys:
   ```bash
   php -r "echo bin2hex(random_bytes(32)) . PHP_EOL;"
   php -r "echo bin2hex(random_bytes(32)) . PHP_EOL;"
   ```
3. Copy `config.example.php` to `bingo-secrets/config.php`, set permissions `chmod 600`, and fill in:
   ```php
   <?php
   return [
       'app_env' => 'production',

       'db_host' => 'localhost',
       'db_port' => 3306,
       'db_name' => 'YOUR_DATABASE_NAME',
       'db_user' => 'YOUR_DATABASE_USER',
       'db_pass' => 'YOUR_DATABASE_PASSWORD',
       'db_charset' => 'utf8mb4',

       // First random 64-hex key
       'app_secret' => 'REPLACE_WITH_64_HEX_CHARACTER_RANDOM_SECRET',

       // Second random 64-hex key (AES-256-GCM encryption for secrets saved in Admin → Settings)
       'app_encryption_key' => 'REPLACE_WITH_64_HEX_CHARACTER_RANDOM_KEY',

       // Optional: Google Cast Custom Web Receiver App ID (leave '' if not using Chromecast)
       'cast_app_id' => '',
   ];
   ```

#### Shared Hosting With Multiple UBP Sites (Important)

If you host more than one Ultimate Bingo Party instance under the same account (e.g., an addon domain), add this line to the **top** of that domain's `.htaccess` so it never inherits another site's `bingo-secrets/config.php`:

```apache
SetEnv BINGO_CONFIG_PATH /path/outside/public_html/bingo-secrets-yoursite/config.php
```

`BINGO_CONFIG_PATH` is **fail-closed**: if it is set and the file is missing or unreadable, the app returns HTTP 500 instead of falling back to another site's database.

### Step 3: Upload Web Files to Your Document Root

Upload all web root files and directories listed in Section 1 into your domain's document root (`public_html/` or addon domain folder):

- **Include dotfiles:** make sure **all** `.htaccess` files (root `.htaccess`, `api/v1/.htaccess`, and `src/.htaccess`) and `.well-known/assetlinks.json` are copied. Many GUI extractors and FTP clients skip dotfiles unless hidden files are enabled.
- **Do not leave `config.example.php` or `config.php`** in your public web root.
- Ensure Apache `AllowOverride All` (or at least `FileInfo` + `Options`) is enabled so `.htaccess` runs.

## 4. Verify the Deployment

Run these checks against your domain using bash (replace `your-domain.com`; adapt the final loop if using PowerShell):

```bash
# 1. Health & auto-schema initialization (creates all tables on first hit)
# Expect HTTP 200 and "ok":true,"database":"connected"
curl -i "https://your-domain.com/api/v1/health"

# 2. First-run state check
# Expect HTTP 200 and "needsOwnerSetup":true,"defaultCastAppId":""
curl -sS "https://your-domain.com/api/v1/auth/me"

# 3. Public branding check
# Expect HTTP 200, "primaryDomain":"your-domain.com", and "proTiersEnabled":false
curl -sS "https://your-domain.com/api/v1/branding"

# 4. Confirm commercial Pro plugin is NOT installed
# Expect HTTP 404
curl -o /dev/null -s -w "%{http_code}\n" "https://your-domain.com/api/v1/pro/store"

# 5. Core pages return HTTP 200
for path in "/" "/login" "/studio/" "/admin/" "/display/" "/cast-receiver/" "/delete-account.html"; do
  code=$(curl -o /dev/null -s -L -w "%{http_code}" "https://your-domain.com${path}")
  echo "${path} -> HTTP ${code}"
done
```

### Quick Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `/api/v1/health` returns `500` | `config.php` not found or unreadable (or `BINGO_CONFIG_PATH` wrong) | Verify file path, PHP readability, and `chmod 600` ownership |
| `/api/v1/health` returns `503` | MySQL connection failed | Check `db_host` (`localhost`), `db_name`, `db_user`, `db_pass`, and confirm the DB user has **ALL PRIVILEGES** on the database |
| `/login` or `/studio/` returns `404` | `.htaccess` missing or `mod_rewrite` disabled | Re-upload `.htaccess` (enable hidden files) and verify Apache `mod_rewrite` + `AllowOverride All` |
| `needsOwnerSetup` is `false` on a new install | Inherited a parent `bingo-secrets/config.php` from another site | Set a unique `SetEnv BINGO_CONFIG_PATH` in this site's `.htaccess` |

## 5. First-Run Admin Setup

1. Open `https://your-domain.com/login` in a browser.
2. **Register the first account** — it automatically becomes the **Owner** account (no email confirmation is required for the Owner).
3. **Complete mandatory TOTP 2FA setup** with an Authenticator App and save your recovery codes offline.
4. Open **Admin → Settings → Site Branding** and configure:
   - **Site Name** & **Tagline**
   - **Primary Domain** (`your-domain.com` — defaults automatically to the request host)
   - **Logo**, **Favicon**, and **Color Theme**
5. **Optional — Email Gateway** (**Admin → Settings → Email Gateway**): Configure SMTP, SendGrid, Mailgun, or Postmark if you want password reset emails or signup email verification. Credentials are encrypted in the database with `app_encryption_key`.
6. **Optional — Google Cast Receiver** (**Admin → Settings**): If you register a Google Cast Custom Web Receiver in the Google Cast SDK Developer Console (**$5 one-time fee**), set its Receiver URL to `https://your-domain.com/cast-receiver/` and enter the resulting App ID in **Admin → Settings** (or `cast_app_id` in `config.php`).

## 6. Calling Games & Audience Display (No App Required)

- **Web Studio & Live Caller:** `https://your-domain.com/studio/` works on desktop, tablet, and phone browsers with no native app needed.
- **Audience / TV Display:** `https://your-domain.com/display/` drives a second monitor or TV over HDMI / Cast tab mirroring with no Cast registration required.
- **Player Cards:** Players join at `https://your-domain.com/` with the 3-letter session code (e.g. `https://your-domain.com/ABC`).

## 7. Optional Files & Hardcoded Locations

Most URLs automatically follow your **Primary Domain** setting. The only places requiring manual edits if you customize deeply are:

| File | Purpose |
| --- | --- |
| `.well-known/assetlinks.json` | Optional Android App Links (`package_name` and `sha256_cert_fingerprints`) if you use a custom Android Caller APK |
| `config.php` (`cast_app_id`) | Optional default Google Cast Receiver App ID (can also be set in **Admin → Settings**) |
| `play.html` (`Powered by Ultimate Bingo Party`) | Required attribution link per `NOTICE` — leave intact |

## 8. Additional Reference Docs (Included in `docs/`)

- `docs/CAST-PROTOCOL.md` — Google Cast custom JSON namespace specification
- `docs/PACK-ARCHIVE-FORMAT.md` — `.zip` catalog pack import/export format
