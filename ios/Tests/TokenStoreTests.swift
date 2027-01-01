import XCTest
@testable import UltimateBingoParty

final class TokenStoreTests: XCTestCase {
    private var suiteName: String!
    private var defaults: UserDefaults!
    private var service: String!
    private var store: TokenStore!

    override func setUp() {
        super.setUp()
        suiteName = "party.ultimatebingo.tests.\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suiteName)!
        service = "party.ultimatebingo.keychain.tests.\(UUID().uuidString)"
        store = TokenStore(defaults: defaults, service: service)
    }

    override func tearDown() {
        store.clearToken()
        defaults.removePersistentDomain(forName: suiteName)
        defaults = nil
        suiteName = nil
        service = nil
        store = nil
        super.tearDown()
    }

    // MARK: - InMemoryTokenStore

    func testInMemoryTokenStore_SaveGetClearAndBlank() {
        let mem = InMemoryTokenStore()
        XCTAssertNil(mem.getToken())

        mem.saveToken("  abc-123  ")
        XCTAssertEqual(mem.getToken(), "abc-123")
        XCTAssertFalse(mem.isGuestTokenActive)

        mem.saveToken("   ")
        XCTAssertNil(mem.getToken())

        mem.saveToken("persisted-tok")
        mem.saveGuestToken("guest-tok")
        XCTAssertEqual(mem.getToken(), "guest-tok")
        XCTAssertTrue(mem.isGuestTokenActive)

        mem.clearToken()
        XCTAssertNil(mem.getToken())
        XCTAssertFalse(mem.isGuestTokenActive)
    }

    func testInMemoryTokenStore_HostNameAndLocalDraws() {
        let mem = InMemoryTokenStore()
        XCTAssertEqual(mem.getHostPlayerName(), "")
        mem.saveHostPlayerName("Mason")
        XCTAssertEqual(mem.getHostPlayerName(), "Mason")

        XCTAssertEqual(mem.loadLocalDraws(libraryId: 7), [])
        mem.saveLocalDraws(libraryId: 7, drawnKeys: ["1|alpha", "2|beta"])
        XCTAssertEqual(mem.loadLocalDraws(libraryId: 7), ["1|alpha", "2|beta"])
        XCTAssertEqual(mem.loadLocalDraws(libraryId: 8), [])
    }

    // MARK: - Keychain / UserDefaults TokenStore

    func testTokenStore_SaveGetAndClearPersistedToken() {
        XCTAssertNil(store.getToken())

        store.saveToken("  live-token-xyz  ")
        XCTAssertEqual(store.getToken(), "live-token-xyz")

        // A new TokenStore instance pointing at the same service should read it from Keychain
        let reopened = TokenStore(defaults: defaults, service: service)
        XCTAssertEqual(reopened.getToken(), "live-token-xyz")

        store.clearToken()
        XCTAssertNil(store.getToken())
        XCTAssertNil(reopened.getToken())
    }

    func testTokenStore_BlankTokenClearsExisting() {
        store.saveToken("existing-token")
        XCTAssertEqual(store.getToken(), "existing-token")

        store.saveToken("   \n  ")
        XCTAssertNil(store.getToken())
    }

    func testTokenStore_GuestTokenOverridesPersistedAndIsMemoryOnly() {
        store.saveToken("persisted-token")
        store.saveGuestToken("ephemeral-guest-token")

        // Same instance returns the memory-only guest token
        XCTAssertEqual(store.getToken(), "ephemeral-guest-token")

        // A fresh instance (simulating app relaunch) must NOT see the guest token or old persisted token
        let reopened = TokenStore(defaults: defaults, service: service)
        XCTAssertNil(reopened.getToken())
    }

    func testTokenStore_PersistsHostPlayerName() {
        XCTAssertEqual(store.getHostPlayerName(), "")
        store.saveHostPlayerName("HostAlice")

        let reopened = TokenStore(defaults: defaults, service: service)
        XCTAssertEqual(reopened.getHostPlayerName(), "HostAlice")
    }

    func testTokenStore_PersistsLocalDrawsPerLibrary() {
        XCTAssertEqual(store.loadLocalDraws(libraryId: 42), [])

        store.saveLocalDraws(libraryId: 42, drawnKeys: ["1|one", "5|five"])
        store.saveLocalDraws(libraryId: 99, drawnKeys: ["9|nine"])

        let reopened = TokenStore(defaults: defaults, service: service)
        XCTAssertEqual(reopened.loadLocalDraws(libraryId: 42), ["1|one", "5|five"])
        XCTAssertEqual(reopened.loadLocalDraws(libraryId: 99), ["9|nine"])
    }
}
