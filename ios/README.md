# Spotlight Bingo — iOS / iPadOS Caller App

Native SwiftUI caller app for iPhone and iPad, generated with **XcodeGen** and built automatically on GitHub Actions (`macos-latest`).

## Status & Features (Phases 1–4 Complete)

- **Environment Config & Networking:** Stage vs Prod configs via `AppConfig` and `Info.plist`, Keychain-backed tokens (`TokenStore`, memory-only for guest sessions), and full `/api/v1` REST client (`BingoApiClient`).
- **Auth & Library Management:** Email/username login, registration, guest caller mode, library picker, shared catalog browsing/import, and Studio web handoff links.
- **Deterministic PRNG & Verifier:** `BingoPrng` with bit-for-bit parity against `web/shared/prng.js` and Android's `BingoPrng.kt`.
- **Full Live Caller (iPad & iPhone):** Online/offline drawing, optimistic concurrency with conflict poll refresh, undo, new round / keep cards, timed auto-draw, host pause overlay, and native QR join codes (`QrCodeGenerator`).
- **Claims, Paper Verifier & Play-Along:** FIFO player Bingo claim verification queue, manual paper card seed verifier, and host play-along cards (join, daub, claim, exit).
- **Dual TV Output:**
  - **AirPlay / HDMI External Display** via dedicated `UIWindowScene` + `WKWebView` (`ExternalDisplayManager`).
  - **Google Chromecast / Google TV** via `GoogleCastDynamic` SPM (`BingoCastManager`, `urn:x-cast:com.custombingo.game`).
  - Unified orchestration through `AudienceDisplayCoordinator`.
- **Display & Call Reveal Settings:** Theme, image fit, font scale, Bingo flash styling, and progressive reveal toggles synced to the server and TV outputs.
- **Automated Tests:** XCTest suite covering PRNG parity, token persistence, API client & conflict handling, QR generation, audience display envelopes, `AppViewModel`, and `LiveCallerViewModel`.

## Casting from your iPad

### AirPlay / Apple TV / AirPlay 2 Smart TV

1. Connect your iPad and TV to the same Wi-Fi network.
2. Swipe down from the top-right corner to open **Control Center**.
3. Tap **Screen Mirroring** and select your TV or Apple TV.
4. The TV automatically switches to the clean **Audience View** (via an external `UIWindowScene`), while your iPad keeps all caller controls, verification tools, and upcoming options private.

### Chromecast / Google TV

1. Connect your iPad and Chromecast / Google TV to the same Wi-Fi network.
2. Open a game in the Live Caller screen and tap the **Cast** icon in the toolbar.
3. Grant the **Local Network** permission prompt when iOS asks, then choose your Chromecast device.

## Project Structure

```text
ios/
├── project.yml                         # XcodeGen specification (SpotlightBingoStage & SpotlightBingoProd schemes)
├── Resources/
│   └── Assets.xcassets/                # App icon, accent color, launch background
├── Sources/
│   ├── Info.plist
│   ├── App/
│   │   ├── AppConfig.swift             # Host, Cast App ID, and environment config
│   │   ├── AppDelegate.swift           # Google Cast init & External Display scene routing
│   │   ├── Theme.swift
│   │   └── SpotlightBingoApp.swift
│   ├── Core/
│   │   ├── BingoModels.swift           # Resilient Codable DTOs & verification types
│   │   ├── BingoPrng.swift             # Mulberry32 PRNG & card verifier
│   │   └── QrCodeGenerator.swift       # Offline CoreImage QR generator
│   ├── Data/
│   │   ├── TokenStore.swift            # Keychain + UserDefaults persistence
│   │   └── BingoApiClient.swift        # URLSession REST client for /api/v1
│   ├── Display/
│   │   ├── AudienceDisplayTypes.swift
│   │   ├── AudienceDisplayCoordinator.swift
│   │   ├── BingoCastManager.swift      # Chromecast protocol & CastButtonView
│   │   └── ExternalDisplayManager.swift# AirPlay / HDMI UIWindowScene + WKWebView
│   └── UI/
│       ├── AppViewModel.swift          # App shell state (auth, libraries, catalog)
│       ├── LiveCallerViewModel.swift   # Full live caller, auto-draw, claims, play-along
│       └── Screens/                    # Auth, Library Picker, Live Caller & sheets
└── Tests/
    ├── AppViewModelTests.swift
    ├── AudienceDisplayTests.swift
    ├── BingoApiClientTests.swift
    ├── BingoPrngTests.swift
    ├── LiveCallerViewModelTests.swift
    ├── QrAndCallerApiTests.swift
    └── TokenStoreTests.swift
```

## GitHub Actions CI Builds

Workflow: `.github/workflows/ios-build.yml` (**Build iOS App**)

- **Push to `stage`** (touching `ios/**` or the workflow) → builds `SpotlightBingoStage` (`com.spotlightbingo.caller.stage`) → uploads `SpotlightBingo-Stage-unsigned.ipa`
- **Push to `main`** (touching `ios/**` or the workflow) → builds `SpotlightBingoProd` (`com.spotlightbingo.caller`) → uploads `SpotlightBingo-Prod-unsigned.ipa`
- **Manual run (`workflow_dispatch`)** → **Actions → Build iOS App → Run workflow**, choose `stage` or `prod`

Each run runs `xcodegen generate`, `xcodebuild test` on an iOS Simulator, an unsigned ARM64 `iphoneos` build, and uploads the `.ipa` artifact (14-day retention).

## Sideloading on iPad from Windows (Free Apple ID)

Download and unzip the unsigned `.ipa` artifact from GitHub Actions (`SpotlightBingo-Stage-unsigned.ipa` or `SpotlightBingo-Prod-unsigned.ipa`).

### Option A: Sideloadly (Recommended)

1. Install **iTunes** and **iCloud for Windows** (non-Microsoft Store versions), then install **Sideloadly**.
2. Connect your iPad via USB and tap **Trust**.
3. Select your iPad in Sideloadly, drag in the `.ipa`, enter your Apple ID, and click **Start** (complete 2FA if prompted).

### Option B: AltStore (Wi-Fi Auto-Refresh)

1. Install **iTunes** and **iCloud for Windows** (non-Store versions), then install **AltServer**.
2. Connect your iPad via USB, click the AltServer tray icon → **Install AltStore → [Your iPad]**, and sign in with your Apple ID.
3. Copy the `.ipa` to your iPad, open **AltStore → My Apps → +**, and select the `.ipa`.

### Enable on iPadOS (Free Apple IDs)

1. **Trust Profile:** `Settings → General → VPN & Device Management → Developer App → [Your Apple ID] → Trust`.
2. **Developer Mode:** `Settings → Privacy & Security → Developer Mode → On`, restart, and confirm **Turn On**.
3. **7-Day Refresh:** Re-sideload in Sideloadly every 7 days (or let AltStore refresh automatically on the same Wi-Fi network as AltServer).

## Local Development on macOS

```bash
brew install xcodegen
cd ios
xcodegen generate
open SpotlightBingo.xcodeproj
```

Run tests from the command line:

```bash
xcodebuild test \
  -project SpotlightBingo.xcodeproj \
  -scheme SpotlightBingoStage \
  -configuration Stage \
  -destination "platform=iOS Simulator,name=iPad (10th generation)" \
  CODE_SIGNING_ALLOWED=NO
```
