import Foundation
@main struct CheckCSV {
    static func main() throws {
        let header = "date;type;from_account;to_account;account;ticker;quantity;price;fees;amount;note"
        let one = "2024-02-29;buy;;;pea;FICTIF.PA;2;3,20;1;;\"frais; commentaire \"\"test\"\"\""
        let fixture = Data(("\u{feff}"+header+"\r\n"+one+"\r\n").utf8)
        let a = [("a","PEA")], s = [("s","FICTIF.PA")]
        let items = try AtlasLocalCSV.transactions(fixture,accounts:a,securities:s)
        precondition(items.count == 1 && items[0].price == 3.2 && items[0].account == "a")
        precondition(items[0].payload["security_id"] as? String == "s")
        precondition(items[0].note == "frais; commentaire \"test\"")
        let bytes = AtlasLocalCSV.document(rows:[["note","qty"],["=CMD()", "-3.5"],["Ace, inc.", "4"]],trustedNumericColumns:[1])
        let grid = try AtlasLocalCSV.parse(bytes)
        precondition(grid[1] == ["'=CMD()", "-3.5"] && grid[2][0] == "Ace, inc.")
        for invalid in [one.replacingOccurrences(of:"2024-02-29",with:"2026-02-29"),one.replacingOccurrences(of:"FICTIF.PA",with:"MISSING")] {
            do {
                _ = try AtlasLocalCSV.transactions(Data((header+"\n"+invalid).utf8),accounts:a,securities:s)
                fatalError("invalid row accepted")
            } catch AtlasLocalCSVError.row(2,_) {}
        }
        do {
            _ = try AtlasLocalCSV.parse(Data("date,type\n\"unterminated".utf8))
            fatalError("incomplete quotes accepted")
        } catch AtlasLocalCSVError.format {}
        print("CSV grammar, checked routing, leap day and formula escapes passed")
    }
}
