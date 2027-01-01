import SwiftUI

public struct LiveCallerView: View {
    @ObservedObject public var vm: LiveCallerViewModel
    @ObservedObject public var displayCoordinator: AudienceDisplayCoordinator
    public let onBack: () -> Void

    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    @State private var showQrSheet = false
    @State private var showAirPlaySheet = false
    @State private var showSettingsSheet = false
    @State private var showVerifierSheet = false
    @State private var showResetConfirm = false
    @State private var showEndSessionConfirm = false

    public init(
        vm: LiveCallerViewModel,
        displayCoordinator: AudienceDisplayCoordinator,
        onBack: @escaping () -> Void
    ) {
        self.vm = vm
        self.displayCoordinator = displayCoordinator
        self.onBack = onBack
    }

    private var totalItemsCount: Int {
        vm.library?.items.count ?? 0
    }

    private var drawCounterText: String {
        "\(vm.drawnKeys.count) / \(totalItemsCount)"
    }

    private var columnShortCodes: [String] {
        BingoPrng.resolveColumnShortCodes(vm.library?.columns.labels)
    }

    private var columnColors: [String] {
        BingoPrng.resolveColumnColors(vm.library?.columns.colors)
    }

    private var drawnSet: Set<String> {
        Set(vm.drawnKeys)
    }

    private var itemsByKey: [String: BingoItem] {
        guard let items = vm.library?.items else { return [:] }
        var map: [String: BingoItem] = [:]
        map.reserveCapacity(items.count)
        for item in items {
            map[BingoPrng.getItemKey(item)] = item
        }
        return map
    }

    public var body: some View {
        NavigationStack {
            ZStack {
                BingoColors.bg.ignoresSafeArea()

                VStack(spacing: 0) {
                    bannersStack

                    if horizontalSizeClass == .regular {
                        iPadSplitLayout
                    } else {
                        iPhoneScrollLayout
                    }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Button {
                        onBack()
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "chevron.left")
                                .font(.body.weight(.semibold))
                            Text("Back")
                                .font(.body)
                        }
                        .foregroundColor(BingoColors.text)
                    }
                }

                ToolbarItem(placement: .principal) {
                    VStack(spacing: 1) {
                        Text(vm.library?.name ?? "Live Caller")
                            .font(.subheadline.weight(.bold))
                            .foregroundColor(BingoColors.text)
                            .lineLimit(1)
                        Text("Round \(vm.roundNumber) · \(drawCounterText)")
                            .font(.caption2.monospacedDigit())
                            .foregroundColor(BingoColors.muted)
                    }
                }

                ToolbarItemGroup(placement: .navigationBarTrailing) {
                    CastButtonView(
                        tintColor: displayCoordinator.state.chromecastConnected ? BingoColors.success : BingoColors.text
                    )
                    .frame(width: 28, height: 28)

                    Button {
                        showAirPlaySheet = true
                    } label: {
                        ZStack(alignment: .topTrailing) {
                            Image(systemName: "airplayvideo")
                                .font(.body)
                                .foregroundColor(displayCoordinator.state.isAnyConnected ? BingoColors.success : BingoColors.text)
                            if displayCoordinator.state.isAnyConnected {
                                Circle()
                                    .fill(BingoColors.success)
                                    .frame(width: 7, height: 7)
                                    .offset(x: 3, y: -2)
                            }
                        }
                    }
                    .accessibilityLabel("TV & AirPlay Status")

                    Button {
                        showQrSheet = true
                    } label: {
                        Image(systemName: "qrcode")
                            .font(.body)
                            .foregroundColor(BingoColors.text)
                    }
                    .accessibilityLabel("QR Join Code")

                    Button {
                        showSettingsSheet = true
                    } label: {
                        Image(systemName: "gearshape")
                            .font(.body)
                            .foregroundColor(BingoColors.text)
                    }
                    .accessibilityLabel("Display Settings")
                }
            }
            .sheet(isPresented: $showQrSheet) {
                QrJoinSheet(vm: vm)
            }
            .sheet(isPresented: $showAirPlaySheet) {
                AirPlayGuideSheet(displayCoordinator: displayCoordinator)
            }
            .sheet(isPresented: $showSettingsSheet) {
                DisplaySettingsSheet(vm: vm)
            }
            .sheet(isPresented: $showVerifierSheet) {
                PaperVerifierSheet(vm: vm)
            }
            .alert("Reset Local Game?", isPresented: $showResetConfirm) {
                Button("Cancel", role: .cancel) {}
                Button("Reset", role: .destructive) {
                    Task { await vm.resetLocalGame() }
                }
            } message: {
                Text("This clears all drawn items for this round so you can start fresh.")
            }
            .alert("End Current Session?", isPresented: $showEndSessionConfirm) {
                Button("Cancel", role: .cancel) {}
                Button("End Session", role: .destructive) {
                    Task { await vm.endCurrentSession() }
                }
            } message: {
                Text("Players will be disconnected from the current game code.")
            }
        }
    }

    // MARK: - Top Banners

    @ViewBuilder
    private var bannersStack: some View {
        VStack(spacing: 8) {
            if let error = vm.errorMessage, !error.isEmpty {
                HStack(spacing: 10) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundColor(BingoColors.danger)
                    Text(error)
                        .font(.caption.weight(.medium))
                        .foregroundColor(BingoColors.text)
                        .lineLimit(3)
                    Spacer()
                    Button {
                        vm.clearError()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.caption.weight(.bold))
                            .foregroundColor(BingoColors.muted)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(BingoColors.danger.opacity(0.18))
                .cornerRadius(10)
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(BingoColors.danger.opacity(0.5), lineWidth: 1))
            }

            if let toast = vm.statusToast, !toast.isEmpty {
                HStack(spacing: 8) {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundColor(BingoColors.success)
                    Text(toast)
                        .font(.caption.weight(.semibold))
                        .foregroundColor(BingoColors.text)
                    Spacer()
                    Button {
                        vm.clearToast()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.caption2.weight(.bold))
                            .foregroundColor(BingoColors.muted)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(BingoColors.success.opacity(0.16))
                .cornerRadius(10)
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(BingoColors.success.opacity(0.45), lineWidth: 1))
            }

            if let claimBanner = vm.activeClaimBanner, !claimBanner.isEmpty {
                HStack(spacing: 10) {
                    ProgressView()
                        .tint(BingoColors.warn)
                    Text(claimBanner)
                        .font(.subheadline.weight(.bold))
                        .foregroundColor(BingoColors.warn)
                    Spacer()
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(BingoColors.warn.opacity(0.16))
                .cornerRadius(12)
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(BingoColors.warn.opacity(0.55), lineWidth: 1.5))
            }

            if let winner = vm.postBingoWinner {
                postBingoWinnerCard(winner)
            }

            if vm.roundSummaryMode {
                roundSummaryCard
            }
        }
        .padding(.horizontal, horizontalSizeClass == .regular ? 18 : 14)
        .padding(.top, hasAnyBanner ? 10 : 0)
    }

    private var hasAnyBanner: Bool {
        (vm.errorMessage?.isEmpty == false)
            || (vm.statusToast?.isEmpty == false)
            || (vm.activeClaimBanner?.isEmpty == false)
            || vm.postBingoWinner != nil
            || vm.roundSummaryMode
    }

    private func postBingoWinnerCard(_ winner: PostBingoWinnerState) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Image(systemName: "trophy.fill")
                    .font(.title2)
                    .foregroundColor(BingoColors.warn)
                VStack(alignment: .leading, spacing: 2) {
                    Text("BINGO! \(winner.playerName)")
                        .font(.headline.weight(.black))
                        .foregroundColor(BingoColors.text)
                    if !winner.linesText.isEmpty {
                        Text(winner.linesText)
                            .font(.caption.weight(.semibold))
                            .foregroundColor(BingoColors.success)
                    }
                }
                Spacer()
            }

            HStack(spacing: 10) {
                Button {
                    Task { await vm.keepPlayingAfterBingo() }
                } label: {
                    Text("Keep Playing")
                        .font(.subheadline.weight(.bold))
                        .foregroundColor(BingoColors.text)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(BingoColors.elevated)
                        .cornerRadius(10)
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(BingoColors.border, lineWidth: 1))
                }

                Button {
                    Task { await vm.endRoundWithTrophy() }
                } label: {
                    Text("End Round 🏆")
                        .font(.subheadline.weight(.bold))
                        .foregroundColor(.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(BingoColors.success)
                        .cornerRadius(10)
                }
            }
        }
        .padding(14)
        .background(BingoColors.success.opacity(0.14))
        .cornerRadius(14)
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(BingoColors.success.opacity(0.6), lineWidth: 1.5))
    }

    private var roundSummaryCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Image(systemName: "party.popper.fill")
                    .font(.title3)
                    .foregroundColor(BingoColors.warn)
                Text("Round \(vm.roundNumber) Complete")
                    .font(.headline.weight(.black))
                    .foregroundColor(BingoColors.text)
                Spacer()
            }

            if vm.roundWinners.isEmpty {
                Text("No winners recorded this round.")
                    .font(.caption)
                    .foregroundColor(BingoColors.muted)
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(vm.roundWinners, id: \.claimId) { winner in
                        HStack {
                            Image(systemName: "trophy.fill")
                                .font(.caption)
                                .foregroundColor(BingoColors.warn)
                            Text(winner.displayName)
                                .font(.subheadline.weight(.semibold))
                                .foregroundColor(BingoColors.text)
                            if !winner.linesText.isEmpty {
                                Text("· \(winner.linesText)")
                                    .font(.caption)
                                    .foregroundColor(BingoColors.muted)
                            }
                            Spacer()
                            if let seed = winner.winningSeed {
                                Text("#\(seed)")
                                    .font(.caption2.monospaced())
                                    .foregroundColor(BingoColors.muted)
                            }
                        }
                    }
                }
            }

            HStack(spacing: 8) {
                Button {
                    Task { await vm.startNewRound(keepCards: false) }
                } label: {
                    Text("Start New Round")
                        .font(.caption.weight(.bold))
                        .foregroundColor(.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(BingoColors.primary)
                        .cornerRadius(10)
                }

                Button {
                    Task { await vm.startNewRound(keepCards: true) }
                } label: {
                    Text("Keep Cards")
                        .font(.caption.weight(.bold))
                        .foregroundColor(BingoColors.text)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(BingoColors.elevated)
                        .cornerRadius(10)
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(BingoColors.border, lineWidth: 1))
                }

                Button {
                    onBack()
                } label: {
                    Text("Back to Libraries")
                        .font(.caption.weight(.bold))
                        .foregroundColor(BingoColors.muted)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(BingoColors.card)
                        .cornerRadius(10)
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(BingoColors.border, lineWidth: 1))
                }
            }
        }
        .padding(14)
        .background(BingoColors.card)
        .cornerRadius(14)
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(BingoColors.warn.opacity(0.6), lineWidth: 1.5))
    }

    // MARK: - Adaptive Layouts

    private var iPadSplitLayout: some View {
        GeometryReader { geo in
            let spacing: CGFloat = 16
            let horizontalPadding: CGFloat = 18
            let availableWidth = max(geo.size.width - (horizontalPadding * 2) - spacing, 0)
            let leftWidth = availableWidth * 0.44
            let rightWidth = availableWidth * 0.56

            HStack(alignment: .top, spacing: spacing) {
                ScrollView(showsIndicators: false) {
                    VStack(spacing: 14) {
                        currentCallStageCard
                        drawControlsCard
                        gameCodeCard
                        quickActionsCard
                        if vm.playAlongEnabled && vm.activeSession != nil {
                            playAlongCard
                        }
                    }
                    .padding(.vertical, 14)
                }
                .frame(width: leftWidth)

                ScrollView(showsIndicators: false) {
                    VStack(spacing: 14) {
                        flashboardCard(isCollapsible: false)
                        callHistoryCard(isCollapsible: false)
                        lobbyPlayersCard
                    }
                    .padding(.vertical, 14)
                }
                .frame(width: rightWidth)
            }
            .padding(.horizontal, horizontalPadding)
        }
    }

    private var iPhoneScrollLayout: some View {
        ScrollView {
            VStack(spacing: 14) {
                currentCallStageCard
                drawControlsCard
                gameCodeCard
                quickActionsCard
                flashboardCard(isCollapsible: true)
                callHistoryCard(isCollapsible: true)
                if vm.playAlongEnabled && vm.activeSession != nil {
                    playAlongCard
                }
                lobbyPlayersCard
            }
            .padding(14)
        }
    }

    // MARK: - Current Call Stage Card

    private var currentCallStageCard: some View {
        let current = vm.currentDrawnItem
        let colIndex = vm.currentDrawnColumnIndex
        let safeColIdx = (colIndex != nil && colIndex! >= 1 && colIndex! <= 5) ? colIndex! - 1 : 0
        let colHex = columnColors[safeColIdx]
        let colCode = columnShortCodes[safeColIdx]

        return VStack(spacing: 14) {
            HStack {
                Text("CURRENT CALL")
                    .font(.caption.weight(.bold))
                    .foregroundColor(BingoColors.muted)
                    .tracking(1.2)
                Spacer()
                if vm.gamePaused {
                    Label("PAUSED", systemImage: "pause.fill")
                        .font(.caption2.weight(.black))
                        .foregroundColor(BingoColors.warn)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(BingoColors.warn.opacity(0.18))
                        .clipShape(Capsule())
                }
            }

            if let item = current {
                if !item.imageRef.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                   let url = URL(string: vm.resolveAssetUrl(item.imageRef)) {
                    AsyncImage(url: url) { phase in
                        switch phase {
                        case .success(let image):
                            image
                                .resizable()
                                .aspectRatio(contentMode: vm.displaySettings.imageFit == "cover" ? .fill : .fit)
                                .frame(maxWidth: .infinity)
                                .frame(height: horizontalSizeClass == .regular ? 210 : 180)
                                .clipped()
                                .cornerRadius(14)
                        case .failure:
                            stageImagePlaceholder(systemName: "photo")
                        case .empty:
                            ZStack {
                                stageImagePlaceholder(systemName: "photo")
                                ProgressView().tint(BingoColors.primary)
                            }
                        @unknown default:
                            stageImagePlaceholder(systemName: "photo")
                        }
                    }
                }

                VStack(spacing: 8) {
                    if colIndex != nil {
                        Text(colCode)
                            .font(.subheadline.weight(.black))
                            .foregroundColor(contrastTextColor(forHex: colHex))
                            .padding(.horizontal, 16)
                            .padding(.vertical, 6)
                            .background(Color(hex: colHex))
                            .clipShape(Capsule())
                    }

                    Text(item.label)
                        .font(.system(size: horizontalSizeClass == .regular ? 34 : 28, weight: .black))
                        .foregroundColor(BingoColors.text)
                        .multilineTextAlignment(.center)
                        .minimumScaleFactor(0.6)
                        .lineLimit(2)

                    Text("#\(item.number)")
                        .font(.headline.monospacedDigit().weight(.bold))
                        .foregroundColor(BingoColors.muted)
                }
            } else {
                VStack(spacing: 10) {
                    Image(systemName: "sparkles")
                        .font(.system(size: 40))
                        .foregroundColor(BingoColors.primary.opacity(0.8))
                    Text("Ready to Call")
                        .font(.title2.weight(.bold))
                        .foregroundColor(BingoColors.text)
                    Text("Tap Draw Next to reveal the first item.")
                        .font(.subheadline)
                        .foregroundColor(BingoColors.muted)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 36)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity)
        .background(BingoColors.card)
        .cornerRadius(18)
        .overlay(
            RoundedRectangle(cornerRadius: 18)
                .stroke(current != nil ? Color(hex: colHex).opacity(0.5) : BingoColors.border, lineWidth: 1.5)
        )
    }

    private func stageImagePlaceholder(systemName: String) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: 14)
                .fill(BingoColors.elevated)
                .frame(maxWidth: .infinity)
                .frame(height: horizontalSizeClass == .regular ? 210 : 180)
            Image(systemName: systemName)
                .font(.largeTitle)
                .foregroundColor(BingoColors.muted.opacity(0.5))
        }
    }

    // MARK: - Draw Controls Card

    private var drawControlsCard: some View {
        VStack(spacing: 10) {
            Button {
                Task { await vm.drawNext(reason: "manual") }
            } label: {
                HStack(spacing: 10) {
                    if vm.drawInFlight {
                        ProgressView().tint(.white)
                    } else {
                        Image(systemName: vm.isAllDrawn ? "checkmark.circle.fill" : "play.fill")
                            .font(.title3)
                    }
                    Text(vm.isAllDrawn ? "All Items Drawn" : "Draw Next")
                        .font(.title3.weight(.black))
                }
                .foregroundColor(.white)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 16)
                .background(vm.isAllDrawn || vm.drawInFlight ? BingoColors.primary.opacity(0.45) : BingoColors.primary)
                .cornerRadius(14)
            }
            .disabled(vm.isAllDrawn || vm.drawInFlight || vm.busy)

            HStack(spacing: 10) {
                controlSecondaryButton(
                    icon: "arrow.uturn.backward",
                    title: "Undo",
                    tint: BingoColors.text,
                    disabled: vm.drawnKeys.isEmpty || vm.busy
                ) {
                    Task { await vm.undoLastDraw() }
                }

                controlSecondaryButton(
                    icon: vm.gamePaused ? "play.fill" : "pause.fill",
                    title: vm.gamePaused ? "Resume" : "Pause",
                    tint: vm.gamePaused ? BingoColors.warn : BingoColors.text,
                    disabled: vm.busy
                ) {
                    vm.toggleHostPause()
                }

                if vm.timedDrawsEnabled {
                    controlSecondaryButton(
                        icon: vm.autoDrawRunning ? "stop.fill" : "timer",
                        title: vm.autoDrawRunning ? "\(vm.autoDrawRemainingSec)s" : "Auto",
                        tint: vm.autoDrawRunning ? BingoColors.success : BingoColors.primary,
                        disabled: vm.isAllDrawn || vm.busy
                    ) {
                        vm.toggleAutoDrawPlayPause()
                    }
                } else {
                    controlSecondaryButton(
                        icon: "arrow.counterclockwise",
                        title: "Reset",
                        tint: BingoColors.danger,
                        disabled: vm.drawnKeys.isEmpty || vm.busy
                    ) {
                        showResetConfirm = true
                    }
                }
            }
        }
        .padding(14)
        .background(BingoColors.card)
        .cornerRadius(16)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(BingoColors.border, lineWidth: 1)
        )
    }

    private func controlSecondaryButton(
        icon: String,
        title: String,
        tint: Color,
        disabled: Bool,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: icon)
                    .font(.caption.weight(.bold))
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .monospacedDigit()
            }
            .foregroundColor(disabled ? BingoColors.muted.opacity(0.5) : tint)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 11)
            .background(BingoColors.elevated)
            .cornerRadius(10)
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(BingoColors.border, lineWidth: 1))
        }
        .disabled(disabled)
    }

    // MARK: - Game Code / Session Card

    private var gameCodeCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("LIVE SESSION")
                    .font(.caption.weight(.bold))
                    .foregroundColor(BingoColors.muted)
                    .tracking(1.2)
                Spacer()
                if vm.activeSession != nil {
                    Text("\(vm.sessionSeedCounts.total) cards")
                        .font(.caption2.weight(.semibold))
                        .foregroundColor(BingoColors.muted)
                }
            }

            if let session = vm.activeSession {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(session.code)
                            .font(.system(size: 26, weight: .black, design: .monospaced))
                            .foregroundColor(BingoColors.text)
                            .tracking(2)
                        Text("Players can join at your link")
                            .font(.caption2)
                            .foregroundColor(BingoColors.muted)
                    }

                    Spacer()

                    Button {
                        showQrSheet = true
                    } label: {
                        Label("QR", systemImage: "qrcode")
                            .font(.caption.weight(.bold))
                            .foregroundColor(BingoColors.primary)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(BingoColors.primary.opacity(0.14))
                            .cornerRadius(8)
                    }

                    Button {
                        showEndSessionConfirm = true
                    } label: {
                        Text("End")
                            .font(.caption.weight(.bold))
                            .foregroundColor(BingoColors.danger)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(BingoColors.danger.opacity(0.14))
                            .cornerRadius(8)
                    }
                    .disabled(vm.busy)
                }
            } else {
                HStack(spacing: 12) {
                    Text("Local mode · Not published yet")
                        .font(.caption)
                        .foregroundColor(BingoColors.muted)
                    Spacer()
                    Button {
                        Task { await vm.publishGameCode(forceNewCode: false) }
                    } label: {
                        Label("Publish Code", systemImage: "dot.radiowaves.left.and.right")
                            .font(.caption.weight(.bold))
                            .foregroundColor(.white)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(BingoColors.primary)
                            .cornerRadius(8)
                    }
                    .disabled(vm.busy)
                }
            }
        }
        .padding(14)
        .background(BingoColors.card)
        .cornerRadius(16)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(BingoColors.border, lineWidth: 1)
        )
    }

    // MARK: - Quick Actions Card

    private var quickActionsCard: some View {
        HStack(spacing: 10) {
            quickActionButton(icon: "qrcode", title: "QR Code") {
                showQrSheet = true
            }
            quickActionButton(icon: "checkmark.shield", title: "Verify Card") {
                showVerifierSheet = true
            }
            quickActionButton(icon: "slider.horizontal.3", title: "Display") {
                showSettingsSheet = true
            }
        }
    }

    private func quickActionButton(icon: String, title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 6) {
                Image(systemName: icon)
                    .font(.headline)
                    .foregroundColor(BingoColors.primary)
                Text(title)
                    .font(.caption.weight(.semibold))
                    .foregroundColor(BingoColors.text)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 12)
            .background(BingoColors.card)
            .cornerRadius(12)
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(BingoColors.border, lineWidth: 1))
        }
    }

    // MARK: - 5-Column Flashboard

    private func flashboardCard(isCollapsible: Bool) -> some View {
        let part = vm.partitionedLibrary

        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("FLASHBOARD")
                    .font(.caption.weight(.bold))
                    .foregroundColor(BingoColors.muted)
                    .tracking(1.2)
                Spacer()
                Text(drawCounterText)
                    .font(.caption.monospacedDigit().weight(.bold))
                    .foregroundColor(BingoColors.primary)

                if isCollapsible {
                    Button {
                        withAnimation(.easeInOut(duration: 0.2)) {
                            vm.showFlashboard.toggle()
                        }
                    } label: {
                        Image(systemName: vm.showFlashboard ? "chevron.up" : "chevron.down")
                            .font(.caption.weight(.bold))
                            .foregroundColor(BingoColors.muted)
                            .padding(.leading, 6)
                    }
                }
            }

            if !isCollapsible || vm.showFlashboard {
                if let part {
                    HStack(alignment: .top, spacing: 6) {
                        ForEach(0..<5, id: \.self) { col in
                            let hex = columnColors[col]
                            let code = columnShortCodes[col]
                            let colItems = col < part.columns.count ? part.columns[col] : []

                            VStack(spacing: 5) {
                                Text(code)
                                    .font(.caption.weight(.black))
                                    .foregroundColor(contrastTextColor(forHex: hex))
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 6)
                                    .background(Color(hex: hex))
                                    .cornerRadius(7)

                                ForEach(colItems, id: \.number) { item in
                                    let key = BingoPrng.getItemKey(item)
                                    let isCalled = drawnSet.contains(key)
                                    let isCurrent = vm.drawnKeys.last == key

                                    Text(item.label)
                                        .font(.system(size: 11, weight: isCalled ? .bold : .regular))
                                        .foregroundColor(isCalled ? contrastTextColor(forHex: hex) : BingoColors.muted.opacity(0.65))
                                        .multilineTextAlignment(.center)
                                        .lineLimit(2)
                                        .minimumScaleFactor(0.65)
                                        .frame(maxWidth: .infinity)
                                        .padding(.horizontal, 4)
                                        .padding(.vertical, 6)
                                        .background(isCalled ? Color(hex: hex) : BingoColors.elevated.opacity(0.55))
                                        .cornerRadius(6)
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 6)
                                                .stroke(isCurrent ? Color.white : Color.clear, lineWidth: isCurrent ? 2 : 0)
                                        )
                                }
                            }
                            .frame(maxWidth: .infinity)
                        }
                    }
                } else {
                    Text("No library loaded.")
                        .font(.caption)
                        .foregroundColor(BingoColors.muted)
                        .padding(.vertical, 12)
                }
            }
        }
        .padding(14)
        .background(BingoColors.card)
        .cornerRadius(16)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(BingoColors.border, lineWidth: 1)
        )
    }

    // MARK: - Recent Call History Strip

    private func callHistoryCard(isCollapsible: Bool) -> some View {
        let lookup = itemsByKey
        let historyKeys: [String] = {
            if vm.includeCurrentInHistory {
                return Array(vm.drawnKeys.reversed())
            } else {
                return Array(vm.drawnKeys.dropLast().reversed())
            }
        }()

        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("CALL HISTORY")
                    .font(.caption.weight(.bold))
                    .foregroundColor(BingoColors.muted)
                    .tracking(1.2)
                Spacer()
                Text("\(historyKeys.count)")
                    .font(.caption.monospacedDigit().weight(.bold))
                    .foregroundColor(BingoColors.muted)

                if isCollapsible {
                    Button {
                        withAnimation(.easeInOut(duration: 0.2)) {
                            vm.showHistory.toggle()
                        }
                    } label: {
                        Image(systemName: vm.showHistory ? "chevron.up" : "chevron.down")
                            .font(.caption.weight(.bold))
                            .foregroundColor(BingoColors.muted)
                            .padding(.leading, 6)
                    }
                }
            }

            if !isCollapsible || vm.showHistory {
                if historyKeys.isEmpty {
                    Text("No calls yet.")
                        .font(.caption)
                        .foregroundColor(BingoColors.muted)
                } else {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(Array(historyKeys.prefix(20).enumerated()), id: \.offset) { idx, key in
                                if let item = lookup[key] {
                                    let colIdx = (vm.partitionedLibrary?.columnByKey[key] ?? 1) - 1
                                    let hex = columnColors[min(max(colIdx, 0), 4)]
                                    let code = columnShortCodes[min(max(colIdx, 0), 4)]

                                    HStack(spacing: 6) {
                                        Text(code)
                                            .font(.caption2.weight(.black))
                                            .foregroundColor(contrastTextColor(forHex: hex))
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 3)
                                            .background(Color(hex: hex))
                                            .clipShape(Capsule())
                                        Text(item.label)
                                            .font(.caption.weight(idx == 0 ? .bold : .medium))
                                            .foregroundColor(BingoColors.text)
                                            .lineLimit(1)
                                    }
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 7)
                                    .background(BingoColors.elevated)
                                    .cornerRadius(10)
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 10)
                                            .stroke(idx == 0 ? Color(hex: hex).opacity(0.8) : BingoColors.border, lineWidth: 1)
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
        .padding(14)
        .background(BingoColors.card)
        .cornerRadius(16)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(BingoColors.border, lineWidth: 1)
        )
    }

    // MARK: - Lobby Players Card

    private var lobbyPlayersCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("LOBBY PLAYERS")
                    .font(.caption.weight(.bold))
                    .foregroundColor(BingoColors.muted)
                    .tracking(1.2)
                Spacer()
                Text("\(vm.lobbyPlayers.count)")
                    .font(.caption.monospacedDigit().weight(.bold))
                    .foregroundColor(BingoColors.primary)
            }

            if vm.lobbyPlayers.isEmpty {
                Text(vm.activeSession == nil ? "Publish a game code to let players join." : "Waiting for players to scan the QR code…")
                    .font(.caption)
                    .foregroundColor(BingoColors.muted)
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 8)], spacing: 8) {
                    ForEach(vm.lobbyPlayers) { player in
                        HStack(spacing: 8) {
                            Image(systemName: player.isHost ? "crown.fill" : "person.fill")
                                .font(.caption)
                                .foregroundColor(player.isHost ? BingoColors.warn : BingoColors.primary)
                            Text(player.displayName)
                                .font(.caption.weight(.semibold))
                                .foregroundColor(BingoColors.text)
                                .lineLimit(1)
                            Spacer()
                            Text("\(player.cardCount)")
                                .font(.caption2.monospacedDigit().weight(.bold))
                                .foregroundColor(BingoColors.muted)
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                        .background(BingoColors.elevated)
                        .cornerRadius(8)
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(BingoColors.border, lineWidth: 1))
                    }
                }
            }
        }
        .padding(14)
        .background(BingoColors.card)
        .cornerRadius(16)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(BingoColors.border, lineWidth: 1)
        )
    }

    // MARK: - Play-Along Host Card

    private var playAlongCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("PLAY-ALONG HOST CARD")
                    .font(.caption.weight(.bold))
                    .foregroundColor(BingoColors.muted)
                    .tracking(1.2)
                Spacer()
                if vm.isPlayAlongPlaying {
                    Button {
                        Task { await vm.exitPlayAlongSeat() }
                    } label: {
                        Text("Leave Seat")
                            .font(.caption.weight(.semibold))
                            .foregroundColor(BingoColors.danger)
                    }
                }
            }

            if !vm.isPlayAlongPlaying || vm.hostSeeds.isEmpty {
                HStack(spacing: 10) {
                    TextField("Host player name", text: Binding(
                        get: { vm.hostPlayerName },
                        set: { vm.setHostPlayerName($0) }
                    ))
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(BingoColors.elevated)
                    .foregroundColor(BingoColors.text)
                    .cornerRadius(10)
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(BingoColors.border, lineWidth: 1))

                    Button {
                        Task { await vm.joinHostForPlayAlong() }
                    } label: {
                        Text("Join as Player")
                            .font(.subheadline.weight(.bold))
                            .foregroundColor(.white)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 11)
                            .background(BingoColors.primary)
                            .cornerRadius(10)
                    }
                    .disabled(vm.busy)
                }
            } else {
                ForEach(vm.hostSeeds, id: \.self) { seed in
                    hostSingleCardView(seed: seed)
                }

                Button {
                    Task { await vm.submitHostBingoClaim() }
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "trophy.fill")
                        Text("Claim BINGO!")
                            .font(.headline.weight(.black))
                    }
                    .foregroundColor(.white)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                    .background(BingoColors.success)
                    .cornerRadius(12)
                }
                .disabled(vm.busy)
            }
        }
        .padding(14)
        .background(BingoColors.card)
        .cornerRadius(16)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(BingoColors.border, lineWidth: 1)
        )
    }

    @ViewBuilder
    private func hostSingleCardView(seed: Int64) -> some View {
        let items = vm.library?.items ?? []
        let daubed = vm.hostDaubedKeysBySeed[seed] ?? []
        let hasWon = vm.hostWonSeeds.contains(seed)

        if let card = try? BingoPrng.generateCardFromSeed(items: items, seed: seed, freeSpace: vm.sessionHasFreeSpace) {
            VStack(spacing: 6) {
                HStack {
                    Text("Card #\(seed)")
                        .font(.caption.monospaced().weight(.bold))
                        .foregroundColor(BingoColors.muted)
                    Spacer()
                    if hasWon {
                        Text("WON")
                            .font(.caption2.weight(.black))
                            .foregroundColor(contrastTextColor(forHex: "#10B981"))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 2)
                            .background(BingoColors.success)
                            .clipShape(Capsule())
                    }
                }

                HStack(spacing: 4) {
                    ForEach(0..<5, id: \.self) { col in
                        let hex = columnColors[col]
                        Text(columnShortCodes[col])
                            .font(.caption2.weight(.black))
                            .foregroundColor(contrastTextColor(forHex: hex))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 4)
                            .background(Color(hex: hex))
                            .cornerRadius(5)
                    }
                }

                ForEach(0..<5, id: \.self) { row in
                    HStack(spacing: 4) {
                        ForEach(0..<5, id: \.self) { col in
                            let idx = row * 5 + col
                            if idx < card.cells.count {
                                let cell = card.cells[idx]
                                let isDaubed = cell.isFree || daubed.contains(cell.key)
                                Button {
                                    if !cell.isFree {
                                        vm.toggleHostCardDaub(seed: seed, key: cell.key)
                                    }
                                } label: {
                                    Text(cell.label)
                                        .font(.system(size: 10, weight: isDaubed ? .bold : .medium))
                                        .foregroundColor(isDaubed ? .white : BingoColors.text)
                                        .multilineTextAlignment(.center)
                                        .lineLimit(2)
                                        .minimumScaleFactor(0.6)
                                        .frame(maxWidth: .infinity)
                                        .frame(height: 44)
                                        .padding(.horizontal, 2)
                                        .background(isDaubed ? BingoColors.primary : BingoColors.elevated)
                                        .cornerRadius(6)
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 6)
                                                .stroke(isDaubed ? Color.white.opacity(0.6) : BingoColors.border, lineWidth: 1)
                                        )
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
            }
            .padding(10)
            .background(BingoColors.bg.opacity(0.55))
            .cornerRadius(12)
            .overlay(
                RoundedRectangle(cornerRadius: 12)
                    .stroke(hasWon ? BingoColors.success : BingoColors.border, lineWidth: hasWon ? 1.5 : 1)
            )
        } else {
            Text("Unable to render Card #\(seed).")
                .font(.caption)
                .foregroundColor(BingoColors.muted)
        }
    }
}
