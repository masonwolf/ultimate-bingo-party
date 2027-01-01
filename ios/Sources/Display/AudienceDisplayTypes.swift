import Foundation

/// Combined connection & game state across AirPlay External Display and Google Chromecast.
public struct AudienceDisplayState: Equatable, Sendable {
    public var airPlayConnected: Bool
    public var chromecastConnected: Bool
    public var chromecastConnecting: Bool
    public var chromecastDeviceName: String
    public var activeGameCode: String?

    public init(
        airPlayConnected: Bool = false,
        chromecastConnected: Bool = false,
        chromecastConnecting: Bool = false,
        chromecastDeviceName: String = "",
        activeGameCode: String? = nil
    ) {
        self.airPlayConnected = airPlayConnected
        self.chromecastConnected = chromecastConnected
        self.chromecastConnecting = chromecastConnecting
        self.chromecastDeviceName = chromecastDeviceName
        self.activeGameCode = activeGameCode
    }

    public var isAnyConnected: Bool {
        airPlayConnected || chromecastConnected
    }

    public var statusLabel: String {
        let trimmedDevice = chromecastDeviceName.trimmingCharacters(in: .whitespacesAndNewlines)
        let castName = trimmedDevice.isEmpty ? "Chromecast TV" : trimmedDevice

        if airPlayConnected && chromecastConnected {
            return "AirPlay + \(castName)"
        }
        if airPlayConnected {
            return "AirPlay / External Display"
        }
        if chromecastConnected {
            return castName
        }
        if chromecastConnecting {
            return "Connecting…"
        }
        return "Not Connected"
    }
}

public struct AutoDrawTimerPayload: Equatable, Sendable {
    public let active: Bool
    public let paused: Bool
    public let durationSec: Int
    public let remainingSec: Int

    public init(active: Bool, paused: Bool, durationSec: Int, remainingSec: Int) {
        self.active = active
        self.paused = paused
        self.durationSec = durationSec
        self.remainingSec = remainingSec
    }
}

public struct PauseStatePayload: Equatable, Sendable {
    public let paused: Bool
    public let showOverlay: Bool

    public init(paused: Bool, showOverlay: Bool) {
        self.paused = paused
        self.showOverlay = showOverlay
    }
}

public struct RoundWinnerDisplayItem: Equatable, Sendable {
    public let displayName: String
    public let winningSeed: Int64?
    public let linesText: String

    public init(displayName: String, winningSeed: Int64? = nil, linesText: String = "") {
        self.displayName = displayName
        self.winningSeed = winningSeed
        self.linesText = linesText
    }
}

public struct LobbyPlayerDisplayItem: Equatable, Sendable {
    public let id: Int
    public let displayName: String
    public let isHost: Bool
    public let cardCount: Int

    public init(id: Int, displayName: String, isHost: Bool = false, cardCount: Int = 1) {
        self.id = id
        self.displayName = displayName
        self.isHost = isHost
        self.cardCount = cardCount
    }
}

public struct WinningCardDisplayItem: Equatable, Sendable {
    public let seed: Int64
    public let linesText: String
    public let cardNumber: Int

    public init(seed: Int64, linesText: String, cardNumber: Int) {
        self.seed = seed
        self.linesText = linesText
        self.cardNumber = cardNumber
    }
}

/// Abstract renderer for the AirPlay / HDMI External Display window so `WKWebView`
/// can be swapped for a pure SwiftUI external view later without changing the coordinator.
@MainActor
public protocol AudienceDisplayRenderer: AnyObject {
    func showStandby(title: String, subtitle: String)
    func showGameDisplay(playBaseURL: String, gameCode: String)
    func reload()
}

/// Abstract transport for sending text messages over Google Cast, keeping envelope
/// construction and dispatch 100% unit-testable without a physical Chromecast.
public protocol CastMessageSending: AnyObject {
    var isConnected: Bool { get }
    func sendTextMessage(_ message: String, namespace: String)
}
