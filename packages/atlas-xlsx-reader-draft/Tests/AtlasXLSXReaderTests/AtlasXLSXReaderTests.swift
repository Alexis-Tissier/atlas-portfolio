import Foundation
import XCTest
import ZIPFoundation
@testable import AtlasXLSXReader

final class AtlasXLSXReaderTests: XCTestCase {
    let packageNS = "http://schemas.openxmlformats.org/package/2006/relationships"
    let officeNS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    let sheetNS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"

    private func archive(_ contents: [String:String]) throws -> Data {
        let zip = try Archive(accessMode: .create)
        for (name, value) in contents.sorted(by: { $0.key < $1.key }) {
            let bytes = Data(value.utf8)
            try zip.addEntry(with: name, type: .file, uncompressedSize: Int64(bytes.count), compressionMethod: .deflate) { pos, count in
                bytes.subdata(in: Int(pos)..<Int(pos)+count)
            }
        }
        return try XCTUnwrap(zip.data)
    }
    private func workbook(sheet: String? = nil, target: String = "tabs/local.xml", mode: String = "", epoch: String = "1") -> [String:String] {
        let defaultSheet = """
        <worksheet xmlns="\(sheetNS)"><sheetData>
        <row r="2"><c r="A2" t="s"><v>0</v></c><c r="C2" t="inlineStr"><is><r><t>Achats </t></r><r><t>locaux</t></r></is></c></row>
        <row r="4"><c r="B4"><v>44500</v></c><c r="C4"><f>SUM(1,2)</f><v>3.00</v></c><c r="D4" t="b"><v>1</v></c></row>
        </sheetData></worksheet>
        """
        return [
            "[Content_Types].xml": """
                <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
                <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
                <Default Extension="xml" ContentType="application/xml"/>
                <Override PartName="/custom/report.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
                </Types>
                """,
            "_rels/.rels":"<Relationships xmlns=\"\(packageNS)\"><Relationship Id=\"work\" Type=\"\(officeNS)/officeDocument\" Target=\"/custom/report.xml\"/></Relationships>",
            "custom/report.xml":"<workbook xmlns=\"\(sheetNS)\" xmlns:r=\"\(officeNS)\"><workbookPr date1904=\"\(epoch)\"/><sheets><sheet name=\"Mouvements €\" sheetId=\"9\" r:id=\"tabA\"/><sheet name=\"Résumé\" sheetId=\"18\" r:id=\"tabB\"/></sheets></workbook>",
            "custom/_rels/report.xml.rels":"<Relationships xmlns=\"\(packageNS)\"><Relationship Id=\"tabA\" Type=\"\(officeNS)/worksheet\" Target=\"\(target)\" \(mode)/><Relationship Id=\"tabB\" Type=\"\(officeNS)/worksheet\" Target=\"../separate/report.xml\"/><Relationship Id=\"rich\" Type=\"\(officeNS)/sharedStrings\" Target=\"refs/strings.xml\"/></Relationships>",
            "custom/refs/strings.xml":"<sst xmlns=\"\(sheetNS)\"><si><r><t>Débit </t></r><r><t>fictif</t></r><rPh sb=\"0\" eb=\"1\"><t>ignored</t></rPh></si></sst>",
            "custom/tabs/local.xml":sheet ?? defaultSheet,
            "separate/report.xml":"<worksheet xmlns=\"\(sheetNS)\"><sheetData><row><c t=\"d\"><v>2026-12-11</v></c><c t=\"str\"><v>résumé</v></c></row></sheetData></worksheet>",
            "custom/not-considered.xml":"not workbook data"
        ]
    }
    func testNamedSheetsRelationshipPathsStringsGapsAndEpoch() throws {
        let book = try AtlasXLSXReader.read(data: archive(workbook()))
        XCTAssertEqual(book.sheets.map(\.name), ["Mouvements €","Résumé"])
        XCTAssertTrue(book.date1904)
        XCTAssertEqual(book.sheets[0].rows, [[],["Débit fictif","","Achats locaux"],[],["","44500","3.00","TRUE"]])
        XCTAssertEqual(book.sheets[1].rows, [["2026-12-11","résumé"]])
        XCTAssertFalse(try AtlasXLSXReader.read(data: archive(workbook(epoch: "0"))).date1904)
    }
    func testRejectsExternalAndEscapingRelationships() throws {
        for target in ["https://example.invalid/sheet.xml","../../escape.xml","%2e%2e/%2e%2e/out.xml"] {
            XCTAssertThrowsError(try AtlasXLSXReader.read(data: archive(workbook(target: target))))
        }
        XCTAssertThrowsError(try AtlasXLSXReader.read(data: archive(workbook(mode: #"TargetMode="External""#))))
    }
    func testRejectsInvalidWorksheetWithoutGuessing() throws {
        func blank(_ content: String) -> String { "<worksheet xmlns=\"\(sheetNS)\"><sheetData>\(content)</sheetData></worksheet>" }
        XCTAssertThrowsError(try AtlasXLSXReader.read(data: archive(workbook(sheet: blank("<row><c><f>1</f></c></row>"))))) {
            XCTAssertEqual($0 as? AtlasXLSXError, .unsupported)
        }
        XCTAssertThrowsError(try AtlasXLSXReader.read(data: archive(workbook(sheet: blank("<row r=\"100001\"/>"))))) {
            XCTAssertEqual($0 as? AtlasXLSXError, .limits)
        }
        XCTAssertThrowsError(try AtlasXLSXReader.read(data: archive(workbook(sheet: blank("<row><c r=\"AMK1\"><v>10</v></c></row>"))))) {
            XCTAssertEqual($0 as? AtlasXLSXError, .limits)
        }
        XCTAssertThrowsError(try AtlasXLSXReader.read(data: archive(workbook(sheet: blank("<row><c t=\"s\"><v>999</v></c></row>"))))) {
            XCTAssertEqual($0 as? AtlasXLSXError, .malformed)
        }
    }
    func testRejectsDTDAndNotZip() throws {
        let xml = "<!DOCTYPE worksheet [<!ENTITY entity 'example'>]><worksheet xmlns=\"\(sheetNS)\"><sheetData/></worksheet>"
        XCTAssertThrowsError(try AtlasXLSXReader.read(data: archive(workbook(sheet: xml))))
        XCTAssertThrowsError(try AtlasXLSXReader.read(data: Data("not an xlsx".utf8))) {
            XCTAssertEqual($0 as? AtlasXLSXError, .unsupported)
        }
    }
}
