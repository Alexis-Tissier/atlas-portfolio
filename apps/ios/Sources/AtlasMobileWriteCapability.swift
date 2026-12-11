import Foundation

/// Present only in a compatible, authenticated Windows snapshot.
struct AtlasMobileWriteCapability: Codable, Equatable {
    let datasetId: String
    let protocolVersion: Int
    let receipts: [AtlasMobileReceipt]
    let features: [String]
    let budgetEditRecords: [String: AtlasBudgetEditRecord]
    let budgetSettings: AtlasBudgetSettingsRecord?
    let budgetLink: AtlasBudgetLinkView?
    let marketTasks: [String:AtlasMarketTask]
    var canRequestMarketUpdate: Bool { valid && features.contains("market_maintenance_v1") }
    var canEditBudgetLink: Bool { valid && features.contains("budget_link_v1") && budgetLink?.valid == true }
    var canEditBudgetSettings: Bool { valid && features.contains("budget_settings_v1") && budgetSettings?.valid == true }
    let assetEditRecords: [String: AtlasAssetEditRecord]
    var canImportLarge: Bool { valid && features.contains("large_import_v1") }
    var canImportBudget: Bool { valid && features.contains("budget_import_v1") }
    var canImportTransactions: Bool { valid && features.contains("transaction_import_v1") }
    var canCreateSecurity: Bool { valid && features.contains("security_create_v1") }
    var canEditAssets: Bool { valid && features.contains("asset_edit_v1") }
    let accountEditRecords: [String: AtlasAccountEditRecord]
    let transactionEditRecords: [String: AtlasTransactionEditRecord]
    let securityCatalogue: [AtlasMobileSecurity]
    var canEditAccounts: Bool { valid && features.contains("account_edit_v1") }
    var canEditTransactions: Bool { valid && features.contains("transaction_edit_v1") }
    var canEditBudget: Bool { valid && features.contains("budget_edit_v1") }

    private enum Key: CodingKey { case datasetId, protocolVersion, receipts, features, budgetEditRecords, accountEditRecords, transactionEditRecords, securityCatalogue, assetEditRecords, budgetSettings, budgetLink, marketTasks }

    // A malformed or future capability must disable writes, not block reading the
    // rest of an otherwise valid snapshot.
    init(from decoder: Decoder) throws {
        if let c = try? decoder.container(keyedBy: Key.self),
           let id = try? c.decode(String.self, forKey: .datasetId),
           let version = try? c.decode(Int.self, forKey: .protocolVersion),
           let entries = try? c.decode([AtlasMobileReceipt].self, forKey: .receipts) {
            datasetId = id; protocolVersion = version; receipts = entries
            features = (try? c.decode([String].self, forKey: .features)) ?? []
            budgetEditRecords = (try? c.decode([String:AtlasBudgetEditRecord].self, forKey: .budgetEditRecords)) ?? [:]
            budgetSettings = try? c.decode(AtlasBudgetSettingsRecord.self, forKey: .budgetSettings)
            budgetLink = try? c.decode(AtlasBudgetLinkView.self, forKey: .budgetLink)
            marketTasks = ((try? c.decode([String:AtlasMarketTask].self, forKey:.marketTasks)) ?? [:])
                .filter{["quotes","history"].contains($0.key) && $0.value.valid}
            assetEditRecords = (try? c.decode([String:AtlasAssetEditRecord].self, forKey: .assetEditRecords)) ?? [:]
            accountEditRecords = (try? c.decode([String:AtlasAccountEditRecord].self, forKey: .accountEditRecords)) ?? [:]
            transactionEditRecords = (try? c.decode([String:AtlasTransactionEditRecord].self, forKey: .transactionEditRecords)) ?? [:]
            securityCatalogue = (try? c.decode([AtlasMobileSecurity].self, forKey: .securityCatalogue)) ?? []
        } else {
            datasetId = ""; protocolVersion = 0; receipts = []; features = []; budgetEditRecords = [:]; accountEditRecords = [:]; transactionEditRecords = [:]; securityCatalogue = []; assetEditRecords = [:]; budgetSettings = nil; budgetLink = nil; marketTasks = [:]
        }
    }

    var valid: Bool {
        guard AtlasWriteEnvelope.uuid(datasetId), protocolVersion == 1, receipts.count <= 10_000 else { return false }
        let grouped = Dictionary(grouping: receipts, by: { $0.deviceId + "/" + $0.operationId })
        return receipts.allSatisfy(\.valid) && grouped.values.allSatisfy { $0.count == 1 }
    }
}

struct AtlasMobileReceipt: Codable, Equatable {
    struct Result: Codable, Equatable {
        enum State: String, Codable { case applied, conflict, rejected }
        struct ConflictField: Codable, Equatable {
            let field: String
            let current: AtlasBudgetObserved?
            let proposed: AtlasBudgetObserved?
        }

        let state: State
        let fields: [ConflictField]?
        let code: String?
    }

    let operationId: String
    let deviceId: String
    let revision: Int
    let receipt: Result

    var valid: Bool {
        AtlasWriteEnvelope.uuid(operationId) && AtlasWriteEnvelope.uuid(deviceId) && revision >= 0 &&
          (receipt.fields?.count ?? 0) <= 64 && (receipt.fields?.allSatisfy { !$0.field.isEmpty && $0.field.utf8.count <= 150 } ?? true)
    }
}

enum AtlasBudgetObserved: Codable, Equatable {
    case text(String), count(Int), unavailable

    init(from decoder: Decoder) throws {
        let box = try decoder.singleValueContainer()
        if let s = try? box.decode(String.self) { self = .text(s) }
        else if let n = try? box.decode(Int.self) { self = .count(n) }
        else { self = .unavailable }
    }

    func encode(to encoder: Encoder) throws {
        var box = encoder.singleValueContainer()
        switch self {
        case .text(let s): try box.encode(s)
        case .count(let n): try box.encode(n)
        case .unavailable: try box.encodeNil()
        }
    }

    var description: String {
        switch self {
        case .text(let s): return s.isEmpty ? "Vide / automatique" : s
        case .count(let n): return String(n)
        case .unavailable: return "Non fourni"
        }
    }
}

struct AtlasBudgetConflict: Equatable {
    let operationId: String
    let revision: Int
    let fields: [AtlasMobileReceipt.Result.ConflictField]
}

struct AtlasBudgetLinkView: Codable, Equatable {
    struct Settings: Codable, Equatable {
        let source:String, currentId:String, savingsId:String, cutoff:String, anchor:String
    }
    struct Preview: Codable, Equatable {
        let count:Int
        let currentDelta:Int64
        let savingsDelta:Int64
        let anchor:String?
        let blocked:String?
    }
    let settings: Settings?
    let preview: Preview?
    var valid: Bool {
        guard settings != nil || preview == nil else { return false }
        if let s=settings, !Self.validAnchor(s.anchor) || s.source.isEmpty || s.currentId==s.savingsId || s.cutoff.count != 10 {return false}
        if let p=preview {
            guard p.count>=0,p.count<=200_000 else {return false}
            if p.blocked == nil && p.anchor.map(Self.validAnchor) != true {return false}
        }
        return true
    }
    static func validAnchor(_ s:String) -> Bool {
        s.utf8.count==16 && s.utf8.allSatisfy{(48...57).contains($0) || (97...102).contains($0)}
    }
}


struct AtlasMarketTask: Codable, Equatable {
    let state:String
    let updatedAt:Int64
    let updated:Int?
    let warnings:Int?
    var pending:Bool { state=="waiting" || state=="running" }
    var valid:Bool {
        ["waiting","running","done","failed"].contains(state) && updatedAt>0 &&
        (updated.map{(0...1_000_000_000).contains($0)} ?? true) &&
        (warnings.map{(0...1_000_000).contains($0)} ?? true)
    }
}
