import Foundation
#if canImport(UIKit) && canImport(CoreImage)
import CoreImage
import UIKit

/// Native offline QR code generator using CoreImage with zero third-party dependencies.
public enum QrCodeGenerator {
    private static let context = CIContext()

    /// Generates a razor-sharp QR code `UIImage` for `text` using nearest-neighbor scaling.
    /// Returns `nil` for an empty string or if CoreImage fails to generate the QR code.
    public static func generate(from text: String, scale: CGFloat = 10) -> UIImage? {
        guard !text.isEmpty,
              let data = text.data(using: .utf8),
              let filter = CIFilter(name: "CIQRCodeGenerator") else {
            return nil
        }

        filter.setValue(data, forKey: "inputMessage")
        filter.setValue("M", forKey: "inputCorrectionLevel")

        guard let outputImage = filter.outputImage else {
            return nil
        }

        let safeScale = max(scale, 1)
        let scaledImage = outputImage.transformed(by: CGAffineTransform(scaleX: safeScale, y: safeScale))
        guard let cgImage = context.createCGImage(scaledImage, from: scaledImage.extent) else {
            return nil
        }
        return UIImage(cgImage: cgImage)
    }
}
#endif
