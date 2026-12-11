import SwiftUI
import Charts
import Foundation

private struct Candle: Identifiable {
    let date: Date, open: Double, high: Double, low: Double, close: Double
    var id: Date { date }
    var tone: Color { close >= open ? .green : .red }
}
private struct QuoteResponse: Decodable {
    let chart: Result
    struct Result: Decodable { let result: [History]? }
    struct History: Decodable {
        let timestamp: [Double]?
        let indicators: Indicators
        let meta: Meta?
    }
    struct Meta: Decodable { let currency: String?; let exchangeTimezoneName: String? }
    struct Indicators: Decodable { let quote: [Quote] }
    struct Quote: Decodable { let open, high, low, close: [Double?] }
}

struct AtlasPositionDetail: View {
    let snapshot: AtlasSnapshot
    let name: String, ticker: String, account: String
    let security: String?
    let open: AtlasPosition?
    let closed: AtlasClose?
    let demo: Bool, hidden: Bool
    @Environment(\.scenePhase) private var phase
    @ObservedObject var localQuotes: AtlasLocalQuotes
    @State private var period = "6mo"
    @State private var candles: [Candle] = []
    @State private var chartCurrency: String?
    @State private var loadedPeriod: String?
    @State private var selection: Int?
    @State private var pinnedIndex: Int?
    @State private var exchangeZone = AtlasChartMath.utc
    @State private var loading = false
    @State private var didRequest = false
    @State private var loadError = false
    @State private var request = UUID()
    private var fmt: AtlasFormat { .init(hidden: hidden) }
    private var symbol: String? { security.flatMap { snapshot.extras?.quoteSymbols[$0] } }
    private var activeIndex: Int? {
        guard !candles.isEmpty else { return nil }
        return max(0, min(candles.count - 1, selection ?? pinnedIndex ?? candles.count - 1))
    }

    private var selected: Candle? { activeIndex.map { candles[$0] } }
    private var operations: [AtlasTrade] { (snapshot.extras?.trades ?? []).filter {
        let order = $0
        let sameTitle = security.map { $0 == order.security } ?? (order.ticker == ticker)
        return $0.account == account && sameTitle && ["buy", "sell", "opening_position", "dividend"].contains($0.type)
    } }
    private var ordersByDate: [String: [AtlasTrade]] {
        Dictionary(grouping: operations.filter { $0.type == "buy" || $0.type == "sell" }, by: { String($0.date.prefix(10)) })
    }
    var body: some View {
        List {
            Section("Position") {
                LabeledContent("Symbole", value: ticker)
                if let name = snapshot.accounts.first(where: { $0.id == account })?.name { LabeledContent("Compte", value: name) }
                if let p = open {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(demo ? "Dernier cours Atlas" : "Cours PC importé").font(.caption.weight(.medium)).foregroundStyle(.secondary)
                        Text(fmt.money(p.price)).font(.system(.title, design: .rounded, weight: .bold)).monospacedDigit()
                        Text("PRU " + fmt.money(p.average)).font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                    }.padding(.vertical, 4)
                    LabeledContent("Quantité", value: fmt.number(p.quantity))
                    LabeledContent(demo ? "Valeur" : "Valeur PC importée", value: fmt.money(p.value))
                    LabeledContent(demo ? "Plus-value latente" : "Plus-value latente PC", value: fmt.money(p.gain))
                }
                if let p = closed {
                    LabeledContent("Clôturée le", value: p.date)
                    LabeledContent("Produit net", value: fmt.money(p.proceeds))
                    LabeledContent("Coût", value: fmt.money(p.cost))
                    LabeledContent("Gain réalisé", value: fmt.money(p.gain))
                }
            }
            if let p = open, !demo && !hidden {
                Section("Estimation iPhone") {
                    if let price = localQuotes.price(for: p, in: snapshot) {
                        LabeledContent("Cours consulté sur iPhone", value: fmt.money(price.quote.price))
                            .accessibilityIdentifier("atlasDatedLocalPrice")
                        LabeledContent("Heure du cours", value: price.quote.marketTime.formatted(date: .abbreviated, time: .shortened))
                            .accessibilityIdentifier("atlasMarketTimestamp")
                        LabeledContent("Valeur estimée", value: fmt.money(price.value))
                        LabeledContent("Plus-value latente estimée", value: fmt.money(price.gain))
                        Text("Yahoo Finance · dernier cours disponible, éventuellement différé. Cette estimation n’est pas synchronisée avec le PC.")
                            .font(.footnote).foregroundStyle(.secondary)
                    } else if p.currency != "EUR" {
                        Text("Valeurs PC conservées : aucune conversion de devise sur iPhone.").foregroundStyle(.secondary)
                    } else if let code = AtlasLocalQuotes.symbol(for: p, in: snapshot), let quote = localQuotes.quotes[code], quote.currency != "EUR" {
                        Text("Valeurs PC conservées : le symbole ne cote pas en euros chez la source.").foregroundStyle(.secondary)
                    } else {
                        Text(AtlasLocalQuotes.symbol(for: p, in: snapshot) == nil
                             ? "Aucun symbole vérifié : valeurs PC conservées."
                             : "Aucun cours local disponible : valeurs PC conservées.").foregroundStyle(.secondary)
                    }
                    if let code = AtlasLocalQuotes.symbol(for: p, in: snapshot) {
                        Button("Actualiser", systemImage: "arrow.clockwise") {
                            Task { await localQuotes.refresh(symbols: [code], manual: true) }
                        }.disabled(phase != .active || localQuotes.loading)
                         .accessibilityIdentifier("atlasRefreshPositionQuote")
                    }
                }
            }
            Section("Cours · bougies quotidiennes") {
                if hidden { Text("Montants masqués").foregroundStyle(.secondary) }
                else if demo {
                    chart
                    Text("Bougies fictives pour la démonstration").font(.caption).foregroundStyle(.secondary)
                } else if symbol != nil {
                    Picker("Période", selection: $period) {
                        Text("1M").tag("1mo"); Text("6M").tag("6mo"); Text("1A").tag("1y")
                    }.pickerStyle(.segmented)
                    if loading { ProgressView("Chargement du cours…") }
                    else if !candles.isEmpty {
                        chart
                        Text("Yahoo Finance · dernière bougie disponible").font(.caption).foregroundStyle(.secondary)
                        if loadError { Text("Actualisation indisponible. Les cours précédents sont conservés.").font(.footnote).foregroundStyle(.secondary) }
                        Button("Actualiser le cours", systemImage: "arrow.clockwise") { Task { await load() } }
                    }
                    else {
                        if loadError { Text("Cours indisponible pour cette période.").font(.footnote).foregroundStyle(.secondary) }
                        Button(loadError ? "Réessayer" : "Charger le cours") { Task { await load() } }
                    }
                } else { Text("Aucun symbole de cotation vérifié dans cet export.").foregroundStyle(.secondary) }
            }
            Section("Opérations sur le titre") {
                if operations.isEmpty { Text("Aucune opération enregistrée.").foregroundStyle(.secondary) }
                ForEach(operations) { t in
                    LabeledContent {
                        Text(fmt.money(t.amount)).monospacedDigit()
                    } label: {
                        VStack(alignment: .leading) {
                            Text(t.kind)
                            Text(t.date + " · Frais : " + fmt.money(t.fees)).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }.atlasList().navigationTitle(name).navigationBarTitleDisplayMode(.inline)
        .onAppear { if demo { demoChart() } }
        .onChange(of: period) { _, _ in
            if demo { demoChart() }
            else if didRequest { Task { await load() } }
        }
    }
    private var chart: some View {
        let orders = ordersByDate
        let minPrice = candles.map(\.low).min() ?? 1
        let maxPrice = candles.map(\.high).max() ?? minPrice
        let domain = AtlasChartMath.candleBounds(low: minPrice, high: maxPrice)
        let margin = (domain.upperBound - domain.lowerBound) * 0.045
        let basis = open?.average ?? 0
        let showBasis = chartCurrency == "EUR" && basis > 0 && domain.contains(basis)
        let rows = Array(candles.enumerated())
        let visibleTrades = rows.contains { orders[AtlasChartMath.day($0.element.date, zone: exchangeZone)] != nil }
        return VStack(alignment: .leading, spacing: 10) {
            if let c = selected {
                candleReadout(c)
            }
            Chart {
                if showBasis {
                    RuleMark(y: .value("PRU", basis))
                        .foregroundStyle(AtlasTheme.brand.opacity(0.7))
                        .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 4]))
                }
                if let activeIndex {
                    RuleMark(x: .value("Séance sélectionnée", activeIndex)).foregroundStyle(.secondary.opacity(0.63))
                        .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                }
                ForEach(rows, id: \.offset) { i, c in
                    RuleMark(x: .value("Séance", i), yStart: .value("Bas", c.low), yEnd: .value("Haut", c.high))
                        .foregroundStyle(c.tone).lineStyle(StrokeStyle(lineWidth: 1))
                    BarMark(x: .value("Séance", i),
                            yStart: .value("Corps bas", min(c.open, c.close)),
                            yEnd: .value("Corps haut", max(c.open, c.close)),
                            width: .ratio(0.70))
                        .foregroundStyle(c.tone)
                    if let dayOrders = orders[AtlasChartMath.day(c.date, zone: exchangeZone)] {
                        if dayOrders.contains(where: { $0.type == "buy" }) {
                            PointMark(x: .value("Séance", i), y: .value("Repère achat", c.low - margin))
                                .foregroundStyle(Color.blue).symbol(.circle).symbolSize(43)
                                .accessibilityLabel("Achat le " + AtlasChartMath.label(c.date, wide: true, zone: exchangeZone))
                        }
                        if dayOrders.contains(where: { $0.type == "sell" }) {
                            PointMark(x: .value("Séance", i), y: .value("Repère vente", c.high + margin))
                                .foregroundStyle(Color.orange).symbol(.diamond).symbolSize(50)
                                .accessibilityLabel("Vente le " + AtlasChartMath.label(c.date, wide: true, zone: exchangeZone))
                        }
                    }
                }
            }
            .chartXScale(domain: -1...max(1, candles.count))
            .chartYScale(domain: domain)
            .chartXAxis {
                AxisMarks(values: AtlasChartMath.ticks(candles.count)) { axisValue in
                    if let i = axisValue.as(Int.self), candles.indices.contains(i) {
                        AxisValueLabel { Text(AtlasChartMath.label(candles[i].date, zone: exchangeZone)).font(.caption2.monospacedDigit()).foregroundStyle(.secondary) }
                    }
                }
            }
            .chartYAxis {
                AxisMarks(position: .trailing, values: .automatic(desiredCount: 5)) { value in
                    AxisGridLine(stroke: StrokeStyle(lineWidth: 0.5)).foregroundStyle(.secondary.opacity(0.22))
                    if let number = value.as(Double.self) {
                        AxisValueLabel { Text(number.formatted(.number.precision(.fractionLength(0...2)).locale(AtlasChartMath.fr))).font(.caption2.monospacedDigit()).foregroundStyle(.secondary) }
                    }
                }
            }
            .chartXSelection(value: $selection)
            .frame(height: 217)
            .accessibilityLabel("Historique du cours en bougies")
            .accessibilityAdjustableAction { direction in
                guard let i = activeIndex else { return }
                switch direction {
                case .increment: pinnedIndex = min(i + 1, candles.count - 1)
                case .decrement: pinnedIndex = max(i - 1, 0)
                @unknown default: break
                }
            }
            if visibleTrades || showBasis {
                HStack(spacing: 12) {
                    if visibleTrades {
                        Label("Achats", systemImage: "circle.fill").foregroundStyle(Color.blue).accessibilityIdentifier("atlasBuyLegend")
                        Label("Ventes", systemImage: "diamond.fill").foregroundStyle(Color.orange).accessibilityIdentifier("atlasSellLegend")
                    }
                    if showBasis {
                        Label("PRU " + fmt.money(basis), systemImage: "line.horizontal.3.decrease").foregroundStyle(AtlasTheme.brand)
                    }
                }.font(.caption2.weight(.medium))
            }
            if let c = selected, let trades = orders[AtlasChartMath.day(c.date, zone: exchangeZone)], !trades.isEmpty {
                ForEach(trades) { order in
                    VStack(alignment: .leading, spacing: 3) {
                        Text(order.kind).font(.caption.weight(.semibold))
                        Text(executionText(order)).font(.caption2).foregroundStyle(.secondary)
                    }.padding(.vertical, 2)
                }
            }
            if !operations.isEmpty && !visibleTrades {
                Text("Aucun achat ou vente ne correspond à une séance de cette période.").font(.caption).foregroundStyle(.secondary)
            }
        }
        .onChange(of: selection) { _, value in
            if let value { pinnedIndex = value }
        }
    }

    private func executionText(_ order: AtlasTrade) -> String {
        let quantity = order.quantity.map { fmt.number($0) } ?? "—"
        let price = order.price.map { fmt.money($0) } ?? "—"
        return quantity + " à " + price + " · Frais " + fmt.money(order.fees)
    }

    private func candleReadout(_ c: Candle) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(AtlasChartMath.label(c.date, wide: true, zone: exchangeZone))
                .font(.subheadline.weight(.semibold))
            let currency = chartCurrency ?? "EUR"
            let values = [("Ouverture", c.open), ("Plus haut", c.high), ("Plus bas", c.low), ("Clôture", c.close)]
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 68), spacing: 6)], spacing: 5) {
                ForEach(values.indices, id: \.self) { i in
                    VStack(alignment: .leading, spacing: 3) {
                        Text(values[i].0).font(.caption2).foregroundStyle(.secondary)
                        Text(fmt.money(values[i].1, currency)).font(.caption.weight(.semibold)).monospacedDigit().minimumScaleFactor(0.68).lineLimit(1)
                    }.frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }.accessibilityIdentifier("atlasCandleReadout")
    }

    private func demoChart() {
        let count = period == "1mo" ? 22 : (period == "1y" ? 260 : 135)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = AtlasChartMath.utc
        guard var d = AtlasChartMath.date("2026-12-10") else { return }
        var dates: [Date] = []
        while dates.count < count {
            let weekday = calendar.component(.weekday, from: d)
            if weekday != 1 && weekday != 7 { dates.append(d) }
            guard let previous = calendar.date(byAdding: .day, value: -1, to: d) else { break }
            d = previous
        }
        candles = dates.reversed().enumerated().map { i, date in
            let base = 54 + Double(i) * 0.03
            let a = base + sin(Double(i) * 0.56), b = base + cos(Double(i) * 0.48)
            return Candle(date: date, open: a, high: max(a, b) + 0.38, low: min(a, b) - 0.31, close: b)
        }
        chartCurrency = "EUR"
        exchangeZone = AtlasChartMath.utc
        selection = nil
        pinnedIndex = nil
    }
    @MainActor private func load() async {
        guard let symbol, !symbol.isEmpty, symbol.count <= 45,
              let component = symbol.addingPercentEncoding(withAllowedCharacters: CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-.^=_"))),
              let url = URL(string: "https://query1.finance.yahoo.com/v8/finance/chart/\(component)?range=\(period)&interval=1d") else { return }
        let id = UUID(); request = id
        selection = nil; pinnedIndex = nil
        if loadedPeriod != period { candles = []; chartCurrency = nil }
        loading = true; didRequest = true; loadError = false
        do {
            var req = URLRequest(url: url, timeoutInterval: 12)
            req.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
            let (data, response) = try await URLSession.shared.data(for: req)
            guard request == id else { return }
            guard (response as? HTTPURLResponse)?.statusCode == 200,
                  let history = try JSONDecoder().decode(QuoteResponse.self, from: data).chart.result?.first,
                  let dates = history.timestamp, let q = history.indicators.quote.first else { throw AtlasError.invalid }
            let count = [dates.count, q.open.count, q.high.count, q.low.count, q.close.count].min() ?? 0
            let observed: [Candle] = (0..<count).compactMap { i in
                guard let a = q.open[i], let hi = q.high[i], let lo = q.low[i], let b = q.close[i], AtlasChartMath.isComplete(open: a, high: hi, low: lo, close: b), dates[i].isFinite else { return nil }
                return Candle(date: Date(timeIntervalSince1970: dates[i]), open: a, high: hi, low: lo, close: b)
            }
            let zone = history.meta?.exchangeTimezoneName.flatMap { TimeZone(identifier: $0) } ?? AtlasChartMath.utc
            var unique: [String: Candle] = [:]
            for candle in observed.sorted(by: { $0.date < $1.date }) { unique[AtlasChartMath.day(candle.date, zone: zone)] = candle }
            let next = unique.values.sorted { $0.date < $1.date }
            guard !next.isEmpty else { throw AtlasError.invalid }
            exchangeZone = zone
            candles = next
            loadedPeriod = period
            chartCurrency = history.meta?.currency
        } catch { if request == id { loadError = true } }
        if request == id { loading = false }
    }
}
