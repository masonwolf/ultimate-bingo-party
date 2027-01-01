import SwiftUI

/// Color palette matching Android's `Theme.kt` for Ultimate Bingo Party.
public enum BingoColors {
    public static let bg = Color(hex: "#0B1020")
    public static let card = Color(hex: "#121A2F")
    public static let elevated = Color(hex: "#192440")
    public static let border = Color(hex: "#253357")
    public static let text = Color(hex: "#F1F5F9")
    public static let muted = Color(hex: "#94A3B8")
    public static let primary = Color(hex: "#3B82F6")
    public static let success = Color(hex: "#10B981")
    public static let warn = Color(hex: "#F59E0B")
    public static let danger = Color(hex: "#EF4444")
}

public extension Color {
    /// Initializes a `Color` from a hex string such as `#0B1020`, `0B1020`, or `#RGB`.
    init(hex: String) {
        let cleaned = hex
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "#", with: "")

        var rgb: UInt64 = 0
        Scanner(string: cleaned).scanHexInt64(&rgb)

        let r, g, b, a: Double
        switch cleaned.count {
        case 3:
            r = Double(((rgb >> 8) & 0xF) * 17) / 255.0
            g = Double(((rgb >> 4) & 0xF) * 17) / 255.0
            b = Double((rgb & 0xF) * 17) / 255.0
            a = 1.0
        case 6:
            r = Double((rgb >> 16) & 0xFF) / 255.0
            g = Double((rgb >> 8) & 0xFF) / 255.0
            b = Double(rgb & 0xFF) / 255.0
            a = 1.0
        case 8:
            a = Double((rgb >> 24) & 0xFF) / 255.0
            r = Double((rgb >> 16) & 0xFF) / 255.0
            g = Double((rgb >> 8) & 0xFF) / 255.0
            b = Double(rgb & 0xFF) / 255.0
        default:
            r = 0.0
            g = 0.0
            b = 0.0
            a = 1.0
        }

        self.init(.sRGB, red: r, green: g, blue: b, opacity: a)
    }
}

/// Returns a high-contrast foreground color (dark slate or near-white) for the given background hex color.
public func contrastTextColor(forHex hex: String) -> Color {
    let cleaned = hex
        .trimmingCharacters(in: .whitespacesAndNewlines)
        .replacingOccurrences(of: "#", with: "")

    guard cleaned.count == 6 || cleaned.count == 3 else {
        return Color(hex: "#0F172A")
    }

    var rgb: UInt64 = 0
    Scanner(string: cleaned).scanHexInt64(&rgb)

    let r, g, b: Double
    if cleaned.count == 3 {
        r = Double(((rgb >> 8) & 0xF) * 17) / 255.0
        g = Double(((rgb >> 4) & 0xF) * 17) / 255.0
        b = Double((rgb & 0xF) * 17) / 255.0
    } else {
        r = Double((rgb >> 16) & 0xFF) / 255.0
        g = Double((rgb >> 8) & 0xFF) / 255.0
        b = Double(rgb & 0xFF) / 255.0
    }

    // Relative luminance approximation (ITU-R BT.601 / sRGB perceived brightness)
    let luminance = 0.299 * r + 0.587 * g + 0.114 * b
    return luminance > 0.55 ? Color(hex: "#0F172A") : Color(hex: "#F8FAFC")
}
