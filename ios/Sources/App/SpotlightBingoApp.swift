import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

@main
public struct SpotlightBingoApp: App {
    #if canImport(UIKit)
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    #endif

    @StateObject private var vm: AppViewModel
    @StateObject private var callerVM: LiveCallerViewModel
    @StateObject private var displayCoordinator: AudienceDisplayCoordinator
    private let castManager: BingoCastManager

    public init() {
        let store = TokenStore()
        let client = BingoApiClient(tokenStore: store)
        let cast = BingoCastManager(
            resolveAssetUrl: { client.resolveAssetUrl($0) },
            getPlayBaseURL: { client.config.playBaseURL }
        )
        let coordinator = AudienceDisplayCoordinator(
            externalDisplay: .shared,
            castManager: cast,
            getPlayBaseURL: { client.config.playBaseURL }
        )
        let appVM = AppViewModel(api: client, tokenStore: store)
        let liveCallerVM = LiveCallerViewModel(
            api: client,
            tokenStore: store,
            displayCoordinator: coordinator
        )

        self.castManager = cast
        _displayCoordinator = StateObject(wrappedValue: coordinator)
        _vm = StateObject(wrappedValue: appVM)
        _callerVM = StateObject(wrappedValue: liveCallerVM)

        cast.onRequestFullSync = { [weak liveCallerVM, weak coordinator] in
            Task { @MainActor in
                if let liveCallerVM, liveCallerVM.library != nil {
                    liveCallerVM.pushFullDisplaySync()
                } else {
                    coordinator?.sendStandby()
                }
            }
        }
    }

    public var body: some Scene {
        WindowGroup {
            ZStack(alignment: .bottom) {
                Group {
                    switch vm.screen {
                    case .splash:
                        splashView
                    case .auth:
                        AuthView(vm: vm)
                    case .libraries:
                        LibraryPickerView(vm: vm)
                    case .caller:
                        if let lib = vm.selectedLibrary {
                            LiveCallerView(
                                vm: callerVM,
                                displayCoordinator: displayCoordinator,
                                onBack: {
                                    callerVM.detach()
                                    vm.backToLibraries()
                                }
                            )
                            .onAppear {
                                callerVM.attach(library: lib, session: vm.activeSession, user: vm.user)
                            }
                        } else {
                            LibraryPickerView(vm: vm)
                        }
                    }
                }
                .preferredColorScheme(.dark)
                .onAppear {
                    castManager.ensureSessionListenerRegistered()
                }
                .onChange(of: vm.screen) { newScreen in
                    #if canImport(UIKit)
                    UIApplication.shared.isIdleTimerDisabled = (newScreen == .caller)
                    #endif
                }

                if let toast = vm.statusToast, !toast.isEmpty {
                    toastBanner(toast)
                        .padding(.horizontal, 20)
                        .padding(.bottom, 24)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        .onTapGesture {
                            vm.clearToast()
                        }
                }
            }
            .animation(.easeInOut(duration: 0.25), value: vm.statusToast)
        }
    }

    private var splashView: some View {
        ZStack {
            BingoColors.bg
                .ignoresSafeArea()
            VStack(spacing: 16) {
                Image(systemName: "party.popper.fill")
                    .font(.system(size: 48))
                    .foregroundColor(BingoColors.primary)
                Text("Spotlight Bingo")
                    .font(.title2.weight(.bold))
                    .foregroundColor(BingoColors.text)
                ProgressView()
                    .tint(BingoColors.primary)
            }
        }
    }

    private func toastBanner(_ message: String) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "checkmark.circle.fill")
                .foregroundColor(BingoColors.success)
            Text(message)
                .font(.subheadline.weight(.medium))
                .foregroundColor(BingoColors.text)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(BingoColors.elevated)
        .overlay(
            Capsule()
                .stroke(BingoColors.border, lineWidth: 1)
        )
        .clipShape(Capsule())
        .shadow(color: .black.opacity(0.35), radius: 10, x: 0, y: 4)
    }
}
