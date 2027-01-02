import Foundation

public enum BingoPrngError: Error, LocalizedError, Equatable {
    case insufficientItems(needed: Int, actual: Int)
    case insufficientColumnItems(column: Int, needed: Int, actual: Int)
    case invalidSeed

    public var errorDescription: String? {
        switch self {
        case .insufficientItems(let needed, let actual):
            return "Library needs at least \(needed) items to generate a 5x5 card (currently has \(actual))."
        case .insufficientColumnItems(let column, let needed, let actual):
            return "Column \(column) only has \(actual) items but needs \(needed)."
        case .invalidSeed:
            return "Enter a valid numeric card seed."
        }
    }
}

/// Exact deterministic Swift port of web/shared/prng.js and Android's BingoPrng.kt.
/// Guarantees 100% card generation & verification parity across Web, Android, and iOS.
public enum BingoPrng {

    public static let defaultColumnCodes = ["B", "I", "N", "G", "O"]
    public static let defaultColumnColors = ["#fca5a5", "#fdba74", "#fef08a", "#86efac", "#93c5fd"]

    public static let winningLines: [WinningLine] = [
        WinningLine(name: "Row 1 (Across)", type: "across", indices: [0, 1, 2, 3, 4]),
        WinningLine(name: "Row 2 (Across)", type: "across", indices: [5, 6, 7, 8, 9]),
        WinningLine(name: "Row 3 (Across)", type: "across", indices: [10, 11, 12, 13, 14]),
        WinningLine(name: "Row 4 (Across)", type: "across", indices: [15, 16, 17, 18, 19]),
        WinningLine(name: "Row 5 (Across)", type: "across", indices: [20, 21, 22, 23, 24]),
        WinningLine(name: "Column 1 (Vertical)", type: "vertical", indices: [0, 5, 10, 15, 20]),
        WinningLine(name: "Column 2 (Vertical)", type: "vertical", indices: [1, 6, 11, 16, 21]),
        WinningLine(name: "Column 3 (Vertical)", type: "vertical", indices: [2, 7, 12, 17, 22]),
        WinningLine(name: "Column 4 (Vertical)", type: "vertical", indices: [3, 8, 13, 18, 23]),
        WinningLine(name: "Column 5 (Vertical)", type: "vertical", indices: [4, 9, 14, 19, 24]),
        WinningLine(name: "Main Diagonal (↘)", type: "diagonal", indices: [0, 6, 12, 18, 24]),
        WinningLine(name: "Anti-Diagonal (↙)", type: "diagonal", indices: [4, 8, 12, 16, 20])
    ]

    public struct Mulberry32 {
        private var a: UInt32

        public init(seed: Int64) {
            self.a = UInt32(truncatingIfNeeded: seed)
        }

        public mutating func nextDouble() -> Double {
            a = a &+ 0x6D2B79F5
            var t = (a ^ (a >> 15)) &* (1 | a)
            t = (t &+ ((t ^ (t >> 7)) &* (61 | t))) ^ t
            let unsigned = t ^ (t >> 14)
            return Double(unsigned) / 4294967296.0
        }
    }

    public struct PartitionResult: Equatable, Sendable {
        public let sorted: [BingoItem]
        public let columns: [[BingoItem]]
        public let columnByKey: [String: Int]
        public let pinnedCount: Int
    }

    public static func getItemKey(_ item: BingoItem) -> String {
        "\(item.number)|\(item.label.trimmingCharacters(in: .whitespacesAndNewlines).lowercased())"
    }

    public static func getPinnedColumn(_ item: BingoItem) -> Int? {
        guard let c = item.column, (1...5).contains(c) else { return nil }
        return c
    }

    public static func normalizeLibrary(_ items: [BingoItem]) -> [BingoItem] {
        items.sorted { lhs, rhs in
            if lhs.number != rhs.number { return lhs.number < rhs.number }
            let lLow = lhs.label.lowercased()
            let rLow = rhs.label.lowercased()
            if lLow != rLow { return lLow < rLow }
            return lhs.label < rhs.label
        }
    }

    public static func partitionLibraryIntoColumns(_ items: [BingoItem]) -> PartitionResult {
        let sorted = normalizeLibrary(items)
        let n = sorted.count

        var pinnedByCol: [[BingoItem]] = Array(repeating: [], count: 5)
        var autoItems: [BingoItem] = []
        var pinnedCount = 0

        for item in sorted {
            if let pCol = getPinnedColumn(item) {
                pinnedByCol[pCol - 1].append(item)
                pinnedCount += 1
            } else {
                autoItems.append(item)
            }
        }

        var autoSizes = Array(repeating: 0, count: 5)
        if pinnedCount == 0 {
            if n == 24 {
                autoSizes = [5, 5, 4, 5, 5]
            } else {
                let base = n / 5
                let rem = n % 5
                for c in 0..<5 {
                    autoSizes[c] = base + (c < rem ? 1 : 0)
                }
            }
        } else if !autoItems.isEmpty {
            var totals = (0..<5).map { pinnedByCol[$0].count }
            var remaining = autoItems.count
            while remaining > 0 {
                var minIdx = 0
                for c in 1..<5 where totals[c] < totals[minIdx] {
                    minIdx = c
                }
                totals[minIdx] += 1
                autoSizes[minIdx] += 1
                remaining -= 1
            }
        }

        var columns: [[BingoItem]] = []
        var columnByKey: [String: Int] = [:]
        var offset = 0

        for c in 0..<5 {
            let end = min(offset + autoSizes[c], autoItems.count)
            let autoSlice: [BingoItem] = offset < end ? Array(autoItems[offset..<end]) : []
            offset = end

            let combined: [BingoItem]
            if !pinnedByCol[c].isEmpty && !autoSlice.isEmpty {
                combined = normalizeLibrary(pinnedByCol[c] + autoSlice)
            } else if !pinnedByCol[c].isEmpty {
                combined = pinnedByCol[c]
            } else {
                combined = autoSlice
            }
            columns.append(combined)
            for item in combined {
                columnByKey[getItemKey(item)] = c + 1
            }
        }

        return PartitionResult(
            sorted: sorted,
            columns: columns,
            columnByKey: columnByKey,
            pinnedCount: pinnedCount
        )
    }

    public static func parseSeedInput(_ raw: String?) -> Int64? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let range = trimmed.range(of: #"(\d+)\s*$"#, options: .regularExpression) else {
            return nil
        }
        let digits = trimmed[range].trimmingCharacters(in: .whitespacesAndNewlines)
        guard let parsed = Int64(digits), parsed >= 0, parsed <= 0xFFFFFFFF else {
            return nil
        }
        return parsed
    }

    public static func resolveColumnShortCodes(_ labels: [String]?) -> [String] {
        (0..<5).map { idx in
            let v = (labels != nil && idx < labels!.count)
                ? labels![idx].trimmingCharacters(in: .whitespacesAndNewlines)
                : ""
            return v.isEmpty ? defaultColumnCodes[idx] : v
        }
    }

    public static func resolveColumnFullNames(_ fullNames: [String]?) -> [String] {
        (0..<5).map { idx in
            (fullNames != nil && idx < fullNames!.count)
                ? fullNames![idx].trimmingCharacters(in: .whitespacesAndNewlines)
                : ""
        }
    }

    public static func resolveColumnColors(_ colors: [String]?) -> [String] {
        (0..<5).map { idx in
            let raw = (colors != nil && idx < colors!.count)
                ? colors![idx].trimmingCharacters(in: .whitespacesAndNewlines)
                : ""
            if raw.range(of: #"^#[0-9a-fA-F]{6}$"#, options: .regularExpression) != nil {
                return raw.lowercased()
            }
            return defaultColumnColors[idx]
        }
    }

    public static func generateCardFromSeed(
        items: [BingoItem],
        seed: Int64,
        freeSpace: Bool = true,
        freeText: String = "FREE"
    ) throws -> GeneratedCard {
        let part = partitionLibraryIntoColumns(items)
        let needed = freeSpace ? 24 : 25
        guard part.sorted.count >= needed else {
            throw BingoPrngError.insufficientItems(needed: needed, actual: part.sorted.count)
        }

        let normalizedSeed = seed & 0xFFFFFFFF
        var rng = Mulberry32(seed: normalizedSeed)
        var cells: [CardCell?] = Array(repeating: nil, count: 25)
        var sigParts: [String] = Array(repeating: "", count: 25)

        let trimmedFree = freeText.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedFreeText = trimmedFree.isEmpty ? "FREE" : freeText

        for col in 0..<5 {
            let group = part.columns[col]
            let hasFreeInCol = freeSpace && col == 2
            let colNeeded = hasFreeInCol ? 4 : 5
            guard group.count >= colNeeded else {
                throw BingoPrngError.insufficientColumnItems(column: col + 1, needed: colNeeded, actual: group.count)
            }

            var pool = Array(0..<group.count)
            for i in 0..<colNeeded {
                let j = i + Int(floor(rng.nextDouble() * Double(group.count - i)))
                pool.swapAt(i, j)
            }

            var pickIdx = 0
            for row in 0..<5 {
                let cellIdx = row * 5 + col
                if hasFreeInCol && row == 2 {
                    cells[cellIdx] = CardCell(
                        index: cellIdx,
                        row: row,
                        col: col,
                        column: col + 1,
                        isFree: true,
                        key: "FREE",
                        number: nil,
                        label: resolvedFreeText
                    )
                    sigParts[cellIdx] = "FREE"
                } else {
                    let item = group[pool[pickIdx]]
                    pickIdx += 1
                    let key = getItemKey(item)
                    cells[cellIdx] = CardCell(
                        index: cellIdx,
                        row: row,
                        col: col,
                        column: col + 1,
                        isFree: false,
                        key: key,
                        number: item.number,
                        label: item.label
                    )
                    sigParts[cellIdx] = key
                }
            }
        }

        return GeneratedCard(
            seed: normalizedSeed,
            freeSpace: freeSpace,
            cells: cells.compactMap { $0 },
            signature: sigParts.joined(separator: ",")
        )
    }

    public static func verifyCardBingo(
        items: [BingoItem],
        rawSeed: String,
        drawnKeys: Set<String>,
        freeSpace: Bool,
        paperSeeds: Set<Int64>,
        sessionSeeds: [String: IssuedSeedEntry]
    ) throws -> VerificationResult {
        guard let seed = parseSeedInput(rawSeed) else {
            throw BingoPrngError.invalidSeed
        }

        var allRegistered = paperSeeds
        for key in sessionSeeds.keys {
            if let num = Int64(key), num > 0 {
                allRegistered.insert(num)
            }
        }
        let hasLedger = !allRegistered.isEmpty
        let isRegistered = !hasLedger || allRegistered.contains(seed)

        let sourceLabel: String?
        if let entry = sessionSeeds[String(seed)] {
            sourceLabel = entry.source == "mobile" ? "Phone Card" : "Paper Card"
        } else if paperSeeds.contains(seed) {
            sourceLabel = "Paper Card"
        } else {
            sourceLabel = nil
        }

        let generated = try generateCardFromSeed(items: items, seed: seed, freeSpace: freeSpace)
        let matchedFlags = generated.cells.map { cell in
            cell.isFree || drawnKeys.contains(cell.key)
        }

        var foundWinningLines: [WinningLine] = []
        var winIndices = Set<Int>()
        for line in winningLines {
            if line.indices.allSatisfy({ matchedFlags[$0] }) {
                foundWinningLines.append(line)
                winIndices.formUnion(line.indices)
            }
        }

        let finalCells = generated.cells.enumerated().map { idx, cell in
            CardCell(
                index: cell.index,
                row: cell.row,
                col: cell.col,
                column: cell.column,
                isFree: cell.isFree,
                key: cell.key,
                number: cell.number,
                label: cell.label,
                matched: matchedFlags[idx],
                inWinningLine: winIndices.contains(idx)
            )
        }
        let totalMatched = matchedFlags.filter { $0 }.count

        return VerificationResult(
            seed: seed,
            card: GeneratedCard(
                seed: generated.seed,
                freeSpace: generated.freeSpace,
                cells: finalCells,
                signature: generated.signature
            ),
            hasBingo: !foundWinningLines.isEmpty && isRegistered,
            winningLines: foundWinningLines,
            totalMatched: totalMatched,
            isRegistered: isRegistered,
            sourceLabel: sourceLabel
        )
    }

    public static func drawRandomUnselected(items: [BingoItem], drawnKeys: Set<String>) -> BingoItem? {
        let remaining = items.filter { !drawnKeys.contains(getItemKey($0)) }
        guard !remaining.isEmpty else { return nil }
        return remaining.randomElement()
    }
}
