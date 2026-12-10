import Foundation

enum AtlasScope {
    struct Result {
        let totals: AtlasLedgerTotals
        let history: [AtlasPoint]
    }
    private struct External {
        let day: Date
        let dateKey: String
        let amount: Double
    }

    static func performance(_ snapshot: AtlasSnapshot, selected: Set<String>) -> Result? {
        guard let extra = snapshot.extras else { return nil }
        let all = Set(snapshot.accounts.map(\.id))
        let chosen = selected.intersection(all)
        if chosen.isEmpty || chosen == all {
            return extra.performance[""].map { Result(totals: $0, history: extra.accountHistory[""] ?? []) }
        }
        if chosen.count == 1, let id = chosen.first {
            return extra.performance[id].map { Result(totals: $0, history: extra.accountHistory[id] ?? []) }
        }
        let accounts = chosen.sorted()
        var valuesByDate: [String: (Double, Bool, Int)] = [:]
        for id in accounts {
            var unique: [String: AtlasPoint] = [:]
            for p in extra.accountHistory[id] ?? [] where p.value.isFinite { unique[p.date] = p }
            for p in unique.values {
                let prior = valuesByDate[p.date] ?? (0, false, 0)
                valuesByDate[p.date] = (prior.0 + p.value, prior.1 || p.reconstructed == true, prior.2 + 1)
            }
        }
        let history = valuesByDate.compactMap { d, value in
            value.2 == chosen.count ? AtlasPoint(date: d, value: value.0, reconstructed: value.1) : nil
        }.sorted { $0.date < $1.date }
        var deposits = 0.0, withdrawals = 0.0, opening = 0.0
        var flows: [External] = []
        func push(_ t: AtlasTrade, _ amount: Double) {
            guard amount.isFinite, abs(amount) > 0.000001,
                  let date = AtlasChartMath.date(t.date) else { return }
            flows.append(.init(day: date, dateKey: AtlasChartMath.day(date), amount: amount))
        }
        func included(_ id: String?) -> Bool { id.map(chosen.contains) ?? false }
        for t in extra.trades {
            let from = included(t.from), to = included(t.to)
            var booking = 0.0
            switch t.type {
            case "opening_cash" where included(t.account):
                opening += t.amount; push(t, t.amount)
            case "opening_position" where included(t.account):
                let cost = (t.quantity ?? 0) * (t.price ?? 0)
                opening += cost; push(t, cost)
            case "deposit" where included(t.to ?? t.account): booking = t.amount
            case "withdrawal" where included(t.from ?? t.account): booking = -t.amount
            case "transfer" where from != to: booking = to ? t.amount : -t.amount
            default: break
            }
            if booking > 0 { deposits += booking }
            else { withdrawals -= booking }
            push(t, booking)
        }
        let ledgers = accounts.compactMap { extra.performance[$0] }
        let value = snapshot.accounts.filter { chosen.contains($0.id) }.reduce(0) { $0 + $1.cash } +
            snapshot.positions.filter { chosen.contains($0.account) }.reduce(0) { $0 + $1.value }
        let capital = opening + deposits - withdrawals
        let end = AtlasChartMath.date(snapshot.created) ?? history.last.flatMap { AtlasChartMath.date($0.date) }
        var historyByDay = Dictionary(uniqueKeysWithValues: history.map { ($0.date, $0) })
        if let end { historyByDay[AtlasChartMath.day(end)] = .init(date: AtlasChartMath.day(end), value: value) }
        let observed = historyByDay.values.sorted { $0.date < $1.date }
        let t = twr(observed: observed, flows: flows)
        let returns = datedGains(observed: observed, flows: flows)
        let investor = flows.map { ($0.day, -$0.amount) } + (end.flatMap { value > 0 ? [($0, value)] : nil } ?? [])
        let totals = AtlasLedgerTotals(deposits: deposits, withdrawals: withdrawals, opening: opening,
            realized: ledgers.reduce(0) { $0 + $1.realized },
            unrealized: snapshot.positions.filter { chosen.contains($0.account) }.reduce(0) { $0 + $1.gain },
            dividends: ledgers.reduce(0) { $0 + $1.dividends }, fees: ledgers.reduce(0) { $0 + $1.fees },
            standaloneFees: ledgers.reduce(0) { $0 + $1.standaloneFees },
            totalGain: value - capital, capital: capital, value: value,
            twr: t.percent, xirr: xirr(investor), flowAdjustedHistory: t.series,
            contributionsHistory: returns.contributions, gainsHistory: returns.gain)
        return Result(totals: totals, history: history)
    }

    private static let daySeconds = 86400.0
    private static func twr(observed: [AtlasPoint], flows: [External]) -> (percent: Double?, series: [AtlasPoint]) {
        let grouped = Dictionary(grouping: flows, by: \.day).map { day, ops in
            (day, ops.reduce(0.0) { $0 + max(0, $1.amount) }, ops.reduce(0.0) { $0 + max(0, -$1.amount) })
        }.sorted { $0.0 < $1.0 }
        var index = 0, factor = 1.0
        var previous: (Date, Double)?
        var result: [AtlasPoint] = []
        for v in observed {
            guard let date = AtlasChartMath.date(v.date) else { continue }
            guard let (beforeDate, beforeValue) = previous else {
                if v.value > 0 {
                    previous = (date, v.value)
                    result.append(.init(date: v.date, value: 0, reconstructed: v.reconstructed))
                }
                continue
            }
            let d = date.timeIntervalSince(beforeDate)
            guard d > 0 else { continue }
            var net = 0.0, weighted = 0.0
            while index < grouped.count && grouped[index].0 <= date {
                let (event, ins, outs) = grouped[index]
                index += 1
                if event > beforeDate {
                    let remain = date.timeIntervalSince(event)
                    net += ins - outs
                    weighted += ins * min(1, (remain + daySeconds) / d) - outs * remain / d
                }
            }
            let denominator = beforeValue + weighted
            guard denominator > 0.00000001, v.value >= 0 else { return (nil, result) }
            let multiplier = 1 + (v.value - beforeValue - net) / denominator
            guard multiplier >= 0, (factor * multiplier).isFinite else { return (nil, result) }
            factor *= multiplier
            result.append(.init(date: v.date, value: (factor - 1) * 100, reconstructed: v.reconstructed))
            previous = (date, v.value)
            if v.value <= 0.00000001 && v.date != observed.last?.date { return (nil, result) }
        }
        return (result.count > 1 ? (factor-1)*100 : nil, result)
    }

    private static func datedGains(observed: [AtlasPoint], flows: [External]) -> (contributions: [AtlasPoint], gain: [AtlasPoint]) {
        let groups = Dictionary(grouping: flows, by: \.dateKey)
        let amounts = groups.keys.sorted().map { key in (key, (groups[key] ?? []).reduce(0) { $0 + $1.amount }) }
        var running = 0.0
        let cumulated = amounts.map { date, flow in
            running += flow
            return AtlasPoint(date: date, value: running)
        }
        var j = 0
        running = 0
        var gain: [AtlasPoint] = []
        for p in observed {
            while j < amounts.count && amounts[j].0 <= p.date {
                running += amounts[j].1
                j += 1
            }
            if running > 0.00000001 {
                gain.append(.init(date: p.date, value: 100 * (p.value - running) / running, reconstructed: p.reconstructed))
            }
        }
        return (cumulated, gain)
    }

    private static func xirr(_ input: [(Date, Double)]) -> Double? {
        let f = input.filter { abs($0.1) > 0.00000001 && $0.1.isFinite }.sorted { $0.0 < $1.0 }
        guard f.count >= 2, f.contains(where: { $0.1 > 0 }), f.contains(where: { $0.1 < 0 }),
              let first = f.first, let last = f.last, first.0 != last.0 else { return nil }
        let terms = f.map { ($0.0.timeIntervalSince(first.0) / (daySeconds * 365), $0.1) }
        func npv(_ logRate: Double) -> Double { terms.reduce(0) { $0 + $1.1 * exp(-$1.0 * logRate) } }
        let grid = [-6.0, -2, -1, -0.4, 0, 0.4, 1, 2, 6]
        var roots: [Double] = []
        for i in grid.indices.dropLast() {
            var left = grid[i], right = grid[i+1], a = npv(left)
            let b = npv(right)
            if abs(a) < 0.00000001 { roots.append(left) }
            guard a * b < 0 else { continue }
            for _ in 0..<72 {
                let center = (left + right) / 2
                let value = npv(center)
                if a * value <= 0 { right = center }
                else { left = center; a = value }
            }
            roots.append((left + right) / 2)
        }
        if abs(npv(6)) < 0.00000001 { roots.append(6) }
        return roots.count == 1 ? 100 * expm1(roots[0]) : nil
    }
}

enum AtlasBudgetMonth {
    static func previous(from date: Date = Date(), zone: TimeZone = AtlasChartMath.paris) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let start = calendar.dateInterval(of: .month, for: date)?.start ?? date
        let prior = calendar.date(byAdding: .month, value: -1, to: start) ?? start
        return String(AtlasChartMath.day(prior, zone: zone).prefix(7))
    }

    static func label(_ month: String) -> String {
        guard let date = AtlasChartMath.date(month + "-01") else { return month }
        let formatter = DateFormatter()
        formatter.locale = AtlasChartMath.fr
        formatter.timeZone = AtlasChartMath.utc
        formatter.dateFormat = "LLLL yyyy"
        return formatter.string(from: date).capitalized(with: AtlasChartMath.fr)
    }
}
