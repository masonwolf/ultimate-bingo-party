import Foundation

/// Build-time environment configuration injected via Info.plist from XcodeGen configs (Stage vs Prod).
public struct AppConfig: Equatable, Sendable {
    public let host: String
    public let castAppId: String
    public let castNamespace: String
    public let environment: String

    public init(
        host: String,
        castAppId: String,
        castNamespace: String = "urn:x-cast:com.custombingo.game",
        environment: String
    ) {
        self.host = host
        self.castAppId = castAppId
        self.castNamespace = castNamespace
        self.environment = environment
    }

    public var playBaseURL: String {
        let clean = host.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "https://", with: "")
            .replacingOccurrences(of: "http://", with: "")
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return "https://\(clean)"
    }

    public var apiBaseURL: String {
        "\(playBaseURL)/api/v1"
    }

    public var isStage: Bool {
        environment.lowercased() == "stage"
    }

    public var isProd: Bool {
        environment.lowercased() == "prod"
    }

    public var environmentDisplayLabel: String {
        isStage ? "Stage" : "Production"
    }

    public static var current: AppConfig {
        let dict = Bundle.main.infoDictionary ?? [:]
        let host = (dict["UBPHost"] as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .nilIfEmpty ?? "stage.ultimatebingo.party"
        let castAppId = (dict["UBPCastAppId"] as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .nilIfEmpty ?? "85CFF561"
        let castNamespace = (dict["UBPCastNamespace"] as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .nilIfEmpty ?? "urn:x-cast:com.custombingo.game"
        let environment = (dict["UBPEnvironment"] as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .nilIfEmpty ?? "stage"

        return AppConfig(
            host: host,
            castAppId: castAppId,
            castNamespace: castNamespace,
            environment: environment
        )
    }
}

private extension String {
    var nilIfEmpty: String? {
        isEmpty ? nil : self
    }
}
