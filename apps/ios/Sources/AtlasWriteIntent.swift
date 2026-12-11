import Foundation

struct AtlasNewAccount: Codable, Equatable {
    let name: String
    let account_type: String
    let currency: String
    let initial_cash: Double
    let opening_date: String
    let include_in_net_worth: Bool
}

struct AtlasNewCash: Codable, Equatable {
    let transaction_type: String
    let date: String
    let from_account_id: String?
    let to_account_id: String?
    let security_id: String?
    let amount: Double
    let note: String?
}

struct AtlasNewTrade: Codable, Equatable {
    let transaction_type: String
    let date: String
    let account_id: String
    let security_id: String
    let quantity: Double
    let price: Double
    let fees: Double
    let note: String?
}

struct AtlasNewBudgetOperation: Codable, Equatable {
    let account: String
    let date: String
    let merchant: String
    let amountCents: Int
    let category: String
    let nature: String
    let note: String?
}

struct AtlasBudgetEditRecord: Codable, Equatable {
    struct Fields: Codable, Equatable {
        var note: String
        var categoryOverride: String
        var natureOverride: String
        var valid: Bool { note.utf8.count <= 500 && categoryOverride.utf8.count <= 180 && natureOverride.utf8.count <= 180 }

        func patch(id: String, to proposed: Self) -> AtlasBudgetPatch? {
            guard valid, proposed.valid, !id.isEmpty, id.utf8.count <= 256 else { return nil }
            let previous = ["note":note, "categoryOverride":categoryOverride, "natureOverride":natureOverride]
            let next = ["note":proposed.note, "categoryOverride":proposed.categoryOverride, "natureOverride":proposed.natureOverride]
            let pairs = next.filter { previous[$0.key] != $0.value }
            guard !pairs.isEmpty else { return nil }
            return AtlasBudgetPatch(collection: "budget", id: id, expected: previous.filter { pairs[$0.key] != nil }, changes: pairs)
        }
    }

    struct DeleteExpected: Codable, Equatable {
        let note: String
        let categoryOverride: String
        let natureOverride: String
        let date: String
        let merchant: String
        let account: String
        let amountCents: Int
    }

    let fields: Fields
    let canDelete: Bool
    let deleteExpected: DeleteExpected?

    var confirmedDelete: DeleteExpected? {
        guard fields.valid, canDelete, let d = deleteExpected,
              d.note == fields.note, d.categoryOverride == fields.categoryOverride, d.natureOverride == fields.natureOverride,
              !d.date.isEmpty, !d.merchant.isEmpty, !d.account.isEmpty else { return nil }
        return d
    }
}

struct AtlasBudgetPatch: Codable, Equatable {
    let collection: String
    let id: String
    let expected: [String: String]
    let changes: [String: String]
}

struct AtlasBudgetDelete: Codable, Equatable {
    let collection: String
    let id: String
    let expected: AtlasBudgetEditRecord.DeleteExpected
}


indirect enum AtlasRecordValue: Codable, Equatable {
    case text(String), number(Double), flag(Bool), list([Self]), object([String: Self]), null
    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let value = try? c.decode(String.self) { self = .text(value) }
        else if let value = try? c.decode(Bool.self) { self = .flag(value) }
        else if let value = try? c.decode(Double.self), value.isFinite { self = .number(value) }
        else if let value = try? c.decode([Self].self) { self = .list(value) }
        else { self = .object(try c.decode([String: Self].self)) }
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .text(let s): try c.encode(s)
        case .number(let n): try c.encode(n)
        case .flag(let b): try c.encode(b)
        case .list(let items): try c.encode(items)
        case .object(let values): try c.encode(values)
        case .null: try c.encodeNil()
        }
    }
    var text: String? { if case .text(let v) = self { return v }; return nil }
    var number: Double? { if case .number(let v) = self { return v }; return nil }
    var flag: Bool? { if case .flag(let v) = self { return v }; return nil }
    var isNull: Bool { self == .null }
}

struct AtlasRecordPatch: Codable, Equatable {
    let collection: String
    let id: String
    let expected: [String: AtlasRecordValue]
    let changes: [String: AtlasRecordValue]
    static func build(collection: String, id: String, source: [String: AtlasRecordValue],
                      proposed: [String: AtlasRecordValue]) -> Self? {
        let diff = proposed.filter { source[$0.key] != $0.value }
        let base = source.filter { diff[$0.key] != nil }
        guard !id.isEmpty, !diff.isEmpty, diff.count == base.count else { return nil }
        return Self(collection: collection, id: id, expected: base, changes: diff)
    }
}
struct AtlasRecordReplace: Codable, Equatable {
    let collection: String
    let id: String
    let expected: [String: AtlasRecordValue]
    let values: [String: AtlasRecordValue]
}
struct AtlasRecordDelete: Codable, Equatable {
    let collection: String
    let id: String
    let expected: [String: AtlasRecordValue]
}

struct AtlasAccountEditRecord: Codable, Equatable {
    let fields: [String: AtlasRecordValue]
    var valid: Bool {
        Set(fields.keys) == ["name", "accountType", "currency", "included"] &&
        !(fields["name"]?.text ?? "").isEmpty && !(fields["accountType"]?.text ?? "").isEmpty &&
        fields["currency"]?.text == "EUR" && fields["included"]?.flag != nil
    }
}

struct AtlasTransactionEditRecord: Codable, Equatable {
    let fields: [String: AtlasRecordValue]
    let canEditFinancial: Bool
    let canDelete: Bool
    static func tradeAmount(kind: String, quantity: Double, price: Double, fees: Double) -> Double? {
        guard ["buy","sell"].contains(kind), quantity > 0, price > 0, fees >= 0 else { return nil }
        let total = quantity * price + (kind == "buy" ? fees : -fees)
        return total.isFinite && total > 0 ? total : nil
    }
    private static let textOptional = ["accountId", "fromAccountId", "toAccountId", "securityId", "note"]
    private static let numberOptional = ["quantity", "price"]
    var valid: Bool {
        Set(fields.keys) == Set(["date", "type", "amount", "fees"] + Self.textOptional + Self.numberOptional)
        && fields["date"]?.text.map { $0.range(of: #"^\d{4}-\d\d-\d\d$"#, options: .regularExpression) != nil } == true
        && !(fields["type"]?.text ?? "").isEmpty
        && Self.textOptional.allSatisfy { fields[$0]?.isNull == true || fields[$0]?.text != nil }
        && Self.numberOptional.allSatisfy { fields[$0]?.isNull == true || fields[$0]?.number != nil }
        && fields["amount"]?.number != nil && fields["fees"]?.number != nil
    }
}

struct AtlasAssetEditRecord: Codable, Equatable {
    let fields: [String: AtlasRecordValue]
    let canDelete: Bool

    static func wholeCents(_ value: AtlasRecordValue?) -> Bool {
        guard let n = value?.number else { return false }
        return n.isFinite && n >= 0 && n <= 1_000_000_000_000 && n.rounded(.towardZero) == n
    }
    var valid: Bool {
        Set(fields.keys) == ["kind", "name", "valueCents", "purchaseCents", "debtCents", "included", "valuedOn"]
            && Self.validCreate(fields.filter { $0.key != "valuedOn" }) && fields["valuedOn"]?.text != nil
    }
    static func validCreate(_ fields: [String:AtlasRecordValue]) -> Bool {
        guard Set(fields.keys) == ["kind", "name", "valueCents", "purchaseCents", "debtCents", "included"],
              let kind = fields["kind"]?.text, ["vehicle","property"].contains(kind),
              let name = fields["name"]?.text, AtlasDraftValidation.boundedText(name, limit: 150) != nil,
              wholeCents(fields["valueCents"]), fields["included"]?.flag != nil else { return false }
        let purchase = fields["purchaseCents"]
        let debt = fields["debtCents"]
        if kind == "vehicle" { return debt?.isNull == true && (purchase?.isNull == true || wholeCents(purchase)) }
        return purchase?.isNull == true && (debt?.isNull == true || wholeCents(debt))
    }
}

struct AtlasBudgetSettingsRecord: Codable, Equatable {
    struct Rule: Codable, Equatable {
        var keyword: String
        var category: String
        var nature: String
        var wire: AtlasRecordValue { .object(["keyword":.text(keyword), "category":.text(category), "nature":.text(nature)]) }
    }
    struct Merchant: Codable, Equatable {
        var key: String
        var category: String
        var nature: String
        var confidence: String
        var wire: AtlasRecordValue { .object(["key":.text(key), "category":.text(category), "nature":.text(nature), "confidence":.text(confidence)]) }
    }
    struct Fields: Codable, Equatable {
        var rules: [Rule]
        var merchants: [Merchant]
        var categories: [String]
        var wire: [String: AtlasRecordValue] {
            ["rules": .list(rules.map(\.wire)), "merchants": .list(merchants.map(\.wire)), "categories": .list(categories.map(AtlasRecordValue.text))]
        }
    }

    let id: String
    let fields: Fields
    var valid: Bool { id == "budget-settings-v1" && fields.rules.count <= 1000 && fields.merchants.count <= 1000 && fields.categories.count <= 250 }
}
struct AtlasNewSecurity {
    static let classes = ["ETF","Actions","Fonds","Obligations","Monétaire","Immobilier","Matières premières","Crypto","Cash","Autre"]

    static func valid(_ fields: [String:AtlasRecordValue]) -> Bool {
        guard Set(fields.keys) == ["name","ticker","isin","assetClass","currency","initialPriceEur"],
              let name = fields["name"]?.text, AtlasDraftValidation.boundedText(name, limit: 150) != nil,
              let ticker = fields["ticker"]?.text, ticker.range(of: #"^[A-Z0-9._^=\-]{1,40}$"#, options: .regularExpression) != nil,
              let currency = fields["currency"]?.text, currency.range(of: #"^[A-Z]{3}$"#, options: .regularExpression) != nil,
              let assetClass = fields["assetClass"]?.text, classes.contains(assetClass) else { return false }
        let isin = fields["isin"]?.text
        guard fields["isin"]?.isNull == true || isin?.range(of: #"^[A-Z]{2}[A-Z0-9]{9}[0-9]$"#, options: .regularExpression) != nil else { return false }
        return fields["initialPriceEur"]?.isNull == true || fields["initialPriceEur"]?.number.map { $0.isFinite && $0 > 0 } == true
    }
}

struct AtlasMobileSecurity: Codable, Equatable, Identifiable {
    let id: String
    let name: String
    let ticker: String
}

struct AtlasTransactionBatch: Codable, Equatable {
    let rows: [[String: AtlasRecordValue]]
    var valid: Bool {
        guard (1...2500).contains(rows.count), let payload = try? JSONEncoder().encode(self), payload.count <= 2_097_152 else { return false }
        let keys = Set(["date","transaction_type","account_id","from_account_id","to_account_id","security_id","quantity","price","amount","fees","note"])
        return rows.allSatisfy{row in
            Set(row.keys).isSubset(of: keys) && row["date"]?.text != nil && row["transaction_type"]?.text != nil
        }
    }
}

struct AtlasBankImportBatch: Codable, Equatable {
    let name: String
    let account: String
    let rows: [[String:AtlasRecordValue]]
    let rules: [[String:AtlasRecordValue]]
    let merchants: [[String:AtlasRecordValue]]
    let categories: [String]
    let internalDuplicates: Int
    var valid: Bool {
        guard (1...2500).contains(rows.count), rules.count<=100, merchants.count<=100, categories.count<=100,
              !name.isEmpty,!account.isEmpty,(0...1_000_000).contains(internalDuplicates),
              let payload=try? JSONEncoder().encode(self),payload.count<=2_097_152 else {return false}
        return rows.allSatisfy{row in row["date"]?.text != nil && row["merchant"]?.text != nil}
    }
}
enum AtlasWriteIntent: Codable, Equatable {
    case account(AtlasNewAccount)
    case cash(AtlasNewCash)
    case trade(AtlasNewTrade)
    case budget(AtlasNewBudgetOperation)
    case budgetPatch(AtlasBudgetPatch)
    case budgetDelete(AtlasBudgetDelete)
    case recordPatch(AtlasRecordPatch)
    case recordReplace(AtlasRecordReplace)
    case recordDelete(AtlasRecordDelete)
    case assetCreate([String: AtlasRecordValue])
    case securityCreate([String: AtlasRecordValue])
    case transactionImport(AtlasTransactionBatch)
    case bankImport(AtlasBankImportBatch)
    case configureBudgetLink([String:AtlasRecordValue])
    case applyBudgetLink([String:AtlasRecordValue])
    case requestMarketUpdate([String:AtlasRecordValue])
    case stageImportPart([String:AtlasRecordValue])
    case commitLargeImport([String:AtlasRecordValue])

    enum Key: CodingKey { case type, payload }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        let type = try c.decode(String.self, forKey: .type)
        switch type {
        case "create_account": self = .account(try c.decode(AtlasNewAccount.self, forKey: .payload))
        case "create_cash_transaction": self = .cash(try c.decode(AtlasNewCash.self, forKey: .payload))
        case "create_trade_transaction": self = .trade(try c.decode(AtlasNewTrade.self, forKey: .payload))
        case "create_budget_operation": self = .budget(try c.decode(AtlasNewBudgetOperation.self, forKey: .payload))
        case "patch_record":
            let raw = try c.decode(AtlasRecordPatch.self, forKey: .payload)
            if raw.collection == "budget" && raw.id != "budget-settings-v1" { self = .budgetPatch(try c.decode(AtlasBudgetPatch.self, forKey: .payload)) }
            else { self = .recordPatch(raw) }
        case "stage_import_part": self = .stageImportPart(try c.decode([String:AtlasRecordValue].self, forKey:.payload))
        case "commit_import": self = .commitLargeImport(try c.decode([String:AtlasRecordValue].self, forKey:.payload))
        case "request_market_update": self = .requestMarketUpdate(try c.decode([String:AtlasRecordValue].self, forKey:.payload))
        case "configure_budget_link": self = .configureBudgetLink(try c.decode([String:AtlasRecordValue].self, forKey:.payload))
        case "apply_budget_link": self = .applyBudgetLink(try c.decode([String:AtlasRecordValue].self, forKey:.payload))
        case "import_budget": self = .bankImport(try c.decode(AtlasBankImportBatch.self, forKey: .payload))
        case "import_transactions": self = .transactionImport(try c.decode(AtlasTransactionBatch.self, forKey: .payload))
        case "create_security": self = .securityCreate(try c.decode([String: AtlasRecordValue].self, forKey: .payload))
        case "create_asset": self = .assetCreate(try c.decode([String: AtlasRecordValue].self, forKey: .payload))
        case "replace_record": self = .recordReplace(try c.decode(AtlasRecordReplace.self, forKey: .payload))
        case "delete_record":
            let raw = try c.decode(AtlasRecordDelete.self, forKey: .payload)
            if raw.collection == "budget" { self = .budgetDelete(try c.decode(AtlasBudgetDelete.self, forKey: .payload)) }
            else { self = .recordDelete(raw) }
        default: throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "Unknown Atlas write intent")
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        func write<T: Encodable>(_ type: String, _ payload: T) throws {
            try c.encode(type, forKey: .type)
            try c.encode(payload, forKey: .payload)
        }
        switch self {
        case .account(let value): try write("create_account", value)
        case .cash(let value): try write("create_cash_transaction", value)
        case .trade(let value): try write("create_trade_transaction", value)
        case .budget(let value): try write("create_budget_operation", value)
        case .budgetPatch(let value): try write("patch_record", value)
        case .budgetDelete(let value): try write("delete_record", value)
        case .recordPatch(let value): try write("patch_record", value)
        case .recordReplace(let value): try write("replace_record", value)
        case .recordDelete(let value): try write("delete_record", value)
        case .assetCreate(let value): try write("create_asset", value)
        case .stageImportPart(let value): try write("stage_import_part",value)
        case .commitLargeImport(let value): try write("commit_import",value)
        case .requestMarketUpdate(let value): try write("request_market_update",value)
        case .configureBudgetLink(let value): try write("configure_budget_link",value)
        case .applyBudgetLink(let value): try write("apply_budget_link",value)
        case .bankImport(let value): try write("import_budget", value)
        case .transactionImport(let value): try write("import_transactions", value)
        case .securityCreate(let value): try write("create_security", value)
        }
    }
}

enum AtlasDraftValidation {
    static func date(_ date: Date, zone: TimeZone = .current) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = zone
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }

    static func boundedText(_ text: String, limit: Int) -> String? {
        let cleaned = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty, cleaned.utf8.count <= limit else { return nil }
        return cleaned
    }

    static func decimal(_ raw: String, scale: Int) -> Decimal? {
        let compact = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "\u{202F}", with: "")
            .replacingOccurrences(of: "\u{00A0}", with: "")
            .replacingOccurrences(of: " ", with: "")
            .replacingOccurrences(of: ",", with: ".")
        let pattern = "^[0-9]{1,10}(?:\\.[0-9]{1,\(scale)})?$"
        guard compact.range(of: pattern, options: .regularExpression) != nil else { return nil }
        return Decimal(string: compact, locale: Locale(identifier: "en_US_POSIX"))
    }

    static func cents(_ raw: String) -> Int? {
        guard let value = decimal(raw, scale: 2), value > 0 else { return nil }
        return NSDecimalNumber(decimal: value * 100).intValue
    }

    static func value(_ raw: String, scale: Int) -> Double? {
        decimal(raw, scale: scale).map { NSDecimalNumber(decimal: $0).doubleValue }
    }
}

/// A local journal projection, never part of the confirmed portfolio or exports.
struct AtlasLocalTransaction: Identifiable, Equatable {
    enum Status: Equatable { case pending, rejected, conflict }
    let id: String
    let deviceId: String?
    let type: String
    let date: String
    let scope: [String]
    let security: String?
    let amount: Double
    var status: Status

    init?(id: String, deviceId: String? = nil, mutation: AtlasWriteIntent, status: Status = .pending) {
        self.id = id
        self.deviceId = deviceId
        self.status = status
        switch mutation {
        case .trade(let t):
            guard let total = AtlasTransactionEditRecord.tradeAmount(kind: t.transaction_type, quantity: t.quantity, price: t.price, fees: t.fees) else { return nil }
            type = t.transaction_type; date = t.date; scope = [t.account_id]; security = t.security_id; amount = total
        case .cash(let t):
            guard ["deposit", "withdrawal", "transfer", "dividend", "fee"].contains(t.transaction_type),
                  t.amount.isFinite, t.amount > 0 else { return nil }
            type = t.transaction_type; date = t.date; scope = [t.from_account_id, t.to_account_id].compactMap { $0 }
            security = t.security_id; amount = t.amount
        default: return nil
        }
    }

    static let kinds = ["buy":"Achat", "sell":"Vente", "deposit":"Versement", "withdrawal":"Retrait",
                        "transfer":"Virement", "dividend":"Dividende", "fee":"Frais"]
    var kind: String { Self.kinds[type] ?? type }
    var statusLabel: String {
        switch status {
        case .pending: return "En attente du PC"
        case .conflict: return "Conflit de synchronisation"
        case .rejected: return "Refusée par le PC"
        }
    }
}
