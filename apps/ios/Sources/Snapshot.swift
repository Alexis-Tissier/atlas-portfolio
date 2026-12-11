import Foundation
import CryptoKit
import CommonCrypto

struct AtlasAccount: Codable, Identifiable {
    let id: String
    let name: String
    let kind: String
    let cash: Double
    let included: Bool
}
struct AtlasPosition: Codable, Identifiable {
    let id: String
    let account: String
    let name: String
    let ticker: String
    let quantity: Double
    let price: Double
    let average: Double
    var security: String? = nil
    var currency: String? = nil
    var assetClass: String? = nil
    var value: Double { quantity * price }
    var cost: Double { quantity * average }
    var gain: Double { value - cost }
}
struct AtlasPoint: Codable, Identifiable {
    let date: String
    let value: Double
    var reconstructed: Bool? = nil
    var id: String { date }
}
struct AtlasMovement: Codable, Identifiable {
    let id: String
    let date: String
    let merchant: String
    let amountCents: Int
    let category: String
    let nature: String
    var account: String? = nil
    var review: Bool? = nil
}
struct AtlasAsset: Codable, Identifiable {
    let id: String, name: String, kind: String, date: String
    let estimate: Double, debt: Double
    let included: Bool
    var net: Double { estimate - debt }
}
struct AtlasTrade: Codable, Identifiable {
    let id: String, date: String, type: String
    let account: String?, from: String?, to: String?, security: String?, name: String?, ticker: String?
    let quantity: Double?, price: Double?
    let amount: Double, fees: Double
    var scope: Set<String> { Set([account, from, to].compactMap { $0 }) }
    var kind: String {
        switch type {
        case "buy": return "Achat"
        case "sell": return "Vente"
        case "deposit": return "Dépôt"
        case "withdrawal": return "Retrait"
        case "transfer": return "Virement"
        case "dividend": return "Dividende"
        case "fee": return "Frais"
        case "opening_cash": return "Solde initial"
        case "opening_position": return "Position initiale"
        default: return type
        }
    }
}
struct AtlasClose: Codable, Identifiable {
    let id: String, account: String, security: String, name: String, ticker: String
    let date: String, proceeds: Double, cost: Double
    var gain: Double { proceeds - cost }
}
struct AtlasLedgerTotals: Codable {
    let deposits: Double, withdrawals: Double, opening: Double
    let realized: Double, unrealized: Double, dividends: Double, fees: Double, standaloneFees: Double
    let totalGain: Double, capital: Double, value: Double
    let twr: Double?, xirr: Double?
    let flowAdjustedHistory: [AtlasPoint]
    var contributionsHistory: [AtlasPoint]? = nil
    var gainsHistory: [AtlasPoint]? = nil
}
struct AtlasExtras: Codable {
    let assets: [AtlasAsset]
    let trades: [AtlasTrade]
    let closed: [AtlasClose]
    let accountHistory: [String: [AtlasPoint]]
    let performance: [String: AtlasLedgerTotals]
    let quoteSymbols: [String: String]
    var mobileSync: AtlasMobileWriteCapability? = nil
}
struct AtlasSnapshot: Codable {
    let version: Int
    let created: String
    let accounts: [AtlasAccount]
    let positions: [AtlasPosition]
    let history: [AtlasPoint]
    let movements: [AtlasMovement]
    var extras: AtlasExtras? = nil
    var investmentTotal: Double {
        let ids = Set(accounts.filter(\.included).map(\.id))
        return accounts.filter(\.included).reduce(0) { $0 + $1.cash } +
            positions.filter { ids.contains($0.account) }.reduce(0) { $0 + $1.value }
    }
    var total: Double { investmentTotal + (extras?.assets.filter(\.included).reduce(0) { $0 + $1.net } ?? 0) }
    func validate() throws {
        guard (version == 1 || (version == 2 && extras != nil)), !accounts.isEmpty, accounts.count <= 10000,
              positions.count <= 100000, movements.count <= 200000, history.count <= 100000,
              Set(accounts.map(\.id)).count == accounts.count,
              Set(positions.map(\.id)).count == positions.count,
              Set(movements.map(\.id)).count == movements.count,
              Set(history.map(\.date)).count == history.count,
              accounts.allSatisfy({ $0.cash.isFinite }),
              positions.allSatisfy({ $0.quantity.isFinite && $0.price.isFinite && $0.average.isFinite && $0.value.isFinite }),
              history.allSatisfy({ $0.value.isFinite }), total.isFinite else { throw AtlasError.invalid }
        if let extras {
            guard extras.trades.count <= 200000, extras.assets.count <= 10000,
                  extras.closed.count <= 200000,
                  Set(extras.trades.map(\.id)).count == extras.trades.count,
                  Set(extras.assets.map(\.id)).count == extras.assets.count,
                  extras.trades.allSatisfy({ $0.amount.isFinite && $0.fees.isFinite }),
                  extras.assets.allSatisfy({ $0.estimate.isFinite && $0.debt.isFinite }) else { throw AtlasError.invalid }
        }
    }
    static var demo: AtlasSnapshot {
        guard let url = Bundle.main.url(forResource: "AtlasPreview", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let sample = try? JSONDecoder().decode(Self.self, from: data),
              (try? sample.validate()) != nil else { return legacyDemo }
        return sample
    }
    static let legacyDemo = AtlasSnapshot(version: 1, created: "Démonstration fictive",
        accounts: [
            .init(id:"a", name:"Compte courant", kind:"current_account", cash:740, included:true),
            .init(id:"b", name:"Livret A", kind:"livret_a", cash:5200, included:true),
            .init(id:"c", name:"PEA", kind:"pea", cash:180, included:true),
            .init(id:"d", name:"Crypto", kind:"crypto_wallet", cash:0, included:true)],
        positions: [
            .init(id:"p1", account:"c", name:"ETF Monde — exemple", ticker:"DEMO", quantity:40, price:56, average:50),
            .init(id:"p2", account:"c", name:"Action exemple", ticker:"EX", quantity:8, price:85, average:78),
            .init(id:"p3", account:"d", name:"Crypto exemple", ticker:"EXC", quantity:2, price:125, average:110)],
        history: [6400,6750,6590,7100,7280,7540,7810,8290,9290].enumerated().map {
            .init(date:String(format:"2026-01-%02d",$0.offset+1),value:Double($0.element)) },
        movements: [
            .init(id:"m1",date:"2026-01-03",merchant:"Salaire exemple",amountCents:125000,category:"Salaire",nature:"Revenu"),
            .init(id:"m2",date:"2026-01-04",merchant:"Supermarché exemple",amountCents:-4300,category:"Courses",nature:"Variable"),
            .init(id:"m3",date:"2026-01-05",merchant:"Virement exemple",amountCents:-20000,category:"Virements internes",nature:"Transfert")])
}
enum AtlasError: LocalizedError {
    case invalid, password, storage, older
    var errorDescription: String? {
        switch self {
        case .invalid: return "Fichier Atlas incompatible ou invalide."
        case .password: return "Phrase secrète incorrecte ou fichier altéré."
        case .storage: return "Impossible de conserver la copie locale."
        case .older: return "Cette copie est plus ancienne que la copie locale."
        }
    }
}
enum AtlasCrypto {
    // ATLAS01 + 16-byte salt + 12-byte nonce + ciphertext + 16-byte authentication tag.
    static let magic = Data("ATLAS01".utf8)
    static let maximum = 64 * 1024 * 1024
    static func decode(_ file: Data, password: String) throws -> AtlasSnapshot {
        guard file.count >= 51, file.count <= maximum, file.prefix(7) == magic,
              !password.isEmpty, password.utf8.count <= 1024 else { throw AtlasError.invalid }
        let salt = Array(file[7..<23])
        let pass = Array(password.utf8)
        var key = [UInt8](repeating: 0, count:32)
        let result = key.withUnsafeMutableBufferPointer { out in
            salt.withUnsafeBufferPointer { s in
                pass.withUnsafeBytes { p in
                    CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2),
                        p.baseAddress?.assumingMemoryBound(to:CChar.self), pass.count,
                        s.baseAddress, salt.count, CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
                        600_000, out.baseAddress, out.count)
                }
            }
        }
        guard result == kCCSuccess else { throw AtlasError.password }
        let box = try AES.GCM.SealedBox(combined: Data(file.dropFirst(23)))
        let plain: Data
        do { plain = try AES.GCM.open(box, using:SymmetricKey(data:key), authenticating:magic) }
        catch { throw AtlasError.password }
        let snapshot = try JSONDecoder().decode(AtlasSnapshot.self, from:plain)
        try snapshot.validate()
        return snapshot
    }
}
