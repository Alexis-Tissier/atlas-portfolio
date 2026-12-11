import Foundation
#if canImport(FoundationXML)
import FoundationXML
#endif
import ZIPFoundation

public struct AtlasWorkbook: Equatable, Sendable {
    public struct Sheet: Equatable, Sendable {
        public let name: String
        public let rows: [[String]]
    }
    public let date1904: Bool
    public let sheets: [Sheet]
}

public enum AtlasXLSXError: Error, Equatable {
    case unsupported, malformed, missingWorkbook, limits
}

/// Read-only OOXML carrier. Numbers and dates are not interpreted for a bank;
/// the caller applies the workbook date epoch and its own import schema.
public enum AtlasXLSXReader {
    private static let maxArchive = 32 * 1024 * 1024
    private static let maxPart = 12 * 1024 * 1024
    private static let maxXML = 40 * 1024 * 1024
    private static let maxEntries = 5000
    private static let maxSheets = 50
    fileprivate static let maxRows = 100_000
    fileprivate static let maxColumns = 1024
    fileprivate static let maxCells = 1_000_000
    fileprivate static let maxText = 32 * 1024

    /// A caller with security-scoped access should coordinate a local read and
    /// pass the bytes. This method never opens the network or writes files.
    public static func read(data: Data) throws -> AtlasWorkbook {
        guard data.count <= maxArchive else { throw AtlasXLSXError.limits }
        guard data.starts(with: [0x50, 0x4B, 0x03, 0x04]) else { throw AtlasXLSXError.unsupported }
        let archive = try Archive(data: data, accessMode: .read)
        var catalog: [String: Entry] = [:]
        for (i, entry) in archive.enumerated() {
            if i >= maxEntries { throw AtlasXLSXError.limits }
            guard entry.type == .file else { continue }
            let path = entry.path
            guard path.utf8.count <= 400, catalog[path] == nil else { throw AtlasXLSXError.malformed }
            catalog[path] = entry
        }
        var expanded = 0
        func part(_ path: String) throws -> Data {
            guard let entry = catalog[path] else { throw AtlasXLSXError.malformed }
            guard entry.uncompressedSize <= UInt64(maxPart) else { throw AtlasXLSXError.limits }
            var output = Data()
            output.reserveCapacity(Int(entry.uncompressedSize))
            let crc = try archive.extract(entry, bufferSize: 64 * 1024, skipCRC32: false) { chunk in
                guard output.count + chunk.count <= maxPart, expanded + chunk.count <= maxXML else {
                    throw AtlasXLSXError.limits
                }
                output.append(chunk); expanded += chunk.count
            }
            guard crc == entry.checksum, UInt64(output.count) == entry.uncompressedSize else { throw AtlasXLSXError.malformed }
            return output
        }
        let package = Relationships()
        try parse(try part("_rels/.rels"), package)
        let books = package.entries.values.filter { $0.kind.hasSuffix("/officeDocument") && !$0.external }
        guard books.count == 1, let office = books.first else { throw AtlasXLSXError.missingWorkbook }
        let workbookPath = try target(office.path, owner: "")
        let workbook = WorkbookParts()
        try parse(try part(workbookPath), workbook)
        guard workbook.sheets.count <= maxSheets else { throw AtlasXLSXError.limits }
        let parent = parentPath(workbookPath)
        let relationPath = (parent.isEmpty ? "" : parent + "/") + "_rels/" + (workbookPath as NSString).lastPathComponent + ".rels"
        let relationships = Relationships()
        try parse(try part(relationPath), relationships)
        let sharedRelations = relationships.entries.values.filter { $0.kind.hasSuffix("/sharedStrings") && !$0.external }
        guard sharedRelations.count <= 1 else { throw AtlasXLSXError.malformed }
        var shared: [String] = []
        if let relation = sharedRelations.first {
            let table = SharedStrings()
            try parse(try part(try target(relation.path, owner: workbookPath)), table)
            shared = table.values
        }

        var sheets: [AtlasWorkbook.Sheet] = []
        var allCells = 0
        var allRows = 0
        var names = Set<String>()
        for item in workbook.sheets {
            guard let relation = relationships.entries[item.id], !relation.external else { throw AtlasXLSXError.malformed }
            if relation.kind.hasSuffix("/chartsheet") || relation.kind.hasSuffix("/dialogsheet") { continue }
            guard relation.kind.hasSuffix("/worksheet"), !item.name.isEmpty, item.name.utf8.count <= 128,
                  names.insert(item.name).inserted else { throw AtlasXLSXError.malformed }
            let parser = Worksheet(shared: shared, limit: maxCells - allCells)
            try parse(try part(try target(relation.path, owner: workbookPath)), parser)
            allCells += parser.cellCount
            allRows += parser.rows.count
            guard allRows <= 200_000 else { throw AtlasXLSXError.limits }
            sheets.append(.init(name: item.name, rows: parser.rows))
        }
        guard !sheets.isEmpty else { throw AtlasXLSXError.unsupported }
        return AtlasWorkbook(date1904: workbook.date1904, sheets: sheets)
    }

    private static func parentPath(_ path: String) -> String {
        path.split(separator: "/").dropLast().joined(separator: "/")
    }

    private static func target(_ target: String, owner: String) throws -> String {
        // Paths resolve only inside this in-memory archive. External schemes,
        // fragments, escaped delimiters and escape from root are refused.
        guard let value = target.removingPercentEncoding, !value.isEmpty,
              !value.contains("\\"), !value.contains(":"), !value.contains("?"), !value.contains("#"),
              !value.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else {
            throw AtlasXLSXError.malformed
        }
        var components = value.hasPrefix("/") ? [] : parentPath(owner).split(separator: "/").map(String.init)
        for part in value.split(separator: "/") {
            if part == "." { continue }
            if part == ".." {
                guard !components.isEmpty else { throw AtlasXLSXError.malformed }
                components.removeLast()
            } else { components.append(String(part)) }
        }
        guard !components.isEmpty else { throw AtlasXLSXError.malformed }
        return components.joined(separator: "/")
    }

    private static func parse(_ raw: Data, _ delegate: XMLPart) throws {
        // Reject DTDs/entities before libxml2 receives bytes. Accept UTF‑8 and
        // BOM-marked UTF‑16; normal Excel files generally use UTF‑8.
        let decoded: String?
        if raw.starts(with: [0xFF,0xFE,0,0]) || raw.starts(with: [0,0,0xFE,0xFF]) {
            throw AtlasXLSXError.unsupported
        } else if raw.starts(with: [0xFF,0xFE]) || raw.starts(with: [0xFE,0xFF]) {
            decoded = String(data: raw, encoding: .utf16)
        } else { decoded = String(data: raw, encoding: .utf8) }
        guard let decoded, !decoded.contains("\0"), !decoded.contains("<!DOCTYPE"), !decoded.contains("<!ENTITY") else {
            throw AtlasXLSXError.malformed
        }
        let p = XMLParser(data: raw)
        p.shouldProcessNamespaces = false
        p.shouldResolveExternalEntities = false
        p.externalEntityResolvingPolicy = .never
        p.delegate = delegate
        let ok = p.parse()
        if let error = delegate.error { throw error }
        guard ok else { throw AtlasXLSXError.malformed }
    }
}

private class XMLPart: NSObject, XMLParserDelegate {
    var error: AtlasXLSXError?
    private var stack: [String] = []
    private var rootNamespaceOK = false
    fileprivate var depth: Int { stack.count }
    fileprivate var parent: String? { stack.dropLast().last }

    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?,
                attributes: [String: String] = [:]) {
        let local = name.split(separator: ":").last.map(String.init) ?? name
        stack.append(local)
        guard stack.count <= 48 else { fail(.limits, parser); return }
        if stack.count == 1 {
            let namespace = name.contains(":") ? attributes["xmlns:" + (name.split(separator: ":").first.map(String.init) ?? "")] : attributes["xmlns"]
            rootNamespaceOK = acceptedNamespaces.contains(namespace ?? "") && local == root
            guard rootNamespaceOK else { fail(.malformed, parser); return }
        }
        start(local, attributes, parser)
    }
    func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
        guard let local = stack.last else { fail(.malformed, parser); return }
        end(local, parser)
        stack.removeLast()
    }
    func parser(_ parser: XMLParser, foundCharacters string: String) { chars(string, parser) }
    func parser(_ parser: XMLParser, foundCDATA CDATABlock: Data) {
        if let s = String(data: CDATABlock, encoding: .utf8) { chars(s, parser) }
        else { fail(.malformed, parser) }
    }
    fileprivate func fail(_ error: AtlasXLSXError, _ parser: XMLParser) { self.error = error; parser.abortParsing() }
    fileprivate var root: String { "" }
    fileprivate var acceptedNamespaces: Set<String> { [
        "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
        "http://purl.oclc.org/ooxml/spreadsheetml/main"
    ] }
    fileprivate func start(_ n: String, _ a: [String:String], _ p: XMLParser) {}
    fileprivate func end(_ n: String, _ p: XMLParser) {}
    fileprivate func chars(_ s: String, _ p: XMLParser) {}
}

private final class Relationships: XMLPart {
    struct Relationship { let path: String; let kind: String; let external: Bool }
    var entries: [String:Relationship] = [:]
    override var root: String { "Relationships" }
    override var acceptedNamespaces: Set<String> { ["http://schemas.openxmlformats.org/package/2006/relationships",
        "http://purl.oclc.org/ooxml/package/relationships"] }

    override func start(_ n: String, _ a: [String:String], _ p: XMLParser) {
        guard n == "Relationship", depth == 2 else { return }
        guard entries.count < 5000, let id = a["Id"], let kind = a["Type"], let target = a["Target"],
              !id.isEmpty, id.utf8.count <= 128, entries[id] == nil else { fail(.malformed,p); return }
        entries[id] = .init(path: target, kind: kind, external: (a["TargetMode"] ?? "") == "External")
    }
}

private final class WorkbookParts: XMLPart {
    var date1904 = false
    var sheets: [(name:String,id:String)] = []
    override var root: String { "workbook" }

    override func start(_ n: String, _ a: [String:String], _ p: XMLParser) {
        if n == "workbookPr", depth == 2, let value = a["date1904"] {
            guard ["1","0","true","false"].contains(value) else { fail(.malformed,p); return }
            date1904 = value == "1" || value == "true"
        }
        if n == "sheet", parent == "sheets", depth == 3 {
            let relationshipIDs = a.filter { $0.key.contains(":") && $0.key.split(separator: ":").last == "id" }.values
            guard sheets.count < 1000, let name = a["name"], relationshipIDs.count == 1,
                  let id = relationshipIDs.first else { fail(.malformed,p); return }
            sheets.append((name,id))
        }
    }
}

private final class SharedStrings: XMLPart {
    var values: [String] = []
    private var current = ""
    private var capturing = false
    override var root: String { "sst" }

    override func start(_ n: String, _ a: [String:String], _ p: XMLParser) {
        if n == "si", depth == 2 { current = "" }
        if n == "t", parent == "si" || parent == "r" { capturing = true }
    }
    override func end(_ n: String, _ p: XMLParser) {
        if n == "t" { capturing = false }
        if n == "si", depth == 2 {
            guard values.count < AtlasXLSXReader.maxCells else { fail(.limits,p); return }
            values.append(current); current = ""
        }
    }
    override func chars(_ s: String, _ p: XMLParser) {
        guard capturing else { return }
        guard current.utf8.count + s.utf8.count <= AtlasXLSXReader.maxText else { fail(.limits,p); return }
        current += s
    }
}

private final class Worksheet: XMLPart {
    override var root: String { "worksheet" }
    private let shared: [String]
    private let limit: Int
    var rows: [[String]] = []
    private(set) var cellCount = 0
    private var currentRow: [String]? = nil
    private var currentType = ""
    private var currentColumn: Int? = nil
    private var currentText = ""
    private var capturing = false
    private var cached = false
    private var seenFormula = false

    init(shared: [String], limit: Int) { self.shared = shared; self.limit = limit }

    override func start(_ n: String, _ a: [String:String], _ p: XMLParser) {
        if n == "row", parent == "sheetData", depth == 3 {
            guard currentRow == nil else { fail(.malformed,p); return }
            let rn: Int
            if let raw = a["r"] {
                guard let parsed = Int(raw) else { fail(.malformed,p); return }
                rn = parsed
            } else { rn = rows.count + 1 }
            guard rn > rows.count else { fail(.malformed,p); return }
            guard rn <= AtlasXLSXReader.maxRows else { fail(.limits,p); return }
            rows.append(contentsOf: repeatElement([], count: rn - rows.count - 1))
            currentRow = []
        } else if n == "c", parent == "row", depth == 4, let row = currentRow {
            guard currentColumn == nil else { fail(.malformed,p); return }
            let column: Int
            if let reference = a["r"] {
                guard let address = Self.address(reference), address.row == rows.count + 1 else { fail(.malformed,p); return }
                column = address.column
            } else { column = row.count }
            guard column >= row.count else { fail(.malformed,p); return }
            guard column < AtlasXLSXReader.maxColumns, column + cellCount < limit else { fail(.limits,p); return }
            currentColumn = column; currentType = a["t"] ?? "n"; currentText = ""; cached = false; seenFormula = false
        } else if currentColumn != nil {
            if n == "f", parent == "c", depth == 5 { seenFormula = true }
            if n == "v", parent == "c", depth == 5 { capturing = true; cached = true }
            if n == "t", currentType == "inlineStr", parent == "is" || parent == "r" { capturing = true }
        }
    }

    override func end(_ n: String, _ p: XMLParser) {
        if n == "v" || n == "t" { capturing = false }
        if n == "c", let col = currentColumn, var row = currentRow, depth == 4 {
            guard !seenFormula || cached else { fail(.unsupported,p); return }
            let display: String
            switch currentType {
            case "s":
                guard let index = Int(currentText.trimmingCharacters(in: .whitespacesAndNewlines)),
                      shared.indices.contains(index) else { fail(.malformed,p); return }
                display = shared[index]
            case "b":
                guard ["0", "1"].contains(currentText) else { fail(.malformed,p); return }
                display = currentText == "1" ? "TRUE" : "FALSE"
            case "n", "str", "inlineStr", "d", "e": display = currentText
            default: fail(.unsupported,p); return
            }
            currentRow = nil // make the value uniquely owned before growing the row
            row.append(contentsOf: repeatElement("", count: col - row.count))
            row.append(display)
            currentRow = row; currentColumn = nil
        } else if n == "row", let row = currentRow, depth == 3 {
            cellCount += row.count
            rows.append(row); currentRow = nil
        }
    }

    override func chars(_ s: String, _ p: XMLParser) {
        guard capturing else { return }
        guard currentText.utf8.count + s.utf8.count <= AtlasXLSXReader.maxText else {
            fail(.limits,p); return
        }
        currentText += s
    }

    private static func address(_ value: String) -> (column:Int,row:Int)? {
        let bytes = value.utf8
        guard (2...12).contains(bytes.count) else { return nil }
        var column = 0
        var row = 0
        var digits = false
        for b in bytes {
            if b >= 65 && b <= 90 && !digits {
                column = column * 26 + Int(b - 64)
                guard column <= 16_384 else { return nil }
            } else if b >= 48 && b <= 57 && column > 0 {
                digits = true
                row = row * 10 + Int(b - 48)
                guard row <= 1_048_576 else { return nil }
            } else { return nil }
        }
        return digits && row > 0 ? (column - 1,row) : nil
    }
}
