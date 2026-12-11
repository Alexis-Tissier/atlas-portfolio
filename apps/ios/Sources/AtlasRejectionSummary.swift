import Foundation

/// A display-only projection of authenticated receipt codes. The view never
/// receives a receipt, operation ID, account name or unrecognized raw message.
struct AtlasRejectionSummary: Equatable {
    enum Reason: CaseIterable, Identifiable, Hashable {
        case duplicateImport, staleLink, invalidImport, accountOrSecurity, protectedTransaction, other

        var id: String {
            switch self {
            case .duplicateImport: return "duplicate-import"
            case .staleLink: return "stale-link"
            case .invalidImport: return "invalid-import"
            case .accountOrSecurity: return "account-or-security"
            case .protectedTransaction: return "protected-transaction"
            case .other: return "other"
            }
        }

        fileprivate init(code: String) {
            switch code {
            case "budget_import_already_present", "transaction_import_already_present":
                self = .duplicateImport
            case "budget_link_outdated", "budget_link_blocked", "record_missing":
                self = .staleLink
            case "invalid_budget_import", "invalid_transaction_import":
                self = .invalidImport
            case "duplicate_account_name", "duplicate_security":
                self = .accountOrSecurity
            case "position_requires_reconciliation", "trade_sequence_not_applicable",
                 "technical_or_linked_transaction", "transaction_not_applicable":
                self = .protectedTransaction
            default:
                self = .other
            }
        }

        var title: String {
            switch self {
            case .duplicateImport: return "Import déjà présent"
            case .staleLink: return "Liaison ou copie à vérifier"
            case .invalidImport: return "Import à corriger"
            case .accountOrSecurity: return "Compte ou titre déjà existant"
            case .protectedTransaction: return "Transaction à vérifier sur le PC"
            case .other: return "Autre refus"
            }
        }

        var nextStep: String {
            switch self {
            case .duplicateImport:
                return "Vérifie le journal dans Atlas Windows avant de refaire l’import."
            case .staleLink:
                return "Vérifie les liaisons et les lignes dans Atlas Windows, puis ouvre la copie à jour sur l’iPhone."
            case .invalidImport:
                return "Vérifie les colonnes obligatoires, les dates et les montants avant de corriger le fichier."
            case .accountOrSecurity:
                return "Vérifie les comptes et les titres déjà présents dans Atlas Windows avant de recréer la saisie."
            case .protectedTransaction:
                return "Ouvre le journal et vérifie la transaction ou la position correspondante dans Atlas Windows."
            case .other:
                return "Vérifie la saisie et la version d’Atlas Windows avant de réessayer."
            }
        }
    }

    struct Item: Identifiable, Equatable {
        let reason: Reason
        let count: Int
        var id: String { reason.id }
    }

    let total: Int
    let items: [Item]

    init(codes: [String]) {
        var grouped: [Reason:Int] = [:]
        for code in codes { grouped[Reason(code: code), default: 0] += 1 }
        total = codes.count
        items = Reason.allCases.compactMap { reason in grouped[reason].map { Item(reason: reason, count: $0) } }
    }
}
