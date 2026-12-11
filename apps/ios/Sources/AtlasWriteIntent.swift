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

enum AtlasWriteIntent: Codable, Equatable {
    case account(AtlasNewAccount)
    case cash(AtlasNewCash)
    case trade(AtlasNewTrade)
    case budget(AtlasNewBudgetOperation)
    case budgetPatch(AtlasBudgetPatch)
    case budgetDelete(AtlasBudgetDelete)

    enum Key: CodingKey { case type, payload }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        let type = try c.decode(String.self, forKey: .type)
        switch type {
        case "create_account": self = .account(try c.decode(AtlasNewAccount.self, forKey: .payload))
        case "create_cash_transaction": self = .cash(try c.decode(AtlasNewCash.self, forKey: .payload))
        case "create_trade_transaction": self = .trade(try c.decode(AtlasNewTrade.self, forKey: .payload))
        case "create_budget_operation": self = .budget(try c.decode(AtlasNewBudgetOperation.self, forKey: .payload))
        case "patch_record": self = .budgetPatch(try c.decode(AtlasBudgetPatch.self, forKey: .payload))
        case "delete_record": self = .budgetDelete(try c.decode(AtlasBudgetDelete.self, forKey: .payload))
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
