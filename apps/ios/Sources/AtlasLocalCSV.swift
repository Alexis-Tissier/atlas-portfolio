import Foundation

enum AtlasLocalCSVError: LocalizedError, Equatable {
    case file, format, header, size, row(Int, String)
    var errorDescription: String? {
        switch self {
        case .file: return "Ouvre un fichier CSV encodé en UTF-8."
        case .format: return "Le fichier CSV contient des guillemets mal fermés."
        case .header: return "En-tête CSV inconnu : les colonnes date et type sont requises."
        case .size: return "Ce fichier dépasse la limite de l’import iPhone. Aucune ligne n’a été envoyée."
        case .row(let line, let problem): return "Ligne \(line) : \(problem)."
        }
    }
}

struct AtlasLocalCSV {
    static func parse(_ data: Data) throws -> [[String]] {
        guard data.count <= 2_000_000 else { throw AtlasLocalCSVError.size }
        guard let decoded = String(data: data, encoding: .utf8), !decoded.contains("\0") else { throw AtlasLocalCSVError.file }
        let text = (decoded.first == "\u{feff}" ? String(decoded.dropFirst()) : decoded)
            .replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        var candidates: [Character: Int] = [",": 0, ";": 0, "\t": 0]
        var quoted = false
        for c in text {
            if c == "\"" { quoted.toggle() }
            else if c == "\n" && !quoted { break }
            else if !quoted, let count = candidates[c] { candidates[c] = count + 1 }
        }
        let preferred: [Character] = [",", ";", "\t"]
        let sep = preferred.reduce(preferred[0]) { a, b in (candidates[b] ?? 0) > (candidates[a] ?? 0) ? b : a }
        enum State { case start, bare, quoted, rightQuote }
        var state = State.start
        var rows: [[String]] = [], row: [String] = [], field = ""
        func cell() { row.append(field); field = ""; state = .start }
        func endRow() { cell(); rows.append(row); row = [] }
        for c in text {
            switch state {
            case .start:
                if c == "\"" { state = .quoted }
                else if c == sep { cell() }
                else if c == "\n" { endRow() }
                else { field.append(c); state = .bare }
            case .bare:
                if c == sep { cell() }
                else if c == "\n" { endRow() }
                else if c == "\"" { throw AtlasLocalCSVError.format }
                else { field.append(c) }
            case .quoted:
                if c == "\"" { state = .rightQuote }
                else { field.append(c) }
            case .rightQuote:
                if c == "\"" { field.append(c); state = .quoted }
                else if c == sep { cell() }
                else if c == "\n" { endRow() }
                else { throw AtlasLocalCSVError.format }
            }
        }
        if case .quoted = state { throw AtlasLocalCSVError.format }
        if !row.isEmpty || !field.isEmpty || state != .start { endRow() }
        return rows
    }

    private static let locale = Locale(identifier: "fr_FR")
    static func key(_ value: String) -> String {
        value.trimmingCharacters(in: .whitespacesAndNewlines)
            .folding(options: [.diacriticInsensitive, .caseInsensitive], locale: locale)
            .split(whereSeparator: { $0.isWhitespace }).joined(separator: " ").lowercased()
    }
    private static func safeDay(_ token: String) -> String? {
        let chunks = token.split(separator: "-", omittingEmptySubsequences: false)
        guard chunks.count == 3, chunks[0].count == 4, chunks[1].count == 2, chunks[2].count == 2,
              let y = Int(chunks[0]), let m = Int(chunks[1]), let d = Int(chunks[2]), y > 0 else { return nil }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        guard let date = cal.date(from: DateComponents(year:y,month:m,day:d)),
              cal.dateComponents([.year,.month,.day], from: date) == DateComponents(year:y,month:m,day:d) else { return nil }
        return token
    }
    private static func number(_ token: String, _ line: Int, _ name: String) throws -> Double? {
        let t = token.filter { !$0.isWhitespace }.replacingOccurrences(of: ",", with: ".")
        if t.isEmpty { return nil }
        guard let v = Double(t), v.isFinite, abs(v) <= 1_000_000_000 else {
            throw AtlasLocalCSVError.row(line, name + " invalide")
        }
        return v
    }

    struct Item {
        let line: Int
        let date: String
        let kind: String
        let account: String?
        let from: String?
        let to: String?
        let security: String?
        let quantity: Double?
        let price: Double?
        let fees: Double?
        let amount: Double?
        let note: String?

        var payload: [String: Any] {
            var p: [String: Any] = ["date":date,"transaction_type":kind]
            p["account_id"] = account
            p["from_account_id"] = from
            p["to_account_id"] = to
            p["security_id"] = security
            p["quantity"] = quantity
            p["price"] = price
            p["fees"] = fees
            p["amount"] = amount
            p["note"] = note
            return p
        }
    }
    static let transactionsHeader = ["date","type","from_account","to_account","account","ticker","quantity","price","fees","amount","note"]

    static func transactions(_ input: Data, accounts: [(id:String, name:String)], securities: [(id:String, ticker:String)]) throws -> [Item] {
        let sheet = try parse(input)
        guard let headerIndex = sheet.firstIndex(where: { !$0.allSatisfy{key($0).isEmpty} }) else { throw AtlasLocalCSVError.header }
        var header: [String: Int] = [:]
        for (i,k) in sheet[headerIndex].map(key).enumerated() where !k.isEmpty {
            guard header.updateValue(i,forKey:k) == nil else { throw AtlasLocalCSVError.header }
        }
        guard header["date"] != nil, header["type"] != nil else { throw AtlasLocalCSVError.header }
        var items: [Item] = []
        for (rowIndex,r) in sheet.enumerated().dropFirst(headerIndex+1) {
            let line = rowIndex+1
            if r.allSatisfy({key($0).isEmpty}) { continue }
            func cell(_ k:String) -> String {
                guard let i = header[k], r.indices.contains(i) else { return "" }
                return r[i].trimmingCharacters(in: .whitespacesAndNewlines)
            }
            func lookup(_ token: String, _ pairs: [(id:String,name:String)], _ label: String) throws -> String? {
                if token.isEmpty { return nil }
                let matches = pairs.filter { $0.id == token || key($0.name) == key(token) }
                guard matches.count == 1 else { throw AtlasLocalCSVError.row(line, label + " introuvable ou ambigu") }
                return matches[0].id
            }
            guard let date = safeDay(cell("date")) else { throw AtlasLocalCSVError.row(line,"date invalide, format AAAA-MM-JJ") }
            let kind = key(cell("type"))
            guard ["buy","sell","deposit","withdrawal","transfer","dividend","fee"].contains(kind) else {
                throw AtlasLocalCSVError.row(line,"type non importable")
            }
            var account = try lookup(cell("account"),accounts,"compte")
            var from = try lookup(cell("from_account"),accounts,"compte source")
            var to = try lookup(cell("to_account"),accounts,"compte destination")
            let security = try lookup(cell("ticker"),securities.map{($0.id,$0.ticker)},"ticker")
            let quantity = try number(cell("quantity"),line,"quantité")
            let price = try number(cell("price"),line,"cours")
            let fees = try number(cell("fees"),line,"frais") ?? 0
            let amount = try number(cell("amount"),line,"montant")
            guard fees >= 0 else { throw AtlasLocalCSVError.row(line,"frais négatifs") }
            if kind == "buy" || kind == "sell" {
                guard account != nil, security != nil, let q = quantity, let v = price, q > 0, v > 0,
                      kind != "sell" || q*v > fees else { throw AtlasLocalCSVError.row(line,"compte, titre, cours ou quantité invalide") }
                from = nil; to = nil
            } else {
                guard let amount, amount > 0 else { throw AtlasLocalCSVError.row(line,"montant non positif") }
                switch kind {
                case "deposit", "dividend":
                    guard let destination = to ?? account else { throw AtlasLocalCSVError.row(line,"destination obligatoire") }
                    account = destination; from = nil; to = destination
                case "withdrawal", "fee":
                    guard let source = from ?? account else { throw AtlasLocalCSVError.row(line,"source obligatoire") }
                    account = source; from = source; to = nil
                case "transfer":
                    guard let from, let to, from != to else { throw AtlasLocalCSVError.row(line,"deux comptes distincts sont requis") }
                    account = nil
                default: break
                }
            }
            let note = cell("note")
            guard note.count <= 500 else { throw AtlasLocalCSVError.row(line,"note trop longue") }
            items.append(Item(line:line,date:date,kind:kind,account:account,from:from,to:to,security:security,
                              quantity:quantity,price:price,fees:fees,amount:amount,note:note.isEmpty ? nil : note))
            guard items.count <= 2500 else { throw AtlasLocalCSVError.size }
        }
        guard !items.isEmpty else { throw AtlasLocalCSVError.header }
        let issue = try JSONSerialization.data(withJSONObject:["rows":items.map(\.payload)])
        guard issue.count <= 2_097_152 else { throw AtlasLocalCSVError.size }
        return items
    }

    static func document(rows: [[String]], trustedNumericColumns: Set<Int> = []) -> Data {
        func escape(_ raw: String, _ index:Int) -> String {
            var s = raw
            let first = s.drop(while: { $0.isWhitespace }).first
            if !trustedNumericColumns.contains(index), first.map({ "=+-@".contains($0) }) == true {
                s = "'" + s
            }
            return "\"" + s.replacingOccurrences(of: "\"", with: "\"\"") + "\""
        }
        let text = "\u{feff}" + rows.map { $0.enumerated().map { escape($0.element,$0.offset) }.joined(separator:",") }
            .joined(separator:"\r\n") + "\r\n"
        return Data(text.utf8)
    }
}
