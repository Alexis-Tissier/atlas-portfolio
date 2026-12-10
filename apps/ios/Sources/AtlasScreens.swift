import SwiftUI
import Charts

struct AtlasFormat {
    let hidden: Bool
    func money(_ x: Double, _ currency: String = "EUR") -> String {
        if hidden { return "••••" }
        return x.formatted(.currency(code: currency).locale(Locale(identifier: "fr_FR")))
    }
    func percent(_ x: Double?) -> String {
        if hidden { return "••••" }
        guard let x else { return "—" }
        return (x/100).formatted(.percent.precision(.fractionLength(1)).locale(Locale(identifier: "fr_FR")))
    }
    func number(_ x: Double) -> String {
        hidden ? "••••" : x.formatted(.number.precision(.fractionLength(0...6)).locale(Locale(identifier: "fr_FR")))
    }
}
private struct ValueRow: View {
    let title: String, value: String
    var detail: String? = nil
    var tone: Color = .primary
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.subheadline.weight(.medium))
                if let detail { Text(detail).font(.caption).foregroundStyle(.secondary) }
            }
            Spacer(minLength: 4)
            Text(value).font(.subheadline.weight(.semibold)).foregroundStyle(tone).monospacedDigit()
                .multilineTextAlignment(.trailing)
        }.padding(.vertical, 3)
    }
}
private struct Metrics: View {
    let pairs: [(String, String)]
    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 135), spacing: 12)], spacing: 12) {
            ForEach(pairs.indices, id: \.self) { i in
                VStack(alignment: .leading, spacing: 6) {
                    Text(pairs[i].0).font(.caption).foregroundStyle(.secondary)
                    Text(pairs[i].1).font(.system(.headline, design: .rounded, weight: .bold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.65)
                }.frame(maxWidth: .infinity, alignment: .leading).padding(12)
                    .background(AtlasTheme.brand.opacity(0.08), in: RoundedRectangle(cornerRadius: 16))
                    .accessibilityElement(children: .combine)
            }
        }.padding(.vertical, 4)
    }
}
private struct HistoryChart: View {
    private struct Observation: Identifiable {
        let date: Date, value: Double
        let reconstructed: Bool
        var id: Date { date }
    }

    let points: [AtlasPoint]
    var title = "Valorisation"
    var percent = false
    @State private var dateUnderFinger: Date?
    @State private var pinned: Date?

    private var observations: [Observation] {
        points.compactMap { p in
            guard p.value.isFinite, let date = AtlasChartMath.date(p.date) else { return nil }
            return Observation(date: date, value: p.value, reconstructed: p.reconstructed == true)
        }.sorted { $0.date < $1.date }
    }
    var body: some View {
        let data = observations
        let chosen = (dateUnderFinger ?? pinned).flatMap { day in
            data.min { abs($0.date.timeIntervalSince(day)) < abs($1.date.timeIntervalSince(day)) }
        } ?? data.last
        VStack(alignment: .leading, spacing: 9) {
            if let chosen {
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(.subheadline.weight(.semibold))
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(readout(chosen.value)).font(.system(.title3, design: .rounded, weight: .bold)).monospacedDigit()
                        Spacer(minLength: 4)
                        VStack(alignment: .trailing, spacing: 2) {
                            Text(AtlasChartMath.label(chosen.date, wide: true))
                            if chosen.reconstructed { Text("Reconstitué") }
                        }.font(.caption).foregroundStyle(.secondary)
                    }.accessibilityIdentifier("atlasChartValue")
                }
                if data.count > 1 {
                    Chart {
                        ForEach(Array(data.indices.dropLast()), id: \.self) { i in
                            let before = data[i]
                            let after = data[i + 1]
                            let gap = after.date.timeIntervalSince(before.date) > (percent ? 7 : 45) * 86400
                            ForEach([before, after]) { p in
                                LineMark(x: .value("Date", p.date), y: .value(title, p.value), series: .value("Intervalle", i))
                                    .foregroundStyle(AtlasTheme.brand)
                                    .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round, dash: gap ? [4, 4] : []))
                            }
                        }
                        RuleMark(x: .value("Sélection", chosen.date))
                            .foregroundStyle(.secondary.opacity(0.52))
                            .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                        PointMark(x: .value("Date sélectionnée", chosen.date), y: .value(title, chosen.value))
                            .foregroundStyle(AtlasTheme.brand).symbolSize(43)
                    }
                    .chartYAxis {
                        AxisMarks(position: .trailing, values: .automatic(desiredCount: 4)) { value in
                            AxisGridLine(stroke: StrokeStyle(lineWidth: 0.5)).foregroundStyle(.secondary.opacity(0.20))
                            if let n = value.as(Double.self) {
                                AxisValueLabel { Text(axis(n)).font(.caption2.monospacedDigit()).foregroundStyle(.secondary) }
                            }
                        }
                    }
                    .chartXAxis {
                        AxisMarks(values: .automatic(desiredCount: 4)) { value in
                            if let date = value.as(Date.self) {
                                AxisValueLabel { Text(AtlasChartMath.label(date)).font(.caption2.monospacedDigit()).foregroundStyle(.secondary) }
                            }
                        }
                    }
                    .chartYScale(domain: .automatic(includesZero: false))
                    .chartXSelection(value: $dateUnderFinger)
                    .frame(height: 154)
                    .accessibilityLabel(title + " : valeurs aux dates enregistrées")
                    .accessibilityAdjustableAction { direction in
                        guard let idx = data.firstIndex(where: { $0.date == chosen.date }) else { return }
                        switch direction {
                        case .increment: pinned = data[min(idx + 1, data.count - 1)].date
                        case .decrement: pinned = data[max(idx - 1, 0)].date
                        @unknown default: break
                        }
                    }
                    Text("Glisse sur le graphique pour lire un point.").font(.caption2).foregroundStyle(.secondary)
                } else {
                    Text("Une seule valorisation enregistrée.").font(.caption).foregroundStyle(.secondary)
                }
            } else {
                Text(title).font(.subheadline.weight(.semibold))
                Text("Historique insuffisant").font(.footnote).foregroundStyle(.secondary)
            }
        }.padding(.vertical, 7)
        .onChange(of: dateUnderFinger) { _, value in
            if let value { pinned = value }
        }.onChange(of: points.map(\.id)) { _, _ in
            dateUnderFinger = nil
            pinned = nil
        }
    }

    private func readout(_ value: Double) -> String {
        if percent {
            return (value / 100).formatted(.percent.precision(.fractionLength(2)).locale(AtlasChartMath.fr))
        }
        return value.formatted(.currency(code: "EUR").precision(.fractionLength(2)).locale(AtlasChartMath.fr))
    }
    private func axis(_ value: Double) -> String {
        if percent { return (value / 100).formatted(.percent.precision(.fractionLength(0...1)).locale(AtlasChartMath.fr)) }
        return value.formatted(.number.precision(.fractionLength(0...2)).locale(AtlasChartMath.fr)) + " €"
    }
}

struct AtlasHome: View {
    let snapshot: AtlasSnapshot, demo: Bool, hidden: Bool
    let onSync: () -> Void
    @Environment(\.colorScheme) var scheme
    var fmt: AtlasFormat { .init(hidden: hidden) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 23) {
                hero
                VStack(alignment: .leading, spacing: 11) {
                    sectionTitle("Mes comptes", detail: "\(snapshot.accounts.count)")
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 146), spacing: 9)], spacing: 9) {
                        ForEach(snapshot.accounts) { account in accountTile(account) }
                    }
                }
                VStack(alignment: .leading, spacing: 11) {
                    sectionTitle("Biens personnels", detail: nil)
                    if let extras = snapshot.extras, !extras.assets.isEmpty {
                        VStack(spacing: 12) {
                            ForEach(extras.assets) { asset in
                                HStack(alignment: .center, spacing: 11) {
                                    AtlasGlyph(icon: asset.kind == "Immobilier" ? "building.2.fill" : "car.side.fill", tint: AtlasTheme.brand)
                                    ValueRow(title: asset.name, value: fmt.money(asset.net),
                                             detail: asset.kind + (asset.included ? " · Inclus" : " · Hors patrimoine"))
                                }
                                if asset.id != extras.assets.last?.id { Divider().padding(.leading, 50) }
                            }
                        }.padding(15).modifier(AtlasSurface())
                    } else {
                        HStack(spacing: 10) {
                            AtlasGlyph(icon: "house.and.flag.fill")
                            VStack(alignment: .leading, spacing: 4) {
                                Text(snapshot.extras == nil ? "Biens non importés" : "Aucun bien enregistré").font(.subheadline.weight(.semibold))
                                if snapshot.extras == nil {
                                    Button("Importer un export récent", action: onSync).font(.footnote.weight(.medium))
                                }
                            }
                            Spacer(minLength: 0)
                        }.padding(14).modifier(AtlasSurface())
                    }
                }
            }.frame(maxWidth: 570).padding(.horizontal, 18).padding(.top, 8).padding(.bottom, 14)
            .frame(maxWidth: .infinity)
        }
        .background { AtlasBackground() }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func sectionTitle(_ title: String, detail: String?) -> some View {
        HStack {
            Text(title).font(.system(.title3, design: .rounded, weight: .bold)).accessibilityAddTraits(.isHeader)
            Spacer()
            if let detail {
                Text(detail).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    .padding(.horizontal, 9).padding(.vertical, 4)
                    .background(AtlasTheme.brand.opacity(0.10), in: Capsule())
                    .accessibilityLabel("\(detail) comptes")
            }
        }
        .padding(.horizontal, 2)
    }

    private var hero: some View {
        VStack(alignment: .leading, spacing: 11) {
            HStack(alignment: .center) {
                Label("Patrimoine net", systemImage: "circle.hexagongrid")
                    .font(.subheadline.weight(.medium)).foregroundStyle(.white.opacity(0.83))
                Spacer(minLength: 4)
                Text(demo ? "Données fictives" : "Copie locale").font(.caption2.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 9).padding(.vertical, 5)
                    .background(.white.opacity(0.14), in: Capsule())
            }
            Text(fmt.money(snapshot.total))
                .font(.system(.largeTitle, design: .rounded, weight: .bold)).monospacedDigit()
                .contentTransition(.numericText()).minimumScaleFactor(0.52).lineLimit(1)
                .foregroundStyle(.white)
                .accessibilityLabel(hidden ? "Montant masqué" : fmt.money(snapshot.total))
            if !hidden && snapshot.history.count > 1 { heroHistory }
            else if hidden {
                HStack(spacing: 6) {
                    Image(systemName: "lock.fill")
                    Text("Montants masqués")
                }.font(.caption.weight(.medium)).foregroundStyle(.white.opacity(0.78))
            }
            if !demo {
                Text("Export du " + displayDate(snapshot.created))
                    .font(.caption2).foregroundStyle(.white.opacity(0.77))
            }
        }
        .padding(18)
        .background {
            RoundedRectangle(cornerRadius: 28)
                .fill(LinearGradient(colors: [AtlasTheme.midnight, Color(red: 0.13, green: 0.19, blue: 0.49), Color(red: 0.22, green: 0.28, blue: 0.63)], startPoint: .bottomLeading, endPoint: .topTrailing))
                .overlay(alignment: .topTrailing) {
                    Circle().fill(AtlasTheme.sky.opacity(0.19)).frame(width: 150).blur(radius: 37)
                        .offset(x: 28, y: -76)
                }
                .clipShape(RoundedRectangle(cornerRadius: 28))
                .overlay(RoundedRectangle(cornerRadius: 28).strokeBorder(.white.opacity(0.16), lineWidth: 1))
        }
        .shadow(color: AtlasTheme.midnight.opacity(scheme == .dark ? 0.32 : 0.21), radius: 16, x: 0, y: 8)
    }

    private var heroHistory: some View {
        let series = snapshot.history.sorted { $0.date < $1.date }
        let low = series.map(\.value).min() ?? 0
        let high = series.map(\.value).max() ?? low
        let margin = max((high - low) * 0.12, abs(high) * 0.005, 0.01)
        return Chart(series) { point in
            AreaMark(x: .value("Date", point.date),
                     yStart: .value("Base", low - margin), yEnd: .value("Patrimoine", point.value))
                .foregroundStyle(LinearGradient(colors: [AtlasTheme.sky.opacity(0.4), AtlasTheme.sky.opacity(0.015)], startPoint: .top, endPoint: .bottom))
            LineMark(x: .value("Date", point.date), y: .value("Patrimoine", point.value))
                .foregroundStyle(AtlasTheme.sky).lineStyle(StrokeStyle(lineWidth: 2.4, lineCap: .round, lineJoin: .round))
        }
        .chartXAxis(.hidden).chartYAxis(.hidden)
        .chartYScale(domain: (low - margin)...(high + margin))
        .frame(height: 59)
        .accessibilityLabel("Historique des valorisations")
    }

    private func displayDate(_ value: String) -> String {
        let iso = String(value.prefix(10))
        if let date = try? Date(iso, strategy: Date.ISO8601FormatStyle().year().month().day().dateSeparator(.dash)) {
            return date.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted).locale(Locale(identifier: "fr_FR")))
        }
        return iso
    }

    private func accountTile(_ account: AtlasAccount) -> some View {
        let total = account.cash + snapshot.positions.filter { $0.account == account.id }.reduce(0) { $0 + $1.value }
        let style: (String, Color) = switch account.kind {
        case "pea", "pea_pme", "cto": ("chart.line.uptrend.xyaxis", AtlasTheme.brand)
        case "livret_a", "savings": ("percent", Color(red: 0.13, green: 0.49, blue: 0.40))
        case "insurance", "life_insurance", "assurance_vie": ("shield.lefthalf.filled", AtlasTheme.brand)
        case "crypto", "crypto_wallet": ("bitcoinsign", Color(red: 0.76, green: 0.39, blue: 0.13))
        default: ("creditcard.fill", Color(red: 0.27, green: 0.43, blue: 0.68))
        }
        return VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 7) {
                AtlasGlyph(icon: style.0, tint: style.1, size: 31)
                Text(account.name).font(.subheadline.weight(.semibold)).lineLimit(2).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            Text(fmt.money(total)).font(.system(.title3, design: .rounded, weight: .bold)).monospacedDigit()
                .lineLimit(1).minimumScaleFactor(0.56)
            Text(account.included ? "Dans le patrimoine" : "Hors patrimoine").font(.caption2).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, minHeight: 65, alignment: .leading)
        .padding(12)
        .modifier(AtlasSurface(radius: 19))
        .accessibilityElement(children: .combine)
    }
}

struct AtlasPositions: View {
    let snapshot: AtlasSnapshot, demo: Bool, hidden: Bool
    @State private var mode = 0
    @State private var search = ""
    var fmt: AtlasFormat { .init(hidden: hidden) }
    func matches(_ text: String) -> Bool { search.isEmpty || text.localizedCaseInsensitiveContains(search) }
    var body: some View {
        List {
            AtlasScreenLead(kicker: "PORTEFEUILLE", heading: "Positions", hint: "Lignes ouvertes et cycles clôturés", icon: "chart.pie.fill")
            Picker("État", selection: $mode) {
                Text("Ouvertes").tag(0); Text("Fermées").tag(1)
            }.pickerStyle(.segmented).listRowBackground(Color.clear).listRowInsets(.init())
            if mode == 0 {
                let rows = snapshot.positions.filter { matches($0.name + " " + $0.ticker) }
                if rows.isEmpty { Text("Aucune position ouverte").foregroundStyle(.secondary) }
                ForEach(rows) { p in
                    NavigationLink {
                        AtlasPositionDetail(snapshot: snapshot, name: p.name, ticker: p.ticker, account: p.account, security: p.security, open: p, closed: nil, demo: demo, hidden: hidden)
                    } label: {
                        ValueRow(title: p.name, value: fmt.money(p.value), detail: (snapshot.accounts.first { $0.id == p.account }?.name ?? p.ticker) + " · " + fmt.money(p.gain) + " (" + fmt.percent(p.cost > 0 ? 100 * p.gain / p.cost : nil) + ")")
                    }
                }
            } else {
                let rows = (snapshot.extras?.closed ?? []).filter { matches($0.name + " " + $0.ticker) }
                if rows.isEmpty { Text(snapshot.extras == nil ? "Refais l’export pour charger les positions fermées." : "Aucune position fermée").foregroundStyle(.secondary) }
                ForEach(rows) { p in
                    NavigationLink {
                        AtlasPositionDetail(snapshot: snapshot, name: p.name, ticker: p.ticker, account: p.account, security: p.security, open: nil, closed: p, demo: demo, hidden: hidden)
                    } label: {
                        ValueRow(title: p.name, value: fmt.money(p.gain), detail: p.date + " · " + fmt.percent(p.cost > 0 ? 100 * p.gain / p.cost : nil))
                    }
                }
            }
        }.atlasList().navigationTitle("").navigationBarTitleDisplayMode(.inline).searchable(text: $search, prompt: "Nom ou symbole")
    }
}

struct AtlasTrades: View {
    let snapshot: AtlasSnapshot, hidden: Bool
    @State private var account = ""
    @State private var kind = ""
    @State private var search = ""
    var fmt: AtlasFormat { .init(hidden: hidden) }
    var rows: [AtlasTrade] {
        (snapshot.extras?.trades ?? []).filter {
            (account.isEmpty || $0.scope.contains(account)) &&
            (kind.isEmpty || $0.type == kind) &&
            (search.isEmpty || ($0.name ?? $0.kind).localizedCaseInsensitiveContains(search) || ($0.ticker ?? "").localizedCaseInsensitiveContains(search))
        }
    }
    var body: some View {
        List {
            AtlasScreenLead(kicker: "JOURNAL", heading: "Transactions", hint: "Achats, ventes et mouvements", icon: "arrow.left.arrow.right")
            if snapshot.extras != nil {
                Section("Filtres") {
                    Picker("Compte", selection: $account) {
                        Text("Tous").tag("")
                        ForEach(snapshot.accounts) { Text($0.name).tag($0.id) }
                    }
                    Picker("Type", selection: $kind) {
                        Text("Tous").tag("")
                        ForEach(Array(Dictionary(grouping: snapshot.extras?.trades ?? [], by: \.type).keys).sorted(), id: \.self) { k in
                            Text(snapshot.extras?.trades.first { $0.type == k }?.kind ?? k).tag(k)
                        }
                    }
                }
                Section("Journal") {
                    if rows.isEmpty { Text("Aucune transaction trouvée").foregroundStyle(.secondary) }
                    ForEach(rows) { t in
                        NavigationLink {
                            Form {
                                LabeledContent("Date", value: t.date)
                                LabeledContent("Type", value: t.kind)
                                if let name = t.name { LabeledContent("Titre", value: name) }
                                if let id = t.account, let name = snapshot.accounts.first(where: { $0.id == id })?.name { LabeledContent("Compte", value: name) }
                                if let id = t.from, let name = snapshot.accounts.first(where: { $0.id == id })?.name { LabeledContent("Depuis", value: name) }
                                if let id = t.to, let name = snapshot.accounts.first(where: { $0.id == id })?.name { LabeledContent("Vers", value: name) }
                                if let qty = t.quantity { LabeledContent("Quantité", value: fmt.number(qty)) }
                                if let price = t.price { LabeledContent("Prix unitaire enregistré", value: fmt.number(price)) }
                                LabeledContent("Montant", value: fmt.money(t.amount))
                                LabeledContent("Frais", value: fmt.money(t.fees))
                            }.atlasList().navigationTitle(t.kind)
                        } label: {
                            HStack(spacing: 9) {
                                AtlasGlyph(icon: t.type == "buy" ? "arrow.down.left" : (t.type == "sell" ? "arrow.up.right" : "arrow.left.arrow.right"), size: 34)
                                ValueRow(title: t.name ?? t.kind, value: fmt.money(t.amount), detail: t.date + (t.name == nil ? "" : " · " + t.kind))
                            }
                        }
                    }
                }
            } else { Text("Refais ton export Atlas Windows pour charger le journal.").foregroundStyle(.secondary) }
        }.atlasList().navigationTitle("").navigationBarTitleDisplayMode(.inline).searchable(text: $search, prompt: "Rechercher une transaction")
    }
}

struct AtlasPerformance: View {
    let snapshot: AtlasSnapshot, hidden: Bool
    @State private var selectedAccounts: Set<String> = []
    @State private var choosingAccounts = false
    @State private var period = 0
    var fmt: AtlasFormat { .init(hidden: hidden) }
    var allSelected: Bool {
        selectedAccounts.isEmpty || selectedAccounts == Set(snapshot.accounts.map(\.id))
    }
    private var scopeName: String {
        if allSelected { return "Tous les comptes" }
        if selectedAccounts.count == 1,
           let u = snapshot.accounts.first(where: { selectedAccounts.contains($0.id) }) { return u.name }
        return "\(selectedAccounts.count) comptes"
    }
    private func inScope(_ account: String) -> Bool { allSelected || selectedAccounts.contains(account) }
    private func trimmed(_ values: [AtlasPoint]) -> [AtlasPoint] {
        guard period != 0, let last = values.last?.date, let target = try? Date(last, strategy: Date.ISO8601FormatStyle().year().month().day().dateSeparator(.dash)),
              let start = Calendar(identifier: .gregorian).date(byAdding: .month, value: -period, to: target) else { return values }
        let date = start.formatted(Date.ISO8601FormatStyle().year().month().day().dateSeparator(.dash))
        return values.filter { $0.date >= date }
    }
    var body: some View {
        let performance = AtlasScope.performance(snapshot, selected: selectedAccounts)
        List {
            AtlasScreenLead(kicker: "PORTEFEUILLE", heading: "Performance", hint: "Rendements, gains et apports", icon: "chart.line.uptrend.xyaxis")
            Section {
                Button {
                    choosingAccounts = true
                } label: {
                    HStack {
                        Text("Comptes").foregroundStyle(.primary)
                        Spacer()
                        Text(scopeName).multilineTextAlignment(.trailing)
                        Image(systemName: "chevron.up.chevron.down").font(.caption2.weight(.semibold))
                    }
                }.accessibilityIdentifier("atlasPerformanceScope")
            }
            if let l = performance?.totals {
                Section("Depuis l’ouverture") {
                    Metrics(pairs: [
                        ("Gain total", fmt.money(l.totalGain)),
                        ("Rendement annualisé", fmt.percent(l.xirr)),
                        ("Rendement TWR estimé", fmt.percent(l.twr)),
                        ("Plus-value réalisée", fmt.money(l.realized))
                    ])
                    if l.xirr == nil || l.twr == nil { Text("Un tiret indique un historique ou des flux insuffisants.").font(.caption).foregroundStyle(.secondary) }
                }
                Section("Valorisation et rendement") {
                    Picker("Période", selection: $period) {
                        Text("Tout").tag(0); Text("1 mois").tag(1); Text("6 mois").tag(6); Text("1 an").tag(12)
                    }.pickerStyle(.segmented)
                    if !hidden {
                        HistoryChart(points: trimmed(performance?.history ?? []), title: "Valeur du portefeuille")
                        if l.flowAdjustedHistory.count > 1 { HistoryChart(points: trimmed(l.flowAdjustedHistory), title: "Rendement TWR estimé", percent: true) }
                    }
                }
                Section("Origine des gains") {
                    ValueRow(title: "Plus-value latente", value: fmt.money(l.unrealized))
                    ValueRow(title: "Plus-value réalisée", value: fmt.money(l.realized))
                    ValueRow(title: "Dividendes", value: fmt.money(l.dividends))
                    ValueRow(title: "Frais hors ordres", value: fmt.money(l.standaloneFees))
                    ValueRow(title: "Frais enregistrés", value: fmt.money(l.fees))
                    let explained = l.realized + l.unrealized + l.dividends - l.standaloneFees
                    ValueRow(title: "Performance expliquée", value: fmt.money(explained))
                    if abs(explained - l.totalGain) >= 1 { ValueRow(title: "Écart non expliqué", value: fmt.money(l.totalGain - explained)) }
                }
                Section("Capital et flux") {
                    ValueRow(title: "Valeur", value: fmt.money(l.value))
                    ValueRow(title: "Capital net", value: fmt.money(l.capital))
                    ValueRow(title: "Capital d’ouverture", value: fmt.money(l.opening))
                    ValueRow(title: "Apports", value: fmt.money(l.deposits))
                    ValueRow(title: "Retraits", value: fmt.money(l.withdrawals))
                }
                if !hidden {
                    Section("Gain sur apports nets") {
                        HistoryChart(points: trimmed(l.gainsHistory ?? []), title: "Gain sur apports", percent: true)
                    }
                    Section("Cumul des apports nets") {
                        HistoryChart(points: trimmed(l.contributionsHistory ?? []), title: "Apports nets cumulés")
                    }
                }
                if allSelected || selectedAccounts.count > 1 {
                    Section("Résultat par compte") {
                        ForEach(snapshot.accounts.filter { inScope($0.id) }) { a in
                            if let data = snapshot.extras?.performance[a.id] {
                                ValueRow(title: a.name, value: fmt.money(data.totalGain), detail: "Capital net : " + fmt.money(data.capital))
                            }
                        }
                    }
                }
                Section("Plus-value latente par classe") {
                    let groups = Dictionary(grouping: snapshot.positions.filter { inScope($0.account) }, by: { $0.assetClass ?? "other" })
                    ForEach(groups.keys.sorted(), id: \.self) { k in
                        ValueRow(title: ["stock":"Actions","etf":"ETF","crypto":"Crypto","fund":"Fonds","bond":"Obligations"][k] ?? "Autres", value: fmt.money(groups[k]?.reduce(0.0) { $0 + $1.gain } ?? 0))
                    }
                }
                Section("Positions fermées") {
                    let closed = (snapshot.extras?.closed ?? []).filter { inScope($0.account) }
                    if closed.isEmpty { Text("Aucune position fermée avec un historique complet.").foregroundStyle(.secondary) }
                    else {
                        let capital = closed.reduce(0.0) { $0 + $1.cost }
                        let gains = closed.reduce(0.0) { $0 + $1.gain }
                        let wins = closed.filter { $0.gain > 0.000001 }.count
                        Metrics(pairs: [
                            ("Cycles", String(closed.count)),
                            ("Taux de réussite", fmt.percent(Double(wins) / Double(closed.count) * 100)),
                            ("Capital engagé", fmt.money(capital)),
                            ("Rendement pondéré", fmt.percent(capital > 0 ? gains / capital * 100 : nil))
                        ])
                    }
                    ForEach(closed) { trade in
                        ValueRow(title: trade.name, value: fmt.money(trade.gain), detail: trade.date + " · " + fmt.percent(trade.cost > 0 ? 100 * trade.gain / trade.cost : nil))
                    }
                }
            } else { Text("Performance détaillée disponible avec le nouvel export.").foregroundStyle(.secondary) }
        }.atlasList().navigationTitle("").navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $choosingAccounts) {
            NavigationStack {
                List {
                    Section {
                        Button {
                            selectedAccounts = []
                        } label: {
                            HStack {
                                Text("Tous les comptes").foregroundStyle(.primary)
                                Spacer()
                                if allSelected { Image(systemName: "checkmark") }
                            }
                        }
                    }
                    Section("Ou sélectionne les comptes à comparer ensemble") {
                        ForEach(snapshot.accounts) { a in
                            Button {
                                if selectedAccounts.contains(a.id) { selectedAccounts.remove(a.id) }
                                else { selectedAccounts.insert(a.id) }
                            } label: {
                                HStack {
                                    Text(a.name).foregroundStyle(.primary)
                                    Spacer()
                                    if selectedAccounts.contains(a.id) {
                                        Image(systemName: "checkmark.circle.fill")
                                    } else { Image(systemName: "circle").foregroundStyle(.secondary) }
                                }
                            }.accessibilityAddTraits(selectedAccounts.contains(a.id) ? [.isSelected] : [])
                        }
                    }
                }.atlasList().navigationTitle("Comptes").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("OK") { choosingAccounts = false } } }
            }
        }
    }
}

struct AtlasBudget: View {
    let snapshot: AtlasSnapshot, hidden: Bool
    @State private var month = AtlasBudgetMonth.previous()
    @State private var account = ""
    @State private var onlyReview = false
    var fmt: AtlasFormat { .init(hidden: hidden) }
    private var months: [String] { Set(snapshot.movements.map { String($0.date.prefix(7)) } + [AtlasBudgetMonth.previous()]).sorted(by: >) }
    private var bankAccounts: [String] { Set(snapshot.movements.compactMap(\.account).filter { !$0.isEmpty }).sorted() }
    private var rows: [AtlasMovement] { snapshot.movements.filter { (month.isEmpty || $0.date.hasPrefix(month)) && (account.isEmpty || $0.account == account) }.sorted { $0.date > $1.date } }
    var body: some View {
        let items = rows
        let income = items.filter { $0.nature == "Revenu" }.reduce(0) { $0 + $1.amountCents }
        let refunds = items.filter { $0.nature == "Remboursement" }.reduce(0) { $0 + $1.amountCents }
        let fixed = items.filter { $0.nature == "Fixe" }.reduce(0) { $0 - $1.amountCents }
        let variable = items.filter { $0.nature == "Variable" }.reduce(0) { $0 - $1.amountCents }
        let investment = items.filter { $0.nature == "Épargne" }.reduce(0) { $0 + max(0, -$1.amountCents) }
        let categories = Dictionary(grouping: items.filter { ["Fixe", "Variable"].contains($0.nature) }, by: \.category)
            .map { (name: $0.key, cents: $0.value.reduce(0) { $0 - $1.amountCents }) }.sorted { $0.cents > $1.cents }
        let reviewCount = items.filter { $0.review ?? ($0.category == "À vérifier") }.count
        List {
            AtlasScreenLead(kicker: "ARGENT AU QUOTIDIEN", heading: "Budget", hint: "Revenus, dépenses et investissements", icon: "wallet.bifold.fill")
            Section("Période") {
                Picker("Mois", selection: $month) {
                    Text("Tous").tag("")
                    ForEach(months, id: \.self) { Text(AtlasBudgetMonth.label($0)).tag($0) }
                }
                if !bankAccounts.isEmpty {
                    Picker("Compte", selection: $account) {
                        Text("Tous").tag("")
                        ForEach(bankAccounts, id: \.self) { Text($0).tag($0) }
                    }
                }
            }
            Section("Bilan") {
                Metrics(pairs: [
                    ("Revenus", amount(income)), ("Dépenses", amount(fixed + variable)),
                    ("Avant investissements", amount(income + refunds - fixed - variable)),
                    ("Après investissements", amount(income + refunds - fixed - variable - investment))
                ])
                ValueRow(title: "Charges fixes", value: amount(fixed))
                ValueRow(title: "Dépenses variables", value: amount(variable))
                ValueRow(title: "Remboursements", value: amount(refunds))
                ValueRow(title: "Investissements", value: amount(investment))
            }
            Section("Dépenses par catégorie") {
                if categories.isEmpty { Text("Aucune dépense classée.").foregroundStyle(.secondary) }
                ForEach(categories.indices, id: \.self) { i in
                    ValueRow(title: categories[i].name, value: amount(categories[i].cents))
                }
            }
            Section("Opérations") {
                Toggle("À vérifier (\(reviewCount))", isOn: $onlyReview)
                ForEach(items.filter { !onlyReview || ($0.review ?? ($0.category == "À vérifier")) }) { m in
                    ValueRow(title: m.merchant, value: amount(m.amountCents), detail: m.date + " · " + m.category)
                }
            }
        }.atlasList().navigationTitle("").navigationBarTitleDisplayMode(.inline)
    }
    private func amount(_ cents: Int) -> String { fmt.money(Double(cents) / 100) }
}
