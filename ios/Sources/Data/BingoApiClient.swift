import Foundation
#if canImport(UIKit)
import UIKit
#endif

public struct ApiError: Error, LocalizedError, Equatable, Sendable {
    public let statusCode: Int
    public let message: String

    public init(statusCode: Int, message: String) {
        self.statusCode = statusCode
        self.message = message
    }

    public var errorDescription: String? { message }
}

public struct AuthMeResult: Equatable, Sendable {
    public let authenticated: Bool
    public let user: UserProfile?
    public let defaultCastAppId: String
    public let googleClientId: String
}

public struct GuestLoginResult: Equatable, Sendable {
    public let user: UserProfile
    public let guestPlayerName: String
}

public protocol BingoApiServicing {
    var config: AppConfig { get }
    func getMe() async throws -> AuthMeResult
    func login(login: String, password: String) async throws -> (token: String, user: UserProfile)
    func register(email: String, username: String, password: String, marketingOptIn: Bool) async throws -> UserProfile
    func playAsGuest(playerName: String) async throws -> GuestLoginResult
    func revokeCurrentToken() async
    func listLibraries() async throws -> [BingoLibrary]
    func listCatalog() async throws -> [CatalogPackSummary]
    func importCatalogPack(packId: Int, name: String, hasFreeSpace: Bool) async throws -> BingoLibrary
    func listActiveSessions() async throws -> [GameSession]
    func publishSession(
        libraryId: Int,
        code: String?,
        oldCode: String?,
        forceNewCode: Bool,
        cardPriceCents: Int,
        maxCardsPerPlayer: Int,
        drawnKeys: [String],
        showQrLobby: Bool,
        playAlongEnabled: Bool,
        autoDrawSeconds: Int?,
        hasFreeSpace: Bool?
    ) async throws -> GameSession
    func pollSession(code: String) async throws -> SessionPollResult
    func hostJoinSession(code: String, displayName: String?, playerToken: String?) async throws -> HostJoinResult
    func leaveSession(code: String, playerToken: String) async throws
    func submitBingoClaim(code: String, playerToken: String) async throws -> ClaimSubmitResult
    func resolveClaim(
        code: String,
        claimId: Int64,
        result: String,
        winningSeed: Int64?,
        winningDetail: String?,
        winningCards: [WinningCardPayload],
        supersedeRemaining: Bool
    ) async throws -> ResolveClaimResponseDto
    func startNewRound(
        code: String,
        showQrLobby: Bool,
        playAlongEnabled: Bool,
        autoDrawSeconds: Int?,
        libraryId: Int?,
        hasFreeSpace: Bool?,
        keepCards: Bool
    ) async throws -> GameSession
    func drawNext(code: String, expectedVersion: Int?, reason: String) async throws -> DrawResponseDto
    func undoLastDraw(code: String, expectedVersion: Int?) async throws -> UndoResponseDto
    func updateCallerState(code: String, patch: [String: JSONValue]) async throws -> CallerStateResponseDto
    func updateLibraryCallReveal(libraryId: Int, callReveal: CallRevealSettings) async throws -> CallRevealSettings
    func getSessionLedger(code: String) async throws -> SessionLedger
    func endSession(code: String) async throws
    func saveDisplaySettings(_ settings: DisplaySettings) async throws -> DisplaySettings
    func requestWebHandoffUrl(libraryId: Int?) async throws -> String
    func resolveAssetUrl(_ ref: String) -> String
}

public extension BingoApiServicing {
    func publishSession(
        libraryId: Int,
        code: String? = nil,
        oldCode: String? = nil,
        forceNewCode: Bool = false,
        cardPriceCents: Int = 0,
        maxCardsPerPlayer: Int = 1,
        drawnKeys: [String] = [],
        showQrLobby: Bool = true,
        playAlongEnabled: Bool = false,
        autoDrawSeconds: Int? = nil,
        hasFreeSpace: Bool? = nil
    ) async throws -> GameSession {
        throw ApiError(statusCode: 501, message: "Unimplemented")
    }

    func pollSession(code: String) async throws -> SessionPollResult {
        throw ApiError(statusCode: 501, message: "Unimplemented")
    }

    func hostJoinSession(
        code: String,
        displayName: String? = nil,
        playerToken: String? = nil
    ) async throws -> HostJoinResult {
        throw ApiError(statusCode: 501, message: "Unimplemented")
    }

    func leaveSession(code: String, playerToken: String) async throws {
        throw ApiError(statusCode: 501, message: "Unimplemented")
    }

    func submitBingoClaim(code: String, playerToken: String) async throws -> ClaimSubmitResult {
        throw ApiError(statusCode: 501, message: "Unimplemented")
    }

    func resolveClaim(
        code: String,
        claimId: Int64,
        result: String,
        winningSeed: Int64? = nil,
        winningDetail: String? = nil,
        winningCards: [WinningCardPayload] = [],
        supersedeRemaining: Bool = false
    ) async throws -> ResolveClaimResponseDto {
        throw ApiError(statusCode: 501, message: "Unimplemented")
    }

    func startNewRound(
        code: String,
        showQrLobby: Bool,
        playAlongEnabled: Bool,
        autoDrawSeconds: Int?,
        libraryId: Int? = nil,
        hasFreeSpace: Bool? = nil,
        keepCards: Bool = false
    ) async throws -> GameSession {
        throw ApiError(statusCode: 501, message: "Unimplemented")
    }

    func drawNext(code: String, expectedVersion: Int?, reason: String = "manual") async throws -> DrawResponseDto {
        throw ApiError(statusCode: 501, message: "Unimplemented")
    }

    func undoLastDraw(code: String, expectedVersion: Int?) async throws -> UndoResponseDto {
        throw ApiError(statusCode: 501, message: "Unimplemented")
    }

    func updateCallerState(code: String, patch: [String: JSONValue]) async throws -> CallerStateResponseDto {
        throw ApiError(statusCode: 501, message: "Unimplemented")
    }

    func updateLibraryCallReveal(libraryId: Int, callReveal: CallRevealSettings) async throws -> CallRevealSettings {
        throw ApiError(statusCode: 501, message: "Unimplemented")
    }

    func getSessionLedger(code: String) async throws -> SessionLedger {
        throw ApiError(statusCode: 501, message: "Unimplemented")
    }

    func saveDisplaySettings(_ settings: DisplaySettings) async throws -> DisplaySettings {
        throw ApiError(statusCode: 501, message: "Unimplemented")
    }
}

/// REST API client for Ultimate Bingo Party (`/api/v1`), mirroring Android's BingoApiClient.kt.
public final class BingoApiClient: BingoApiServicing {
    public let config: AppConfig
    private let tokenStore: TokenStoring
    private let session: URLSession
    private let deviceLabel: String
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()

    public init(
        tokenStore: TokenStoring,
        config: AppConfig = .current,
        session: URLSession? = nil,
        deviceLabel: String? = nil
    ) {
        self.tokenStore = tokenStore
        self.config = config
        if let session {
            self.session = session
        } else {
            let urlConfig = URLSessionConfiguration.default
            urlConfig.timeoutIntervalForRequest = 20
            urlConfig.timeoutIntervalForResource = 30
            self.session = URLSession(configuration: urlConfig)
        }
        if let deviceLabel, !deviceLabel.isEmpty {
            self.deviceLabel = deviceLabel
        } else {
            self.deviceLabel = Self.defaultDeviceLabel()
        }
    }

    private static func defaultDeviceLabel() -> String {
        #if canImport(UIKit)
        var sysinfo = utsname()
        uname(&sysinfo)
        let machine = withUnsafePointer(to: &sysinfo.machine) {
            $0.withMemoryRebound(to: CChar.self, capacity: 1) { String(cString: $0) }
        }
        return "iOS \(machine)"
        #else
        return "iOS Caller"
        #endif
    }

    // MARK: - Envelopes

    private struct ErrorEnvelope: Decodable {
        let ok: Bool?
        let error: String?
    }

    private struct AuthMeEnvelope: Decodable {
        let ok: Bool?
        let authenticated: Bool?
        let user: UserProfile?
        let defaultCastAppId: String?
        let googleClientId: String?
    }

    private struct TokenLoginEnvelope: Decodable {
        let ok: Bool?
        let token: String?
        let user: UserProfile?
        let error: String?
    }

    private struct GuestLoginEnvelope: Decodable {
        let ok: Bool?
        let token: String?
        let guestPlayerName: String?
        let user: UserProfile?
        let error: String?
    }

    private struct LibrariesEnvelope: Decodable {
        let ok: Bool?
        let libraries: [BingoLibrary]?
    }

    private struct CatalogEnvelope: Decodable {
        let ok: Bool?
        let packs: [CatalogPackSummary]?
    }

    private struct SingleLibraryEnvelope: Decodable {
        let ok: Bool?
        let library: BingoLibrary?
    }

    private struct SessionsEnvelope: Decodable {
        let ok: Bool?
        let sessions: [GameSession]?
    }

    private struct SingleSessionEnvelope: Decodable {
        let ok: Bool?
        let session: GameSession?
    }

    private struct DisplaySettingsEnvelope: Decodable {
        let ok: Bool?
        let displaySettings: DisplaySettings?
    }

    private struct CallRevealEnvelope: Decodable {
        let ok: Bool?
        let callReveal: CallRevealSettings?
    }

    private struct ClaimSubmitEnvelope: Decodable {
        let ok: Bool?
        let claim: ClaimSubmitResult?
    }

    private struct WebHandoffEnvelope: Decodable {
        let ok: Bool?
        let url: String?
    }

    // MARK: - Transport

    private func encodeCode(_ code: String) -> String {
        code.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? code
    }

    private func rawRequest(
        method: String,
        path: String,
        body: [String: Any]? = nil,
        includeAuth: Bool = true
    ) async throws -> Data {
        let bodyData: Data?
        if method == "POST" || method == "PUT" {
            bodyData = try JSONSerialization.data(withJSONObject: body ?? [:], options: [])
        } else {
            bodyData = nil
        }
        return try await rawRequestData(
            method: method,
            path: path,
            bodyData: bodyData,
            includeAuth: includeAuth
        )
    }

    private func rawRequestData(
        method: String,
        path: String,
        bodyData: Data? = nil,
        includeAuth: Bool = true
    ) async throws -> Data {
        let urlString = "\(config.apiBaseURL)\(path)"
        guard let url = URL(string: urlString) else {
            throw ApiError(statusCode: 0, message: "Invalid server URL: \(urlString)")
        }

        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")

        if includeAuth, let tok = tokenStore.getToken(), !tok.isEmpty {
            request.setValue("Bearer \(tok)", forHTTPHeaderField: "Authorization")
        }

        if method == "POST" || method == "PUT" {
            request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
            request.httpBody = bodyData ?? Data("{}".utf8)
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw ApiError(
                statusCode: 0,
                message: "Network error: \(error.localizedDescription)"
            )
        }

        guard let http = response as? HTTPURLResponse else {
            throw ApiError(statusCode: 0, message: "Unexpected non-HTTP response from server.")
        }

        guard (200...299).contains(http.statusCode) else {
            let serverMsg = (try? decoder.decode(ErrorEnvelope.self, from: data))?.error?
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let msg = (serverMsg?.isEmpty == false)
                ? serverMsg!
                : "Request failed (HTTP \(http.statusCode))"
            throw ApiError(statusCode: http.statusCode, message: msg)
        }

        return data
    }

    private func rawRequestAllowConflict(
        method: String,
        path: String,
        body: [String: Any]? = nil
    ) async throws -> (statusCode: Int, data: Data) {
        let urlString = "\(config.apiBaseURL)\(path)"
        guard let url = URL(string: urlString) else {
            throw ApiError(statusCode: 0, message: "Invalid server URL: \(urlString)")
        }

        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")

        if let tok = tokenStore.getToken(), !tok.isEmpty {
            request.setValue("Bearer \(tok)", forHTTPHeaderField: "Authorization")
        }

        if method == "POST" || method == "PUT" {
            request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body ?? [:], options: [])
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw ApiError(
                statusCode: 0,
                message: "Network error: \(error.localizedDescription)"
            )
        }

        guard let http = response as? HTTPURLResponse else {
            throw ApiError(statusCode: 0, message: "Unexpected non-HTTP response from server.")
        }

        guard (200...299).contains(http.statusCode) || http.statusCode == 409 else {
            let serverMsg = (try? decoder.decode(ErrorEnvelope.self, from: data))?.error?
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let msg = (serverMsg?.isEmpty == false)
                ? serverMsg!
                : "Request failed (HTTP \(http.statusCode))"
            throw ApiError(statusCode: http.statusCode, message: msg)
        }

        return (http.statusCode, data)
    }

    // MARK: - Auth Endpoints

    public func getMe() async throws -> AuthMeResult {
        let data = try await rawRequest(method: "GET", path: "/auth/me")
        let env = try decoder.decode(AuthMeEnvelope.self, from: data)
        return AuthMeResult(
            authenticated: env.authenticated ?? false,
            user: env.user,
            defaultCastAppId: env.defaultCastAppId ?? "",
            googleClientId: env.googleClientId ?? ""
        )
    }

    public func login(login: String, password: String) async throws -> (token: String, user: UserProfile) {
        let body: [String: Any] = [
            "login": login.trimmingCharacters(in: .whitespacesAndNewlines),
            "password": password,
            "deviceName": deviceLabel
        ]
        let data = try await rawRequest(method: "POST", path: "/auth/token-login", body: body, includeAuth: false)
        let env = try decoder.decode(TokenLoginEnvelope.self, from: data)
        guard let token = env.token, !token.isEmpty, let user = env.user else {
            throw ApiError(statusCode: 500, message: env.error ?? "Invalid login response from server.")
        }
        tokenStore.saveToken(token)
        return (token, user)
    }

    public func register(
        email: String,
        username: String,
        password: String,
        marketingOptIn: Bool = false
    ) async throws -> UserProfile {
        let body: [String: Any] = [
            "email": email.trimmingCharacters(in: .whitespacesAndNewlines),
            "username": username.trimmingCharacters(in: .whitespacesAndNewlines),
            "password": password,
            "marketingOptIn": marketingOptIn,
            "issueToken": true,
            "deviceName": deviceLabel
        ]
        let data = try await rawRequest(method: "POST", path: "/auth/register", body: body, includeAuth: false)
        let env = try decoder.decode(TokenLoginEnvelope.self, from: data)
        guard let token = env.token, !token.isEmpty, let user = env.user else {
            throw ApiError(statusCode: 500, message: env.error ?? "Invalid registration response from server.")
        }
        tokenStore.saveToken(token)
        return user
    }

    public func playAsGuest(playerName: String) async throws -> GuestLoginResult {
        let clean = String(playerName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(15))
        let body: [String: Any] = [
            "playerName": clean,
            "deviceName": deviceLabel
        ]
        let data = try await rawRequest(method: "POST", path: "/auth/guest", body: body, includeAuth: false)
        let env = try decoder.decode(GuestLoginEnvelope.self, from: data)
        guard let token = env.token, !token.isEmpty, var user = env.user else {
            throw ApiError(statusCode: 500, message: env.error ?? "Could not start guest session.")
        }
        user.isGuest = true
        tokenStore.saveGuestToken(token)
        let resolvedName = (env.guestPlayerName?.isEmpty == false) ? env.guestPlayerName! : clean
        return GuestLoginResult(user: user, guestPlayerName: resolvedName)
    }

    public func revokeCurrentToken() async {
        _ = try? await rawRequest(method: "POST", path: "/auth/token-revoke", body: [:])
        tokenStore.clearToken()
    }

    // MARK: - Libraries, Catalog & Sessions

    public func listLibraries() async throws -> [BingoLibrary] {
        let data = try await rawRequest(method: "GET", path: "/libraries")
        let env = try decoder.decode(LibrariesEnvelope.self, from: data)
        return env.libraries ?? []
    }

    public func listCatalog() async throws -> [CatalogPackSummary] {
        let data = try await rawRequest(method: "GET", path: "/catalog")
        let env = try decoder.decode(CatalogEnvelope.self, from: data)
        return env.packs ?? []
    }

    public func importCatalogPack(packId: Int, name: String, hasFreeSpace: Bool) async throws -> BingoLibrary {
        let body: [String: Any] = [
            "packId": packId,
            "name": name.trimmingCharacters(in: .whitespacesAndNewlines),
            "hasFreeSpace": hasFreeSpace
        ]
        let data = try await rawRequest(method: "POST", path: "/catalog/import", body: body)
        let env = try decoder.decode(SingleLibraryEnvelope.self, from: data)
        guard let library = env.library else {
            throw ApiError(statusCode: 500, message: "Server did not return imported library.")
        }
        return library
    }

    public func listActiveSessions() async throws -> [GameSession] {
        let data = try await rawRequest(method: "GET", path: "/sessions")
        let env = try decoder.decode(SessionsEnvelope.self, from: data)
        return env.sessions ?? []
    }

    public func publishSession(
        libraryId: Int,
        code: String? = nil,
        oldCode: String? = nil,
        forceNewCode: Bool = false,
        cardPriceCents: Int = 0,
        maxCardsPerPlayer: Int = 1,
        drawnKeys: [String] = [],
        showQrLobby: Bool = true,
        playAlongEnabled: Bool = false,
        autoDrawSeconds: Int? = nil,
        hasFreeSpace: Bool? = nil
    ) async throws -> GameSession {
        var body: [String: Any] = [
            "libraryId": libraryId,
            "forceNewCode": forceNewCode,
            "cardPriceCents": cardPriceCents,
            "maxCardsPerPlayer": maxCardsPerPlayer,
            "showQrLobby": showQrLobby,
            "playAlongEnabled": playAlongEnabled,
            "started": !forceNewCode && !drawnKeys.isEmpty,
            "drawnKeys": forceNewCode ? [] : drawnKeys
        ]
        if let code { body["code"] = code }
        if let oldCode { body["oldCode"] = oldCode }
        if let autoDrawSeconds { body["autoDrawSeconds"] = autoDrawSeconds }
        if let hasFreeSpace { body["hasFreeSpace"] = hasFreeSpace }

        let data = try await rawRequest(method: "POST", path: "/sessions/publish", body: body)
        let env = try decoder.decode(SingleSessionEnvelope.self, from: data)
        guard let session = env.session else {
            throw ApiError(statusCode: 500, message: "Could not publish game session.")
        }
        return session
    }

    public func pollSession(code: String) async throws -> SessionPollResult {
        let data = try await rawRequest(method: "GET", path: "/sessions/\(encodeCode(code))/poll")
        return try decoder.decode(SessionPollResult.self, from: data)
    }

    public func hostJoinSession(
        code: String,
        displayName: String? = nil,
        playerToken: String? = nil
    ) async throws -> HostJoinResult {
        var body: [String: Any] = [:]
        if let displayName {
            let trimmed = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { body["displayName"] = trimmed }
        }
        if let playerToken {
            let trimmed = playerToken.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { body["playerToken"] = trimmed }
        }
        let data = try await rawRequest(method: "POST", path: "/sessions/\(encodeCode(code))/host-join", body: body)
        return try decoder.decode(HostJoinResult.self, from: data)
    }

    public func leaveSession(code: String, playerToken: String) async throws {
        let body: [String: Any] = [
            "code": code,
            "playerToken": playerToken,
            "mode": "leave"
        ]
        _ = try await rawRequest(method: "POST", path: "/play/leave", body: body)
    }

    public func submitBingoClaim(code: String, playerToken: String) async throws -> ClaimSubmitResult {
        let body: [String: Any] = [
            "code": code,
            "playerToken": playerToken
        ]
        let data = try await rawRequest(method: "POST", path: "/play/claim-bingo", body: body)
        let env = try decoder.decode(ClaimSubmitEnvelope.self, from: data)
        guard let claim = env.claim else {
            throw ApiError(statusCode: 500, message: "Invalid claim response from server.")
        }
        return claim
    }

    public func resolveClaim(
        code: String,
        claimId: Int64,
        result: String,
        winningSeed: Int64? = nil,
        winningDetail: String? = nil,
        winningCards: [WinningCardPayload] = [],
        supersedeRemaining: Bool = false
    ) async throws -> ResolveClaimResponseDto {
        var body: [String: Any] = [
            "claimId": claimId,
            "result": result
        ]
        if let winningSeed, winningSeed > 0 {
            body["winningSeed"] = winningSeed
        }
        if let winningDetail, !winningDetail.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["winningDetail"] = winningDetail
        }
        if !winningCards.isEmpty {
            body["winningCards"] = winningCards.map { wc in
                [
                    "seed": wc.seed,
                    "linesText": wc.linesText,
                    "cardNumber": wc.cardNumber
                ] as [String: Any]
            }
        }
        if supersedeRemaining {
            body["supersedeRemaining"] = true
        }
        let data = try await rawRequest(
            method: "POST",
            path: "/sessions/\(encodeCode(code))/claims/resolve",
            body: body
        )
        return try decoder.decode(ResolveClaimResponseDto.self, from: data)
    }

    public func startNewRound(
        code: String,
        showQrLobby: Bool,
        playAlongEnabled: Bool,
        autoDrawSeconds: Int?,
        libraryId: Int? = nil,
        hasFreeSpace: Bool? = nil,
        keepCards: Bool = false
    ) async throws -> GameSession {
        var body: [String: Any] = [
            "showQrLobby": showQrLobby,
            "playAlongEnabled": playAlongEnabled
        ]
        if let autoDrawSeconds { body["autoDrawSeconds"] = autoDrawSeconds }
        if let libraryId { body["libraryId"] = libraryId }
        if let hasFreeSpace { body["hasFreeSpace"] = hasFreeSpace }
        if keepCards { body["keepCards"] = true }

        let data = try await rawRequest(
            method: "POST",
            path: "/sessions/\(encodeCode(code))/new-round",
            body: body
        )
        let env = try decoder.decode(SingleSessionEnvelope.self, from: data)
        guard let session = env.session else {
            throw ApiError(statusCode: 500, message: "Could not start new round.")
        }
        return session
    }

    public func drawNext(
        code: String,
        expectedVersion: Int?,
        reason: String = "manual"
    ) async throws -> DrawResponseDto {
        var body: [String: Any] = ["reason": reason]
        if let expectedVersion { body["expectedVersion"] = expectedVersion }

        let (status, data) = try await rawRequestAllowConflict(
            method: "POST",
            path: "/sessions/\(encodeCode(code))/draw",
            body: body
        )
        var parsed = try decoder.decode(DrawResponseDto.self, from: data)
        if status == 409 { parsed.conflict = true }
        return parsed
    }

    public func undoLastDraw(
        code: String,
        expectedVersion: Int?
    ) async throws -> UndoResponseDto {
        var body: [String: Any] = [:]
        if let expectedVersion { body["expectedVersion"] = expectedVersion }

        let (status, data) = try await rawRequestAllowConflict(
            method: "POST",
            path: "/sessions/\(encodeCode(code))/undo",
            body: body
        )
        var parsed = try decoder.decode(UndoResponseDto.self, from: data)
        if status == 409 { parsed.conflict = true }
        return parsed
    }

    public func updateCallerState(
        code: String,
        patch: [String: JSONValue]
    ) async throws -> CallerStateResponseDto {
        let bodyData = try encoder.encode(patch)
        let data = try await rawRequestData(
            method: "POST",
            path: "/sessions/\(encodeCode(code))/caller-state",
            bodyData: bodyData
        )
        return try decoder.decode(CallerStateResponseDto.self, from: data)
    }

    public func updateLibraryCallReveal(
        libraryId: Int,
        callReveal: CallRevealSettings
    ) async throws -> CallRevealSettings {
        let body: [String: Any] = [
            "libraryId": libraryId,
            "callReveal": [
                "showColumn": callReveal.showColumn,
                "waitToShowColumn": callReveal.waitToShowColumn,
                "showLabel": callReveal.showLabel,
                "waitToShowLabel": callReveal.waitToShowLabel,
                "showNumber": callReveal.showNumber,
                "includeCurrentInHistory": callReveal.includeCurrentInHistory
            ]
        ]
        let data = try await rawRequest(method: "POST", path: "/libraries/call-reveal", body: body)
        let env = try decoder.decode(CallRevealEnvelope.self, from: data)
        return env.callReveal ?? callReveal
    }

    public func getSessionLedger(code: String) async throws -> SessionLedger {
        let data = try await rawRequest(method: "GET", path: "/sessions/\(encodeCode(code))/ledger")
        return try decoder.decode(SessionLedger.self, from: data)
    }

    public func endSession(code: String) async throws {
        _ = try await rawRequest(method: "POST", path: "/sessions/end", body: ["code": code])
    }

    public func saveDisplaySettings(_ settings: DisplaySettings) async throws -> DisplaySettings {
        let bodyData = try encoder.encode(settings)
        let data = try await rawRequestData(
            method: "PUT",
            path: "/settings/display",
            bodyData: bodyData
        )
        let env = try decoder.decode(DisplaySettingsEnvelope.self, from: data)
        return env.displaySettings ?? settings
    }

    public func requestWebHandoffUrl(libraryId: Int? = nil) async throws -> String {
        var body: [String: Any] = [:]
        if let libraryId, libraryId > 0 {
            body["libraryId"] = libraryId
        }
        let data = try await rawRequest(method: "POST", path: "/auth/web-handoff", body: body)
        let env = try decoder.decode(WebHandoffEnvelope.self, from: data)
        let url = (env.url ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !url.isEmpty else {
            throw ApiError(statusCode: 500, message: "Server did not return a Studio handoff link.")
        }
        return url
    }

    public func resolveAssetUrl(_ ref: String) -> String {
        let s = ref.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return "" }
        if s.lowercased().hasPrefix("https://") { return s }
        if s.lowercased().hasPrefix("http://") { return "" }
        let root = config.playBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if root.isEmpty { return "" }
        let cleanRef = s.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return "\(root)/\(cleanRef)"
    }
}
