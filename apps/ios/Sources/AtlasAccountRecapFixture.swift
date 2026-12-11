#if (DEBUG && targetEnvironment(simulator)) || ATLAS_RECAP_SYNTHETIC_TEST
import Foundation

enum AtlasAccountRecapFixture {
    static var testing: Bool { ProcessInfo.processInfo.arguments.contains("--atlas-account-recap-test") }
    static let snapshot: AtlasSnapshot = {
        let accounts: [AtlasAccount] = [
            .init(id: "recap-pea", name: "PEA exemple", kind: "pea", cash: 120, included: true),
            .init(id: "recap-savings", name: "Livret A exemple", kind: "livret_a", cash: 486, included: true),
            .init(id: "recap-current", name: "Courant exemple", kind: "current_account", cash: 625, included: true)
        ]
        let p: AtlasPosition = .init(id: "mock", account: "recap-pea", name: "ETF recap", ticker: "FICT.PA", quantity: 3, price: 64, average: 60)
        let actual: [AtlasPoint] = [.init(date: "2026-10-01", value: 260), .init(date: "2026-11-02", value: 301)]
        let livret: [AtlasPoint] = [.init(date: "2026-10-01", value: 380), .init(date: "2026-11-02", value: 486),
                                   .init(date: "2026-12-01", value: 880, reconstructed: true)]
        let twr: [AtlasPoint] = [.init(date: "2026-10-01", value: 0), .init(date: "2026-11-02", value: 2.4)]
        let ledger: AtlasLedgerTotals = .init(deposits: 98, withdrawals: 0, opening: 0, realized: 0, unrealized: 12,
            dividends: 0, fees: 0, standaloneFees: 0, totalGain: 12, capital: 300, value: 312,
            twr: 2.4, xirr: nil, flowAdjustedHistory: twr)
        let trades: [AtlasTrade] = [
            .init(id:"recap-tr-1", date:"2026-11-05",type:"buy",account:"recap-pea",from:nil,to:nil,
                  security:"mock",name:"ETF recap",ticker:"FICT.PA",quantity:3,price:64,amount:192,fees:0),
            .init(id:"recap-tr-2", date:"2026-10-25",type:"deposit",account:nil,from:nil,to:"recap-savings",
                  security:nil,name:"Dépôt livret",ticker:nil,quantity:nil,price:nil,amount:106,fees:0)
        ]
        let extras: AtlasExtras = .init(assets: [], trades: trades, closed: [],
            accountHistory: ["recap-pea":actual, "recap-savings":livret, "recap-current":[livret[2]]],
            performance: ["recap-pea":ledger, "recap-savings":ledger, "":ledger], quoteSymbols: [:])
        return .init(version:2, created:"2026-12-11T00:00:00Z", accounts:accounts, positions:[p], history:actual, movements:[], extras:extras)
    }()
}
#endif
