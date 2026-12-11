#if DEBUG && targetEnvironment(simulator)
import Foundation

enum AtlasSyntheticPair {
    static let capability: AtlasMobileWriteCapability? = {
        let null = NSNull()
        let sell: [String:Any] = ["date":"2026-11-16", "type":"sell", "accountId":"b", "fromAccountId":null, "toAccountId":null,
            "securityId":"x", "quantity":4, "price":60, "amount":238, "fees":2, "note":null]
        let dividend: [String:Any] = ["date":"2026-11-17", "type":"dividend", "accountId":"b", "fromAccountId":null, "toAccountId":"b",
            "securityId":"w", "quantity":null, "price":null, "amount":4, "fees":0, "note":null]
        let fixture: [String:Any] = [
            "datasetId":"e16a36d1-457a-4f20-8c4c-f7a17bcb9cdb", "protocolVersion":1, "receipts":[],
            "features":["budget_edit_v1","account_edit_v1","transaction_edit_v1","asset_edit_v1","budget_settings_v1","security_create_v1"],
            "accountEditRecords":["b":["fields":["name":"PEA","accountType":"pea","currency":"EUR","included":true]]],
            "transactionEditRecords":[
              "t4":["fields":sell,"canEditFinancial":false,"canDelete":false],
              "t5":["fields":dividend,"canEditFinancial":true,"canDelete":true]
            ],
            "assetEditRecords":["v1":["fields":["kind":"vehicle","name":"Voiture exemple","valueCents":290000,
                            "purchaseCents":null,"debtCents":null,"included":true,"valuedOn":"2026-12-10"],"canDelete":true]],
            "budgetSettings":["id":"budget-settings-v1","fields":["rules":[],"merchants":[],"categories":["Courses"]]],
            "securityCatalogue":[["id":"w","name":"ETF Monde exemple","ticker":"DEMO.PA"]]
        ]
        guard let bytes = try? JSONSerialization.data(withJSONObject: fixture) else { return nil }
        return try? JSONDecoder().decode(AtlasMobileWriteCapability.self, from: bytes)
    }()
}
#endif
