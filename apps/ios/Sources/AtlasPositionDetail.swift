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
    struct Meta: Decodable { let currency: String? }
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
    @State private var period = "6mo"
    @State private var candles: [Candle] = []
    @State private var chartCurrency: String?
    @State private var chosenDate: Date?
    @State private var loading = false
    @State private var didRequest = false
    @State private var loadError = false
    @State private var request = UUID()
    private var fmt: AtlasFormat { .init(hidden: hidden) }
    private var symbol: String? { security.flatMap { snapshot.extras?.quoteSymbols[$0] } }
    private var selected: Candle? {
        guard let chosenDate else { return candles.last }
        return candles.min { abs($0.date.timeIntervalSince(chosenDate)) < abs($1.date.timeIntervalSince(chosenDate)) }
    }
    private var operations: [AtlasTrade] { (snapshot.extras?.trades ?? []).filter {
        $0.account == account && ($0.security == security || (security == nil && $0.ticker == ticker)) && ["buy", "sell", "opening_position", "dividend"].contains($0.type)
    } }
    var body: some View {
        List {
            Section("Position") {
                LabeledContent("Symbole", value: ticker)
                if let name = snapshot.accounts.first(where: { $0.id == account })?.name { LabeledContent("Compte", value: name) }
                if let p = open {
                    LabeledContent("Quantité", value: fmt.number(p.quantity))
                    LabeledContent("Dernier cours Atlas", value: fmt.money(p.price))
                    LabeledContent("PRU", value: fmt.money(p.average))
                    LabeledContent("Valeur", value: fmt.money(p.value))
                    LabeledContent("Plus-value latente", value: fmt.money(p.gain))
                }
                if let p = closed {
                    LabeledContent("Clôturée le", value: p.date)
                    LabeledContent("Produit net", value: fmt.money(p.proceeds))
                    LabeledContent("Coût", value: fmt.money(p.cost))
                    LabeledContent("Gain réalisé", value: fmt.money(p.gain))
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
                    else if !candles.isEmpty { chart; Text("Yahoo Finance · cotation brute").font(.caption).foregroundStyle(.secondary) }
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
        VStack {
            Chart {
                ForEach(candles) { c in
                    RuleMark(x: .value("Date", c.date), yStart: .value("Bas", c.low), yEnd: .value("Haut", c.high)).foregroundStyle(c.tone)
                    BarMark(x: .value("Date", c.date), yStart: .value("Corps bas", min(c.open, c.close)), yEnd: .value("Corps haut", max(c.open, c.close)), width: .ratio(0.65)).foregroundStyle(c.tone)
                }
                if let selected { RuleMark(x: .value("Sélection", selected.date)).foregroundStyle(.secondary.opacity(0.52)) }
            }.chartYScale(domain: .automatic(includesZero: false))
                .chartXSelection(value: $chosenDate)
                .frame(height: 210)
                .accessibilityLabel("Historique du cours en bougies")
            if let c = selected {
                Text(c.date.formatted(date: .abbreviated, time: .omitted)).font(.caption).foregroundStyle(.secondary)
                let currency = chartCurrency ?? "EUR"
                Text("O \(fmt.money(c.open, currency))  H \(fmt.money(c.high, currency))  B \(fmt.money(c.low, currency))  C \(fmt.money(c.close, currency))")
                    .font(.caption.monospacedDigit()).multilineTextAlignment(.center)
            }
        }
    }
    private func demoChart() {
        let count = period == "1mo" ? 22 : (period == "1y" ? 120 : 60)
        candles = (0..<count).map { i in
            let base = 54 + Double(i) * 0.075
            let a = base + sin(Double(i) * 0.83), b = base + cos(Double(i) * 0.72)
            return Candle(date: Date(timeIntervalSince1970: 1796601600 - Double(count - i) * 86400), open: a, high: max(a, b) + 0.38, low: min(a, b) - 0.31, close: b)
        }
        chartCurrency = "EUR"
    }
    @MainActor private func load() async {
        guard let symbol, !symbol.isEmpty, symbol.count <= 45,
              let component = symbol.addingPercentEncoding(withAllowedCharacters: CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-.^=_"))),
              let url = URL(string: "https://query1.finance.yahoo.com/v8/finance/chart/\(component)?range=\(period)&interval=1d") else { return }
        let id = UUID(); request = id
        chosenDate = nil; candles = []; loading = true; didRequest = true; loadError = false
        do {
            var req = URLRequest(url: url, timeoutInterval: 12)
            req.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
            let (data, response) = try await URLSession.shared.data(for: req)
            guard request == id else { return }
            guard (response as? HTTPURLResponse)?.statusCode == 200,
                  let history = try JSONDecoder().decode(QuoteResponse.self, from: data).chart.result?.first,
                  let dates = history.timestamp, let q = history.indicators.quote.first else { throw AtlasError.invalid }
            let count = [dates.count, q.open.count, q.high.count, q.low.count, q.close.count].min() ?? 0
            let next: [Candle] = (0..<count).compactMap { i in
                guard let a = q.open[i], let hi = q.high[i], let lo = q.low[i], let b = q.close[i], [a, hi, lo, b].allSatisfy(\.isFinite) else { return nil }
                return Candle(date: Date(timeIntervalSince1970: dates[i]), open: a, high: hi, low: lo, close: b)
            }
            guard !next.isEmpty else { throw AtlasError.invalid }
            candles = next; chartCurrency = history.meta?.currency
        } catch { if request == id { loadError = true } }
        if request == id { loading = false }
    }
}
