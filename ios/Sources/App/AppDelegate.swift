import Foundation
#if canImport(UIKit)
import UIKit
#endif
#if canImport(GoogleCast)
import GoogleCast
#endif

public extension Notification.Name {
    static let spotlightCastContextInitialized = Notification.Name("com.spotlightbingo.castContextInitialized")
}

#if canImport(UIKit)
public final class AppDelegate: NSObject, UIApplicationDelegate {
    public func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        #if canImport(GoogleCast)
        let appId = AppConfig.current.castAppId
        if !appId.isEmpty {
            let criteria = GCKDiscoveryCriteria(applicationID: appId)
            let options = GCKCastOptions(discoveryCriteria: criteria)
            options.physicalVolumeButtonsWillControlDeviceVolume = true
            GCKCastContext.setSharedInstanceWith(options)
            NotificationCenter.default.post(name: .spotlightCastContextInitialized, object: nil)
        }
        #endif
        return true
    }

    public func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(
            name: nil,
            sessionRole: connectingSceneSession.role
        )
        if connectingSceneSession.role == .windowExternalDisplayNonInteractive {
            configuration.delegateClass = ExternalDisplaySceneDelegate.self
        }
        return configuration
    }
}
#endif
