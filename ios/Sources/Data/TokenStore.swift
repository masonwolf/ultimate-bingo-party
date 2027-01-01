import Foundation
import Security

public protocol TokenStoring: AnyObject {
    func getToken() -> String?
    func saveToken(_ token: String)
    func saveGuestToken(_ token: String)
    func clearToken()
    func getHostPlayerName() -> String
    func saveHostPlayerName(_ name: String)
    func saveLocalDraws(libraryId: Int, drawnKeys: [String])
    func loadLocalDraws(libraryId: Int) -> [String]
}

/// Persists bearer API tokens in the iOS Keychain and caller preferences in UserDefaults.
/// Guest tokens are held in memory only so reopening the app returns to the signed-out view.
public final class TokenStore: TokenStoring {
    private let defaults: UserDefaults
    private let service: String
    private let tokenAccount = "bearer_api_token"
    private let lock = NSLock()
    private var memoryOnlyToken: String?

    private let keyHostPlayerName = "ubp_host_player_name"
    private let keyDrawsPrefix = "ubp_local_draws_"
    private let keyUnsignedFallbackToken = "ubp_unsigned_sim_fallback_token"

    public init(
        defaults: UserDefaults = .standard,
        service: String = Bundle.main.bundleIdentifier ?? "party.ultimatebingo.caller"
    ) {
        self.defaults = defaults
        self.service = service
    }

    public func getToken() -> String? {
        lock.lock()
        defer { lock.unlock() }
        if let guest = memoryOnlyToken, !guest.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return guest
        }
        return readKeychainToken()
    }

    public func saveToken(_ token: String) {
        let trimmed = token.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            clearToken()
            return
        }
        lock.lock()
        defer { lock.unlock() }
        memoryOnlyToken = nil
        writeKeychainToken(trimmed)
    }

    public func saveGuestToken(_ token: String) {
        let trimmed = token.trimmingCharacters(in: .whitespacesAndNewlines)
        lock.lock()
        defer { lock.unlock() }
        deleteKeychainToken()
        memoryOnlyToken = trimmed.isEmpty ? nil : trimmed
    }

    public func clearToken() {
        lock.lock()
        defer { lock.unlock() }
        memoryOnlyToken = nil
        deleteKeychainToken()
    }

    public func getHostPlayerName() -> String {
        defaults.string(forKey: keyHostPlayerName) ?? ""
    }

    public func saveHostPlayerName(_ name: String) {
        defaults.set(name, forKey: keyHostPlayerName)
    }

    public func saveLocalDraws(libraryId: Int, drawnKeys: [String]) {
        defaults.set(drawnKeys, forKey: "\(keyDrawsPrefix)\(libraryId)")
    }

    public func loadLocalDraws(libraryId: Int) -> [String] {
        defaults.stringArray(forKey: "\(keyDrawsPrefix)\(libraryId)") ?? []
    }

    // MARK: - Keychain Helpers

    private func baseQuery() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: tokenAccount
        ]
    }

    private func readKeychainToken() -> String? {
        var query = baseQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecMissingEntitlement {
            let fallback = defaults.string(forKey: keyUnsignedFallbackToken)?
                .trimmingCharacters(in: .whitespacesAndNewlines)
            return (fallback?.isEmpty == false) ? fallback : nil
        }
        guard status == errSecSuccess, let data = item as? Data else {
            return nil
        }
        let str = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
        return (str?.isEmpty == false) ? str : nil
    }

    private func writeKeychainToken(_ token: String) {
        deleteKeychainToken()
        guard let data = token.data(using: .utf8) else { return }
        var query = baseQuery()
        query[kSecValueData as String] = data
        query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(query as CFDictionary, nil)
        if status == errSecMissingEntitlement {
            defaults.set(token, forKey: keyUnsignedFallbackToken)
        }
    }

    private func deleteKeychainToken() {
        SecItemDelete(baseQuery() as CFDictionary)
        defaults.removeObject(forKey: keyUnsignedFallbackToken)
    }
}

/// Deterministic in-memory token store for unit tests and SwiftUI previews.
public final class InMemoryTokenStore: TokenStoring {
    private var persistedToken: String?
    private var guestToken: String?
    private var hostName: String = ""
    private var draws: [Int: [String]] = [:]

    public init(initialToken: String? = nil) {
        self.persistedToken = initialToken
    }

    public var isGuestTokenActive: Bool {
        guestToken != nil
    }

    public func getToken() -> String? {
        guestToken ?? persistedToken
    }

    public func saveToken(_ token: String) {
        let trimmed = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            clearToken()
            return
        }
        guestToken = nil
        persistedToken = trimmed
    }

    public func saveGuestToken(_ token: String) {
        let trimmed = token.trimmingCharacters(in: .whitespacesAndNewlines)
        persistedToken = nil
        guestToken = trimmed.isEmpty ? nil : trimmed
    }

    public func clearToken() {
        persistedToken = nil
        guestToken = nil
    }

    public func getHostPlayerName() -> String { hostName }
    public func saveHostPlayerName(_ name: String) { hostName = name }
    public func saveLocalDraws(libraryId: Int, drawnKeys: [String]) { draws[libraryId] = drawnKeys }
    public func loadLocalDraws(libraryId: Int) -> [String] { draws[libraryId] ?? [] }
}
