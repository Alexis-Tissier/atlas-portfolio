import Foundation

/// Scoped to an exact account in the authenticated export. No new valuations, price
/// writes, performance computation or cash-flow assumptions belong in this reader.
struct AtlasAccountRecap {
    enum HistoryKind: Equatable { case balance, returnAdjusted, unavailable }
    let kind: HistoryKind
    let history: [AtlasPoint]
    let twr: Double?
    let cash: Double
    let positionValue: Double
    var total: Double { cash + positionValue }
    let operations: [AtlasTrade]

    static let investingKinds: Set<String> = ["pea","pea_pme","cto","assurance_vie","insurance","life_insurance","pee","per","crypto","crypto_wallet"]

    init(account: AtlasAccount, snapshot: AtlasSnapshot) {
        cash = account.cash
        positionValue = snapshot.positions.filter { $0.account == account.id }.reduce(0) { $0 + $1.value }
        let extras = snapshot.extras
        operations = Array((extras?.trades ?? []).lazy.filter { $0.scope.contains(account.id) }.prefix(6))
        let accountHistory = Self.validHistory(extras?.accountHistory[account.id] ?? [])
        guard Self.investingKinds.contains(account.kind) else {
            let observed = accountHistory.filter { $0.reconstructed != true }
            guard observed.count >= 2 else { kind = .unavailable; history = []; twr = nil; return }
            kind = .balance; history = observed; twr = nil; return
        }
        guard let ledger = extras?.performance[account.id], let validTWR = ledger.twr, validTWR.isFinite else {
            kind = .unavailable; history = []; twr = nil; return
        }
        let points = Self.validHistory(ledger.flowAdjustedHistory)
        let accountDates = Set(accountHistory.map(\.date))
        // Accept dated, explicitly flagged PC reconstructions grounded in the account's
        // own balance history, but not a synthetic seed + the current export alone.
        guard points.filter({ accountDates.contains($0.date) }).count >= 2 else {
            kind = .unavailable; history = []; twr = nil; return
        }
        kind = .returnAdjusted; history = points; twr = validTWR
    }
    private static func validHistory(_ input: [AtlasPoint]) -> [AtlasPoint] {
        var entries = [String: AtlasPoint]()
        for point in input where point.value.isFinite && point.date.count == 10 && AtlasChartMath.date(point.date) != nil {
            if let previous = entries[point.date], previous.reconstructed != true && point.reconstructed == true { continue }
            entries[point.date] = point
        }
        return entries.values.sorted { $0.date < $1.date }
    }
}
