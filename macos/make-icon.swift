import AppKit
import CoreGraphics
import Foundation

private let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!

private func color(_ rgb: UInt32, alpha: CGFloat = 1) -> CGColor {
    CGColor(
        colorSpace: colorSpace,
        components: [
            CGFloat((rgb >> 16) & 255) / 255,
            CGFloat((rgb >> 8) & 255) / 255,
            CGFloat(rgb & 255) / 255,
            alpha,
        ]
    )!
}

private func rounded(_ rect: CGRect, radius: CGFloat) -> CGPath {
    CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
}

private func fillGradient(
    _ context: CGContext,
    path: CGPath,
    from startColor: UInt32,
    to endColor: UInt32,
    start: CGPoint,
    end: CGPoint
) {
    let gradient = CGGradient(
        colorsSpace: colorSpace,
        colors: [color(startColor), color(endColor)] as CFArray,
        locations: [0, 1]
    )!
    context.saveGState()
    context.addPath(path)
    context.clip()
    context.drawLinearGradient(gradient, start: start, end: end, options: [
        .drawsBeforeStartLocation, .drawsAfterEndLocation,
    ])
    context.restoreGState()
}

private func stroke(_ context: CGContext, path: CGPath, width: CGFloat, color: CGColor) {
    context.setLineWidth(width)
    context.setStrokeColor(color)
    context.addPath(path)
    context.strokePath()
}

private func iconPNG(pixels: Int) throws -> Data {
    guard let context = CGContext(
        data: nil,
        width: pixels,
        height: pixels,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
        throw CocoaError(.fileWriteUnknown)
    }

    let scale = CGFloat(pixels) / 1024
    context.translateBy(x: 0, y: CGFloat(pixels))
    context.scaleBy(x: scale, y: -scale)

    let tile = CGRect(x: 90, y: 90, width: 844, height: 844)
    let background = rounded(tile, radius: 193)
    fillGradient(
        context, path: background, from: 0x203527, to: 0x0c100d,
        start: CGPoint(x: 200, y: 130), end: CGPoint(x: 805, y: 905)
    )
    stroke(
        context, path: rounded(tile.insetBy(dx: 5, dy: 5), radius: 188),
        width: 9, color: color(0xb5ffc6, alpha: 0.21)
    )

    let back = CGRect(x: 390, y: 392, width: 375, height: 375)
    let backCard = rounded(back, radius: 88)
    fillGradient(
        context, path: backCard, from: 0x28603a, to: 0x132e1c,
        start: CGPoint(x: back.minX, y: back.minY), end: CGPoint(x: back.maxX, y: back.maxY)
    )
    stroke(
        context, path: rounded(back.insetBy(dx: 23, dy: 23), radius: 65),
        width: 46, color: color(0x64d384)
    )

    let front = CGRect(x: 250, y: 250, width: 375, height: 375)
    let frontCard = rounded(front, radius: 85)
    fillGradient(
        context, path: frontCard, from: 0xb5ffc6, to: 0x60ed83,
        start: CGPoint(x: front.minX, y: front.minY), end: CGPoint(x: front.maxX, y: front.maxY)
    )
    stroke(
        context, path: rounded(front.insetBy(dx: 6, dy: 6), radius: 79),
        width: 9, color: color(0xffffff, alpha: 0.25)
    )

    let center = CGPoint(x: front.midX, y: front.midY)
    context.setFillColor(color(0x102819))
    context.fillEllipse(in: CGRect(x: center.x - 47, y: center.y - 47, width: 94, height: 94))

    guard let image = context.makeImage(),
          let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
    else {
        throw CocoaError(.fileWriteUnknown)
    }
    return png
}

guard CommandLine.arguments.count == 2, CommandLine.arguments[1].hasSuffix(".iconset") else {
    FileHandle.standardError.write(Data("Usage: swift make-icon.swift <destination.iconset>\n".utf8))
    exit(2)
}

let destination = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
for points in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let suffix = scale == 2 ? "@2x" : ""
        let file = destination.appendingPathComponent("icon_\(points)x\(points)\(suffix).png")
        try iconPNG(pixels: points * scale).write(to: file)
    }
}
