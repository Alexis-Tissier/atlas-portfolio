import Foundation

@main enum VerifyAccountAndTransactions {
    static func main() throws {
        let account: [String:AtlasRecordValue] = ["name":.text("Fictif"),"accountType":.text("pea"),"currency":.text("EUR"),"included":.flag(true)]
        let change = AtlasRecordPatch.build(collection: "accounts", id: "account", source: account,
            proposed: ["name":.text("Fictif"),"included":.flag(false)])!
        precondition(change.changes == ["included":.flag(false)] && change.expected == ["included":.flag(true)])
        let data = try JSONEncoder().encode(AtlasWriteIntent.recordPatch(change))
        let decoded = try JSONDecoder().decode(AtlasWriteIntent.self, from: data)
        precondition(decoded == .recordPatch(change))
        let transaction: [String:AtlasRecordValue] = ["date":.text("2026-12-11"),"type":.text("buy"),"accountId":.text("account"),
           "fromAccountId":.null,"toAccountId":.null,"securityId":.text("ticker"),"quantity":.number(5),"price":.number(10),
           "amount":.number(50),"fees":.number(2),"note":.null]
        precondition(AtlasTransactionEditRecord(fields: transaction, canEditFinancial: false, canDelete: false).valid)
        precondition(!AtlasTransactionEditRecord(fields: transaction.filter { $0.key != "note" }, canEditFinancial: true, canDelete: true).valid)
        let note = AtlasRecordPatch.build(collection: "transactions", id: "trade", source: transaction, proposed: ["note":.text("note fictive")])!
        precondition(note.expected == ["note":.null])
        let patch = try JSONEncoder().encode(AtlasWriteIntent.recordPatch(note))
        let patchDecoded = try JSONDecoder().decode(AtlasWriteIntent.self, from: patch)
        precondition(patchDecoded == .recordPatch(note))
        let buy = AtlasTransactionEditRecord.tradeAmount(kind: "buy", quantity: 5, price: 10, fees: 2)!
        let sell = AtlasTransactionEditRecord.tradeAmount(kind: "sell", quantity: 5, price: 10, fees: 2)!
        precondition(buy == 52 && sell == 48)
        precondition(AtlasTransactionEditRecord.tradeAmount(kind: "sell", quantity: 1, price: 1, fees: 1) == nil)
        var new = transaction; new["amount"] = .number(buy)
        let replace = AtlasWriteIntent.recordReplace(.init(collection: "transactions", id: "trade", expected: transaction, values: new))
        let encoded = try JSONEncoder().encode(replace)
        let obj = try JSONSerialization.jsonObject(with: encoded) as! [String:Any]
        let payload = obj["payload"] as! [String:Any]
        let expected = payload["expected"] as! [String:Any]
        precondition(obj["type"] as? String == "replace_record" && expected["note"] is NSNull)
        precondition(expected["amount"] as? Double == 50)
        precondition((payload["values"] as! [String:Any])["amount"] as? Double == 52)
        let deletion = try JSONEncoder().encode(AtlasWriteIntent.recordDelete(.init(collection: "transactions", id: "trade", expected: transaction)))
        let deletionDecoded = try JSONDecoder().decode(AtlasWriteIntent.self, from: deletion)
        precondition(deletionDecoded == .recordDelete(.init(collection: "transactions", id: "trade", expected: transaction)))
        let oldCapability = Data("{\"datasetId\":\"e16a36d1-457a-4f20-8c4c-f7a17bcb9cdb\",\"protocolVersion\":1,\"receipts\":[],\"features\":[\"budget_edit_v1\"]}".utf8)
        let old = try JSONDecoder().decode(AtlasMobileWriteCapability.self, from: oldCapability)
        precondition(old.valid && !old.canEditAccounts && !old.canEditTransactions && old.canEditBudget)
        let vehicle: [String:AtlasRecordValue] = ["kind":.text("vehicle"),"name":.text("Fictif"),"valueCents":.number(1234),
            "purchaseCents":.null,"debtCents":.null,"included":.flag(true)]
        precondition(AtlasAssetEditRecord.validCreate(vehicle))
        var invalid = vehicle; invalid["debtCents"] = .number(1)
        precondition(!AtlasAssetEditRecord.validCreate(invalid))
        invalid = vehicle; invalid["valueCents"] = .number(10.5)
        precondition(!AtlasAssetEditRecord.validCreate(invalid))
        let encodedAsset = try JSONEncoder().encode(AtlasWriteIntent.assetCreate(vehicle))
        let decodedAsset = try JSONDecoder().decode(AtlasWriteIntent.self, from: encodedAsset)
        precondition(decodedAsset == .assetCreate(vehicle))
        let settings = AtlasBudgetSettingsRecord.Fields(
            rules: [.init(keyword: "Fictif", category: "Courses", nature: "Variable")],
            merchants: [.init(key: "Marchand", category: "Courses", nature: "Variable", confidence: "Fiable")],
            categories: ["Courses"])
        var draftSettings = settings; draftSettings.categories.append("Autre")
        let settingsPatch = AtlasRecordPatch.build(collection: "budget", id: "budget-settings-v1", source: settings.wire, proposed: draftSettings.wire)!
        precondition(settingsPatch.expected == ["categories":.list([.text("Courses")])])
        precondition(settingsPatch.changes == ["categories":.list([.text("Courses"),.text("Autre")])])
        let settingsData = try JSONEncoder().encode(AtlasWriteIntent.recordPatch(settingsPatch))
        let settingsValue = try JSONDecoder().decode(AtlasWriteIntent.self, from: settingsData)
        precondition(settingsValue == .recordPatch(settingsPatch))
        let security: [String:AtlasRecordValue] = ["name":.text("Fictif"),"ticker":.text("EX.PA"),"isin":.null,
            "assetClass":.text("Actions"),"currency":.text("USD"),"initialPriceEur":.number(10.27)]
        precondition(AtlasNewSecurity.valid(security))
        var invalidSecurity = security; invalidSecurity["initialPriceEur"] = .number(-1)
        precondition(!AtlasNewSecurity.valid(invalidSecurity))
        let securityData = try JSONEncoder().encode(AtlasWriteIntent.securityCreate(security))
        let securityIntent = try JSONDecoder().decode(AtlasWriteIntent.self, from: securityData)
        precondition(securityIntent == .securityCreate(security))
        print("Verified account, transaction, assets, budget settings, and security wire types and legacy gates.")
    }
}
