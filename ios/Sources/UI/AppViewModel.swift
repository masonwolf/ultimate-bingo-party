import Foundation
import SwiftUI

public enum AppScreen: Equatable, Sendable {
    case splash
    case auth
    case libraries
    case caller
}

@MainActor
public final class AppViewModel: ObservableObject {
    @Published public var screen: AppScreen = .splash
    @Published public var busy: Bool = false
    @Published public var errorMessage: String? = nil
    @Published public var statusToast: String? = nil
    @Published public var user: UserProfile? = nil
    @Published public var libraries: [BingoLibrary] = []
    @Published public var catalogPacks: [CatalogPackSummary] = []
    @Published public var activeSessions: [GameSession] = []
    @Published public var selectedLibrary: BingoLibrary? = nil
    @Published public var activeSession: GameSession? = nil
    @Published public var showCatalogSheet: Bool = false
    @Published public var hostPlayerName: String = ""

    public let api: BingoApiServicing
    public let tokenStore: TokenStoring

    public init(api: BingoApiServicing, tokenStore: TokenStoring, autoBootstrap: Bool = true) {
        self.api = api
        self.tokenStore = tokenStore
        self.hostPlayerName = tokenStore.getHostPlayerName()
        if autoBootstrap {
            Task { [weak self] in
                await self?.bootstrap()
            }
        }
    }

    public func bootstrap() async {
        guard tokenStore.getToken() != nil else {
            screen = .auth
            return
        }

        busy = true
        errorMessage = nil
        defer { busy = false }

        do {
            let me = try await api.getMe()
            if me.authenticated, let profile = me.user, !profile.isGuest {
                user = profile
                screen = .libraries
                await refreshLibrariesAndSessions()
            } else {
                tokenStore.clearToken()
                user = nil
                screen = .auth
            }
        } catch {
            screen = .auth
            errorMessage = error.localizedDescription
        }
    }

    public func signIn(login: String, password: String) async {
        let trimmedLogin = login.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedLogin.isEmpty, !password.isEmpty else {
            errorMessage = "Enter your email or username and password."
            return
        }

        busy = true
        errorMessage = nil
        defer { busy = false }

        do {
            let result = try await api.login(login: trimmedLogin, password: password)
            user = result.user
            screen = .libraries
            await refreshLibrariesAndSessions()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func register(
        email: String,
        username: String,
        password: String,
        marketingOptIn: Bool = false
    ) async {
        let trimmedEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedUsername = username.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedEmail.isEmpty, !trimmedUsername.isEmpty, !password.isEmpty else {
            errorMessage = "Complete all required fields to create an account."
            return
        }

        busy = true
        errorMessage = nil
        defer { busy = false }

        do {
            let profile = try await api.register(
                email: trimmedEmail,
                username: trimmedUsername,
                password: password,
                marketingOptIn: marketingOptIn
            )
            user = profile
            screen = .libraries
            await refreshLibrariesAndSessions()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func playAsGuest(playerName: String) async {
        let clean = String(playerName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(15))
        guard !clean.isEmpty else {
            errorMessage = "Enter your player name to play as a guest."
            return
        }

        busy = true
        errorMessage = nil
        defer { busy = false }

        do {
            let result = try await api.playAsGuest(playerName: clean)
            let savedName = result.guestPlayerName.isEmpty ? clean : result.guestPlayerName
            tokenStore.saveHostPlayerName(savedName)
            hostPlayerName = savedName
            user = result.user
            screen = .libraries
            await refreshLibrariesAndSessions()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func refreshLibrariesAndSessions() async {
        busy = true
        errorMessage = nil
        defer { busy = false }

        do {
            async let libsTask = api.listLibraries()
            async let sessionsTask = api.listActiveSessions()
            let (loadedLibs, loadedSessions) = try await (libsTask, sessionsTask)
            libraries = loadedLibs
            activeSessions = loadedSessions
        } catch let apiError as ApiError where apiError.statusCode == 401 {
            tokenStore.clearToken()
            user = nil
            libraries = []
            activeSessions = []
            selectedLibrary = nil
            activeSession = nil
            screen = .auth
            errorMessage = "Session expired. Please sign in again."
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func openCatalogSheet() {
        showCatalogSheet = true
        Task { [weak self] in
            guard let self else { return }
            do {
                let packs = try await self.api.listCatalog()
                self.catalogPacks = packs
            } catch let apiError as ApiError where apiError.statusCode == 401 {
                self.handleUnauthorized()
            } catch {
                self.errorMessage = error.localizedDescription
            }
        }
    }

    public func closeCatalogSheet() {
        showCatalogSheet = false
    }

    public func importCatalogPack(_ pack: CatalogPackSummary, customName: String, hasFreeSpace: Bool) async {
        let trimmed = customName.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedName = trimmed.isEmpty ? pack.name : trimmed

        busy = true
        errorMessage = nil
        defer { busy = false }

        do {
            let imported = try await api.importCatalogPack(
                packId: pack.id,
                name: resolvedName,
                hasFreeSpace: hasFreeSpace
            )
            var updated = libraries.filter { $0.id != imported.id }
            updated.insert(imported, at: 0)
            libraries = updated
            showCatalogSheet = false
            statusToast = "Imported \"\(imported.name)\""
        } catch let apiError as ApiError where apiError.statusCode == 401 {
            handleUnauthorized()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func openLibrary(_ library: BingoLibrary, resumeSession: GameSession? = nil) {
        selectedLibrary = library
        if let resumeSession {
            activeSession = resumeSession
        } else {
            activeSession = activeSessions.first { $0.libraryId == library.id }
        }
        screen = .caller
    }

    public func resumeSession(_ session: GameSession) {
        if let lib = libraries.first(where: { $0.id == session.libraryId }) {
            openLibrary(lib, resumeSession: session)
        } else {
            statusToast = "Library for session \(session.code) is not available."
        }
    }

    public func endSession(code: String) async {
        busy = true
        errorMessage = nil
        defer { busy = false }

        do {
            try await api.endSession(code: code)
            if activeSession?.code == code {
                activeSession = nil
            }
            statusToast = "Ended session \(code)"
            await refreshLibrariesAndSessions()
        } catch let apiError as ApiError where apiError.statusCode == 401 {
            handleUnauthorized()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func backToLibraries() {
        selectedLibrary = nil
        activeSession = nil
        screen = .libraries
    }

    public func signOut() async {
        busy = true
        defer { busy = false }

        await api.revokeCurrentToken()
        tokenStore.clearToken()
        user = nil
        libraries = []
        activeSessions = []
        selectedLibrary = nil
        activeSession = nil
        showCatalogSheet = false
        screen = .auth
    }

    public func requestStudioURL(libraryId: Int? = nil) async -> URL? {
        busy = true
        errorMessage = nil
        defer { busy = false }

        do {
            let urlString = try await api.requestWebHandoffUrl(libraryId: libraryId)
            guard let url = URL(string: urlString) else {
                errorMessage = "Invalid Studio URL returned by server."
                return nil
            }
            return url
        } catch let apiError as ApiError where apiError.statusCode == 401 {
            handleUnauthorized()
            return nil
        } catch {
            errorMessage = error.localizedDescription
            return nil
        }
    }

    public func clearError() {
        errorMessage = nil
    }

    public func clearToast() {
        statusToast = nil
    }

    private func handleUnauthorized() {
        tokenStore.clearToken()
        user = nil
        libraries = []
        activeSessions = []
        selectedLibrary = nil
        activeSession = nil
        showCatalogSheet = false
        screen = .auth
        errorMessage = "Session expired. Please sign in again."
    }
}
