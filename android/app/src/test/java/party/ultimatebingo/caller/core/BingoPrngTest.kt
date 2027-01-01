package party.ultimatebingo.caller.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BingoPrngTest {

    private fun makeItems(count: Int, prefix: String = "Item"): List<BingoItem> =
        (1..count).map { BingoItem(number = it, label = "$prefix $it") }

    // ---- Constants & Mulberry32 ----

    @Test
    fun defaultConstants_matchWebSpec() {
        assertEquals(listOf("B", "I", "N", "G", "O"), BingoPrng.DEFAULT_COLUMN_CODES)
        assertEquals(
            listOf("#fca5a5", "#fdba74", "#fef08a", "#86efac", "#93c5fd"),
            BingoPrng.DEFAULT_COLUMN_COLORS
        )
        assertEquals(12, BingoPrng.WINNING_LINES.size)
        assertEquals(5, BingoPrng.WINNING_LINES.count { it.type == "across" })
        assertEquals(5, BingoPrng.WINNING_LINES.count { it.type == "vertical" })
        assertEquals(2, BingoPrng.WINNING_LINES.count { it.type == "diagonal" })
    }

    @Test
    fun mulberry32_matchesWebJsGoldenSequence() {
        val rng = BingoPrng.Mulberry32(42L)
        assertEquals(0.6011037519201636, rng.nextDouble(), 1e-15)
        assertEquals(0.44829055899754167, rng.nextDouble(), 1e-15)
        assertEquals(0.8524657934904099, rng.nextDouble(), 1e-15)
    }

    @Test
    fun mulberry32_isDeterministicAndBounded() {
        val a = BingoPrng.Mulberry32(0xFFFFFFFFL)
        val b = BingoPrng.Mulberry32(-1L) // same lower 32 bits
        repeat(50) {
            val va = a.nextDouble()
            val vb = b.nextDouble()
            assertEquals(va, vb, 0.0)
            assertTrue("expected >= 0, got $va", va >= 0.0)
            assertTrue("expected < 1, got $va", va < 1.0)
        }
    }

    // ---- Keying, pinning & normalization ----

    @Test
    fun getItemKey_trimsAndLowercasesLabel() {
        assertEquals("7|hello world", BingoPrng.getItemKey(BingoItem(7, "  Hello World  ")))
        assertEquals("0|", BingoPrng.getItemKey(BingoItem(0, "   ")))
    }

    @Test
    fun getPinnedColumn_validatesRange1To5() {
        assertNull(BingoPrng.getPinnedColumn(BingoItem(1, "A", column = null)))
        assertNull(BingoPrng.getPinnedColumn(BingoItem(1, "A", column = 0)))
        assertNull(BingoPrng.getPinnedColumn(BingoItem(1, "A", column = 6)))
        assertNull(BingoPrng.getPinnedColumn(BingoItem(1, "A", column = -2)))
        for (c in 1..5) {
            assertEquals(c, BingoPrng.getPinnedColumn(BingoItem(1, "A", column = c)))
        }
    }

    @Test
    fun normalizeLibrary_sortsByNumberThenLabelCaseInsensitiveThenCase() {
        val items = listOf(
            BingoItem(2, "beta"),
            BingoItem(1, "zeta"),
            BingoItem(1, "alpha"),
            BingoItem(1, "Alpha")
        )
        val sorted = BingoPrng.normalizeLibrary(items)
        assertEquals(
            listOf("1|Alpha", "1|alpha", "1|zeta", "2|beta"),
            sorted.map { "${it.number}|${it.label}" }
        )
    }

    // ---- Partitioning ----

    @Test
    fun partitionLibraryIntoColumns_24Unpinned_uses55455Split() {
        val part = BingoPrng.partitionLibraryIntoColumns(makeItems(24))
        assertEquals(0, part.pinnedCount)
        assertEquals(listOf(5, 5, 4, 5, 5), part.columns.map { it.size })
        assertEquals(1, part.columnByKey["1|item 1"])
        assertEquals(3, part.columnByKey["14|item 14"])
        assertEquals(5, part.columnByKey["24|item 24"])
    }

    @Test
    fun partitionLibraryIntoColumns_27Unpinned_usesBalancedQuintiles() {
        val part = BingoPrng.partitionLibraryIntoColumns(makeItems(27))
        assertEquals(0, part.pinnedCount)
        assertEquals(listOf(6, 6, 5, 5, 5), part.columns.map { it.size })
    }

    @Test
    fun partitionLibraryIntoColumns_mixedPinnedAndAuto_waterFillsShortestColumns() {
        val items = buildList {
            for (i in 1..6) add(BingoItem(i, "P$i", column = 1))
            for (i in 7..26) add(BingoItem(i, "Auto $i"))
        }
        val part = BingoPrng.partitionLibraryIntoColumns(items)
        assertEquals(6, part.pinnedCount)
        // 6 pinned in col 1, 20 auto water-filled into cols 2..5 -> [6, 5, 5, 5, 5]
        assertEquals(listOf(6, 5, 5, 5, 5), part.columns.map { it.size })
        assertEquals(1, part.columnByKey["1|p1"])
        assertEquals(1, part.columnByKey["6|p6"])
    }

    @Test
    fun partitionLibraryIntoColumns_pinnedAndAutoInSameColumn_combinesAndSorts() {
        val items = buildList {
            add(BingoItem(100, "PinnedHigh", column = 1))
            for (i in 1..25) add(BingoItem(i, "Auto $i"))
        }
        val part = BingoPrng.partitionLibraryIntoColumns(items)
        assertEquals(1, part.pinnedCount)
        val col1 = part.columns[0]
        assertTrue(col1.any { it.label == "PinnedHigh" })
        assertTrue(col1.any { it.label.startsWith("Auto") })
        assertEquals(100, col1.last().number)
    }

    @Test
    fun partitionLibraryIntoColumns_allPinned_leavesAutoEmpty() {
        val items = buildList {
            for (c in 1..5) {
                for (i in 1..5) add(BingoItem(c * 10 + i, "C${c}I$i", column = c))
            }
        }
        val part = BingoPrng.partitionLibraryIntoColumns(items)
        assertEquals(25, part.pinnedCount)
        assertEquals(listOf(5, 5, 5, 5, 5), part.columns.map { it.size })
    }

    // ---- Seed parsing & column resolvers ----

    @Test
    fun parseSeedInput_acceptsValidFormatsAndRejectsInvalid() {
        assertEquals(482917L, BingoPrng.parseSeedInput("482917"))
        assertEquals(482917L, BingoPrng.parseSeedInput("  #482917  "))
        assertEquals(482917L, BingoPrng.parseSeedInput("Card #482917"))
        assertEquals(0L, BingoPrng.parseSeedInput("0"))
        assertEquals(0xFFFFFFFFL, BingoPrng.parseSeedInput("4294967295"))
        assertNull(BingoPrng.parseSeedInput(null))
        assertNull(BingoPrng.parseSeedInput(""))
        assertNull(BingoPrng.parseSeedInput("no digits here"))
        assertNull(BingoPrng.parseSeedInput("4294967296")) // > uint32 max
        assertNull(BingoPrng.parseSeedInput("99999999999999999999999999")) // Long overflow
    }

    @Test
    fun resolveColumnShortCodes_fillsDefaultsForMissingOrBlank() {
        assertEquals(BingoPrng.DEFAULT_COLUMN_CODES, BingoPrng.resolveColumnShortCodes(null))
        assertEquals(
            listOf("L", "I", "N", "W", "O"),
            BingoPrng.resolveColumnShortCodes(listOf(" L ", "", "  ", "W"))
        )
    }

    @Test
    fun resolveColumnFullNames_trimsAndPadsToFive() {
        assertEquals(listOf("", "", "", "", ""), BingoPrng.resolveColumnFullNames(null))
        assertEquals(
            listOf("Lakes", "", "Bridges", "", ""),
            BingoPrng.resolveColumnFullNames(listOf(" Lakes ", "", "Bridges"))
        )
    }

    @Test
    fun resolveColumnColors_validatesHexAndLowercases() {
        assertEquals(BingoPrng.DEFAULT_COLUMN_COLORS, BingoPrng.resolveColumnColors(null))
        assertEquals(
            listOf("#aabbcc", "#fdba74", "#fef08a", "#112233", "#93c5fd"),
            BingoPrng.resolveColumnColors(listOf(" #AABBCC ", "red", "#123", "#112233"))
        )
    }

    // ---- Cross-platform PRNG parity (web/shared/prng.js) ----

    @Test
    fun generateCardFromSeed_matchesWebJs_seedZero_freeSpaceTrue() {
        val card = BingoPrng.generateCardFromSeed(makeItems(30), 0L, freeSpace = true)
        val expected = "2|item 2,10|item 10,14|item 14,23|item 23,25|item 25,1|item 1,11|item 11,13|item 13,19|item 19,27|item 27,3|item 3,8|item 8,FREE,24|item 24,30|item 30,4|item 4,9|item 9,18|item 18,20|item 20,28|item 28,5|item 5,12|item 12,17|item 17,21|item 21,29|item 29"
        assertEquals(expected, card.signature)
        assertEquals(0L, card.seed)
        assertTrue(card.freeSpace)
        assertEquals("FREE", card.cells[12].label)
        assertTrue(card.cells[12].isFree)
        assertNull(card.cells[12].number)
    }

    @Test
    fun generateCardFromSeed_matchesWebJs_seedMaxUint32_freeSpaceFalse() {
        val card = BingoPrng.generateCardFromSeed(makeItems(30), 0xFFFFFFFFL, freeSpace = false)
        val expected = "6|item 6,10|item 10,18|item 18,23|item 23,30|item 30,2|item 2,11|item 11,14|item 14,24|item 24,25|item 25,5|item 5,7|item 7,16|item 16,21|item 21,26|item 26,1|item 1,9|item 9,13|item 13,22|item 22,27|item 27,4|item 4,12|item 12,17|item 17,19|item 19,29|item 29"
        assertEquals(expected, card.signature)
        assertEquals(0xFFFFFFFFL, card.seed)
        assertFalse(card.freeSpace)
        assertFalse(card.cells[12].isFree)
    }

    @Test
    fun generateCardFromSeed_matchesWebJs_mixedPinnedAndAuto_freeSpaceTrue() {
        val items = buildList {
            for (i in 1..6) add(BingoItem(i, "P$i", column = 1))
            for (i in 7..26) add(BingoItem(i, "Auto $i"))
        }
        val card = BingoPrng.generateCardFromSeed(items, 77777L, freeSpace = true, freeText = "   ")
        val expected = "2|p2,11|auto 11,13|auto 13,19|auto 19,25|auto 25,6|p6,9|auto 9,16|auto 16,17|auto 17,22|auto 22,4|p4,8|auto 8,FREE,20|auto 20,23|auto 23,3|p3,10|auto 10,15|auto 15,18|auto 18,24|auto 24,5|p5,7|auto 7,14|auto 14,21|auto 21,26|auto 26"
        assertEquals(expected, card.signature)
        // Blank freeText falls back to "FREE"
        assertEquals("FREE", card.cells[12].label)
    }

    @Test
    fun generateCardFromSeed_customFreeText() {
        val card = BingoPrng.generateCardFromSeed(makeItems(24), 123L, freeSpace = true, freeText = "WILD")
        assertEquals("WILD", card.cells[12].label)
    }

    @Test(expected = IllegalArgumentException::class)
    fun generateCardFromSeed_throwsWhenFewerThan24ItemsWithFreeSpace() {
        BingoPrng.generateCardFromSeed(makeItems(23), 1L, freeSpace = true)
    }

    @Test(expected = IllegalArgumentException::class)
    fun generateCardFromSeed_throwsWhenFewerThan25ItemsWithoutFreeSpace() {
        BingoPrng.generateCardFromSeed(makeItems(24), 1L, freeSpace = false)
    }

    @Test(expected = IllegalArgumentException::class)
    fun generateCardFromSeed_throwsWhenPinnedColumnHasTooFewItems() {
        val items = buildList {
            for (i in 1..20) add(BingoItem(i, "C1-$i", column = 1))
            for (i in 21..25) add(BingoItem(i, "C2-$i", column = 2))
        }
        // Col 3 has 0 items
        BingoPrng.generateCardFromSeed(items, 1L, freeSpace = true)
    }

    // ---- Verification: all 12 winning lines, multi-line, ledger & freeSpace ----

    @Test
    fun verifyCardBingo_detectsAll12WinningLinesIndividually() {
        val items = makeItems(30)
        val seed = 482917L
        val card = BingoPrng.generateCardFromSeed(items, seed, freeSpace = false)

        for (line in BingoPrng.WINNING_LINES) {
            val drawn = line.indices.map { card.cells[it].key }.toSet()
            val result = BingoPrng.verifyCardBingo(
                items = items,
                rawSeed = seed.toString(),
                drawnKeys = drawn,
                freeSpace = false,
                paperSeeds = emptySet(),
                sessionSeeds = emptyMap()
            )
            assertTrue("Line ${line.name} should win", result.hasBingo)
            assertTrue("Empty ledger should allow any card", result.isRegistered)
            assertNull(result.sourceLabel)
            assertEquals(listOf(line.name), result.winningLines.map { it.name })
            assertEquals(5, result.totalMatched)
            for (idx in line.indices) {
                assertTrue(result.card.cells[idx].inWinningLine)
                assertTrue(result.card.cells[idx].matched)
            }
        }
    }

    @Test
    fun verifyCardBingo_detectsMultiLineWinWithFreeSpace() {
        val items = makeItems(30)
        val seed = 482917L
        val card = BingoPrng.generateCardFromSeed(items, seed, freeSpace = true)
        // Row 3 + Column 3 + both diagonals (center is FREE)
        val indices = (listOf(10, 11, 13, 14) + listOf(2, 7, 17, 22) + listOf(0, 6, 18, 24) + listOf(4, 8, 16, 20)).toSet()
        val drawn = indices.map { card.cells[it].key }.toSet()

        val result = BingoPrng.verifyCardBingo(
            items = items,
            rawSeed = "Card #$seed",
            drawnKeys = drawn,
            freeSpace = true,
            paperSeeds = emptySet(),
            sessionSeeds = mapOf(seed.toString() to IssuedSeedEntry(source = "mobile"))
        )
        assertTrue(result.hasBingo)
        assertTrue(result.isRegistered)
        assertEquals("Phone Card", result.sourceLabel)
        assertEquals(4, result.winningLines.size)
        assertEquals(
            setOf("Row 3 (Across)", "Column 3 (Vertical)", "Main Diagonal (↘)", "Anti-Diagonal (↙)"),
            result.winningLines.map { it.name }.toSet()
        )
        assertEquals(17, result.totalMatched) // 16 drawn + FREE center
    }

    @Test
    fun verifyCardBingo_handlesPaperAndUnregisteredSeedsAndInvalidLedgerKeys() {
        val items = makeItems(30)
        val seed = 482917L
        val card = BingoPrng.generateCardFromSeed(items, seed, freeSpace = true)
        val row1 = card.cells.take(5).map { it.key }.toSet()

        val sessionPaper = BingoPrng.verifyCardBingo(
            items = items,
            rawSeed = seed.toString(),
            drawnKeys = row1,
            freeSpace = true,
            paperSeeds = emptySet(),
            sessionSeeds = mapOf(
                "not-a-number" to IssuedSeedEntry(source = "mobile"),
                "0" to IssuedSeedEntry(source = "mobile"),
                seed.toString() to IssuedSeedEntry(source = "paper")
            )
        )
        assertTrue(sessionPaper.isRegistered)
        assertTrue(sessionPaper.hasBingo)
        assertEquals("Paper Card", sessionPaper.sourceLabel)

        val paperSetHit = BingoPrng.verifyCardBingo(
            items = items,
            rawSeed = seed.toString(),
            drawnKeys = row1,
            freeSpace = true,
            paperSeeds = setOf(seed),
            sessionSeeds = emptyMap()
        )
        assertTrue(paperSetHit.isRegistered)
        assertTrue(paperSetHit.hasBingo)
        assertEquals("Paper Card", paperSetHit.sourceLabel)

        val unregistered = BingoPrng.verifyCardBingo(
            items = items,
            rawSeed = seed.toString(),
            drawnKeys = row1,
            freeSpace = true,
            paperSeeds = setOf(111111L),
            sessionSeeds = mapOf("222222" to IssuedSeedEntry(source = "mobile"))
        )
        assertFalse(unregistered.isRegistered)
        assertFalse(unregistered.hasBingo)
        assertNull(unregistered.sourceLabel)
        // Winning lines are still populated even when unregistered
        assertEquals(1, unregistered.winningLines.size)
    }

    @Test(expected = IllegalArgumentException::class)
    fun verifyCardBingo_throwsForInvalidSeed() {
        BingoPrng.verifyCardBingo(
            items = makeItems(30),
            rawSeed = "abc",
            drawnKeys = emptySet(),
            freeSpace = true,
            paperSeeds = emptySet(),
            sessionSeeds = emptyMap()
        )
    }

    @Test
    fun verifyCardBingo_noBingoWhenIncomplete() {
        val items = makeItems(30)
        val result = BingoPrng.verifyCardBingo(
            items = items,
            rawSeed = "482917",
            drawnKeys = emptySet(),
            freeSpace = true,
            paperSeeds = emptySet(),
            sessionSeeds = emptyMap()
        )
        assertFalse(result.hasBingo)
        assertTrue(result.winningLines.isEmpty())
        assertEquals(1, result.totalMatched) // only FREE space
    }

    // ---- drawRandomUnselected ----

    @Test
    fun drawRandomUnselected_returnsOnlyUndrawnItemsOrNullWhenExhausted() {
        val items = makeItems(5)
        val drawn = items.take(4).map { BingoPrng.getItemKey(it) }.toSet()
        val picked = BingoPrng.drawRandomUnselected(items, drawn)
        assertNotNull(picked)
        assertEquals(items.last(), picked)

        val allDrawn = items.map { BingoPrng.getItemKey(it) }.toSet()
        assertNull(BingoPrng.drawRandomUnselected(items, allDrawn))
        assertNull(BingoPrng.drawRandomUnselected(emptyList(), emptySet()))
    }
}
