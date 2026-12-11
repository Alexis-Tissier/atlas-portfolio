import Foundation

/// A display-only estimate over PC balances and positions. No blended estimate ever
/// changes the saved snapshot, official PC total, cash, performance or transaction ledger.
struct AtlasQuoteCoverage {
    var pricedCount = 0
    var unchangedCount = 0
    var oldest: Date?
    var latest: Date?
    var delta: Double = 0
    var hasEstimate: Bool { pricedCount > 0 && delta.isFinite }
    var isPartial: Bool { unchangedCount > 0 }

    mutating func record(exportedValue: Double, estimate: AtlasLocalPrice?) {
        guard let estimate else { unchangedCount += 1; return }
        pricedCount += 1
        delta += estimate.value - exportedValue
        let date = estimate.quote.marketTime
        oldest = oldest.map { min($0, date) } ?? date
        latest = latest.map { max($0, date) } ?? date
    }

    mutating func add(_ other: Self) {
        pricedCount += other.pricedCount
        unchangedCount += other.unchangedCount
        delta += other.delta
        if let date = other.oldest { oldest = oldest.map { min($0, date) } ?? date }
        if let date = other.latest { latest = latest.map { max($0, date) } ?? date }
    }

    func total(against exported: Double) -> Double? {
        let value = exported + delta
        return hasEstimate && value.isFinite ? value : nil
    }

    func sourceLabel(now: Date = Date()) -> String {
        guard let oldest, let latest else { return "Copie PC" }
        let style = Date.FormatStyle(date: .abbreviated, time: .shortened).locale(Locale(identifier: "fr_FR"))
        let low = oldest.formatted(style)
        let high = latest.formatted(style)
        let when = low == high ? high : low + " – " + high
        var parts = ["Cours : " + when]
        if isPartial { parts.append("Certains supports restent au prix PC.") }
        if now.timeIntervalSince(oldest) > 86_400 { parts.append("Au moins un cours date de plus de 24 h.") }
        return parts.joined(separator: " · ")
    }
}

struct AtlasAccountQuoteProjection {
    var accounts: [String: AtlasQuoteCoverage] = [:]
    var included = AtlasQuoteCoverage()

    static func symbol(for p: AtlasPosition, in snapshot: AtlasSnapshot) -> String? {
        guard p.currency == "EUR", let security = p.security,
              let exported = snapshot.extras?.quoteSymbols[security]?.uppercased(),
              AtlasMarketSearch.validTicker(exported) else { return nil }
        return exported
    }

    static func build(snapshot: AtlasSnapshot, quotes: [String: AtlasPublicQuote], now: Date = Date()) -> Self {
        var result = Self()
        let known = Set(snapshot.accounts.map(\.id))
        for p in snapshot.positions where known.contains(p.account) {
            let estimate = symbol(for:p,in:snapshot).flatMap { symbol in
                quotes[symbol].flatMap {
                    AtlasLocalPrice(quote:$0,expectedSymbol:symbol,positionCurrency:p.currency,
                                    quantity:p.quantity,average:p.average,now:now)
                }
            }
            result.accounts[p.account, default: AtlasQuoteCoverage()].record(exportedValue:p.value,estimate:estimate)
        }
        for account in snapshot.accounts where account.included {
            if let coverage = result.accounts[account.id] { result.included.add(coverage) }
        }
        return result
    }
}
