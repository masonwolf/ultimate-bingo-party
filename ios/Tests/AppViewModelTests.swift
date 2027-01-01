import XCTest
@testable import UltimateBingoParty

private final class MockBingoApiService: BingoApiServicing {
    let config = AppConfig(host: "stage.ultimatebingo.party", castAppId: "85CFF561", environment: "stage")

    var getMeResult: Result<AuthMeResult, Error> = .success(
        AuthMeResult(authenticated: false, user: nil, defaultCastAppId: "", googleClientId: "")
    )
    var loginResult: Result<(token: String, user: UserProfile), Error> = .failure(
        ApiError(statusCode: 401, message: "Invalid credentials")
    )
    var registerResult: Result<UserProfile, Error> = .failure(
        ApiError(statusCode: 400, message: "Bad request")
    )
    var guestResult: Result<GuestLoginResult, Error> = .failure(
        ApiError(statusCode: 400, message: "Guest disabled")
    )
    var librariesResult: Result<[BingoLibrary], Error> = .success([])
    var catalogResult: Result<[CatalogPackSummary], Error> = .success([])
    var importResult: Result<BingoLibrary, Error> = .failure(
        ApiError(statusCode: 500, message: "Import failed")
    )
    var sessionsResult: Result<[GameSession], Error> = .success([])
    var endSessionError: Error?
    var handoffUrlResult: Result<String, Error> = .success("https://stage.ultimatebingo.party/studio")

    private(set) var guestCallCount = 0
    private(set) var revokeCallCount = 0
    private(set) var endSessionCodes: [String] = []

    func getMe() async throws -> AuthMeResult { try getMeResult.get() }
    func login(login: String, password: String) async throws -> (token: String, user: UserProfile) {
        try loginResult.get()
    }
    func register(email: String, username: String, password: String, marketingOptIn: Bool) async throws -> UserProfile {
        try registerResult.get()
    }
    func playAsGuest(playerName: String) async throws -> GuestLoginResult {
        guestCallCount += 1
        return try guestResult.get()
    }
    func revokeCurrentToken() async {
        revokeCallCount += 1
    }
    func listLibraries() async throws -> [BingoLibrary] { try librariesResult.get() }
    func listCatalog() async throws -> [CatalogPackSummary] { try catalogResult.get() }
    func importCatalogPack(packId: Int, name: String, hasFreeSpace: Bool) async throws -> BingoLibrary {
        try importResult.get()
    }
    func listActiveSessions() async throws -> [GameSession] { try sessionsResult.get() }
    func endSession(code: String) async throws {
        endSessionCodes.append(code)
        if let endSessionError { throw endSessionError }
    }
    func requestWebHandoffUrl(libraryId: Int?) async throws -> String { try handoffUrlResult.get() }
    func resolveAssetUrl(_ ref: String) -> String { ref }
}

@MainActor
final class AppViewModelTests: XCTestCase {
    private var api: MockBingoApiService!
    private var tokenStore: InMemoryTokenStore!
    private var vm: AppViewModel!

    override func setUp() {
        super.setUp()
        api = MockBingoApiService()
        tokenStore = InMemoryTokenStore()
        vm = AppViewModel(api: api, tokenStore: tokenStore, autoBootstrap: false)
    }

    override func tearDown() {
        vm = nil
        tokenStore = nil
        api = nil
        super.tearDown()
    }

    func testBootstrap_NoTokenRoutesToAuth() async {
        await vm.bootstrap()
        XCTAssertEqual(vm.screen, .auth)
        XCTAssertNil(vm.user)
        XCTAssertFalse(vm.busy)
    }

    func testBootstrap_ValidTokenRoutesToLibrariesAndLoadsData() async {
        tokenStore.saveToken("valid-tok")
        let user = UserProfile(id: 1, email: "host@example.com", username: "host")
        let lib = BingoLibrary(id: 10, name: "Movie Night")
        let session = GameSession(id: 2, code: "PLAY", libraryId: 10, started: true)

        api.getMeResult = .success(
            AuthMeResult(authenticated: true, user: user, defaultCastAppId: "", googleClientId: "")
        )
        api.librariesResult = .success([lib])
        api.sessionsResult = .success([session])

        await vm.bootstrap()

        XCTAssertEqual(vm.screen, .libraries)
        XCTAssertEqual(vm.user, user)
        XCTAssertEqual(vm.libraries, [lib])
        XCTAssertEqual(vm.activeSessions, [session])
    }

    func testBootstrap_GuestUserClearsTokenAndRoutesToAuth() async {
        tokenStore.saveToken("stale-guest-tok")
        let guest = UserProfile(id: 99, username: "guest_99", isGuest: true)
        api.getMeResult = .success(
            AuthMeResult(authenticated: true, user: guest, defaultCastAppId: "", googleClientId: "")
        )

        await vm.bootstrap()

        XCTAssertEqual(vm.screen, .auth)
        XCTAssertNil(tokenStore.getToken())
        XCTAssertNil(vm.user)
    }

    func testSignIn_SuccessAndFailure() async {
        vm.screen = .auth

        // Failure case
        api.loginResult = .failure(ApiError(statusCode: 401, message: "Wrong password"))
        await vm.signIn(login: "host", password: "bad")
        XCTAssertEqual(vm.screen, .auth)
        XCTAssertEqual(vm.errorMessage, "Wrong password")

        // Success case
        let user = UserProfile(id: 5, email: "host@example.com", username: "host")
        api.loginResult = .success(("tok-5", user))
        api.librariesResult = .success([BingoLibrary(id: 1, name: "Starter")])
        await vm.signIn(login: "host", password: "good")
        XCTAssertEqual(vm.screen, .libraries)
        XCTAssertEqual(vm.user, user)
        XCTAssertNil(vm.errorMessage)
        XCTAssertEqual(vm.libraries.count, 1)
    }

    func testPlayAsGuest_BlankNameSetsErrorAndSkipsApi() async {
        await vm.playAsGuest(playerName: "   ")
        XCTAssertEqual(api.guestCallCount, 0)
        XCTAssertNotNil(vm.errorMessage)
        XCTAssertNotEqual(vm.screen, .libraries)
    }

    func testPlayAsGuest_SuccessSavesHostNameAndEntersLibraries() async {
        let guest = UserProfile(id: 42, username: "guest_42", isGuest: true)
        api.guestResult = .success(GuestLoginResult(user: guest, guestPlayerName: "DJ Mason"))
        api.librariesResult = .success([])

        await vm.playAsGuest(playerName: "DJ Mason")

        XCTAssertEqual(api.guestCallCount, 1)
        XCTAssertEqual(tokenStore.getHostPlayerName(), "DJ Mason")
        XCTAssertEqual(vm.hostPlayerName, "DJ Mason")
        XCTAssertEqual(vm.screen, .libraries)
        XCTAssertEqual(vm.user?.isGuest, true)
    }

    func testRefreshLibrariesAndSessions_401ClearsTokenAndReturnsToAuth() async {
        tokenStore.saveToken("expired-tok")
        vm.screen = .libraries
        vm.user = UserProfile(id: 1, username: "host")
        api.librariesResult = .failure(ApiError(statusCode: 401, message: "Session expired"))

        await vm.refreshLibrariesAndSessions()

        XCTAssertNil(tokenStore.getToken())
        XCTAssertEqual(vm.screen, .auth)
        XCTAssertNil(vm.user)
    }

    func testImportCatalogPack_PrependsLibraryAndClosesSheet() async {
        let existing = BingoLibrary(id: 1, name: "Existing")
        let imported = BingoLibrary(id: 2, name: "Imported Pack")
        vm.libraries = [existing]
        vm.openCatalogSheet()
        XCTAssertTrue(vm.showCatalogSheet)

        api.importResult = .success(imported)
        let pack = CatalogPackSummary(id: 77, name: "Summer Hits")

        await vm.importCatalogPack(pack, customName: "Imported Pack", hasFreeSpace: true)

        XCTAssertFalse(vm.showCatalogSheet)
        XCTAssertEqual(vm.libraries.first, imported)
        XCTAssertEqual(vm.libraries.count, 2)
    }

    func testOpenLibrary_AutoAttachesActiveSessionAndEntersCaller() {
        let lib = BingoLibrary(id: 10, name: "Road Trip")
        let session = GameSession(id: 3, code: "TRIP", libraryId: 10, started: true)
        vm.activeSessions = [session]

        vm.openLibrary(lib)

        XCTAssertEqual(vm.screen, .caller)
        XCTAssertEqual(vm.selectedLibrary, lib)
        XCTAssertEqual(vm.activeSession, session)
    }

    func testSignOut_RevokesTokenAndResetsState() async {
        tokenStore.saveToken("active-tok")
        vm.screen = .libraries
        vm.user = UserProfile(id: 1, username: "host")
        vm.libraries = [BingoLibrary(id: 1, name: "Lib")]
        vm.activeSessions = [GameSession(id: 2, code: "GAME", libraryId: 1)]

        await vm.signOut()

        XCTAssertEqual(api.revokeCallCount, 1)
        XCTAssertNil(tokenStore.getToken())
        XCTAssertEqual(vm.screen, .auth)
        XCTAssertNil(vm.user)
        XCTAssertTrue(vm.libraries.isEmpty)
        XCTAssertTrue(vm.activeSessions.isEmpty)
        XCTAssertNil(vm.selectedLibrary)
        XCTAssertNil(vm.activeSession)
    }
}
