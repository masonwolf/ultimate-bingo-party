import Combine
import Foundation
#if canImport(UIKit) && canImport(WebKit)
import UIKit
import WebKit
#endif

/// Tracks an attached AirPlay / HDMI External Display scene and routes standby or live
/// audience display URLs to its active `AudienceDisplayRenderer`.
@MainActor
public final class ExternalDisplayManager: ObservableObject {
    public static let shared = ExternalDisplayManager()

    @Published public private(set) var isConnected: Bool = false
    @Published public private(set) var activeGameCode: String?

    private weak var renderer: AudienceDisplayRenderer?
    private var lastPlayBaseURL: String?
    private var pendingStandbyTitle: String = "Ultimate Bingo Party"
    private var pendingStandbySubtitle: String = "Connected via AirPlay / External Display · Waiting for the caller to select a game…"

    public init() {}

    public func attach(renderer: AudienceDisplayRenderer) {
        self.renderer = renderer
        self.isConnected = true

        if let code = activeGameCode, !code.isEmpty, let baseURL = lastPlayBaseURL {
            renderer.showGameDisplay(playBaseURL: baseURL, gameCode: code)
        } else {
            renderer.showStandby(title: pendingStandbyTitle, subtitle: pendingStandbySubtitle)
        }
    }

    public func detach() {
        self.renderer = nil
        self.isConnected = false
    }

    public func showStandby(
        title: String = "Ultimate Bingo Party",
        subtitle: String = "Connected via AirPlay / External Display · Waiting for the caller to select a game…"
    ) {
        pendingStandbyTitle = title
        pendingStandbySubtitle = subtitle
        activeGameCode = nil
        renderer?.showStandby(title: title, subtitle: subtitle)
    }

    public func showGameDisplay(playBaseURL: String, gameCode: String) {
        let trimmedBase = playBaseURL
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let trimmedCode = gameCode.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedBase.isEmpty, !trimmedCode.isEmpty else {
            showStandby()
            return
        }

        lastPlayBaseURL = trimmedBase
        activeGameCode = trimmedCode
        renderer?.showGameDisplay(playBaseURL: trimmedBase, gameCode: trimmedCode)
    }

    public func reload() {
        renderer?.reload()
    }
}

#if canImport(UIKit) && canImport(WebKit)
/// Full-screen `WKWebView` controller hosted inside the external display `UIWindowScene`.
@MainActor
public final class ExternalWebAudienceViewController: UIViewController, AudienceDisplayRenderer {
    private var webView: WKWebView!
    private var currentDisplayURL: String?
    private var showingStandby: Bool = false

    public override func viewDidLoad() {
        super.viewDidLoad()

        let bgColor = UIColor(red: 11 / 255, green: 16 / 255, blue: 32 / 255, alpha: 1.0) // #0B1020
        view.backgroundColor = bgColor

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []

        let wv = WKWebView(frame: view.bounds, configuration: config)
        wv.translatesAutoresizingMaskIntoConstraints = false
        wv.isOpaque = false
        wv.backgroundColor = bgColor
        wv.scrollView.backgroundColor = bgColor
        wv.scrollView.bounces = false
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        view.addSubview(wv)

        NSLayoutConstraint.activate([
            wv.topAnchor.constraint(equalTo: view.topAnchor),
            wv.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            wv.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            wv.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])

        self.webView = wv
    }

    public func showStandby(title: String, subtitle: String) {
        loadViewIfNeeded()
        if showingStandby && currentDisplayURL == nil {
            return
        }
        showingStandby = true
        currentDisplayURL = nil
        webView.loadHTMLString(Self.standbyHTML(title: title, subtitle: subtitle), baseURL: nil)
    }

    public func showGameDisplay(playBaseURL: String, gameCode: String) {
        loadViewIfNeeded()
        let allowed = CharacterSet.urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&+=?#"))
        let encodedCode = gameCode.addingPercentEncoding(withAllowedCharacters: allowed) ?? gameCode
        let trimmedBase = playBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let targetString = "\(trimmedBase)/display/?code=\(encodedCode)"

        // Avoid reloading and flickering when the display is already showing this exact game.
        guard currentDisplayURL != targetString else { return }
        guard let url = URL(string: targetString) else { return }

        showingStandby = false
        currentDisplayURL = targetString
        webView.load(URLRequest(url: url))
    }

    public func reload() {
        loadViewIfNeeded()
        webView.reload()
    }

    private static func escapeHTML(_ value: String) -> String {
        value
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
            .replacingOccurrences(of: "'", with: "&#39;")
    }

    static func standbyHTML(title: String, subtitle: String) -> String {
        let safeTitle = escapeHTML(title)
        let safeSubtitle = escapeHTML(subtitle)
        return """
        <!DOCTYPE html>
        <html lang="en">
        <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <style>
          html, body {
            margin: 0;
            padding: 0;
            width: 100%;
            height: 100%;
            background: radial-gradient(circle at 50% 25%, #192447 0%, #0B1020 68%);
            color: #F8FAFC;
            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif;
            display: flex;
            align-items: center;
            justify-content: center;
            overflow: hidden;
          }
          .card {
            text-align: center;
            max-width: 780px;
            padding: 48px 56px;
            border-radius: 28px;
            background: rgba(15, 23, 42, 0.72);
            border: 1px solid rgba(148, 163, 184, 0.18);
            box-shadow: 0 24px 64px rgba(0, 0, 0, 0.45);
          }
          .badge {
            display: inline-block;
            padding: 10px 22px;
            border-radius: 999px;
            font-size: 18px;
            font-weight: 700;
            letter-spacing: 0.04em;
            text-transform: uppercase;
            color: #0B1020;
            background: linear-gradient(135deg, #38BDF8 0%, #818CF8 55%, #F472B6 100%);
            margin-bottom: 24px;
          }
          h1 {
            margin: 0 0 16px;
            font-size: 56px;
            font-weight: 800;
            letter-spacing: -0.02em;
            line-height: 1.08;
          }
          p {
            margin: 0;
            font-size: 26px;
            color: #CBD5E1;
            line-height: 1.4;
          }
        </style>
        </head>
        <body>
          <div class="card">
            <div class="badge">Connected via AirPlay / External Display</div>
            <h1>\(safeTitle)</h1>
            <p>\(safeSubtitle)</p>
          </div>
        </body>
        </html>
        """
    }
}

/// `UIWindowSceneDelegate` dynamically selected by `AppDelegate` for `.windowExternalDisplayNonInteractive`.
public final class ExternalDisplaySceneDelegate: UIResponder, UIWindowSceneDelegate {
    public var window: UIWindow?

    public func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }

        let controller = ExternalWebAudienceViewController()
        let externalWindow = UIWindow(windowScene: windowScene)
        externalWindow.rootViewController = controller
        externalWindow.isHidden = false
        self.window = externalWindow

        Task { @MainActor in
            ExternalDisplayManager.shared.attach(renderer: controller)
        }
    }

    public func sceneDidDisconnect(_ scene: UIScene) {
        self.window = nil
        Task { @MainActor in
            ExternalDisplayManager.shared.detach()
        }
    }
}
#endif
