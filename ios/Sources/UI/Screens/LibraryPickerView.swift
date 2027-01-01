import SwiftUI

public struct LibraryPickerView: View {
    @ObservedObject var vm: AppViewModel
    @Environment(\.openURL) private var openURL

    @State private var catalogSearch: String = ""
    @State private var packToImport: CatalogPackSummary? = nil
    @State private var importName: String = ""
    @State private var importHasFreeSpace: Bool = true

    private let gridColumns = [
        GridItem(.adaptive(minimum: 300), spacing: 14)
    ]

    public init(vm: AppViewModel) {
        self.vm = vm
    }

    public var body: some View {
        NavigationStack {
            ZStack {
                BingoColors.bg
                    .ignoresSafeArea()

                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        if let error = vm.errorMessage, !error.isEmpty {
                            errorBanner(error)
                        }

                        if !vm.activeSessions.isEmpty {
                            activeSessionsSection
                        }

                        librariesSection
                    }
                    .padding(18)
                }
                .refreshable {
                    await vm.refreshLibrariesAndSessions()
                }
            }
            .navigationTitle("Ultimate Bingo Party")
            .toolbar {
                ToolbarItemGroup(placement: .navigationBarTrailing) {
                    Button {
                        Task { await vm.refreshLibrariesAndSessions() }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .accessibilityLabel("Refresh")

                    Button {
                        vm.openCatalogSheet()
                    } label: {
                        Image(systemName: "square.stack.3d.up")
                    }
                    .accessibilityLabel("Shared Catalog")

                    Menu {
                        Button {
                            Task {
                                if let url = await vm.requestStudioURL() {
                                    openURL(url)
                                }
                            }
                        } label: {
                            Label("Open Studio", systemImage: "safari")
                        }

                        if let deleteURL = URL(string: "\(vm.api.config.playBaseURL)/account") {
                            Link(destination: deleteURL) {
                                Label("Delete Account", systemImage: "trash")
                            }
                        }

                        Divider()

                        Button(role: .destructive) {
                            Task { await vm.signOut() }
                        } label: {
                            Label("Sign Out", systemImage: "rectangle.portrait.and.arrow.right")
                        }
                    } label: {
                        Image(systemName: "ellipsis.circle")
                    }
                }
            }
            .sheet(isPresented: Binding(
                get: { vm.showCatalogSheet },
                set: { isPresented in
                    if !isPresented {
                        vm.closeCatalogSheet()
                    }
                }
            )) {
                catalogSheet
            }
        }
    }

    private func errorBanner(_ message: String) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundColor(BingoColors.danger)
            Text(message)
                .font(.footnote)
                .foregroundColor(BingoColors.text)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button {
                vm.clearError()
            } label: {
                Image(systemName: "xmark")
                    .font(.caption.weight(.bold))
                    .foregroundColor(BingoColors.muted)
            }
        }
        .padding(12)
        .background(BingoColors.danger.opacity(0.16))
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .stroke(BingoColors.danger.opacity(0.4), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    private var activeSessionsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("Active Sessions", systemImage: "bolt.horizontal.circle.fill")
                .font(.headline)
                .foregroundColor(BingoColors.warn)

            ForEach(vm.activeSessions) { session in
                HStack(spacing: 14) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 8) {
                            Text(session.code)
                                .font(.system(.title3, design: .monospaced).weight(.bold))
                                .foregroundColor(BingoColors.text)
                            Text("Round \(session.roundNumber)")
                                .font(.caption2.weight(.semibold))
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2)
                                .background(BingoColors.warn.opacity(0.2))
                                .foregroundColor(BingoColors.warn)
                                .clipShape(Capsule())
                        }
                        Text("\(session.libraryName.isEmpty ? "Library #\(session.libraryId)" : session.libraryName) • \(session.drawnCount) drawn")
                            .font(.caption)
                            .foregroundColor(BingoColors.muted)
                    }

                    Spacer()

                    Button("Resume") {
                        vm.resumeSession(session)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(BingoColors.success)

                    Button("End") {
                        Task { await vm.endSession(code: session.code) }
                    }
                    .buttonStyle(.bordered)
                    .tint(BingoColors.danger)
                }
                .padding(14)
                .background(BingoColors.elevated)
                .overlay(
                    RoundedRectangle(cornerRadius: 14)
                        .stroke(BingoColors.warn.opacity(0.4), lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 14))
            }
        }
    }

    private var librariesSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Your Libraries")
                    .font(.title3.weight(.bold))
                    .foregroundColor(BingoColors.text)

                Spacer()

                Text("\(vm.api.config.environmentDisplayLabel)")
                    .font(.caption2.weight(.bold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(vm.api.config.isStage ? BingoColors.warn.opacity(0.2) : BingoColors.success.opacity(0.2))
                    .foregroundColor(vm.api.config.isStage ? BingoColors.warn : BingoColors.success)
                    .clipShape(Capsule())
            }

            if vm.libraries.isEmpty {
                VStack(spacing: 12) {
                    Image(systemName: "tray")
                        .font(.system(size: 36))
                        .foregroundColor(BingoColors.muted)
                    Text("No libraries yet")
                        .font(.headline)
                        .foregroundColor(BingoColors.text)
                    Text("Import a pack from the Shared Catalog or create a custom library in Studio.")
                        .font(.footnote)
                        .foregroundColor(BingoColors.muted)
                        .multilineTextAlignment(.center)
                    Button("Browse Shared Catalog") {
                        vm.openCatalogSheet()
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(BingoColors.primary)
                }
                .frame(maxWidth: .infinity)
                .padding(32)
                .background(BingoColors.card)
                .overlay(
                    RoundedRectangle(cornerRadius: 16)
                        .stroke(BingoColors.border, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 16))
            } else {
                LazyVGrid(columns: gridColumns, spacing: 14) {
                    ForEach(vm.libraries) { lib in
                        libraryCard(lib)
                    }
                }
            }
        }
    }

    private func libraryCard(_ lib: BingoLibrary) -> some View {
        let colors = BingoPrng.resolveColumnColors(lib.columns.colors)
        return Button {
            vm.openLibrary(lib)
        } label: {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .top) {
                    Text(lib.name)
                        .font(.headline)
                        .foregroundColor(BingoColors.text)
                        .multilineTextAlignment(.leading)
                        .lineLimit(2)

                    Spacer()

                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.bold))
                        .foregroundColor(BingoColors.muted)
                }

                HStack(spacing: 8) {
                    Label("\(lib.items.count) items", systemImage: "square.grid.3x3")
                        .font(.caption)
                        .foregroundColor(BingoColors.muted)

                    Text(lib.hasFreeSpace ? "Free Space" : "No Free")
                        .font(.caption2.weight(.semibold))
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(BingoColors.primary.opacity(0.18))
                        .foregroundColor(BingoColors.primary)
                        .clipShape(Capsule())
                }

                HStack(spacing: 6) {
                    ForEach(0..<colors.count, id: \.self) { idx in
                        Circle()
                            .fill(Color(hex: colors[idx]))
                            .frame(width: 12, height: 12)
                    }
                    Spacer()
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(BingoColors.card)
            .overlay(
                RoundedRectangle(cornerRadius: 14)
                    .stroke(BingoColors.border, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 14))
        }
        .buttonStyle(.plain)
    }

    private var filteredCatalogPacks: [CatalogPackSummary] {
        let q = catalogSearch.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return vm.catalogPacks }
        return vm.catalogPacks.filter {
            $0.name.lowercased().contains(q) || $0.description.lowercased().contains(q)
        }
    }

    private var catalogSheet: some View {
        NavigationStack {
            ZStack {
                BingoColors.bg
                    .ignoresSafeArea()

                List {
                    ForEach(filteredCatalogPacks) { pack in
                        HStack(spacing: 12) {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(pack.name)
                                    .font(.headline)
                                    .foregroundColor(BingoColors.text)
                                if !pack.description.isEmpty {
                                    Text(pack.description)
                                        .font(.caption)
                                        .foregroundColor(BingoColors.muted)
                                        .lineLimit(2)
                                }
                                Text("\(pack.itemCount) items • \(pack.accessTier.capitalized)")
                                    .font(.caption2)
                                    .foregroundColor(BingoColors.muted)
                            }

                            Spacer()

                            Button("Import") {
                                importName = pack.name
                                importHasFreeSpace = true
                                packToImport = pack
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(BingoColors.primary)
                            .disabled(!pack.canImport)
                        }
                        .listRowBackground(BingoColors.card)
                    }
                }
                .scrollContentBackground(.hidden)
                .searchable(text: $catalogSearch, prompt: "Search shared packs")
            }
            .navigationTitle("Shared Catalog")
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button("Done") {
                        vm.closeCatalogSheet()
                    }
                }
            }
            .sheet(item: $packToImport) { pack in
                importPackSheet(pack)
            }
        }
    }

    private func importPackSheet(_ pack: CatalogPackSummary) -> some View {
        NavigationStack {
            Form {
                Section("Pack Details") {
                    TextField("Library Name", text: $importName)
                    Toggle("Include Free Space", isOn: $importHasFreeSpace)
                }

                Section {
                    Button("Import Pack") {
                        let chosenName = importName
                        let chosenFree = importHasFreeSpace
                        packToImport = nil
                        Task {
                            await vm.importCatalogPack(
                                pack,
                                customName: chosenName,
                                hasFreeSpace: chosenFree
                            )
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .navigationTitle("Import \"\(pack.name)\"")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        packToImport = nil
                    }
                }
            }
        }
        .presentationDetents([.medium])
    }
}
