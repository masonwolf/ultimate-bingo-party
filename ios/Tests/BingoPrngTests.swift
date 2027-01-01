import XCTest
@testable import UltimateBingoParty

final class BingoPrngTests: XCTestCase {

    // MARK: - Cross-Platform Golden Parity Tests (must match web/shared/prng.js & BingoPrngParityTest.kt)

    func testMatchesWebJsGolden_30Items_FreeSpaceOn() throws {
        let items = (1...30).map { BingoItem(number: $0, label: "Item \($0)") }
        let card = try BingoPrng.generateCardFromSeed(items: items, seed: 482917, freeSpace: true)
        let expected = "3|item 3,9|item 9,13|item 13,21|item 21,29|item 29,6|item 6,12|item 12,17|item 17,23|item 23,27|item 27,1|item 1,10|item 10,FREE,20|item 20,25|item 25,5|item 5,8|item 8,14|item 14,24|item 24,28|item 28,4|item 4,7|item 7,15|item 15,22|item 22,26|item 26"
        XCTAssertEqual(card.signature, expected)
        XCTAssertEqual(card.cells.count, 25)
        XCTAssertTrue(card.cells[12].isFree)
    }

    func testMatchesWebJsGolden_30Items_NoFreeSpace() throws {
        let items = (1...30).map { BingoItem(number: $0, label: "Item \($0)") }
        let card = try BingoPrng.generateCardFromSeed(items: items, seed: 482917, freeSpace: false)
        let expected = "3|item 3,9|item 9,13|item 13,23|item 23,26|item 26,6|item 6,12|item 12,17|item 17,22|item 22,29|item 29,1|item 1,10|item 10,14|item 14,24|item 24,27|item 27,5|item 5,8|item 8,15|item 15,21|item 21,28|item 28,4|item 4,7|item 7,16|item 16,20|item 20,30|item 30"
        XCTAssertEqual(card.signature, expected)
        XCTAssertEqual(card.cells.count, 25)
        XCTAssertFalse(card.cells[12].isFree)
    }

    func testMatchesWebJsGolden_24Items_FreeSpaceOn() throws {
        let items = (1...24).map { BingoItem(number: $0, label: "Spot \($0)") }
        let card = try BingoPrng.generateCardFromSeed(items: items, seed: 912345, freeSpace: true)
        let expected = "2|spot 2,10|spot 10,14|spot 14,15|spot 15,23|spot 23,5|spot 5,8|spot 8,11|spot 11,18|spot 18,24|spot 24,4|spot 4,9|spot 9,FREE,16|spot 16,20|spot 20,1|spot 1,7|spot 7,13|spot 13,19|spot 19,22|spot 22,3|spot 3,6|spot 6,12|spot 12,17|spot 17,21|spot 21"
        XCTAssertEqual(card.signature, expected)
        XCTAssertEqual(card.cells.count, 25)
        XCTAssertTrue(card.cells[12].isFree)
    }

    func testMatchesWebJsGolden_PinnedUnbalancedColumns() throws {
        var items: [BingoItem] = []
        for i in 0..<6 { items.append(BingoItem(number: 100 + i, label: "Lake \(i + 1)", column: 1)) }
        for i in 0..<5 { items.append(BingoItem(number: 200 + i, label: "River \(i + 1)", column: 2)) }
        for i in 0..<4 { items.append(BingoItem(number: 300 + i, label: "Bridge \(i + 1)", column: 3)) }
        for i in 0..<7 { items.append(BingoItem(number: 400 + i, label: "Island \(i + 1)", column: 4)) }
        for i in 0..<5 { items.append(BingoItem(number: 500 + i, label: "Falls \(i + 1)", column: 5)) }

        let card = try BingoPrng.generateCardFromSeed(items: items, seed: 123456, freeSpace: true)
        let expected = "102|lake 3,201|river 2,301|bridge 2,405|island 6,500|falls 1,104|lake 5,202|river 3,300|bridge 1,406|island 7,504|falls 5,105|lake 6,203|river 4,FREE,401|island 2,503|falls 4,103|lake 4,200|river 1,302|bridge 3,402|island 3,501|falls 2,101|lake 2,204|river 5,303|bridge 4,404|island 5,502|falls 3"
        XCTAssertEqual(card.signature, expected)
    }

    // MARK: - verifyCardBingo Tests

    func testVerifyCardBingo_DetectsRow1Bingo() throws {
        let items = (1...30).map { BingoItem(number: $0, label: "Item \($0)") }
        let card = try BingoPrng.generateCardFromSeed(items: items, seed: 482917, freeSpace: true)
        let row1Keys = Set(card.cells.prefix(5).map(\.key))

        let result = try BingoPrng.verifyCardBingo(
            items: items,
            rawSeed: "#482917",
            drawnKeys: row1Keys,
            freeSpace: true,
            paperSeeds: [482917],
            sessionSeeds: [:]
        )

        XCTAssertTrue(result.hasBingo)
        XCTAssertTrue(result.isRegistered)
        XCTAssertEqual(result.sourceLabel, "Paper Card")
        XCTAssertEqual(result.winningLines.map(\.name), ["Row 1 (Across)"])
        XCTAssertEqual(result.totalMatched, 6) // 5 in row 1 + FREE center
        XCTAssertTrue(result.card.cells[0].inWinningLine)
        XCTAssertFalse(result.card.cells[5].inWinningLine)
    }

    func testVerifyCardBingo_DetectsMainDiagonalWithFreeSpace() throws {
        let items = (1...30).map { BingoItem(number: $0, label: "Item \($0)") }
        let card = try BingoPrng.generateCardFromSeed(items: items, seed: 482917, freeSpace: true)
        let diagIndices = [0, 6, 12, 18, 24]
        let drawnKeys = Set(diagIndices.filter { $0 != 12 }.map { card.cells[$0].key })

        let result = try BingoPrng.verifyCardBingo(
            items: items,
            rawSeed: "482917",
            drawnKeys: drawnKeys,
            freeSpace: true,
            paperSeeds: [],
            sessionSeeds: ["482917": IssuedSeedEntry(source: "mobile")]
        )

        XCTAssertTrue(result.hasBingo)
        XCTAssertTrue(result.isRegistered)
        XCTAssertEqual(result.sourceLabel, "Phone Card")
        XCTAssertEqual(result.winningLines.map(\.name), ["Main Diagonal (↘)"])
        XCTAssertEqual(result.totalMatched, 5)
    }

    func testVerifyCardBingo_DetectsAntiDiagonal() throws {
        let items = (1...30).map { BingoItem(number: $0, label: "Item \($0)") }
        let card = try BingoPrng.generateCardFromSeed(items: items, seed: 482917, freeSpace: true)
        let antiDiagIndices = [4, 8, 12, 16, 20]
        let drawnKeys = Set(antiDiagIndices.filter { $0 != 12 }.map { card.cells[$0].key })

        let result = try BingoPrng.verifyCardBingo(
            items: items,
            rawSeed: "482917",
            drawnKeys: drawnKeys,
            freeSpace: true,
            paperSeeds: [],
            sessionSeeds: [:]
        )

        XCTAssertTrue(result.hasBingo)
        XCTAssertTrue(result.isRegistered)
        XCTAssertNil(result.sourceLabel)
        XCTAssertEqual(result.winningLines.map(\.name), ["Anti-Diagonal (↙)"])
    }

    func testVerifyCardBingo_DetectsMultipleWinningLines() throws {
        let items = (1...30).map { BingoItem(number: $0, label: "Item \($0)") }
        let card = try BingoPrng.generateCardFromSeed(items: items, seed: 482917, freeSpace: true)
        let indices = Set([0, 1, 2, 3, 4, 5, 10, 15, 20])
        let drawnKeys = Set(indices.map { card.cells[$0].key })

        let result = try BingoPrng.verifyCardBingo(
            items: items,
            rawSeed: "482917",
            drawnKeys: drawnKeys,
            freeSpace: true,
            paperSeeds: [482917],
            sessionSeeds: [:]
        )

        XCTAssertTrue(result.hasBingo)
        XCTAssertEqual(result.winningLines.count, 2)
        let names = Set(result.winningLines.map(\.name))
        XCTAssertTrue(names.contains("Row 1 (Across)"))
        XCTAssertTrue(names.contains("Column 1 (Vertical)"))
    }

    func testVerifyCardBingo_RejectsUnregisteredSeedWhenLedgerExists() throws {
        let items = (1...30).map { BingoItem(number: $0, label: "Item \($0)") }
        let card = try BingoPrng.generateCardFromSeed(items: items, seed: 482917, freeSpace: true)
        let row1Keys = Set(card.cells.prefix(5).map(\.key))

        let result = try BingoPrng.verifyCardBingo(
            items: items,
            rawSeed: "482917",
            drawnKeys: row1Keys,
            freeSpace: true,
            paperSeeds: [999999],
            sessionSeeds: [:]
        )

        XCTAssertFalse(result.isRegistered)
        XCTAssertFalse(result.hasBingo)
        XCTAssertEqual(result.winningLines.map(\.name), ["Row 1 (Across)"])
    }

    func testVerifyCardBingo_ThrowsInvalidSeed() {
        let items = (1...30).map { BingoItem(number: $0, label: "Item \($0)") }
        XCTAssertThrowsError(
            try BingoPrng.verifyCardBingo(
                items: items,
                rawSeed: "not-a-seed",
                drawnKeys: [],
                freeSpace: true,
                paperSeeds: [],
                sessionSeeds: [:]
            )
        ) { error in
            XCTAssertEqual(error as? BingoPrngError, .invalidSeed)
        }
    }

    func testVerifyCardBingo_ThrowsInsufficientItems() {
        let items = (1...10).map { BingoItem(number: $0, label: "Item \($0)") }
        XCTAssertThrowsError(
            try BingoPrng.verifyCardBingo(
                items: items,
                rawSeed: "123",
                drawnKeys: [],
                freeSpace: true,
                paperSeeds: [],
                sessionSeeds: [:]
            )
        ) { error in
            XCTAssertEqual(error as? BingoPrngError, .insufficientItems(needed: 24, actual: 10))
        }
    }

    // MARK: - Helper Utilities

    func testParseSeedInput() {
        XCTAssertEqual(BingoPrng.parseSeedInput("#482917"), 482917)
        XCTAssertEqual(BingoPrng.parseSeedInput("Card 42"), 42)
        XCTAssertEqual(BingoPrng.parseSeedInput("  0  "), 0)
        XCTAssertNil(BingoPrng.parseSeedInput(""))
        XCTAssertNil(BingoPrng.parseSeedInput(nil))
        XCTAssertNil(BingoPrng.parseSeedInput("abc"))
        // Value above UInt32.max (0xFFFFFFFF = 4294967295) should be rejected
        XCTAssertNil(BingoPrng.parseSeedInput("4294967296"))
        XCTAssertNil(BingoPrng.parseSeedInput("-"))
        XCTAssertEqual(BingoPrng.parseSeedInput("4294967295"), 4294967295)
    }

    func testResolveColumnShortCodes() {
        XCTAssertEqual(BingoPrng.resolveColumnShortCodes(nil), ["B", "I", "N", "G", "O"])
        XCTAssertEqual(BingoPrng.resolveColumnShortCodes([]), ["B", "I", "N", "G", "O"])
        XCTAssertEqual(
            BingoPrng.resolveColumnShortCodes(["X", "  ", "Z"]),
            ["X", "I", "Z", "G", "O"]
        )
    }

    func testResolveColumnColors() {
        let defaults = BingoPrng.defaultColumnColors
        XCTAssertEqual(BingoPrng.resolveColumnColors(nil), defaults)
        XCTAssertEqual(
            BingoPrng.resolveColumnColors(["#AABBCC", "invalid", "#123456", "#fff", ""]),
            ["#aabbcc", defaults[1], "#123456", defaults[3], defaults[4]]
        )
    }

    func testDrawRandomUnselected() {
        let items = [
            BingoItem(number: 1, label: "Alpha"),
            BingoItem(number: 2, label: "Beta"),
            BingoItem(number: 3, label: "Gamma")
        ]
        let drawn: Set<String> = ["1|alpha", "3|gamma"]
        let next = BingoPrng.drawRandomUnselected(items: items, drawnKeys: drawn)
        XCTAssertEqual(next?.number, 2)
        XCTAssertEqual(next?.label, "Beta")

        let allDrawn = Set(items.map(BingoPrng.getItemKey))
        XCTAssertNil(BingoPrng.drawRandomUnselected(items: items, drawnKeys: allDrawn))
    }
}
