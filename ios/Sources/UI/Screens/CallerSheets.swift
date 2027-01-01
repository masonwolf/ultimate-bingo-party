import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

// MARK: - QR Join Sheet

public struct QrJoinSheet: View {
    @ObservedObject public var vm: LiveCallerViewModel
    @Environment(\.dismiss) private var dismiss

    @State private var copiedCode = false
    @State private var copiedUrl = false
    @State private var showNewCodeConfirm = false

    public init(vm: LiveCallerViewModel) {
        self.vm = vm
    }

    public var body: some View {
        NavigationStack {
            ZStack {
                BingoColors.bg.ignoresSafeArea()

                ScrollView {
                    VStack(spacing: 20) {
                        if let session = vm.activeSession, let joinUrl = vm.buildJoinUrl() {
                            qrCodeCard(joinUrl: joinUrl, code: session.code)

                            controlsCard(code: session.code)
                        } else {
                            noSessionCard
                        }
                    }
                    .padding(20)
                }
            }
            .navigationTitle("Join Game")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button("Done") { dismiss() }
                        .foregroundColor(BingoColors.primary)
                        .fontWeight(.semibold)
                }
            }
            .alert("Generate New Game Code?", isPresented: $showNewCodeConfirm) {
                Button("Cancel", role: .cancel) {}
                Button("New Code", role: .destructive) {
                    Task { await vm.publishGameCode(forceNewCode: true) }
                }
            } message: {
                Text("This will issue a brand-new code and disconnect players joined on the old code.")
            }
        }
    }

    @ViewBuilder
    private func qrCodeCard(joinUrl: String, code: String) -> some View {
        VStack(spacing: 16) {
            Text("Scan to Join")
                .font(.headline)
                .foregroundColor(BingoColors.muted)

            #if canImport(UIKit) && canImport(CoreImage)
            if let qrImage = QrCodeGenerator.generate(from: joinUrl, scale: 12) {
                Image(uiImage: qrImage)
                    .interpolation(.none)
                    .resizable()
                    .scaledToFit()
                    .frame(width: 240, height: 240)
                    .padding(14)
                    .background(Color.white)
                    .cornerRadius(16)
            } else {
                qrFallback
            }
            #else
            qrFallback
            #endif

            VStack(spacing: 6) {
                Text("GAME CODE")
                    .font(.caption.weight(.bold))
                    .foregroundColor(BingoColors.muted)
                    .tracking(1.4)

                HStack(spacing: 10) {
                    Text(code)
                        .font(.system(size: 40, weight: .black, design: .monospaced))
                        .foregroundColor(BingoColors.text)
                        .tracking(4)

                    Button {
                        copyText(code)
                        copiedCode = true
                        resetCopiedFlag(isCode: true)
                    } label: {
                        Image(systemName: copiedCode ? "checkmark.circle.fill" : "doc.on.doc")
                            .font(.title3)
                            .foregroundColor(copiedCode ? BingoColors.success : BingoColors.primary)
                    }
                    .accessibilityLabel("Copy Game Code")
                }
            }

            VStack(spacing: 8) {
                Text(joinUrl)
                    .font(.footnote.monospaced())
                    .foregroundColor(BingoColors.muted)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .padding(.horizontal, 8)

                Button {
                    copyText(joinUrl)
                    copiedUrl = true
                    resetCopiedFlag(isCode: false)
                } label: {
                    Label(copiedUrl ? "Link Copied!" : "Copy Join URL", systemImage: copiedUrl ? "checkmark" : "link")
                        .font(.subheadline.weight(.semibold))
                        .foregroundColor(copiedUrl ? BingoColors.success : BingoColors.text)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 9)
                        .background(BingoColors.elevated)
                        .cornerRadius(10)
                        .overlay(
                            RoundedRectangle(cornerRadius: 10)
                                .stroke(copiedUrl ? BingoColors.success.opacity(0.6) : BingoColors.border, lineWidth: 1)
                        )
                }
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity)
        .background(BingoColors.card)
        .cornerRadius(18)
        .overlay(
            RoundedRectangle(cornerRadius: 18)
                .stroke(BingoColors.border, lineWidth: 1)
        )
    }

    private var qrFallback: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 16)
                .fill(BingoColors.elevated)
                .frame(width: 240, height: 240)
            Image(systemName: "qrcode")
                .font(.system(size: 72))
                .foregroundColor(BingoColors.muted)
        }
    }

    private func controlsCard(code: String) -> some View {
        VStack(spacing: 14) {
            Toggle(isOn: Binding(
                get: { vm.showQrLobby },
                set: { vm.setShowQrLobby($0) }
            )) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Show QR Lobby on TV")
                        .font(.subheadline.weight(.semibold))
                        .foregroundColor(BingoColors.text)
                    Text("Display the join code and player lobby on connected screens.")
                        .font(.caption)
                        .foregroundColor(BingoColors.muted)
                }
            }
            .tint(BingoColors.primary)

            Divider().background(BingoColors.border)

            Button {
                showNewCodeConfirm = true
            } label: {
                HStack {
                    Image(systemName: "arrow.triangle.2.circlepath")
                    Text("Generate New Code")
                }
                .font(.subheadline.weight(.semibold))
                .foregroundColor(BingoColors.warn)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 12)
                .background(BingoColors.warn.opacity(0.12))
                .cornerRadius(10)
                .overlay(
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(BingoColors.warn.opacity(0.35), lineWidth: 1)
                )
            }
            .disabled(vm.busy)
        }
        .padding(16)
        .background(BingoColors.card)
        .cornerRadius(16)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(BingoColors.border, lineWidth: 1)
        )
    }

    private var noSessionCard: some View {
        VStack(spacing: 16) {
            Image(systemName: "qrcode.viewfinder")
                .font(.system(size: 56))
                .foregroundColor(BingoColors.primary)

            Text("No Live Game Code Yet")
                .font(.title3.weight(.bold))
                .foregroundColor(BingoColors.text)

            Text("Publish a game code so players can scan the QR code and join on their phones.")
                .font(.subheadline)
                .foregroundColor(BingoColors.muted)
                .multilineTextAlignment(.center)

            Button {
                Task { await vm.publishGameCode(forceNewCode: false) }
            } label: {
                HStack(spacing: 8) {
                    if vm.busy {
                        ProgressView().tint(.white)
                    } else {
                        Image(systemName: "dot.radiowaves.left.and.right")
                    }
                    Text(vm.busy ? "Publishing…" : "Publish Game Code")
                }
                .font(.headline)
                .foregroundColor(.white)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 14)
                .background(BingoColors.primary)
                .cornerRadius(12)
            }
            .disabled(vm.busy)
        }
        .padding(24)
        .frame(maxWidth: .infinity)
        .background(BingoColors.card)
        .cornerRadius(18)
        .overlay(
            RoundedRectangle(cornerRadius: 18)
                .stroke(BingoColors.border, lineWidth: 1)
        )
    }

    private func copyText(_ value: String) {
        #if canImport(UIKit)
        UIPasteboard.general.string = value
        #endif
    }

    private func resetCopiedFlag(isCode: Bool) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) {
            if isCode {
                copiedCode = false
            } else {
                copiedUrl = false
            }
        }
    }
}

// MARK: - AirPlay & TV Guide Sheet

public struct AirPlayGuideSheet: View {
    @ObservedObject public var displayCoordinator: AudienceDisplayCoordinator
    @Environment(\.dismiss) private var dismiss

    public init(displayCoordinator: AudienceDisplayCoordinator) {
        self.displayCoordinator = displayCoordinator
    }

    public var body: some View {
        NavigationStack {
            ZStack {
                BingoColors.bg.ignoresSafeArea()

                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        statusSection

                        airPlayStepsCard

                        chromecastNoteCard
                    }
                    .padding(20)
                }
            }
            .navigationTitle("TV & Display Output")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button("Done") { dismiss() }
                        .foregroundColor(BingoColors.primary)
                        .fontWeight(.semibold)
                }
            }
        }
    }

    private var statusSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("CONNECTION STATUS")
                .font(.caption.weight(.bold))
                .foregroundColor(BingoColors.muted)
                .tracking(1.2)

            VStack(spacing: 10) {
                statusRow(
                    icon: "airplayvideo",
                    title: "AirPlay / External Display",
                    subtitle: displayCoordinator.state.airPlayConnected
                        ? "Live Bingo board is mirroring to your external display."
                        : "Connect via Control Center Screen Mirroring or HDMI.",
                    isConnected: displayCoordinator.state.airPlayConnected,
                    isConnecting: false
                )

                Divider().background(BingoColors.border)

                VStack(spacing: 10) {
                    statusRow(
                        icon: "tv",
                        title: "Chromecast",
                        subtitle: castSubtitle,
                        isConnected: displayCoordinator.state.chromecastConnected,
                        isConnecting: displayCoordinator.state.chromecastConnecting
                    )

                    if displayCoordinator.state.chromecastConnected {
                        Button(role: .destructive) {
                            displayCoordinator.disconnectCast()
                        } label: {
                            Label("Disconnect Chromecast", systemImage: "xmark.circle")
                                .font(.subheadline.weight(.semibold))
                                .foregroundColor(BingoColors.danger)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 10)
                                .background(BingoColors.danger.opacity(0.12))
                                .cornerRadius(10)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 10)
                                        .stroke(BingoColors.danger.opacity(0.35), lineWidth: 1)
                                )
                        }
                    }
                }
            }
            .padding(16)
            .background(BingoColors.card)
            .cornerRadius(16)
            .overlay(
                RoundedRectangle(cornerRadius: 16)
                    .stroke(BingoColors.border, lineWidth: 1)
            )
        }
    }

    private var castSubtitle: String {
        if displayCoordinator.state.chromecastConnected {
            let name = displayCoordinator.state.chromecastDeviceName.trimmingCharacters(in: .whitespacesAndNewlines)
            return "Connected to \(name.isEmpty ? "Chromecast TV" : name)"
        }
        if displayCoordinator.state.chromecastConnecting {
            return "Connecting to Chromecast…"
        }
        return "Tap the Cast icon in the caller toolbar to select a TV."
    }

    private func statusRow(
        icon: String,
        title: String,
        subtitle: String,
        isConnected: Bool,
        isConnecting: Bool
    ) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.title2)
                .foregroundColor(isConnected ? BingoColors.success : (isConnecting ? BingoColors.warn : BingoColors.muted))
                .frame(width: 36, height: 36)
                .background(BingoColors.elevated)
                .cornerRadius(10)

            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundColor(BingoColors.text)

                    Circle()
                        .fill(isConnected ? BingoColors.success : (isConnecting ? BingoColors.warn : BingoColors.muted.opacity(0.5)))
                        .frame(width: 8, height: 8)
                }

                Text(subtitle)
                    .font(.caption)
                    .foregroundColor(BingoColors.muted)
            }

            Spacer()
        }
    }

    private var airPlayStepsCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                Image(systemName: "rectangle.inset.filled.on.rectangle")
                    .foregroundColor(BingoColors.primary)
                Text("How to Connect Apple TV or AirPlay 2 TV")
                    .font(.headline)
                    .foregroundColor(BingoColors.text)
            }

            stepRow(
                number: 1,
                icon: "hand.draw",
                title: "Open Control Center",
                detail: "Swipe down from the top-right corner of your iPad or iPhone."
            )

            stepRow(
                number: 2,
                icon: "rectangle.on.rectangle",
                title: "Tap Screen Mirroring",
                detail: "Choose the Screen Mirroring icon (two overlapping rectangles)."
            )

            stepRow(
                number: 3,
                icon: "appletv",
                title: "Select Your TV",
                detail: "Pick your Apple TV or AirPlay 2 TV on the same Wi-Fi network. The full audience board appears automatically."
            )
        }
        .padding(16)
        .background(BingoColors.card)
        .cornerRadius(16)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(BingoColors.border, lineWidth: 1)
        )
    }

    private func stepRow(number: Int, icon: String, title: String, detail: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Text("\(number)")
                .font(.caption.weight(.black))
                .foregroundColor(.white)
                .frame(width: 24, height: 24)
                .background(BingoColors.primary)
                .clipShape(Circle())

            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Image(systemName: icon)
                        .font(.caption.weight(.semibold))
                        .foregroundColor(BingoColors.primary)
                    Text(title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundColor(BingoColors.text)
                }

                Text(detail)
                    .font(.caption)
                    .foregroundColor(BingoColors.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var chromecastNoteCard: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "info.circle.fill")
                .foregroundColor(BingoColors.primary)
            Text("Using a Google TV or Chromecast? Close this sheet and tap the Cast button in the top-right toolbar. Both AirPlay and Chromecast can run at the same time.")
                .font(.caption)
                .foregroundColor(BingoColors.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(BingoColors.elevated.opacity(0.6))
        .cornerRadius(12)
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .stroke(BingoColors.border, lineWidth: 1)
        )
    }
}

// MARK: - Display Settings Sheet

public struct DisplaySettingsSheet: View {
    @ObservedObject public var vm: LiveCallerViewModel
    @Environment(\.dismiss) private var dismiss

    @State private var theme: String
    @State private var imageFit: String
    @State private var boardFontScale: Double
    @State private var enableBingoFlash: Bool
    @State private var bingoMessage: String
    @State private var noBingoMessage: String
    @State private var showColumn: Bool
    @State private var waitToShowColumn: Bool
    @State private var showLabel: Bool
    @State private var waitToShowLabel: Bool
    @State private var showNumber: Bool
    @State private var includeCurrentInHistory: Bool
    @State private var timedDrawsEnabled: Bool
    @State private var autoDrawSeconds: Double
    @State private var playAlongEnabled: Bool
    @State private var hasFreeSpace: Bool
    @State private var saving = false

    public init(vm: LiveCallerViewModel) {
        self.vm = vm
        let s = vm.displaySettings
        _theme = State(initialValue: s.theme)
        _imageFit = State(initialValue: s.imageFit)
        _boardFontScale = State(initialValue: min(max(s.boardFontScale, 0.7), 1.6))
        _enableBingoFlash = State(initialValue: s.enableBingoFlash)
        _bingoMessage = State(initialValue: s.bingoMessage)
        _noBingoMessage = State(initialValue: s.noBingoMessage)
        _showColumn = State(initialValue: vm.showCallColumn)
        _waitToShowColumn = State(initialValue: vm.waitToShowCallColumn)
        _showLabel = State(initialValue: vm.showCallLabel)
        _waitToShowLabel = State(initialValue: vm.waitToShowCallLabel)
        _showNumber = State(initialValue: vm.showCallNumber)
        _includeCurrentInHistory = State(initialValue: vm.includeCurrentInHistory)
        _timedDrawsEnabled = State(initialValue: vm.timedDrawsEnabled)
        _autoDrawSeconds = State(initialValue: Double(min(max(vm.autoDrawSeconds, 5), 60)))
        _playAlongEnabled = State(initialValue: vm.playAlongEnabled)
        _hasFreeSpace = State(initialValue: vm.sessionHasFreeSpace)
    }

    public var body: some View {
        NavigationStack {
            ZStack {
                BingoColors.bg.ignoresSafeArea()

                ScrollView {
                    VStack(spacing: 16) {
                        appearanceCard

                        callRevealCard

                        gameplayCard

                        messagesCard

                        saveButton
                    }
                    .padding(18)
                }
            }
            .navigationTitle("Display Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Button("Cancel") { dismiss() }
                        .foregroundColor(BingoColors.muted)
                }
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button("Save") { save() }
                        .foregroundColor(BingoColors.primary)
                        .fontWeight(.semibold)
                        .disabled(saving)
                }
            }
        }
    }

    private var appearanceCard: some View {
        settingsCard(title: "DISPLAY APPEARANCE") {
            VStack(alignment: .leading, spacing: 6) {
                Text("Display Theme")
                    .font(.subheadline.weight(.medium))
                    .foregroundColor(BingoColors.text)
                Picker("Display Theme", selection: $theme) {
                    Text("Dark").tag("dark")
                    Text("Light").tag("light")
                }
                .pickerStyle(.segmented)
            }

            Divider().background(BingoColors.border)

            VStack(alignment: .leading, spacing: 6) {
                Text("Image Fit")
                    .font(.subheadline.weight(.medium))
                    .foregroundColor(BingoColors.text)
                Picker("Image Fit", selection: $imageFit) {
                    Text("Contain").tag("contain")
                    Text("Cover").tag("cover")
                }
                .pickerStyle(.segmented)
            }

            Divider().background(BingoColors.border)

            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("Board Font Scale")
                        .font(.subheadline.weight(.medium))
                        .foregroundColor(BingoColors.text)
                    Spacer()
                    Text(String(format: "%.2fx", boardFontScale))
                        .font(.caption.monospacedDigit().weight(.bold))
                        .foregroundColor(BingoColors.primary)
                }
                Slider(value: $boardFontScale, in: 0.7...1.6, step: 0.05)
                    .tint(BingoColors.primary)
            }
        }
    }

    private var callRevealCard: some View {
        settingsCard(title: "CALL REVEAL") {
            Toggle("Show Column", isOn: $showColumn)
                .tint(BingoColors.primary)
            Toggle("Wait to Reveal Column", isOn: $waitToShowColumn)
                .tint(BingoColors.primary)
                .disabled(!showColumn)
                .opacity(showColumn ? 1.0 : 0.45)

            Divider().background(BingoColors.border)

            Toggle("Show Label", isOn: $showLabel)
                .tint(BingoColors.primary)
            Toggle("Wait to Reveal Label", isOn: $waitToShowLabel)
                .tint(BingoColors.primary)
                .disabled(!showLabel)
                .opacity(showLabel ? 1.0 : 0.45)

            Divider().background(BingoColors.border)

            Toggle("Show Number", isOn: $showNumber)
                .tint(BingoColors.primary)
            Toggle("Include Current in History", isOn: $includeCurrentInHistory)
                .tint(BingoColors.primary)
        }
        .foregroundColor(BingoColors.text)
        .font(.subheadline)
    }

    private var gameplayCard: some View {
        settingsCard(title: "GAMEPLAY & AUTO-DRAW") {
            Toggle("Timed Auto-Draw", isOn: $timedDrawsEnabled)
                .tint(BingoColors.primary)

            if timedDrawsEnabled {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("Auto-Draw Interval")
                            .font(.subheadline.weight(.medium))
                            .foregroundColor(BingoColors.text)
                        Spacer()
                        Text("\(Int(autoDrawSeconds))s")
                            .font(.caption.monospacedDigit().weight(.bold))
                            .foregroundColor(BingoColors.primary)
                    }
                    Slider(value: $autoDrawSeconds, in: 5...60, step: 1)
                        .tint(BingoColors.primary)
                }
            }

            Divider().background(BingoColors.border)

            Toggle("Play-Along Host Card", isOn: $playAlongEnabled)
                .tint(BingoColors.primary)

            Toggle("Free Space (Center Square)", isOn: $hasFreeSpace)
                .tint(BingoColors.primary)
        }
        .foregroundColor(BingoColors.text)
        .font(.subheadline)
    }

    private var messagesCard: some View {
        settingsCard(title: "BINGO OVERLAY MESSAGES") {
            Toggle("Enable BINGO Flash", isOn: $enableBingoFlash)
                .tint(BingoColors.primary)
                .foregroundColor(BingoColors.text)
                .font(.subheadline)

            Divider().background(BingoColors.border)

            VStack(alignment: .leading, spacing: 6) {
                Text("BINGO Message")
                    .font(.caption.weight(.semibold))
                    .foregroundColor(BingoColors.muted)
                TextField("BINGO", text: $bingoMessage)
                    .padding(10)
                    .background(BingoColors.elevated)
                    .foregroundColor(BingoColors.text)
                    .cornerRadius(8)
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(BingoColors.border, lineWidth: 1))
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("No-Bingo Message")
                    .font(.caption.weight(.semibold))
                    .foregroundColor(BingoColors.muted)
                TextField("No Bingo", text: $noBingoMessage)
                    .padding(10)
                    .background(BingoColors.elevated)
                    .foregroundColor(BingoColors.text)
                    .cornerRadius(8)
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(BingoColors.border, lineWidth: 1))
            }
        }
    }

    private var saveButton: some View {
        Button {
            save()
        } label: {
            HStack(spacing: 8) {
                if saving {
                    ProgressView().tint(.white)
                }
                Text(saving ? "Saving…" : "Save Settings")
                    .font(.headline)
            }
            .foregroundColor(.white)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 14)
            .background(BingoColors.primary)
            .cornerRadius(12)
        }
        .disabled(saving)
    }

    private func settingsCard<Content: View>(title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(.caption.weight(.bold))
                .foregroundColor(BingoColors.muted)
                .tracking(1.2)

            VStack(alignment: .leading, spacing: 12) {
                content()
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(BingoColors.card)
            .cornerRadius(16)
            .overlay(
                RoundedRectangle(cornerRadius: 16)
                    .stroke(BingoColors.border, lineWidth: 1)
            )
        }
    }

    private func save() {
        saving = true
        var updated = vm.displaySettings
        updated.theme = theme
        updated.imageFit = imageFit
        updated.boardFontScale = boardFontScale
        updated.enableBingoFlash = enableBingoFlash
        updated.bingoMessage = bingoMessage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "BINGO" : bingoMessage
        updated.noBingoMessage = noBingoMessage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "No Bingo" : noBingoMessage
        updated.showCallColumn = showColumn
        updated.waitToShowCallColumn = waitToShowColumn
        updated.showCallLabel = showLabel
        updated.waitToShowCallLabel = waitToShowLabel
        updated.showNumberOnOverlay = showNumber
        updated.includeCurrentInHistory = includeCurrentInHistory

        vm.updateCallReveal(
            showColumn: showColumn,
            waitToShowColumn: waitToShowColumn,
            showLabel: showLabel,
            waitToShowLabel: waitToShowLabel,
            showNumber: showNumber,
            includeCurrentInHistory: includeCurrentInHistory
        )
        vm.setTimedDrawsEnabled(timedDrawsEnabled)
        vm.setAutoDrawSeconds(Int(autoDrawSeconds))
        vm.setPlayAlongEnabled(playAlongEnabled)
        vm.setSessionHasFreeSpace(hasFreeSpace)

        Task {
            await vm.updateDisplaySettings(updated)
            saving = false
            dismiss()
        }
    }
}

// MARK: - Paper Card Verifier Sheet

public struct PaperVerifierSheet: View {
    @ObservedObject public var vm: LiveCallerViewModel
    @Environment(\.dismiss) private var dismiss

    @State private var rawSeed: String = ""

    public init(vm: LiveCallerViewModel) {
        self.vm = vm
    }

    public var body: some View {
        NavigationStack {
            ZStack {
                BingoColors.bg.ignoresSafeArea()

                ScrollView {
                    VStack(spacing: 18) {
                        inputCard

                        if let result = vm.verifyResult {
                            resultBanner(result)
                            cardGrid(result)
                            clearOverlayButton
                        }
                    }
                    .padding(18)
                }
            }
            .navigationTitle("Verify Paper Card")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button("Done") { dismiss() }
                        .foregroundColor(BingoColors.primary)
                        .fontWeight(.semibold)
                }
            }
        }
    }

    private var inputCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Enter the numeric card seed printed on the player's paper card (e.g. #123456).")
                .font(.caption)
                .foregroundColor(BingoColors.muted)

            HStack(spacing: 10) {
                HStack(spacing: 6) {
                    Text("#")
                        .font(.headline.monospaced())
                        .foregroundColor(BingoColors.muted)

                    TextField("123456", text: $rawSeed)
                        .keyboardType(.numberPad)
                        .font(.headline.monospaced())
                        .foregroundColor(BingoColors.text)
                        .onSubmit { verify() }

                    if !rawSeed.isEmpty {
                        Button {
                            rawSeed = ""
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundColor(BingoColors.muted)
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 11)
                .background(BingoColors.elevated)
                .cornerRadius(10)
                .overlay(
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(BingoColors.border, lineWidth: 1)
                )

                Button {
                    verify()
                } label: {
                    Text("Verify")
                        .font(.headline)
                        .foregroundColor(.white)
                        .padding(.horizontal, 20)
                        .padding(.vertical, 12)
                        .background(BingoColors.primary)
                        .cornerRadius(10)
                }
                .disabled(rawSeed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(16)
        .background(BingoColors.card)
        .cornerRadius(16)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(BingoColors.border, lineWidth: 1)
        )
    }

    private func resultBanner(_ result: VerificationResult) -> some View {
        let color: Color
        let icon: String
        let title: String

        if !result.isRegistered {
            color = BingoColors.warn
            icon = "exclamationmark.triangle.fill"
            title = "Unregistered Card"
        } else if result.hasBingo {
            color = BingoColors.success
            icon = "checkmark.seal.fill"
            title = "BINGO!"
        } else {
            color = BingoColors.danger
            icon = "xmark.octagon.fill"
            title = "No Bingo"
        }

        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Image(systemName: icon)
                    .font(.title2)
                    .foregroundColor(color)

                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.title3.weight(.black))
                        .foregroundColor(color)

                    HStack(spacing: 6) {
                        Text("Card #\(result.seed)")
                            .font(.caption.monospaced().weight(.semibold))
                            .foregroundColor(BingoColors.text)

                        if let src = result.sourceLabel {
                            Text("· \(src)")
                                .font(.caption)
                                .foregroundColor(BingoColors.muted)
                        }

                        Text("· \(result.totalMatched)/25 matched")
                            .font(.caption)
                            .foregroundColor(BingoColors.muted)
                    }
                }
                Spacer()
            }

            if !result.winningLines.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(result.winningLines, id: \.name) { line in
                            Text(line.name)
                                .font(.caption.weight(.bold))
                                .foregroundColor(contrastTextColor(forHex: "#10B981"))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 4)
                                .background(color.opacity(0.85))
                                .clipShape(Capsule())
                        }
                    }
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(color.opacity(0.14))
        .cornerRadius(14)
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(color.opacity(0.5), lineWidth: 1.5)
        )
    }

    private func cardGrid(_ result: VerificationResult) -> some View {
        let shortCodes = BingoPrng.resolveColumnShortCodes(vm.library?.columns.labels)
        let colColors = BingoPrng.resolveColumnColors(vm.library?.columns.colors)

        return VStack(spacing: 6) {
            // Column headers
            HStack(spacing: 6) {
                ForEach(0..<5, id: \.self) { col in
                    let hex = colColors[col]
                    Text(shortCodes[col])
                        .font(.caption.weight(.black))
                        .foregroundColor(contrastTextColor(forHex: hex))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                        .background(Color(hex: hex))
                        .cornerRadius(6)
                }
            }

            // 5x5 cells
            ForEach(0..<5, id: \.self) { row in
                HStack(spacing: 6) {
                    ForEach(0..<5, id: \.self) { col in
                        let idx = row * 5 + col
                        if idx < result.card.cells.count {
                            verifierCell(result.card.cells[idx])
                        }
                    }
                }
            }
        }
        .padding(12)
        .background(BingoColors.card)
        .cornerRadius(16)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(BingoColors.border, lineWidth: 1)
        )
    }

    private func verifierCell(_ cell: CardCell) -> some View {
        let bgColor: Color
        let borderColor: Color
        let textColor: Color

        if cell.inWinningLine {
            bgColor = BingoColors.success.opacity(0.28)
            borderColor = BingoColors.success
            textColor = BingoColors.text
        } else if cell.matched {
            bgColor = BingoColors.primary.opacity(0.25)
            borderColor = BingoColors.primary.opacity(0.8)
            textColor = BingoColors.text
        } else {
            bgColor = BingoColors.elevated
            borderColor = BingoColors.border
            textColor = BingoColors.muted
        }

        return VStack(spacing: 2) {
            if let num = cell.number, !cell.isFree {
                Text("#\(num)")
                    .font(.system(size: 9, weight: .bold, design: .monospaced))
                    .foregroundColor(cell.matched ? BingoColors.text.opacity(0.8) : BingoColors.muted)
            }
            Text(cell.label)
                .font(.system(size: 11, weight: cell.isFree || cell.matched ? .bold : .medium))
                .foregroundColor(textColor)
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .minimumScaleFactor(0.65)
        }
        .frame(maxWidth: .infinity)
        .frame(height: 54)
        .padding(.horizontal, 3)
        .background(bgColor)
        .cornerRadius(8)
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(borderColor, lineWidth: cell.inWinningLine ? 2 : 1)
        )
    }

    private var clearOverlayButton: some View {
        Button {
            vm.dismissVerification()
        } label: {
            Label("Clear TV Overlay", systemImage: "tv.slash")
                .font(.subheadline.weight(.semibold))
                .foregroundColor(BingoColors.text)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 12)
                .background(BingoColors.elevated)
                .cornerRadius(10)
                .overlay(
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(BingoColors.border, lineWidth: 1)
                )
        }
    }

    private func verify() {
        let trimmed = rawSeed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        vm.verifyCard(rawSeed: trimmed)
    }
}
