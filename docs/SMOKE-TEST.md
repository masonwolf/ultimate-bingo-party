# Smoke Test Checklist (`bingo-studio`)

Repeatable pre-push and post-deploy verification checklist for **Ultimate Bingo Party**.

## 1. Static Syntax Checks (Local)

Run before committing or deploying:

```powershell
php -l backend/src/LibraryRepo.php
php -l backend/public/api/v1/index.php
node --check web/studio/studio.js
node --check tests/smoke.mjs
```

## 2. Automated API & Functional Smoke Suite (`tests/smoke.mjs`)

Runs against **stage** (or production with `BASE_URL` / `SITE_URL` override). Covers static routes, health/public API, signup & auth guardrails, unauthenticated `401` auth matrix (including `/libraries/quota` and paper-seed bundle routes), Stripe webhook signature check, and optional authenticated E2E + admin API checks.

```powershell
$env:BASE_URL = "https://stage.ultimatebingo.party"
$env:SITE_URL = "https://stage.ultimatebingoparty.com"
node tests/smoke.mjs
```

For open-core / self-hosted deployments **without** `ultimate-bingo-pro` (for example `spotlightbingo.com`), set `EXPECT_PRO=false` so the suite asserts `/api/v1/pro/*` routes return `404`:

```powershell
$env:EXPECT_PRO = "false"
$env:BASE_URL = "https://spotlightbingo.com"
node tests/smoke.mjs
```

Optional authenticated E2E (creates & cleans up throwaway libraries, paper-seed bundles, and live game session):

```powershell
$env:SMOKE_EMAIL = "<stage-test-email>"
$env:SMOKE_PASSWORD = "<stage-test-password>"
node tests/smoke.mjs
```

Optional admin API checks:

```powershell
$env:SMOKE_ADMIN_TOKEN = "<admin-bearer-token>"
node tests/smoke.mjs
```

## 3. Automated Playwright UI & E2E Suite (`tests/ui-smoke.mjs`)

Runs automatically in GitHub Actions (`ui-e2e-stage`) on pushes to `stage`. To run locally with Playwright installed:

```powershell
$env:BASE_URL = "https://stage.ultimatebingo.party"
$env:SITE_URL = "https://stage.ultimatebingoparty.com"
node tests/ui-smoke.mjs
```

## 4. Subscription & Webhook Lifecycle Suite (`tests/subscription-lifecycle.mjs`)

Verifies signed Stripe webhook transitions (checkout, renewal, cancel, payment failure) and entitlement consistency:

```powershell
node tests/subscription-lifecycle.mjs
```

## 5. Brief Manual Checks (When Relevant)

- **Chromecast / TV Cast Receiver:** Open a live session in Studio, click **Cast to TV**, verify flashboard, called items, and delayed reveal options render cleanly on the receiver screen.
- **Stripe Sandbox Checkout:** On stage, verify upgrading to Pro or purchasing a pack completes in Stripe Test mode, fires the webhook, and updates `/auth/me` + `/pro/subscription` entitlement immediately.
- **Paper Seed Bundles (Pro):** Generate a small PDF batch with a custom Bundle Label, confirm the Quota Usage Bar updates, rename the bundle, expire it (confirm active seed count drops), and restore it.
