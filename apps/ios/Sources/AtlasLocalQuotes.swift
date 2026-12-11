import SwiftUI

@MainActor final class AtlasLocalQuotes: ObservableObject {
    @Published private(set) var quotes = [String: AtlasPublicQuote]()
    @Published private(set) var loading = false
    @Published private(set) var message = ""
    private let store: AtlasPublicQuoteCache

    init(store: AtlasPublicQuoteCache = .shared) {
        #if DEBUG && targetEnvironment(simulator)
        if Self.testing {
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("SyntheticAtlasMarket", isDirectory: true)
            if ProcessInfo.processInfo.arguments.contains("--atlas-public-quotes-reset") { try? FileManager.default.removeItem(at: url) }
            self.store = AtlasPublicQuoteCache(url: url.appendingPathComponent("quotes.json"))
            return
        }
        #endif
        self.store = store
    }

    #if DEBUG && targetEnvironment(simulator)
    static var testingHome: Bool { ProcessInfo.processInfo.arguments.contains("--atlas-home-quotes-test") }
    static var testing: Bool { testingHome || ProcessInfo.processInfo.arguments.contains("--atlas-public-quotes-test") }
    static var testSnapshot: AtlasSnapshot {
        let demo = AtlasSnapshot.demo
        if testingHome { return homeQuoteTestSnapshot }
        let p = AtlasPosition(id: "fixture", account: demo.accounts[0].id, name: "Action synthétique",
                              ticker: "FICT.PA", quantity: 3, price: 42, average: 40,
                              security: "fixture-security", currency: "EUR", assetClass: "Actions")
        return AtlasSnapshot(version: demo.version, created: demo.created, accounts: demo.accounts,
            positions: [p], history: demo.history, movements: demo.movements,
            extras: .init(assets: [], trades: [], closed: [], accountHistory: [:], performance: [:],
                          quoteSymbols: ["fixture-security": "FICT.PA"]))
    }
    static var homeQuoteTestSnapshot: AtlasSnapshot {
        let pea = AtlasAccount(id:"q-pea", name:"PEA fixture", kind:"pea", cash:100, included:true)
        let life = AtlasAccount(id:"q-av", name:"Assurance vie fixture", kind:"assurance_vie", cash:20, included:false)
        let p1 = AtlasPosition(id:"q1", account:pea.id, name:"ETF coté", ticker:"FICT.PA",
            quantity:2, price:50, average:40, security:"q-symbol", currency:"EUR")
        let p2 = AtlasPosition(id:"q2", account:life.id, name:"ETF coté", ticker:"FICT.PA",
            quantity:1, price:50, average:40, security:"q-symbol", currency:"EUR")
        let euros = AtlasPosition(id:"q3", account:life.id, name:"Fonds euros", ticker:"FOND-EUROS",
            quantity:1, price:40, average:40, security:"q-other", currency:"EUR")
        return .init(version:2, created:"2026-12-11T00:00:00Z", accounts:[pea,life], positions:[p1,p2,euros],
            history:[], movements:[], extras:.init(assets:[], trades:[], closed:[], accountHistory:[:],
            performance:[:], quoteSymbols:["q-symbol":"FICT.PA"]))
    }
    #endif

    static func symbol(for p: AtlasPosition, in snapshot: AtlasSnapshot) -> String? {
        AtlasAccountQuoteProjection.symbol(for: p, in: snapshot)
    }
    func price(for p: AtlasPosition, in snapshot: AtlasSnapshot) -> AtlasLocalPrice? {
        guard let symbol = Self.symbol(for: p, in: snapshot), let quote = quotes[symbol] else { return nil }
        return AtlasLocalPrice(quote: quote, expectedSymbol: symbol, positionCurrency: p.currency,
                               quantity: p.quantity, average: p.average)
    }
    func loadCache() async {
        quotes = await store.values()
    }
    func refresh(symbols: [String], manual: Bool) async {
        guard !loading, !symbols.isEmpty, !Task.isCancelled else { return }
        loading = true
        defer { loading = false }
        let result: AtlasPublicQuoteCache.Result
        #if DEBUG && targetEnvironment(simulator)
        if Self.testing {
            let offline = ProcessInfo.processInfo.arguments.contains("--atlas-public-quotes-offline")
            let price = Self.testingHome ? 55.0 : 71.31
            result = await store.refresh(symbols: symbols, manual: manual) { symbol in
                guard !offline && symbol == "FICT.PA" else { throw AtlasMarketSearch.Failure.reply }
                return AtlasPublicQuote(symbol: symbol, currency: "EUR", price: price, marketTime: Date(timeIntervalSince1970: 1_755_600_000))
            }
        } else {
            result = await store.refresh(symbols: symbols, manual: manual)
        }
        #else
        result = await store.refresh(symbols: symbols, manual: manual)
        #endif
        guard !Task.isCancelled else { return }
        quotes = result.values
        if result.requested == 0 {
            if manual { message = "Vérification récente ; réessaie dans une minute." }
        } else if result.succeeded == 0 {
            message = "Source indisponible : les derniers cours connus restent affichés."
        } else if result.limited {
            message = "Une partie des titres a été vérifiée. Actualise à nouveau pour les suivants."
        } else if result.succeeded < result.requested {
            message = "Certains titres n’ont pas répondu. Les derniers cours connus restent affichés."
        } else { message = "" }
    }
}
