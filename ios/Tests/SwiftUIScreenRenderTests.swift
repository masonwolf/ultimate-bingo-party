import SwiftUI
import XCTest
#if canImport(UIKit)
import UIKit
#endif
@testable import SpotlightBingo

#if canImport(UIKit)

// MARK: - Isolated Test Doubles

private final class MockRenderApiService: BingoApiServicing {
    let config = AppConfig(
        host: "stage.spotlightbingo.com",
        castAppId: "85CFF561",
        environment: "stage"
    )

    var libraries: [BingoLibrary] = []
    var catalogPacks: [CatalogPackSummary] = []
    var activeSessions: [GameSession] = []
    var pollResult = SessionPollResult(ok: true)
    var ledgerResult = SessionLedger(code: "PLAY")

    func getMe() async throws -> AuthMeResult {
        AuthMeResult(authenticated: false, user: nil, defaultCastAppId: "", googleClientId: "")
    }

    func login(login: String, password: String) async throws -> (token: String, user: UserProfile) {
        throw ApiError(statusCode: 401, message: "Invalid credentials")
    }

    func register(
        email: String,
        username: String,
        password: String,
        marketingOptIn: Bool
    ) async throws -> UserProfile {
        throw ApiError(statusCode: 400, message: "Registration disabled in render tests")
    }

    func playAsGuest(playerName: String) async throws -> GuestLoginResult {
        throw ApiError(statusCode: 400, message: "Guest disabled in render tests")
    }

    func revokeCurrentToken() async {}

    func listLibraries() async throws -> [BingoLibrary] { libraries }

    func listCatalog() async throws -> [CatalogPackSummary] { catalogPacks }

    func importCatalogPack(packId: Int, name: String, hasFreeSpace: Bool) async throws -> BingoLibrary {
        throw ApiError(statusCode: 501, message: "Unused")
    }

    func listActiveSessions() async throws -> [GameSession] { activeSessions }

    func pollSession(code: String) async throws -> SessionPollResult { pollResult }

    func getSessionLedger(code: String) async throws -> SessionLedger { ledgerResult }

    func endSession(code: String) async throws {}

    func updateCallerState(code: String, patch: [String: JSONValue]) async throws -> CallerStateResponseDto {
        CallerStateResponseDto(ok: true)
    }

    func updateLibraryCallReveal(libraryId: Int, callReveal: CallRevealSettings) async throws -> CallRevealSettings {
        callReveal
    }

    func saveDisplaySettings(_ settings: DisplaySettings) async throws -> DisplaySettings {
        settings
    }

    func requestWebHandoffUrl(libraryId: Int?) async throws -> String {
        "https://stage.spotlightbingo.com/studio"
    }

    func resolveAssetUrl(_ ref: String) -> String {
        ref
    }
}

private final class MockRenderCastSender: CastMessageSending {
    var isConnected: Bool = true
    private(set) var sent: [(message: String, namespace: String)] = []

    func sendTextMessage(_ message: String, namespace: String) {
        sent.append((message, namespace))
    }
}

@MainActor
private final class MockRenderDisplayRenderer: AudienceDisplayRenderer {
    private(set) var calls: [String] = []

    func showStandby(title: String, subtitle: String) {
        calls.append("standby")
    }

    func showGameDisplay(playBaseURL: String, gameCode: String) {
        calls.append("game:\(gameCode)")
    }

    func reload() {
        calls.append("reload")
    }
}

// MARK: - SwiftUI Screen Render Tests

@MainActor
final class SwiftUIScreenRenderTests: XCTestCase {
    private let iPadSize = CGSize(width: 1024, height: 768)
    private let iPhoneSize = CGSize(width: 390, height: 844)

    private var api: MockRenderApiService!
    private var tokenStore: InMemoryTokenStore!
    private var castSender: MockRenderCastSender!
    private var castManager: BingoCastManager!
    private var externalDisplay: ExternalDisplayManager!
    private var displayRenderer: MockRenderDisplayRenderer!
    private var displayCoordinator: AudienceDisplayCoordinator!
    private var appVm: AppViewModel!
    private var callerVm: LiveCallerViewModel!

    override func setUp() {
        super.setUp()
        api = MockRenderApiService()
        tokenStore = InMemoryTokenStore()
        castSender = MockRenderCastSender()
        castManager = BingoCastManager(
            namespace: "urn:x-cast:com.custombingo.game",
            resolveAssetUrl: { $0 },
            getPlayBaseURL: { "https://stage.spotlightbingo.com" }
        )
        castManager.messageSenderOverride = castSender
        externalDisplay = ExternalDisplayManager()
        displayRenderer = MockRenderDisplayRenderer()
        displayCoordinator = AudienceDisplayCoordinator(
            externalDisplay: externalDisplay,
            castManager: castManager,
            getPlayBaseURL: { "https://stage.spotlightbingo.com" }
        )
        appVm = AppViewModel(api: api, tokenStore: tokenStore, autoBootstrap: false)
        callerVm = LiveCallerViewModel(
            api: api,
            tokenStore: tokenStore,
            displayCoordinator: displayCoordinator
        )
    }

    override func tearDown() {
        callerVm.detach()
        externalDisplay.detach()
        castManager.destroy()
        callerVm = nil
        appVm = nil
        displayCoordinator = nil
        displayRenderer = nil
        externalDisplay = nil
        castManager = nil
        castSender = nil
        tokenStore = nil
        api = nil
        super.tearDown()
    }

    // MARK: - Hosting & Snapshot Helper

    @discardableResult
    private func renderView<V: View>(
        _ view: V,
        size: CGSize,
        horizontalSizeClass: UIUserInterfaceSizeClass,
        file: StaticString = #filePath,
        line: UInt = #line
    ) -> UIImage {
        let swiftUISizeClass: UserInterfaceSizeClass = (horizontalSizeClass == .regular) ? .regular : .compact
        let host = UIHostingController(
            rootView: view.environment(\.horizontalSizeClass, swiftUISizeClass)
        )
        let container = UIViewController()
        container.addChild(host)
        container.view.frame = CGRect(origin: .zero, size: size)
        host.view.frame = container.view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        container.view.addSubview(host.view)
        container.setOverrideTraitCollection(
            UITraitCollection(horizontalSizeClass: horizontalSizeClass),
            forChild: host
        )
        host.didMove(toParent: container)

        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        window.rootViewController = container
        window.makeKeyAndVisible()
        container.view.setNeedsLayout()
        container.view.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))

        let renderer = UIGraphicsImageRenderer(bounds: window.bounds)
        let image = renderer.image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }

        window.isHidden = true
        window.rootViewController = nil

        XCTAssertEqual(image.size, size, "Rendered image size should match container size", file: file, line: line)
        XCTAssertNotNil(image.cgImage, "Rendered image must contain backing CGImage data", file: file, line: line)
        return image
    }

    // MARK: - Fixtures

    private func makeItems(count: Int = 30) -> [BingoItem] {
        (1...count).map { num in
            BingoItem(number: num, label: "Song \(num)")
        }
    }

    private func makeSampleLibrary(
        id: Int = 10,
        name: String = "Party Classics",
        itemCount: Int = 30,
        hasFreeSpace: Bool = true,
        paperSeeds: [Int64] = [123456, 654321]
    ) -> BingoLibrary {
        BingoLibrary(
            id: id,
            name: name,
            slug: "party-classics-\(id)",
            hasFreeSpace: hasFreeSpace,
            columns: LibraryColumns(
                labels: ["B", "I", "N", "G", "O"],
                fullNames: ["B", "I", "N", "G", "O"],
                colors: ["#fca5a5", "#fdba74", "#fef08a", "#86efac", "#93c5fd"]
            ),
            items: makeItems(count: itemCount),
            paperSeeds: paperSeeds
        )
    }

    private func makeSampleUser(isGuest: Bool = false) -> UserProfile {
        UserProfile(
            id: isGuest ? 99 : 1,
            email: isGuest ? "" : "host@spotlightbingo.com",
            username: isGuest ? "guest_99" : "PartyHost",
            role: isGuest ? "user" : "owner",
            plan: isGuest ? "free" : "pro",
            isGuest: isGuest,
            displaySettings: DisplaySettings(
                theme: "dark",
                imageFit: "contain",
                boardFontScale: 1.0,
                enableBingoFlash: true,
                bingoMessage: "BINGO!",
                noBingoMessage: "No Bingo"
            )
        )
    }

    private func makeSampleSession(
        library: BingoLibrary,
        code: String = "PLAY",
        drawnKeys: [String] = []
    ) -> GameSession {
        GameSession(
            id: 42,
            code: code,
            libraryId: library.id,
            libraryName: library.name,
            hasFreeSpace: library.hasFreeSpace,
            started: true,
            roundNumber: 2,
            stateVersion: 5,
            drawnKeys: drawnKeys,
            drawnCount: drawnKeys.count,
            minDrawsForBingo: 4,
            cardPriceCents: 0,
            maxCardsPerPlayer: 2,
            playAlongEnabled: true,
            autoDrawSeconds: 15,
            showQrLobby: true,
            seedCounts: SeedCounts(paper: 3, mobile: 5, total: 8)
        )
    }

    private func makeWinningDrawnKeys(for library: BingoLibrary, seed: Int64) throws -> [String] {
        let card = try BingoPrng.generateCardFromSeed(
            items: library.items,
            seed: seed,
            freeSpace: library.hasFreeSpace
        )
        return card.cells.prefix(5).filter { !$0.isFree }.map(\.key)
    }

    // MARK: - 1. AuthView

    func testAuthView_RendersDefaultBusyAndErrorStates() {
        appVm.hostPlayerName = "DJHost"
        appVm.busy = false
        appVm.errorMessage = nil

        renderView(AuthView(vm: appVm), size: iPadSize, horizontalSizeClass: .regular)
        renderView(AuthView(vm: appVm), size: iPhoneSize, horizontalSizeClass: .compact)

        appVm.busy = true
        appVm.errorMessage = "Invalid email or password."

        renderView(AuthView(vm: appVm), size: iPadSize, horizontalSizeClass: .regular)
        renderView(AuthView(vm: appVm), size: iPhoneSize, horizontalSizeClass: .compact)
    }

    // MARK: - 2. LibraryPickerView

    func testLibraryPickerView_RendersEmptyPopulatedActiveSessionsAndCatalogSheet() {
        // Empty libraries state (guest user)
        appVm.user = makeSampleUser(isGuest: true)
        appVm.libraries = []
        appVm.activeSessions = []
        appVm.errorMessage = nil

        renderView(LibraryPickerView(vm: appVm), size: iPadSize, horizontalSizeClass: .regular)
        renderView(LibraryPickerView(vm: appVm), size: iPhoneSize, horizontalSizeClass: .compact)

        // Populated libraries with active session banner and error banner
        let lib1 = makeSampleLibrary(id: 1, name: "80s Rock Hits", itemCount: 30, hasFreeSpace: true)
        let lib2 = makeSampleLibrary(id: 2, name: "Movie Quotes (No Free)", itemCount: 25, hasFreeSpace: false)
        let session = makeSampleSession(library: lib1, code: "ROCK", drawnKeys: ["1|song 1", "2|song 2"])

        appVm.user = makeSampleUser(isGuest: false)
        appVm.libraries = [lib1, lib2]
        appVm.activeSessions = [session]
        appVm.errorMessage = "Network hiccup — pull to refresh."

        renderView(LibraryPickerView(vm: appVm), size: iPadSize, horizontalSizeClass: .regular)
        renderView(LibraryPickerView(vm: appVm), size: iPhoneSize, horizontalSizeClass: .compact)

        // Catalog sheet open with packs
        appVm.catalogPacks = [
            CatalogPackSummary(
                id: 101,
                name: "Holiday Classics",
                description: "Festive favorites for all ages.",
                accessTier: "free",
                canImport: true,
                isPublished: true,
                itemCount: 30
            ),
            CatalogPackSummary(
                id: 102,
                name: "Pro Trivia Night",
                description: "Locked pack requiring upgrade.",
                accessTier: "pro",
                canImport: false,
                isPublished: true,
                itemCount: 40
            )
        ]
        appVm.showCatalogSheet = true

        renderView(LibraryPickerView(vm: appVm), size: iPadSize, horizontalSizeClass: .regular)
        renderView(LibraryPickerView(vm: appVm), size: iPhoneSize, horizontalSizeClass: .compact)
    }

    // MARK: - 3. LiveCallerView (iPad Regular)

    func testLiveCallerView_iPadRegular_IdleActiveDrawsFlashboardHistoryAndLobby() {
        let library = makeSampleLibrary(itemCount: 30)
        let user = makeSampleUser()

        // Idle / local mode (no draws, no session)
        callerVm.attach(library: library, session: nil, user: user)
        renderView(
            LiveCallerView(vm: callerVm, displayCoordinator: displayCoordinator, onBack: {}),
            size: iPadSize,
            horizontalSizeClass: .regular
        )
        callerVm.detach()

        // Active session with drawn keys, lobby players, and AirPlay connected
        let drawn = library.items.prefix(8).map { BingoPrng.getItemKey($0) }
        let session = makeSampleSession(library: library, code: "PLAY", drawnKeys: drawn)
        externalDisplay.attach(renderer: displayRenderer)
        callerVm.attach(library: library, session: session, user: user)
        callerVm.lobbyPlayers = [
            LobbyPlayer(id: 1, displayName: "PartyHost", isHost: true, cardCount: 2),
            LobbyPlayer(id: 2, displayName: "Alice", isHost: false, cardCount: 1),
            LobbyPlayer(id: 3, displayName: "Bob", isHost: false, cardCount: 3)
        ]
        callerVm.showFlashboard = true
        callerVm.showHistory = true

        renderView(
            LiveCallerView(vm: callerVm, displayCoordinator: displayCoordinator, onBack: {}),
            size: iPadSize,
            horizontalSizeClass: .regular
        )
        callerVm.detach()
    }

    // MARK: - 4. LiveCallerView (iPhone Compact + Collapsible Sections + Play-Along)

    func testLiveCallerView_iPhoneCompact_CollapsibleFlashboardHistoryAndPlayAlong() {
        let library = makeSampleLibrary(itemCount: 30)
        let user = makeSampleUser()
        let drawn = library.items.prefix(6).map { BingoPrng.getItemKey($0) }
        let session = makeSampleSession(library: library, code: "JOIN", drawnKeys: drawn)

        callerVm.attach(library: library, session: session, user: user)
        callerVm.showFlashboard = true
        callerVm.showHistory = true
        callerVm.playAlongEnabled = true
        callerVm.isPlayAlongPlaying = false
        callerVm.hostPlayerName = "HostPlayer"

        // Play-Along unjoined state with expanded flashboard & history
        renderView(
            LiveCallerView(vm: callerVm, displayCoordinator: displayCoordinator, onBack: {}),
            size: iPhoneSize,
            horizontalSizeClass: .compact
        )

        // Play-Along joined state with 5x5 host card and daubed cells
        let hostSeed: Int64 = 123456
        callerVm.isPlayAlongPlaying = true
        callerVm.hostSeeds = [hostSeed]
        callerVm.hostWonSeeds = [hostSeed]
        callerVm.hostDaubedKeysBySeed[hostSeed] = Set(drawn.prefix(4))

        renderView(
            LiveCallerView(vm: callerVm, displayCoordinator: displayCoordinator, onBack: {}),
            size: iPhoneSize,
            horizontalSizeClass: .compact
        )
        callerVm.detach()
    }

    // MARK: - 5. LiveCallerView Banners, Claim, Post-Bingo Winner & Round Summary

    func testLiveCallerView_BannersClaimPostBingoWinnerAndRoundSummary() {
        let library = makeSampleLibrary(itemCount: 30)
        let user = makeSampleUser()
        let drawn = library.items.prefix(5).map { BingoPrng.getItemKey($0) }
        let session = makeSampleSession(library: library, code: "WINN", drawnKeys: drawn)

        callerVm.attach(library: library, session: session, user: user)
        callerVm.errorMessage = "Temporary sync issue."
        callerVm.statusToast = "Live game code: WINN"
        callerVm.activeClaimBanner = "Verifying Bingo claim from Alice…"
        callerVm.postBingoWinner = PostBingoWinnerState(
            claimId: 77,
            playerName: "Alice",
            winningSeed: 123456,
            linesText: "Row 1 (Across)"
        )
        callerVm.roundSummaryMode = true
        callerVm.roundWinners = [
            RoundWinner(
                claimId: 77,
                playerId: 2,
                displayName: "Alice",
                winningSeed: 123456,
                cardNumber: 1,
                winningDetail: .object(["text": .string("Row 1 (Across)")])
            ),
            RoundWinner(
                claimId: 78,
                playerId: 3,
                displayName: "Bob",
                winningSeed: 654321,
                cardNumber: 2,
                winningDetail: .string("Main Diagonal")
            )
        ]
        callerVm.gamePaused = true
        callerVm.timedDrawsEnabled = true
        callerVm.autoDrawRunning = true
        callerVm.autoDrawRemainingSec = 12

        renderView(
            LiveCallerView(vm: callerVm, displayCoordinator: displayCoordinator, onBack: {}),
            size: iPadSize,
            horizontalSizeClass: .regular
        )
        renderView(
            LiveCallerView(vm: callerVm, displayCoordinator: displayCoordinator, onBack: {}),
            size: iPhoneSize,
            horizontalSizeClass: .compact
        )
        callerVm.detach()
    }

    // MARK: - 6. CallerSheets: QrJoinSheet

    func testCallerSheets_QrJoinSheet_ActiveAndInactiveSession() {
        let library = makeSampleLibrary()
        let user = makeSampleUser()

        // Inactive session
        callerVm.attach(library: library, session: nil, user: user)
        renderView(QrJoinSheet(vm: callerVm), size: iPhoneSize, horizontalSizeClass: .compact)
        callerVm.detach()

        // Active session
        let session = makeSampleSession(library: library, code: "QR99")
        callerVm.attach(library: library, session: session, user: user)
        renderView(QrJoinSheet(vm: callerVm), size: iPadSize, horizontalSizeClass: .regular)
        callerVm.detach()
    }

    // MARK: - 7. CallerSheets: AirPlayGuideSheet

    func testCallerSheets_AirPlayGuideSheet_DisconnectedAndConnected() {
        // Disconnected
        externalDisplay.detach()
        renderView(
            AirPlayGuideSheet(displayCoordinator: displayCoordinator),
            size: iPhoneSize,
            horizontalSizeClass: .compact
        )

        // Connected via AirPlay / External Display
        externalDisplay.attach(renderer: displayRenderer)
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        renderView(
            AirPlayGuideSheet(displayCoordinator: displayCoordinator),
            size: iPadSize,
            horizontalSizeClass: .regular
        )
    }

    // MARK: - 8. CallerSheets: DisplaySettingsSheet

    func testCallerSheets_DisplaySettingsSheet() {
        let library = makeSampleLibrary()
        let user = makeSampleUser()
        let session = makeSampleSession(library: library, code: "SETT")

        callerVm.attach(library: library, session: session, user: user)
        callerVm.timedDrawsEnabled = true
        callerVm.autoDrawSeconds = 20
        callerVm.playAlongEnabled = true

        renderView(DisplaySettingsSheet(vm: callerVm), size: iPadSize, horizontalSizeClass: .regular)
        renderView(DisplaySettingsSheet(vm: callerVm), size: iPhoneSize, horizontalSizeClass: .compact)
        callerVm.detach()
    }

    // MARK: - 9. CallerSheets: PaperVerifierSheet

    func testCallerSheets_PaperVerifierSheet_IdleBingoNoBingoAndUnregistered() throws {
        let library = makeSampleLibrary(itemCount: 30, hasFreeSpace: true, paperSeeds: [123456, 654321])
        let user = makeSampleUser()

        callerVm.attach(library: library, session: nil, user: user)

        // Idle (no verification result yet)
        renderView(PaperVerifierSheet(vm: callerVm), size: iPhoneSize, horizontalSizeClass: .compact)

        // BINGO (registered paper seed with full Row 1 drawn)
        callerVm.drawnKeys = try makeWinningDrawnKeys(for: library, seed: 123456)
        callerVm.verifyCard(rawSeed: "123456")
        XCTAssertTrue(callerVm.verifyResult?.hasBingo == true)
        XCTAssertTrue(callerVm.verifyResult?.isRegistered == true)
        renderView(PaperVerifierSheet(vm: callerVm), size: iPadSize, horizontalSizeClass: .regular)

        // No Bingo (registered paper seed with no draws)
        callerVm.drawnKeys = []
        callerVm.verifyCard(rawSeed: "654321")
        XCTAssertTrue(callerVm.verifyResult?.hasBingo == false)
        XCTAssertTrue(callerVm.verifyResult?.isRegistered == true)
        renderView(PaperVerifierSheet(vm: callerVm), size: iPhoneSize, horizontalSizeClass: .compact)

        // Unregistered seed
        callerVm.verifyCard(rawSeed: "999999")
        XCTAssertTrue(callerVm.verifyResult?.isRegistered == false)
        renderView(PaperVerifierSheet(vm: callerVm), size: iPhoneSize, horizontalSizeClass: .compact)

        callerVm.detach()
    }

    // MARK: - 10. Export iPhone & iPad UI Snapshots for CI Artifact Inspection

    func testExportIPhoneAndIPadSnapshots() throws {
        let outDirPath = ProcessInfo.processInfo.environment["IOS_SNAPSHOT_DIR"]
            ?? "/tmp/spotlight-ios-snapshots"
        let outDir = URL(fileURLWithPath: outDirPath, isDirectory: true)
        try FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)

        func save<V: View>(_ view: V, size: CGSize, horizontalSizeClass: UserInterfaceSizeClass, name: String) throws {
            let uiSizeClass: UIUserInterfaceSizeClass = (horizontalSizeClass == .regular) ? .regular : .compact
            let host = UIHostingController(
                rootView: view
                    .environment(\.horizontalSizeClass, horizontalSizeClass)
                    .preferredColorScheme(.dark)
            )
            let container = UIViewController()
            container.addChild(host)
            container.view.frame = CGRect(origin: .zero, size: size)
            container.view.backgroundColor = UIColor(red: 11.0 / 255.0, green: 16.0 / 255.0, blue: 32.0 / 255.0, alpha: 1.0)
            host.view.frame = container.view.bounds
            host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            container.view.addSubview(host.view)
            container.setOverrideTraitCollection(
                UITraitCollection(traitsFrom: [
                    UITraitCollection(horizontalSizeClass: uiSizeClass),
                    UITraitCollection(userInterfaceStyle: .dark)
                ]),
                forChild: host
            )
            host.didMove(toParent: container)

            let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
            let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: CGRect(origin: .zero, size: size))
            window.frame = CGRect(origin: .zero, size: size)
            window.overrideUserInterfaceStyle = .dark
            window.rootViewController = container
            window.makeKeyAndVisible()
            container.view.setNeedsLayout()
            container.view.layoutIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.15))

            let renderer = UIGraphicsImageRenderer(size: size)
            let img = renderer.image { ctx in
                if !window.drawHierarchy(in: CGRect(origin: .zero, size: size), afterScreenUpdates: true) {
                    window.layer.render(in: ctx.cgContext)
                }
            }

            window.isHidden = true
            window.rootViewController = nil

            let data = try XCTUnwrap(img.pngData(), "PNG encoding failed for \(name)")
            try data.write(to: outDir.appendingPathComponent(name))
        }

        // 1. iPhone Auth
        appVm.hostPlayerName = "Mason"
        appVm.busy = false
        appVm.errorMessage = nil
        try save(AuthView(vm: appVm), size: iPhoneSize, horizontalSizeClass: .compact, name: "iphone-01-auth.png")

        // 2. iPhone Library Picker
        let lib = makeSampleLibrary(id: 10, name: "Sea Creatures", itemCount: 50, hasFreeSpace: true)
        let session = makeSampleSession(library: lib, code: "SPOT", drawnKeys: ["1|Song 1", "7|Song 7", "14|Song 14"])
        let user = makeSampleUser()
        appVm.user = user
        appVm.libraries = [lib, makeSampleLibrary(id: 11, name: "Classic 75-Ball", itemCount: 75)]
        appVm.activeSessions = [session]
        try save(LibraryPickerView(vm: appVm), size: iPhoneSize, horizontalSizeClass: .compact, name: "iphone-02-libraries.png")

        // 3. iPhone Live Caller (standard viewport + tall full-scroll view)
        callerVm.attach(library: lib, session: session, user: user)
        callerVm.timedDrawsEnabled = true
        callerVm.autoDrawSeconds = 15
        callerVm.autoDrawRemainingSec = 12
        callerVm.playAlongEnabled = true
        callerVm.lobbyPlayers = [
            LobbyPlayer(id: 1, displayName: "Mason", isHost: true, cardCount: 2),
            LobbyPlayer(id: 2, displayName: "Alice", isHost: false, cardCount: 1),
            LobbyPlayer(id: 3, displayName: "Bob", isHost: false, cardCount: 2)
        ]

        let callerView = LiveCallerView(vm: callerVm, displayCoordinator: displayCoordinator, onBack: {})
        try save(callerView, size: iPhoneSize, horizontalSizeClass: .compact, name: "iphone-03-caller-top.png")
        try save(callerView, size: CGSize(width: 390, height: 1850), horizontalSizeClass: .compact, name: "iphone-04-caller-full.png")

        // 4. iPhone Display Settings Sheet
        try save(DisplaySettingsSheet(vm: callerVm), size: iPhoneSize, horizontalSizeClass: .compact, name: "iphone-05-settings.png")

        // 5. iPad Live Caller (2-column split layout)
        try save(callerView, size: iPadSize, horizontalSizeClass: .regular, name: "ipad-01-caller.png")

        callerVm.detach()
    }
}

#endif
