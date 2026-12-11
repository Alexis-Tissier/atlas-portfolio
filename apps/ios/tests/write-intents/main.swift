import Foundation

func require(_ assertion: @autoclosure () -> Bool, _ info: String) {
    if !assertion() { fatalError(info) }
}
require(AtlasDraftValidation.cents("1\u{202F}230,45") == 123045, "French cent amount")
require(AtlasDraftValidation.cents("2,1") == 210, "One digit fractional cents")
require(AtlasDraftValidation.cents("2.001") == nil, "No silent monetary rounding")
require(AtlasDraftValidation.decimal("0,00010028", scale: 8) == Decimal(10028) / Decimal(100_000_000), "Trade quantity precision")
require(abs((AtlasDraftValidation.value("0,00010028", scale: 8) ?? 0) - 0.00010028) < 1e-14, "No trading quantity truncation")
require(AtlasDraftValidation.value("1e3", scale: 2) == nil, "No scientific notation")
require(AtlasDraftValidation.cents("-3") == nil, "Budget sign supplied by the UI")
require(AtlasDraftValidation.cents("0,00") == nil, "No empty movement")
require(AtlasDraftValidation.date(Date(timeIntervalSince1970: 0), zone: TimeZone(secondsFromGMT: -3600)!) == "1969-12-31", "Local business day")
func json(_ i: AtlasWriteIntent) throws -> [String: Any] {
    try JSONSerialization.jsonObject(with: JSONEncoder().encode(i)) as! [String: Any]
}
let account = try json(.account(.init(name: "Épargne", account_type: "livret_a", currency: "EUR", initial_cash: 1.50, opening_date: "2026-12-11", include_in_net_worth: false)))
require(account["type"] as? String == "create_account", "Account command")
require((account["payload"] as? [String: Any])?["account_type"] as? String == "livret_a", "Account type")
let cash = try json(.cash(.init(transaction_type: "transfer", date: "2026-12-11", from_account_id: "a", to_account_id: "b", security_id: nil, amount: 25.25, note: nil)))
require(cash["type"] as? String == "create_cash_transaction", "Cash command")
require((cash["payload"] as? [String: Any])?["security_id"] == nil, "Optional security absent")
let trade = try json(.trade(.init(transaction_type: "buy", date: "2026-12-11", account_id: "a", security_id: "x", quantity: 0.002, price: 18.45, fees: 0.0, note: "test")))
require(trade["type"] as? String == "create_trade_transaction", "Trade command")
let budgetDraft = AtlasWriteIntent.budget(.init(account: "Courant", date: "2026-12-11", merchant: "Courses", amountCents: -1230, category: "Courses", nature: "Variable", note: nil))
let budget = try json(budgetDraft)
require(budget["type"] as? String == "create_budget_operation", "Budget command")
require((budget["payload"] as? [String: Any])?["amountCents"] as? Int == -1230, "Signed cents on wire")
let restored = try JSONDecoder().decode(AtlasWriteIntent.self, from: JSONEncoder().encode(budgetDraft))
require(restored == budgetDraft, "Round trip for durable queue")
print("Draft validation and typed desktop intent contract OK")
