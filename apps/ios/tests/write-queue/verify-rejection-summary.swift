import Foundation

@main enum VerifyReceiptSummary {
    static func main() {
        let artificialPrivateText = "Événement fictif: COMPTE-X / secret 123,40 €"
        let summary = AtlasRejectionSummary(codes: [
            "budget_import_already_present","transaction_import_already_present","budget_link_outdated","budget_link_blocked",
            "invalid_budget_import","invalid_transaction_import","duplicate_account_name","duplicate_security",
            "technical_or_linked_transaction","record_missing","trade_sequence_not_applicable",artificialPrivateText
        ])
        precondition(summary.total == 12 && summary.items.map(\.count).reduce(0,+) == 12)
        let counts = Dictionary(uniqueKeysWithValues: summary.items.map { ($0.id,$0.count) })
        precondition(counts["duplicate-import"] == 2 && counts["stale-link"] == 3 && counts["invalid-import"] == 2 &&
            counts["account-or-security"] == 2 && counts["protected-transaction"] == 2 && counts["other"] == 1)
        precondition(!String(describing: summary).contains(artificialPrivateText))
        precondition(!summary.items.map { $0.reason.title + $0.reason.nextStep }.joined().contains("123,40"))
        precondition(AtlasRejectionSummary(codes: []).items.isEmpty)
        print("Verified aggregate rejection reasons, private fallback and no receipt metadata in presentation.")
    }
}
