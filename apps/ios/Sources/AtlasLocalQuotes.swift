import SwiftUI

@MainActor final class AtlasLocalQuotes: ObservableObject {
    @Published private(set) var quotes = [String: AtlasPublicQuote]()
    @Published private(set) var loading = false
    @Published private(set) var message = ""
    private let store: AtlasPublicQuoteCache

    init(store: AtlasPublicQuoteCache = .shared) { self.store = store }

    static func symbol(for p: AtlasPosition, in snapshot: AtlasSnapshot) -> String? {
        guard p.currency == "EUR", let security = p.security,
              let exported = snapshot.extras?.quoteSymbols[security]?.uppercased(),
              AtlasMarketSearch.validTicker(exported) else { return nil }
        return exported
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
        let result = await store.refresh(symbols: symbols, manual: manual)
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
