import Foundation

// MARK: - Generic JSON Value

public enum JSONValue: Codable, Equatable, Sendable {
    case string(String)
    case int(Int)
    case double(Double)
    case bool(Bool)
    case object([String: JSONValue])
    case array([JSONValue])
    case null

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let b = try? container.decode(Bool.self) {
            self = .bool(b)
        } else if let i = try? container.decode(Int.self) {
            self = .int(i)
        } else if let d = try? container.decode(Double.self) {
            self = .double(d)
        } else if let s = try? container.decode(String.self) {
            self = .string(s)
        } else if let arr = try? container.decode([JSONValue].self) {
            self = .array(arr)
        } else if let obj = try? container.decode([String: JSONValue].self) {
            self = .object(obj)
        } else {
            self = .null
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let s): try container.encode(s)
        case .int(let i): try container.encode(i)
        case .double(let d): try container.encode(d)
        case .bool(let b): try container.encode(b)
        case .object(let o): try container.encode(o)
        case .array(let a): try container.encode(a)
        case .null: try container.encodeNil()
        }
    }

    public var stringValue: String? {
        if case .string(let s) = self { return s }
        return nil
    }
}

// MARK: - User & Settings Models

public struct UserEntitlements: Codable, Equatable, Sendable {
    public var isPro: Bool
    public var showStudioAds: Bool
    public var canPrintPaperCards: Bool
    public var canSellDigitalCards: Bool

    public init(
        isPro: Bool = false,
        showStudioAds: Bool = true,
        canPrintPaperCards: Bool = false,
        canSellDigitalCards: Bool = false
    ) {
        self.isPro = isPro
        self.showStudioAds = showStudioAds
        self.canPrintPaperCards = canPrintPaperCards
        self.canSellDigitalCards = canSellDigitalCards
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        isPro = try c.decodeIfPresent(Bool.self, forKey: .isPro) ?? false
        showStudioAds = try c.decodeIfPresent(Bool.self, forKey: .showStudioAds) ?? true
        canPrintPaperCards = try c.decodeIfPresent(Bool.self, forKey: .canPrintPaperCards) ?? false
        canSellDigitalCards = try c.decodeIfPresent(Bool.self, forKey: .canSellDigitalCards) ?? false
    }
}

public struct DisplaySettings: Codable, Equatable, Sendable {
    public var theme: String
    public var imageFit: String
    public var boardFontScale: Double
    public var showNumberOnOverlay: Bool
    public var includeCurrentInHistory: Bool
    public var enableBingoFlash: Bool
    public var showVerifiedCardOnDisplay: Bool
    public var disqualifyOnFalseBingo: Bool
    public var bingoMessage: String
    public var bingoColor: String
    public var bingoFlashSpeed: Double
    public var noBingoMessage: String
    public var noBingoColor: String
    public var cardPriceCents: Int
    public var maxCardsPerPlayer: Int
    public var castAppId: String
    public var showCallColumn: Bool
    public var waitToShowCallColumn: Bool
    public var showCallLabel: Bool
    public var waitToShowCallLabel: Bool

    public init(
        theme: String = "dark",
        imageFit: String = "contain",
        boardFontScale: Double = 1.0,
        showNumberOnOverlay: Bool = false,
        includeCurrentInHistory: Bool = true,
        enableBingoFlash: Bool = true,
        showVerifiedCardOnDisplay: Bool = false,
        disqualifyOnFalseBingo: Bool = false,
        bingoMessage: String = "BINGO",
        bingoColor: String = "#fbbf24",
        bingoFlashSpeed: Double = 0.65,
        noBingoMessage: String = "No Bingo",
        noBingoColor: String = "#f87171",
        cardPriceCents: Int = 0,
        maxCardsPerPlayer: Int = 1,
        castAppId: String = "",
        showCallColumn: Bool = true,
        waitToShowCallColumn: Bool = false,
        showCallLabel: Bool = true,
        waitToShowCallLabel: Bool = false
    ) {
        self.theme = theme
        self.imageFit = imageFit
        self.boardFontScale = boardFontScale
        self.showNumberOnOverlay = showNumberOnOverlay
        self.includeCurrentInHistory = includeCurrentInHistory
        self.enableBingoFlash = enableBingoFlash
        self.showVerifiedCardOnDisplay = showVerifiedCardOnDisplay
        self.disqualifyOnFalseBingo = disqualifyOnFalseBingo
        self.bingoMessage = bingoMessage
        self.bingoColor = bingoColor
        self.bingoFlashSpeed = bingoFlashSpeed
        self.noBingoMessage = noBingoMessage
        self.noBingoColor = noBingoColor
        self.cardPriceCents = cardPriceCents
        self.maxCardsPerPlayer = maxCardsPerPlayer
        self.castAppId = castAppId
        self.showCallColumn = showCallColumn
        self.waitToShowCallColumn = waitToShowCallColumn
        self.showCallLabel = showCallLabel
        self.waitToShowCallLabel = waitToShowCallLabel
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        theme = try c.decodeIfPresent(String.self, forKey: .theme) ?? "dark"
        imageFit = try c.decodeIfPresent(String.self, forKey: .imageFit) ?? "contain"
        boardFontScale = try c.decodeIfPresent(Double.self, forKey: .boardFontScale) ?? 1.0
        showNumberOnOverlay = try c.decodeIfPresent(Bool.self, forKey: .showNumberOnOverlay) ?? false
        includeCurrentInHistory = try c.decodeIfPresent(Bool.self, forKey: .includeCurrentInHistory) ?? true
        enableBingoFlash = try c.decodeIfPresent(Bool.self, forKey: .enableBingoFlash) ?? true
        showVerifiedCardOnDisplay = try c.decodeIfPresent(Bool.self, forKey: .showVerifiedCardOnDisplay) ?? false
        disqualifyOnFalseBingo = try c.decodeIfPresent(Bool.self, forKey: .disqualifyOnFalseBingo) ?? false
        bingoMessage = try c.decodeIfPresent(String.self, forKey: .bingoMessage) ?? "BINGO"
        bingoColor = try c.decodeIfPresent(String.self, forKey: .bingoColor) ?? "#fbbf24"
        bingoFlashSpeed = try c.decodeIfPresent(Double.self, forKey: .bingoFlashSpeed) ?? 0.65
        noBingoMessage = try c.decodeIfPresent(String.self, forKey: .noBingoMessage) ?? "No Bingo"
        noBingoColor = try c.decodeIfPresent(String.self, forKey: .noBingoColor) ?? "#f87171"
        cardPriceCents = try c.decodeIfPresent(Int.self, forKey: .cardPriceCents) ?? 0
        maxCardsPerPlayer = try c.decodeIfPresent(Int.self, forKey: .maxCardsPerPlayer) ?? 1
        castAppId = try c.decodeIfPresent(String.self, forKey: .castAppId) ?? ""
        showCallColumn = try c.decodeIfPresent(Bool.self, forKey: .showCallColumn) ?? true
        waitToShowCallColumn = try c.decodeIfPresent(Bool.self, forKey: .waitToShowCallColumn) ?? false
        showCallLabel = try c.decodeIfPresent(Bool.self, forKey: .showCallLabel) ?? true
        waitToShowCallLabel = try c.decodeIfPresent(Bool.self, forKey: .waitToShowCallLabel) ?? false
    }
}

public struct UserProfile: Codable, Equatable, Sendable {
    public var id: Int
    public var email: String
    public var username: String
    public var role: String
    public var plan: String
    public var entitlements: UserEntitlements?
    public var status: String
    public var canSellCards: Bool
    public var isGuest: Bool
    public var displaySettings: DisplaySettings

    public var isPro: Bool {
        role == "owner" || plan == "pro" || (entitlements?.isPro == true)
    }

    public init(
        id: Int = 0,
        email: String = "",
        username: String = "",
        role: String = "user",
        plan: String = "free",
        entitlements: UserEntitlements? = nil,
        status: String = "active",
        canSellCards: Bool = false,
        isGuest: Bool = false,
        displaySettings: DisplaySettings = DisplaySettings()
    ) {
        self.id = id
        self.email = email
        self.username = username
        self.role = role
        self.plan = plan
        self.entitlements = entitlements
        self.status = status
        self.canSellCards = canSellCards
        self.isGuest = isGuest
        self.displaySettings = displaySettings
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(Int.self, forKey: .id) ?? 0
        email = try c.decodeIfPresent(String.self, forKey: .email) ?? ""
        username = try c.decodeIfPresent(String.self, forKey: .username) ?? ""
        role = try c.decodeIfPresent(String.self, forKey: .role) ?? "user"
        plan = try c.decodeIfPresent(String.self, forKey: .plan) ?? "free"
        entitlements = try c.decodeIfPresent(UserEntitlements.self, forKey: .entitlements)
        status = try c.decodeIfPresent(String.self, forKey: .status) ?? "active"
        canSellCards = try c.decodeIfPresent(Bool.self, forKey: .canSellCards) ?? false
        isGuest = try c.decodeIfPresent(Bool.self, forKey: .isGuest) ?? false
        displaySettings = try c.decodeIfPresent(DisplaySettings.self, forKey: .displaySettings) ?? DisplaySettings()
    }
}

// MARK: - Library & Catalog Models

public struct LibraryColumns: Codable, Equatable, Sendable {
    public var labels: [String]
    public var fullNames: [String]
    public var colors: [String]

    public init(
        labels: [String] = ["", "", "", "", ""],
        fullNames: [String] = ["", "", "", "", ""],
        colors: [String] = ["#fca5a5", "#fdba74", "#fef08a", "#86efac", "#93c5fd"]
    ) {
        self.labels = labels
        self.fullNames = fullNames
        self.colors = colors
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        labels = try c.decodeIfPresent([String].self, forKey: .labels) ?? ["", "", "", "", ""]
        fullNames = try c.decodeIfPresent([String].self, forKey: .fullNames) ?? ["", "", "", "", ""]
        colors = try c.decodeIfPresent([String].self, forKey: .colors) ?? ["#fca5a5", "#fdba74", "#fef08a", "#86efac", "#93c5fd"]
    }
}

public struct BingoItem: Codable, Equatable, Sendable {
    public var number: Int
    public var label: String
    public var column: Int?
    public var imageRef: String

    public init(number: Int, label: String, column: Int? = nil, imageRef: String = "") {
        self.number = number
        self.label = label
        self.column = column
        self.imageRef = imageRef
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        number = try c.decode(Int.self, forKey: .number)
        label = try c.decode(String.self, forKey: .label)
        column = try c.decodeIfPresent(Int.self, forKey: .column)
        imageRef = try c.decodeIfPresent(String.self, forKey: .imageRef) ?? ""
    }
}

public struct PaperSeedMeta: Codable, Equatable, Sendable {
    public var hasFreeSpace: Bool
    public var batchLabel: String

    public init(hasFreeSpace: Bool = true, batchLabel: String = "") {
        self.hasFreeSpace = hasFreeSpace
        self.batchLabel = batchLabel
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        hasFreeSpace = try c.decodeIfPresent(Bool.self, forKey: .hasFreeSpace) ?? true
        batchLabel = try c.decodeIfPresent(String.self, forKey: .batchLabel) ?? ""
    }
}

public struct PaperBundleSummary: Codable, Equatable, Sendable {
    public var batchLabel: String
    public var displayLabel: String
    public var seedCount: Int
    public var hasFreeSpace: Bool

    public init(
        batchLabel: String = "",
        displayLabel: String = "(Unlabeled Batch)",
        seedCount: Int = 0,
        hasFreeSpace: Bool = true
    ) {
        self.batchLabel = batchLabel
        self.displayLabel = displayLabel
        self.seedCount = seedCount
        self.hasFreeSpace = hasFreeSpace
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        batchLabel = try c.decodeIfPresent(String.self, forKey: .batchLabel) ?? ""
        displayLabel = try c.decodeIfPresent(String.self, forKey: .displayLabel) ?? "(Unlabeled Batch)"
        seedCount = try c.decodeIfPresent(Int.self, forKey: .seedCount) ?? 0
        hasFreeSpace = try c.decodeIfPresent(Bool.self, forKey: .hasFreeSpace) ?? true
    }
}

public struct CallRevealSettings: Codable, Equatable, Sendable {
    public var showColumn: Bool
    public var waitToShowColumn: Bool
    public var showLabel: Bool
    public var waitToShowLabel: Bool
    public var showNumber: Bool
    public var includeCurrentInHistory: Bool

    public init(
        showColumn: Bool = true,
        waitToShowColumn: Bool = false,
        showLabel: Bool = true,
        waitToShowLabel: Bool = false,
        showNumber: Bool = false,
        includeCurrentInHistory: Bool = true
    ) {
        self.showColumn = showColumn
        self.waitToShowColumn = waitToShowColumn
        self.showLabel = showLabel
        self.waitToShowLabel = waitToShowLabel
        self.showNumber = showNumber
        self.includeCurrentInHistory = includeCurrentInHistory
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        showColumn = try c.decodeIfPresent(Bool.self, forKey: .showColumn) ?? true
        waitToShowColumn = try c.decodeIfPresent(Bool.self, forKey: .waitToShowColumn) ?? false
        showLabel = try c.decodeIfPresent(Bool.self, forKey: .showLabel) ?? true
        waitToShowLabel = try c.decodeIfPresent(Bool.self, forKey: .waitToShowLabel) ?? false
        showNumber = try c.decodeIfPresent(Bool.self, forKey: .showNumber) ?? false
        includeCurrentInHistory = try c.decodeIfPresent(Bool.self, forKey: .includeCurrentInHistory) ?? true
    }
}

public struct BingoLibrary: Codable, Equatable, Identifiable, Sendable {
    public var id: Int
    public var name: String
    public var slug: String
    public var hasFreeSpace: Bool
    public var columns: LibraryColumns
    public var items: [BingoItem]
    public var paperSeeds: [Int64]
    public var paperSeedMeta: [String: PaperSeedMeta]
    public var paperBundles: [PaperBundleSummary]
    public var paperSeedCount: Int
    public var callReveal: CallRevealSettings

    public init(
        id: Int,
        name: String,
        slug: String = "",
        hasFreeSpace: Bool = true,
        columns: LibraryColumns = LibraryColumns(),
        items: [BingoItem] = [],
        paperSeeds: [Int64] = [],
        paperSeedMeta: [String: PaperSeedMeta] = [:],
        paperBundles: [PaperBundleSummary] = [],
        paperSeedCount: Int = 0,
        callReveal: CallRevealSettings = CallRevealSettings()
    ) {
        self.id = id
        self.name = name
        self.slug = slug
        self.hasFreeSpace = hasFreeSpace
        self.columns = columns
        self.items = items
        self.paperSeeds = paperSeeds
        self.paperSeedMeta = paperSeedMeta
        self.paperBundles = paperBundles
        self.paperSeedCount = paperSeedCount
        self.callReveal = callReveal
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        slug = try c.decodeIfPresent(String.self, forKey: .slug) ?? ""
        hasFreeSpace = try c.decodeIfPresent(Bool.self, forKey: .hasFreeSpace) ?? true
        columns = try c.decodeIfPresent(LibraryColumns.self, forKey: .columns) ?? LibraryColumns()
        items = try c.decodeIfPresent([BingoItem].self, forKey: .items) ?? []
        paperSeeds = try c.decodeIfPresent([Int64].self, forKey: .paperSeeds) ?? []
        paperSeedMeta = try c.decodeIfPresent([String: PaperSeedMeta].self, forKey: .paperSeedMeta) ?? [:]
        paperBundles = try c.decodeIfPresent([PaperBundleSummary].self, forKey: .paperBundles) ?? []
        paperSeedCount = try c.decodeIfPresent(Int.self, forKey: .paperSeedCount) ?? 0
        callReveal = try c.decodeIfPresent(CallRevealSettings.self, forKey: .callReveal) ?? CallRevealSettings()
    }

    public func paperSeedHasFreeSpace(_ seed: Int64) -> Bool? {
        paperSeedMeta[String(seed)]?.hasFreeSpace
    }

    public func paperSeedBatchLabel(_ seed: Int64) -> String {
        paperSeedMeta[String(seed)]?.batchLabel ?? ""
    }
}

public struct CatalogPackSummary: Codable, Equatable, Identifiable, Sendable {
    public var id: Int
    public var name: String
    public var description: String
    public var accessTier: String
    public var canImport: Bool
    public var isPublished: Bool
    public var itemCount: Int
    public var defaultColumns: LibraryColumns

    public init(
        id: Int,
        name: String,
        description: String = "",
        accessTier: String = "published",
        canImport: Bool = true,
        isPublished: Bool = true,
        itemCount: Int = 0,
        defaultColumns: LibraryColumns = LibraryColumns()
    ) {
        self.id = id
        self.name = name
        self.description = description
        self.accessTier = accessTier
        self.canImport = canImport
        self.isPublished = isPublished
        self.itemCount = itemCount
        self.defaultColumns = defaultColumns
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        description = try c.decodeIfPresent(String.self, forKey: .description) ?? ""
        accessTier = try c.decodeIfPresent(String.self, forKey: .accessTier) ?? "published"
        canImport = try c.decodeIfPresent(Bool.self, forKey: .canImport) ?? true
        isPublished = try c.decodeIfPresent(Bool.self, forKey: .isPublished) ?? true
        itemCount = try c.decodeIfPresent(Int.self, forKey: .itemCount) ?? 0
        defaultColumns = try c.decodeIfPresent(LibraryColumns.self, forKey: .defaultColumns) ?? LibraryColumns()
    }
}

// MARK: - Session & Gameplay Models

public struct SeedCounts: Codable, Equatable, Sendable {
    public var paper: Int
    public var mobile: Int
    public var total: Int

    public init(paper: Int = 0, mobile: Int = 0, total: Int = 0) {
        self.paper = paper
        self.mobile = mobile
        self.total = total
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        paper = try c.decodeIfPresent(Int.self, forKey: .paper) ?? 0
        mobile = try c.decodeIfPresent(Int.self, forKey: .mobile) ?? 0
        total = try c.decodeIfPresent(Int.self, forKey: .total) ?? 0
    }
}

public struct IssuedSeedEntry: Codable, Equatable, Sendable {
    public var source: String
    public var issuedAt: String?

    public init(source: String = "mobile", issuedAt: String? = nil) {
        self.source = source
        self.issuedAt = issuedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        source = try c.decodeIfPresent(String.self, forKey: .source) ?? "mobile"
        issuedAt = try c.decodeIfPresent(String.self, forKey: .issuedAt)
    }
}

public struct CallerStateDto: Codable, Equatable, Sendable {
    public var showColumn: Bool
    public var waitToShowColumn: Bool
    public var showLabel: Bool
    public var waitToShowLabel: Bool
    public var showNumber: Bool
    public var includeCurrentInHistory: Bool
    public var showQrLobby: Bool
    public var timedDrawsEnabled: Bool
    public var autoDrawSeconds: Int
    public var timerActive: Bool
    public var timerPaused: Bool
    public var timerNextAtMs: Int64?
    public var timerRemainingMs: Int64?
    public var finalDrawCompleted: Bool
    public var finalDrawCompletedAtMs: Int64?
    public var pauseOverlayVisible: Bool
    public var wasRunningBeforeOverlay: Bool
    public var verifyingClaimId: Int64?
    public var overlayId: String?
    public var overlayState: [String: JSONValue]?
    public var overlayExpiresAtMs: Int64?
    public var roundSummary: [String: JSONValue]?
    public var activePaperBatches: [String]?

    public init(
        showColumn: Bool = true,
        waitToShowColumn: Bool = false,
        showLabel: Bool = true,
        waitToShowLabel: Bool = false,
        showNumber: Bool = false,
        includeCurrentInHistory: Bool = true,
        showQrLobby: Bool = true,
        timedDrawsEnabled: Bool = false,
        autoDrawSeconds: Int = 15,
        timerActive: Bool = false,
        timerPaused: Bool = false,
        timerNextAtMs: Int64? = nil,
        timerRemainingMs: Int64? = nil,
        finalDrawCompleted: Bool = false,
        finalDrawCompletedAtMs: Int64? = nil,
        pauseOverlayVisible: Bool = false,
        wasRunningBeforeOverlay: Bool = false,
        verifyingClaimId: Int64? = nil,
        overlayId: String? = nil,
        overlayState: [String: JSONValue]? = nil,
        overlayExpiresAtMs: Int64? = nil,
        roundSummary: [String: JSONValue]? = nil,
        activePaperBatches: [String]? = nil
    ) {
        self.showColumn = showColumn
        self.waitToShowColumn = waitToShowColumn
        self.showLabel = showLabel
        self.waitToShowLabel = waitToShowLabel
        self.showNumber = showNumber
        self.includeCurrentInHistory = includeCurrentInHistory
        self.showQrLobby = showQrLobby
        self.timedDrawsEnabled = timedDrawsEnabled
        self.autoDrawSeconds = autoDrawSeconds
        self.timerActive = timerActive
        self.timerPaused = timerPaused
        self.timerNextAtMs = timerNextAtMs
        self.timerRemainingMs = timerRemainingMs
        self.finalDrawCompleted = finalDrawCompleted
        self.finalDrawCompletedAtMs = finalDrawCompletedAtMs
        self.pauseOverlayVisible = pauseOverlayVisible
        self.wasRunningBeforeOverlay = wasRunningBeforeOverlay
        self.verifyingClaimId = verifyingClaimId
        self.overlayId = overlayId
        self.overlayState = overlayState
        self.overlayExpiresAtMs = overlayExpiresAtMs
        self.roundSummary = roundSummary
        self.activePaperBatches = activePaperBatches
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        showColumn = try c.decodeIfPresent(Bool.self, forKey: .showColumn) ?? true
        waitToShowColumn = try c.decodeIfPresent(Bool.self, forKey: .waitToShowColumn) ?? false
        showLabel = try c.decodeIfPresent(Bool.self, forKey: .showLabel) ?? true
        waitToShowLabel = try c.decodeIfPresent(Bool.self, forKey: .waitToShowLabel) ?? false
        showNumber = try c.decodeIfPresent(Bool.self, forKey: .showNumber) ?? false
        includeCurrentInHistory = try c.decodeIfPresent(Bool.self, forKey: .includeCurrentInHistory) ?? true
        showQrLobby = try c.decodeIfPresent(Bool.self, forKey: .showQrLobby) ?? true
        timedDrawsEnabled = try c.decodeIfPresent(Bool.self, forKey: .timedDrawsEnabled) ?? false
        autoDrawSeconds = try c.decodeIfPresent(Int.self, forKey: .autoDrawSeconds) ?? 15
        timerActive = try c.decodeIfPresent(Bool.self, forKey: .timerActive) ?? false
        timerPaused = try c.decodeIfPresent(Bool.self, forKey: .timerPaused) ?? false
        timerNextAtMs = try c.decodeIfPresent(Int64.self, forKey: .timerNextAtMs)
        timerRemainingMs = try c.decodeIfPresent(Int64.self, forKey: .timerRemainingMs)
        finalDrawCompleted = try c.decodeIfPresent(Bool.self, forKey: .finalDrawCompleted) ?? false
        finalDrawCompletedAtMs = try c.decodeIfPresent(Int64.self, forKey: .finalDrawCompletedAtMs)
        pauseOverlayVisible = try c.decodeIfPresent(Bool.self, forKey: .pauseOverlayVisible) ?? false
        wasRunningBeforeOverlay = try c.decodeIfPresent(Bool.self, forKey: .wasRunningBeforeOverlay) ?? false
        verifyingClaimId = try c.decodeIfPresent(Int64.self, forKey: .verifyingClaimId)
        overlayId = try c.decodeIfPresent(String.self, forKey: .overlayId)
        overlayState = try c.decodeIfPresent([String: JSONValue].self, forKey: .overlayState)
        overlayExpiresAtMs = try c.decodeIfPresent(Int64.self, forKey: .overlayExpiresAtMs)
        roundSummary = try c.decodeIfPresent([String: JSONValue].self, forKey: .roundSummary)
        activePaperBatches = try c.decodeIfPresent([String].self, forKey: .activePaperBatches)
    }
}

public struct GameSession: Codable, Equatable, Identifiable, Sendable {
    public var id: Int
    public var code: String
    public var libraryId: Int
    public var libraryName: String
    public var hasFreeSpace: Bool
    public var started: Bool
    public var roundNumber: Int
    public var stateVersion: Int
    public var drawnKeys: [String]
    public var drawnCount: Int
    public var minDrawsForBingo: Int
    public var cardPriceCents: Int
    public var maxCardsPerPlayer: Int
    public var playAlongEnabled: Bool
    public var autoDrawSeconds: Int?
    public var showQrLobby: Bool
    public var callerState: CallerStateDto?
    public var seedCounts: SeedCounts
    public var expiresAtMs: Int64?

    public init(
        id: Int = 0,
        code: String,
        libraryId: Int,
        libraryName: String = "",
        hasFreeSpace: Bool = true,
        started: Bool = false,
        roundNumber: Int = 1,
        stateVersion: Int = 1,
        drawnKeys: [String] = [],
        drawnCount: Int = 0,
        minDrawsForBingo: Int = 4,
        cardPriceCents: Int = 0,
        maxCardsPerPlayer: Int = 1,
        playAlongEnabled: Bool = false,
        autoDrawSeconds: Int? = nil,
        showQrLobby: Bool = true,
        callerState: CallerStateDto? = nil,
        seedCounts: SeedCounts = SeedCounts(),
        expiresAtMs: Int64? = nil
    ) {
        self.id = id
        self.code = code
        self.libraryId = libraryId
        self.libraryName = libraryName
        self.hasFreeSpace = hasFreeSpace
        self.started = started
        self.roundNumber = roundNumber
        self.stateVersion = stateVersion
        self.drawnKeys = drawnKeys
        self.drawnCount = drawnCount
        self.minDrawsForBingo = minDrawsForBingo
        self.cardPriceCents = cardPriceCents
        self.maxCardsPerPlayer = maxCardsPerPlayer
        self.playAlongEnabled = playAlongEnabled
        self.autoDrawSeconds = autoDrawSeconds
        self.showQrLobby = showQrLobby
        self.callerState = callerState
        self.seedCounts = seedCounts
        self.expiresAtMs = expiresAtMs
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(Int.self, forKey: .id) ?? 0
        code = try c.decode(String.self, forKey: .code)
        libraryId = try c.decode(Int.self, forKey: .libraryId)
        libraryName = try c.decodeIfPresent(String.self, forKey: .libraryName) ?? ""
        hasFreeSpace = try c.decodeIfPresent(Bool.self, forKey: .hasFreeSpace) ?? true
        started = try c.decodeIfPresent(Bool.self, forKey: .started) ?? false
        roundNumber = try c.decodeIfPresent(Int.self, forKey: .roundNumber) ?? 1
        stateVersion = try c.decodeIfPresent(Int.self, forKey: .stateVersion) ?? 1
        drawnKeys = try c.decodeIfPresent([String].self, forKey: .drawnKeys) ?? []
        drawnCount = try c.decodeIfPresent(Int.self, forKey: .drawnCount) ?? 0
        minDrawsForBingo = try c.decodeIfPresent(Int.self, forKey: .minDrawsForBingo) ?? 4
        cardPriceCents = try c.decodeIfPresent(Int.self, forKey: .cardPriceCents) ?? 0
        maxCardsPerPlayer = try c.decodeIfPresent(Int.self, forKey: .maxCardsPerPlayer) ?? 1
        playAlongEnabled = try c.decodeIfPresent(Bool.self, forKey: .playAlongEnabled) ?? false
        autoDrawSeconds = try c.decodeIfPresent(Int.self, forKey: .autoDrawSeconds)
        showQrLobby = try c.decodeIfPresent(Bool.self, forKey: .showQrLobby) ?? true
        callerState = try c.decodeIfPresent(CallerStateDto.self, forKey: .callerState)
        seedCounts = try c.decodeIfPresent(SeedCounts.self, forKey: .seedCounts) ?? SeedCounts()
        expiresAtMs = try c.decodeIfPresent(Int64.self, forKey: .expiresAtMs)
    }
}

// MARK: - Authoritative Session & Gameplay DTOs

public struct AuthoritativeSessionStateDto: Codable, Equatable, Sendable {
    public var serverNowMs: Int64
    public var stateVersion: Int
    public var code: String
    public var libraryId: Int
    public var libraryName: String
    public var hasFreeSpace: Bool
    public var drawnKeys: [String]
    public var drawnCount: Int
    public var roundNumber: Int
    public var started: Bool
    public var minDrawsForBingo: Int
    public var cardPriceCents: Int
    public var maxCardsPerPlayer: Int
    public var callerState: CallerStateDto

    public init(
        serverNowMs: Int64 = 0,
        stateVersion: Int = 1,
        code: String = "",
        libraryId: Int = 0,
        libraryName: String = "",
        hasFreeSpace: Bool = true,
        drawnKeys: [String] = [],
        drawnCount: Int = 0,
        roundNumber: Int = 1,
        started: Bool = false,
        minDrawsForBingo: Int = 4,
        cardPriceCents: Int = 0,
        maxCardsPerPlayer: Int = 1,
        callerState: CallerStateDto = CallerStateDto()
    ) {
        self.serverNowMs = serverNowMs
        self.stateVersion = stateVersion
        self.code = code
        self.libraryId = libraryId
        self.libraryName = libraryName
        self.hasFreeSpace = hasFreeSpace
        self.drawnKeys = drawnKeys
        self.drawnCount = drawnCount
        self.roundNumber = roundNumber
        self.started = started
        self.minDrawsForBingo = minDrawsForBingo
        self.cardPriceCents = cardPriceCents
        self.maxCardsPerPlayer = maxCardsPerPlayer
        self.callerState = callerState
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        serverNowMs = try c.decodeIfPresent(Int64.self, forKey: .serverNowMs) ?? 0
        stateVersion = try c.decodeIfPresent(Int.self, forKey: .stateVersion) ?? 1
        code = try c.decodeIfPresent(String.self, forKey: .code) ?? ""
        libraryId = try c.decodeIfPresent(Int.self, forKey: .libraryId) ?? 0
        libraryName = try c.decodeIfPresent(String.self, forKey: .libraryName) ?? ""
        hasFreeSpace = try c.decodeIfPresent(Bool.self, forKey: .hasFreeSpace) ?? true
        drawnKeys = try c.decodeIfPresent([String].self, forKey: .drawnKeys) ?? []
        drawnCount = try c.decodeIfPresent(Int.self, forKey: .drawnCount) ?? 0
        roundNumber = try c.decodeIfPresent(Int.self, forKey: .roundNumber) ?? 1
        started = try c.decodeIfPresent(Bool.self, forKey: .started) ?? false
        minDrawsForBingo = try c.decodeIfPresent(Int.self, forKey: .minDrawsForBingo) ?? 4
        cardPriceCents = try c.decodeIfPresent(Int.self, forKey: .cardPriceCents) ?? 0
        maxCardsPerPlayer = try c.decodeIfPresent(Int.self, forKey: .maxCardsPerPlayer) ?? 1
        callerState = try c.decodeIfPresent(CallerStateDto.self, forKey: .callerState) ?? CallerStateDto()
    }
}

public struct DrawResponseDto: Codable, Equatable, Sendable {
    public var ok: Bool
    public var noop: Bool
    public var conflict: Bool
    public var reason: String?
    public var drawnKey: String?
    public var error: String?
    public var serverNowMs: Int64
    public var sessionState: AuthoritativeSessionStateDto?

    public init(
        ok: Bool = false,
        noop: Bool = false,
        conflict: Bool = false,
        reason: String? = nil,
        drawnKey: String? = nil,
        error: String? = nil,
        serverNowMs: Int64 = 0,
        sessionState: AuthoritativeSessionStateDto? = nil
    ) {
        self.ok = ok
        self.noop = noop
        self.conflict = conflict
        self.reason = reason
        self.drawnKey = drawnKey
        self.error = error
        self.serverNowMs = serverNowMs
        self.sessionState = sessionState
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? false
        noop = try c.decodeIfPresent(Bool.self, forKey: .noop) ?? false
        conflict = try c.decodeIfPresent(Bool.self, forKey: .conflict) ?? false
        reason = try c.decodeIfPresent(String.self, forKey: .reason)
        drawnKey = try c.decodeIfPresent(String.self, forKey: .drawnKey)
        error = try c.decodeIfPresent(String.self, forKey: .error)
        serverNowMs = try c.decodeIfPresent(Int64.self, forKey: .serverNowMs) ?? 0
        sessionState = try c.decodeIfPresent(AuthoritativeSessionStateDto.self, forKey: .sessionState)
    }
}

public struct UndoResponseDto: Codable, Equatable, Sendable {
    public var ok: Bool
    public var noop: Bool
    public var conflict: Bool
    public var undoneKey: String?
    public var error: String?
    public var serverNowMs: Int64
    public var sessionState: AuthoritativeSessionStateDto?

    public init(
        ok: Bool = false,
        noop: Bool = false,
        conflict: Bool = false,
        undoneKey: String? = nil,
        error: String? = nil,
        serverNowMs: Int64 = 0,
        sessionState: AuthoritativeSessionStateDto? = nil
    ) {
        self.ok = ok
        self.noop = noop
        self.conflict = conflict
        self.undoneKey = undoneKey
        self.error = error
        self.serverNowMs = serverNowMs
        self.sessionState = sessionState
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? false
        noop = try c.decodeIfPresent(Bool.self, forKey: .noop) ?? false
        conflict = try c.decodeIfPresent(Bool.self, forKey: .conflict) ?? false
        undoneKey = try c.decodeIfPresent(String.self, forKey: .undoneKey)
        error = try c.decodeIfPresent(String.self, forKey: .error)
        serverNowMs = try c.decodeIfPresent(Int64.self, forKey: .serverNowMs) ?? 0
        sessionState = try c.decodeIfPresent(AuthoritativeSessionStateDto.self, forKey: .sessionState)
    }
}

public struct CallerStateResponseDto: Codable, Equatable, Sendable {
    public var ok: Bool
    public var serverNowMs: Int64
    public var sessionState: AuthoritativeSessionStateDto?

    public init(
        ok: Bool = false,
        serverNowMs: Int64 = 0,
        sessionState: AuthoritativeSessionStateDto? = nil
    ) {
        self.ok = ok
        self.serverNowMs = serverNowMs
        self.sessionState = sessionState
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? false
        serverNowMs = try c.decodeIfPresent(Int64.self, forKey: .serverNowMs) ?? 0
        sessionState = try c.decodeIfPresent(AuthoritativeSessionStateDto.self, forKey: .sessionState)
    }
}

public struct ResolveClaimResponseDto: Codable, Equatable, Sendable {
    public var ok: Bool
    public var alreadyClaimed: Bool
    public var serverNowMs: Int64
    public var sessionState: AuthoritativeSessionStateDto?

    public init(
        ok: Bool = false,
        alreadyClaimed: Bool = false,
        serverNowMs: Int64 = 0,
        sessionState: AuthoritativeSessionStateDto? = nil
    ) {
        self.ok = ok
        self.alreadyClaimed = alreadyClaimed
        self.serverNowMs = serverNowMs
        self.sessionState = sessionState
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? false
        alreadyClaimed = try c.decodeIfPresent(Bool.self, forKey: .alreadyClaimed) ?? false
        serverNowMs = try c.decodeIfPresent(Int64.self, forKey: .serverNowMs) ?? 0
        sessionState = try c.decodeIfPresent(AuthoritativeSessionStateDto.self, forKey: .sessionState)
    }
}

public struct LobbyPlayer: Codable, Equatable, Identifiable, Sendable {
    public var id: Int
    public var displayName: String
    public var isHost: Bool
    public var cardCount: Int
    public var joinedAt: String?

    public init(
        id: Int,
        displayName: String,
        isHost: Bool = false,
        cardCount: Int = 0,
        joinedAt: String? = nil
    ) {
        self.id = id
        self.displayName = displayName
        self.isHost = isHost
        self.cardCount = cardCount
        self.joinedAt = joinedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int.self, forKey: .id)
        displayName = try c.decodeIfPresent(String.self, forKey: .displayName) ?? ""
        isHost = try c.decodeIfPresent(Bool.self, forKey: .isHost) ?? false
        cardCount = try c.decodeIfPresent(Int.self, forKey: .cardCount) ?? 0
        joinedAt = try c.decodeIfPresent(String.self, forKey: .joinedAt)
    }
}

public struct WinningCardPayload: Codable, Equatable, Sendable {
    public var seed: Int64
    public var linesText: String
    public var cardNumber: Int

    public init(
        seed: Int64,
        linesText: String,
        cardNumber: Int = 1
    ) {
        self.seed = seed
        self.linesText = linesText
        self.cardNumber = cardNumber
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        seed = try c.decodeIfPresent(Int64.self, forKey: .seed) ?? 0
        linesText = try c.decodeIfPresent(String.self, forKey: .linesText) ?? ""
        cardNumber = try c.decodeIfPresent(Int.self, forKey: .cardNumber) ?? 1
    }
}

public struct PendingBingoClaim: Codable, Equatable, Identifiable, Sendable {
    public var id: Int64
    public var playerId: Int
    public var displayName: String
    public var status: String
    public var drawnCountAtClaim: Int
    public var seeds: [Int64]
    public var allSeeds: [Int64]
    public var wonSeeds: [Int64]
    public var createdAt: String?

    public init(
        id: Int64,
        playerId: Int,
        displayName: String,
        status: String = "pending",
        drawnCountAtClaim: Int = 0,
        seeds: [Int64] = [],
        allSeeds: [Int64] = [],
        wonSeeds: [Int64] = [],
        createdAt: String? = nil
    ) {
        self.id = id
        self.playerId = playerId
        self.displayName = displayName
        self.status = status
        self.drawnCountAtClaim = drawnCountAtClaim
        self.seeds = seeds
        self.allSeeds = allSeeds
        self.wonSeeds = wonSeeds
        self.createdAt = createdAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int64.self, forKey: .id)
        playerId = try c.decodeIfPresent(Int.self, forKey: .playerId) ?? 0
        displayName = try c.decodeIfPresent(String.self, forKey: .displayName) ?? ""
        status = try c.decodeIfPresent(String.self, forKey: .status) ?? "pending"
        drawnCountAtClaim = try c.decodeIfPresent(Int.self, forKey: .drawnCountAtClaim) ?? 0
        seeds = try c.decodeIfPresent([Int64].self, forKey: .seeds) ?? []
        allSeeds = try c.decodeIfPresent([Int64].self, forKey: .allSeeds) ?? []
        wonSeeds = try c.decodeIfPresent([Int64].self, forKey: .wonSeeds) ?? []
        createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt)
    }
}

public struct RoundWinner: Codable, Equatable, Sendable {
    public var claimId: Int64
    public var playerId: Int
    public var displayName: String
    public var winningSeed: Int64?
    public var cardNumber: Int?
    public var winningDetail: JSONValue?
    public var resolvedAt: String?

    public var linesText: String {
        switch winningDetail {
        case .object(let obj):
            return obj["text"]?.stringValue ?? ""
        case .string(let str):
            return str
        default:
            return ""
        }
    }

    public init(
        claimId: Int64,
        playerId: Int = 0,
        displayName: String = "",
        winningSeed: Int64? = nil,
        cardNumber: Int? = nil,
        winningDetail: JSONValue? = nil,
        resolvedAt: String? = nil
    ) {
        self.claimId = claimId
        self.playerId = playerId
        self.displayName = displayName
        self.winningSeed = winningSeed
        self.cardNumber = cardNumber
        self.winningDetail = winningDetail
        self.resolvedAt = resolvedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        claimId = try c.decode(Int64.self, forKey: .claimId)
        playerId = try c.decodeIfPresent(Int.self, forKey: .playerId) ?? 0
        displayName = try c.decodeIfPresent(String.self, forKey: .displayName) ?? ""
        winningSeed = try c.decodeIfPresent(Int64.self, forKey: .winningSeed)
        cardNumber = try c.decodeIfPresent(Int.self, forKey: .cardNumber)
        winningDetail = try c.decodeIfPresent(JSONValue.self, forKey: .winningDetail)
        resolvedAt = try c.decodeIfPresent(String.self, forKey: .resolvedAt)
    }
}

public struct SessionPollResult: Codable, Equatable, Sendable {
    public var ok: Bool
    public var serverNowMs: Int64
    public var expiresAtMs: Int64?
    public var stateVersion: Int
    public var libraryId: Int
    public var libraryName: String
    public var hasFreeSpace: Bool
    public var roundNumber: Int
    public var drawnKeys: [String]
    public var drawnCount: Int
    public var minDrawsForBingo: Int
    public var started: Bool
    public var showQrLobby: Bool
    public var playAlongEnabled: Bool
    public var autoDrawSeconds: Int?
    public var callerState: CallerStateDto
    public var displaySettings: DisplaySettings?
    public var hostWonSeeds: [Int64]
    public var players: [LobbyPlayer]
    public var pendingClaims: [PendingBingoClaim]
    public var roundWinners: [RoundWinner]

    public init(
        ok: Bool = false,
        serverNowMs: Int64 = 0,
        expiresAtMs: Int64? = nil,
        stateVersion: Int = 1,
        libraryId: Int = 0,
        libraryName: String = "",
        hasFreeSpace: Bool = true,
        roundNumber: Int = 1,
        drawnKeys: [String] = [],
        drawnCount: Int = 0,
        minDrawsForBingo: Int = 4,
        started: Bool = false,
        showQrLobby: Bool = true,
        playAlongEnabled: Bool = false,
        autoDrawSeconds: Int? = nil,
        callerState: CallerStateDto = CallerStateDto(),
        displaySettings: DisplaySettings? = nil,
        hostWonSeeds: [Int64] = [],
        players: [LobbyPlayer] = [],
        pendingClaims: [PendingBingoClaim] = [],
        roundWinners: [RoundWinner] = []
    ) {
        self.ok = ok
        self.serverNowMs = serverNowMs
        self.expiresAtMs = expiresAtMs
        self.stateVersion = stateVersion
        self.libraryId = libraryId
        self.libraryName = libraryName
        self.hasFreeSpace = hasFreeSpace
        self.roundNumber = roundNumber
        self.drawnKeys = drawnKeys
        self.drawnCount = drawnCount
        self.minDrawsForBingo = minDrawsForBingo
        self.started = started
        self.showQrLobby = showQrLobby
        self.playAlongEnabled = playAlongEnabled
        self.autoDrawSeconds = autoDrawSeconds
        self.callerState = callerState
        self.displaySettings = displaySettings
        self.hostWonSeeds = hostWonSeeds
        self.players = players
        self.pendingClaims = pendingClaims
        self.roundWinners = roundWinners
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? false
        serverNowMs = try c.decodeIfPresent(Int64.self, forKey: .serverNowMs) ?? 0
        expiresAtMs = try c.decodeIfPresent(Int64.self, forKey: .expiresAtMs)
        stateVersion = try c.decodeIfPresent(Int.self, forKey: .stateVersion) ?? 1
        libraryId = try c.decodeIfPresent(Int.self, forKey: .libraryId) ?? 0
        libraryName = try c.decodeIfPresent(String.self, forKey: .libraryName) ?? ""
        hasFreeSpace = try c.decodeIfPresent(Bool.self, forKey: .hasFreeSpace) ?? true
        roundNumber = try c.decodeIfPresent(Int.self, forKey: .roundNumber) ?? 1
        drawnKeys = try c.decodeIfPresent([String].self, forKey: .drawnKeys) ?? []
        drawnCount = try c.decodeIfPresent(Int.self, forKey: .drawnCount) ?? 0
        minDrawsForBingo = try c.decodeIfPresent(Int.self, forKey: .minDrawsForBingo) ?? 4
        started = try c.decodeIfPresent(Bool.self, forKey: .started) ?? false
        showQrLobby = try c.decodeIfPresent(Bool.self, forKey: .showQrLobby) ?? true
        playAlongEnabled = try c.decodeIfPresent(Bool.self, forKey: .playAlongEnabled) ?? false
        autoDrawSeconds = try c.decodeIfPresent(Int.self, forKey: .autoDrawSeconds)
        callerState = try c.decodeIfPresent(CallerStateDto.self, forKey: .callerState) ?? CallerStateDto()
        displaySettings = try c.decodeIfPresent(DisplaySettings.self, forKey: .displaySettings)
        hostWonSeeds = try c.decodeIfPresent([Int64].self, forKey: .hostWonSeeds) ?? []
        players = try c.decodeIfPresent([LobbyPlayer].self, forKey: .players) ?? []
        pendingClaims = try c.decodeIfPresent([PendingBingoClaim].self, forKey: .pendingClaims) ?? []
        roundWinners = try c.decodeIfPresent([RoundWinner].self, forKey: .roundWinners) ?? []
    }
}

public struct HostJoinResult: Codable, Equatable, Sendable {
    public var ok: Bool
    public var playerToken: String
    public var playerId: Int
    public var displayName: String
    public var roundNumber: Int
    public var seeds: [Int64]
    public var wonSeeds: [Int64]

    public init(
        ok: Bool = false,
        playerToken: String = "",
        playerId: Int = 0,
        displayName: String = "",
        roundNumber: Int = 1,
        seeds: [Int64] = [],
        wonSeeds: [Int64] = []
    ) {
        self.ok = ok
        self.playerToken = playerToken
        self.playerId = playerId
        self.displayName = displayName
        self.roundNumber = roundNumber
        self.seeds = seeds
        self.wonSeeds = wonSeeds
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? false
        playerToken = try c.decodeIfPresent(String.self, forKey: .playerToken) ?? ""
        playerId = try c.decodeIfPresent(Int.self, forKey: .playerId) ?? 0
        displayName = try c.decodeIfPresent(String.self, forKey: .displayName) ?? ""
        roundNumber = try c.decodeIfPresent(Int.self, forKey: .roundNumber) ?? 1
        seeds = try c.decodeIfPresent([Int64].self, forKey: .seeds) ?? []
        wonSeeds = try c.decodeIfPresent([Int64].self, forKey: .wonSeeds) ?? []
    }
}

public struct ClaimSubmitResult: Codable, Equatable, Sendable {
    public var id: Int64
    public var status: String
    public var drawnCountAtClaim: Int
    public var queuePosition: Int

    public init(
        id: Int64,
        status: String = "pending",
        drawnCountAtClaim: Int = 0,
        queuePosition: Int = 1
    ) {
        self.id = id
        self.status = status
        self.drawnCountAtClaim = drawnCountAtClaim
        self.queuePosition = queuePosition
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int64.self, forKey: .id)
        status = try c.decodeIfPresent(String.self, forKey: .status) ?? "pending"
        drawnCountAtClaim = try c.decodeIfPresent(Int.self, forKey: .drawnCountAtClaim) ?? 0
        queuePosition = try c.decodeIfPresent(Int.self, forKey: .queuePosition) ?? 1
    }
}

public struct PostBingoWinnerState: Codable, Equatable, Sendable {
    public var claimId: Int64
    public var playerName: String
    public var winningSeed: Int64?
    public var linesText: String
    public var winningCards: [WinningCardPayload]

    public init(
        claimId: Int64,
        playerName: String,
        winningSeed: Int64? = nil,
        linesText: String = "",
        winningCards: [WinningCardPayload] = []
    ) {
        self.claimId = claimId
        self.playerName = playerName
        self.winningSeed = winningSeed
        self.linesText = linesText
        self.winningCards = winningCards
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        claimId = try c.decodeIfPresent(Int64.self, forKey: .claimId) ?? 0
        playerName = try c.decodeIfPresent(String.self, forKey: .playerName) ?? ""
        winningSeed = try c.decodeIfPresent(Int64.self, forKey: .winningSeed)
        linesText = try c.decodeIfPresent(String.self, forKey: .linesText) ?? ""
        winningCards = try c.decodeIfPresent([WinningCardPayload].self, forKey: .winningCards) ?? []
    }
}

public struct SessionLedger: Codable, Equatable, Sendable {
    public var code: String
    public var started: Bool
    public var drawnKeys: [String]
    public var drawnCount: Int
    public var issuedSeeds: [String: IssuedSeedEntry]
    public var seedCounts: SeedCounts

    public init(
        code: String,
        started: Bool = false,
        drawnKeys: [String] = [],
        drawnCount: Int = 0,
        issuedSeeds: [String: IssuedSeedEntry] = [:],
        seedCounts: SeedCounts = SeedCounts()
    ) {
        self.code = code
        self.started = started
        self.drawnKeys = drawnKeys
        self.drawnCount = drawnCount
        self.issuedSeeds = issuedSeeds
        self.seedCounts = seedCounts
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        code = try c.decodeIfPresent(String.self, forKey: .code) ?? ""
        started = try c.decodeIfPresent(Bool.self, forKey: .started) ?? false
        drawnKeys = try c.decodeIfPresent([String].self, forKey: .drawnKeys) ?? []
        drawnCount = try c.decodeIfPresent(Int.self, forKey: .drawnCount) ?? 0
        issuedSeeds = try c.decodeIfPresent([String: IssuedSeedEntry].self, forKey: .issuedSeeds) ?? [:]
        seedCounts = try c.decodeIfPresent(SeedCounts.self, forKey: .seedCounts) ?? SeedCounts()
    }
}

// MARK: - Card & Verification Models

public struct CardCell: Equatable, Identifiable, Sendable {
    public var id: Int { index }
    public let index: Int
    public let row: Int
    public let col: Int
    public let column: Int
    public let isFree: Bool
    public let key: String
    public let number: Int?
    public let label: String
    public var matched: Bool
    public var inWinningLine: Bool

    public init(
        index: Int,
        row: Int,
        col: Int,
        column: Int,
        isFree: Bool,
        key: String,
        number: Int?,
        label: String,
        matched: Bool = false,
        inWinningLine: Bool = false
    ) {
        self.index = index
        self.row = row
        self.col = col
        self.column = column
        self.isFree = isFree
        self.key = key
        self.number = number
        self.label = label
        self.matched = matched
        self.inWinningLine = inWinningLine
    }
}

public struct GeneratedCard: Equatable, Sendable {
    public let seed: Int64
    public let freeSpace: Bool
    public let cells: [CardCell]
    public let signature: String
}

public struct WinningLine: Equatable, Sendable {
    public let name: String
    public let type: String
    public let indices: [Int]
}

public struct VerificationResult: Equatable, Sendable {
    public let seed: Int64
    public let card: GeneratedCard
    public let hasBingo: Bool
    public let winningLines: [WinningLine]
    public let totalMatched: Int
    public let isRegistered: Bool
    public let sourceLabel: String?
}
