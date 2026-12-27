import Foundation
import PDFKit

// This tool receives bytes on standard input, never a path, URL or command
// from a document. It does not load macros, images or linked documents.
guard CommandLine.arguments.count == 3, let limit = Int(CommandLine.arguments[2]),
      (1...60000).contains(limit) else { exit(2) }
let kind = CommandLine.arguments[1]
let input = FileHandle.standardInput.readDataToEndOfFile()

final class Output {
    let limit: Int
    init(limit: Int) { self.limit = limit }
    var text = ""
    var truncated = false
    private var length = 0
    func append(_ value: String) {
        if value.isEmpty || truncated { return }
        if length + value.utf16.count > limit {
            // Avoid breaking an emoji in two at the UTF-16 boundary.
            let prefix = value.utf16.prefix(limit - length)
            text += String(decoding: prefix.dropLast(prefix.last.map { (0xD800...0xDBFF).contains($0) } == true ? 1 : 0), as: UTF16.self)
            truncated = true
        } else {
            length += value.utf16.count
            text += value
        }
    }
}

final class Office: NSObject, XMLParserDelegate {
    let output: Output
    private var part = 0
    private var shared: [String] = []
    private var collecting = false
    private var cell = "", value = "", cellType = ""
    private var partStart = true
    private var lineStart = true
    private var elementBudget = 1500000

    init(_ output: Output) { self.output = output }

    func read(_ data: Data, part: Int) {
        self.part = part
        partStart = true
        lineStart = true
        collecting = false
        let xml = XMLParser(data: data)
        xml.shouldProcessNamespaces = true
        xml.shouldResolveExternalEntities = false
        xml.externalEntityResolvingPolicy = .never
        xml.delegate = self
        if !xml.parse() && !output.truncated { exit(2) }
    }

    private func write(_ str: String) {
        if str.isEmpty { return }
        if partStart {
            if str.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return }
            if !output.text.isEmpty { output.append("\n\n") }
            if kind == "pptx" { output.append("【幻灯片 \(part)】\n") }
            if kind == "xlsx" { output.append("【工作表 \(part)】\n") }
            partStart = false
        }
        output.append(str)
    }

    func parser(_ parser: XMLParser, didStartElement name: String,
                namespaceURI: String?, qualifiedName: String?,
                attributes attrs: [String: String]) {
        elementBudget -= 1
        if output.truncated || elementBudget < 0 { parser.abortParsing(); return }
        if kind == "xlsx" {
            switch name {
            case "si": value = ""
            case "c":
                value = ""
                cell = attrs["r"] ?? ""
                cellType = attrs["t"] ?? ""
            case "t", "v": collecting = true
            case "row": lineStart = true
            default: break
            }
        } else {
            switch name {
            case "t": collecting = true
            case "tab": write("\t")
            case "br", "cr": write("\n")
            default: break
            }
        }
    }

    func parser(_ parser: XMLParser, foundCharacters str: String) {
        if !collecting { return }
        if kind == "xlsx" { value += str } else { write(str) }
    }

    func parser(_ parser: XMLParser, foundCDATA data: Data) {
        self.parser(parser, foundCharacters: String(decoding: data, as: UTF8.self))
    }

    func parser(_ parser: XMLParser, didEndElement name: String,
                namespaceURI: String?, qualifiedName: String?) {
        if kind != "xlsx" {
            if name == "t" { collecting = false }
            if name == "p" { write("\n") }
            return
        }
        switch name {
        case "t", "v": collecting = false
        case "si":
            if shared.count >= 250000 { parser.abortParsing(); return }
            shared.append(value)
        case "c":
            if cellType == "s", let i = Int(value), shared.indices.contains(i) { value = shared[i] }
            if cellType == "b" { value = value == "1" ? "TRUE" : "FALSE" }
            if value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return }
            if !lineStart { write("\t") }
            if !cell.isEmpty { write(cell + "=") }
            write(value)
            lineStart = false
        case "row": if !lineStart { write("\n") }
        default: break
        }
    }
}

let output = Output(limit: limit)
var result = [String: Any]()
if kind == "pdf" {
    guard let document = PDFDocument(data: input) else { exit(2) }
    if document.isLocked { exit(3) }
    result["pages"] = document.pageCount
    var read = 0
    for index in 0..<min(1500, document.pageCount) {
        if output.truncated { break }
        autoreleasepool {
            let page = document.page(at: index)?.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !page.isEmpty {
                if !output.text.isEmpty { output.append("\n\n") }
                output.append("【第 \(index + 1) 页】\n\n")
                output.append(page)
            }
        }
        read += 1
    }
    if read < document.pageCount { output.truncated = true }
    result["pagesRead"] = read
} else if ["docx", "pptx", "xlsx"].contains(kind) {
    var offset = 0
    let reader = Office(output)
    while offset < input.count && !output.truncated {
        guard offset + 8 <= input.count else { exit(2) }
        let part = input[offset..<offset+4].reduce(0) { $0 * 256 + Int($1) }
        let size = input[offset+4..<offset+8].reduce(0) { $0 * 256 + Int($1) }
        offset += 8
        guard size > 0, offset + size <= input.count else { exit(2) }
        autoreleasepool {
            reader.read(input.subdata(in: offset..<offset+size), part: part)
        }
        offset += size
    }
} else { exit(2) }
result["text"] = output.text
result["truncated"] = output.truncated
let data = try JSONSerialization.data(withJSONObject: result)
FileHandle.standardOutput.write(data)
