import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let colorspace = CGColorSpace(name: CGColorSpace.sRGB)!
func color(_ value: Int, _ alpha: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: CGFloat((value >> 16) & 255) / 255,
            green: CGFloat((value >> 8) & 255) / 255,
            blue: CGFloat(value & 255) / 255, alpha: alpha)
}
func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }
func render(_ size: Int) -> CGImage {
    let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: size * 4,
                        space: colorspace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let scalar = CGFloat(size) / 1024
    ctx.scaleBy(x: scalar, y: scalar)
    ctx.setLineJoin(.round)
    ctx.setLineCap(.round)
    let tile = CGPath(roundedRect: CGRect(x: 100, y: 100, width: 824, height: 824),
                      cornerWidth: 199, cornerHeight: 199, transform: nil)
    ctx.addPath(tile)
    ctx.setFillColor(color(0xfcfcfc))
    ctx.fillPath()
    ctx.addPath(tile)
    ctx.setLineWidth(6)
    ctx.setStrokeColor(color(0xdedede))
    ctx.strokePath()
    let center = point(512,512)
    func at(_ side: CGFloat, _ radius: CGFloat) -> CGPoint {
        let angle = CGFloat.pi * 2 * (side / 6) + CGFloat.pi / 2
        return point(center.x + cos(angle)*radius, center.y + sin(angle)*radius)
    }
    func ring(_ radius: CGFloat, _ curve: CGFloat, _ width: CGFloat, _ ink: CGColor) {
        ctx.move(to:at(0,radius))
        for i in 0..<6 {
            let j = CGFloat(i)
            ctx.addQuadCurve(to: at(j+1,radius), control: at(j+0.5,curve*radius))
        }
        ctx.closePath()
        ctx.setLineWidth(width)
        ctx.setStrokeColor(ink)
        ctx.strokePath()
    }
    func dew(_ p: CGPoint, _ radius: CGFloat) {
        let frame = CGRect(x:p.x-radius,y:p.y-radius,width:2*radius,height:2*radius)
        ctx.setFillColor(color(0xffffff))
        ctx.fillEllipse(in:frame)
        ctx.setLineWidth(size > 32 ? 20 : 31)
        ctx.setStrokeColor(color(0x333333))
        ctx.strokeEllipse(in:frame)
    }
    let fine = size > 32
    for i in 0..<6 {
        ctx.move(to:center)
        ctx.addLine(to:at(CGFloat(i),343))
        ctx.setLineWidth(fine ? 18 : 33)
        ctx.setStrokeColor(color(0x4d4d4d))
        ctx.strokePath()
    }
    ring(339,0.65,fine ? 27 : 43,color(0x252525))
    ring(213,0.54,fine ? 21 : 34,color(0x383838))
    dew(center,fine ? 62 : 76)
    if fine {
        dew(at(1,339),33)
        dew(at(5,213),27)
        dew(at(3,339),32)
    }
    return ctx.makeImage()!
}
let root = URL(fileURLWithPath:CommandLine.arguments[1])
for base in [16,32,128,256,512] {
    for factor in [1,2] {
        let url = root.appendingPathComponent("icon_\(base)x\(base)\(factor == 1 ? "" : "@2x").png")
        let output = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString,1,nil)!
        CGImageDestinationAddImage(output,render(base*factor),nil)
        guard CGImageDestinationFinalize(output) else { fatalError("不能写入图标") }
    }
}
