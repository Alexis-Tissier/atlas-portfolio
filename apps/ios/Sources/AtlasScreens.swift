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
struct HistoryChart: View {
    private struct Observation: Identifiable {
        let date: Date, value: Double
        let reconstructed: Bool
        var id: Date { date }
    }

    let points: [AtlasPoint]
    var title = "Valorisation"
    var percent = false
    var prominent = false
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
                        Text(readout(chosen.value)) .font(.system(prominent ? .title : .title3, design: .rounded, weight: .bold)).monospacedDigit()
                            .lineLimit(1).minimumScaleFactor(0.65)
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
                    .frame(height: prominent ? 220 : 154)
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
    let quoteActive: Bool
    @ObservedObject var localQuotes: AtlasLocalQuotes
    var onAddAccount: (() -> Void)? = nil
    var onEditAccount: ((AtlasAccount) -> Void)? = nil
    var editableAccountIDs: Set<String> = []
    var accountPending = AtlasPendingQueue.TransactionPage()
    var onAddAsset: (() -> Void)? = nil
    var onEditAsset: ((AtlasAsset) -> Void)? = nil
    var editableAssetIDs: Set<String> = []
    @Environment(\.colorScheme) var scheme
    var fmt: AtlasFormat { .init(hidden: hidden) }

    var body: some View {
        let valuation = AtlasAccountQuoteProjection.build(snapshot: snapshot, quotes: demo || hidden ? [:] : localQuotes.quotes)
        ScrollView {
            VStack(alignment: .leading, spacing: 23) {
                hero(valuation.included)
                VStack(alignment: .leading, spacing: 11) {
                    HStack(spacing: 8) {
                        sectionTitle("Mes comptes", detail: "\(snapshot.accounts.count)")
                        if quoteActive && !demo && !hidden &&
                            snapshot.positions.contains(where: { AtlasLocalQuotes.symbol(for: $0, in: snapshot) != nil }) {
                            Button {
                                let symbols = snapshot.positions.compactMap { AtlasLocalQuotes.symbol(for: $0, in: snapshot) }
                                Task { await localQuotes.refresh(symbols: symbols, manual: true) }
                            } label: { Image(systemName: "arrow.clockwise") }
                            .disabled(localQuotes.loading)
                            .accessibilityLabel("Actualiser les cours iPhone")
                            .accessibilityIdentifier("atlasHomeRefreshQuotes")
                        }
                        if let onAddAccount {
                            AtlasWriteButton(title: "Nouveau compte", id: "atlasAddAccount", action: onAddAccount)
                        }
                    }
                    if !demo && !hidden && !localQuotes.message.isEmpty {
                        Text(localQuotes.message).font(.footnote).foregroundStyle(.secondary)
                    }
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 146), spacing: 9)], spacing: 9) {
                        ForEach(snapshot.accounts) { account in
                            let edit: (() -> Void)? = editableAccountIDs.contains(account.id)
                                ? onEditAccount.map { action in { action(account) } } : nil
                            NavigationLink {
                                AtlasAccountRecapView(account: account, snapshot: snapshot, hidden: hidden,
                                    pending: accountPending.rows, pendingLimited: accountPending.limited,
                                    demo: demo, localQuotes: localQuotes, onEdit: edit)
                            } label: {
                                accountTile(account, coverage: valuation.accounts[account.id])
                            }
                            .buttonStyle(.plain)
                            .accessibilityHint("Ouvrir le récapitulatif du compte")
                            .accessibilityIdentifier("atlasAccountRecap-" + account.id)
                            .contextMenu {
                                if let edit { Button("Modifier le compte", systemImage: "pencil", action: edit) }
                            }
                        }
                    }
                }
                VStack(alignment: .leading, spacing: 11) {
                    HStack(spacing: 8) {
                        sectionTitle("Biens personnels", detail: nil)
                        if let onAddAsset { AtlasWriteButton(title: "Ajouter un bien", id: "atlasAddAsset", action: onAddAsset) }
                    }
                    if let extras = snapshot.extras, !extras.assets.isEmpty {
                        VStack(spacing: 12) {
                            ForEach(extras.assets) { asset in
                                if let onEditAsset, editableAssetIDs.contains(asset.id) {
                                    Button { onEditAsset(asset) } label: { assetRow(asset) }.buttonStyle(.plain)
                                        .accessibilityHint("Modifier ce bien")
                                    .accessibilityIdentifier("atlasEditAsset-" + asset.id)
                                } else { assetRow(asset) }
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

    private func assetRow(_ asset: AtlasAsset) -> some View {
        HStack(alignment: .center, spacing: 11) {
            AtlasGlyph(icon: asset.kind == "Immobilier" ? "building.2.fill" : "car.side.fill", tint: AtlasTheme.brand)
            ValueRow(title: asset.name, value: fmt.money(asset.net),
                     detail: asset.kind + (asset.included ? " · Inclus" : " · Hors patrimoine"))
        }
        .contentShape(Rectangle())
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

    private func hero(_ coverage: AtlasQuoteCoverage) -> some View {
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
                .accessibilityIdentifier("atlasHomePCTotal")
                .font(.system(.largeTitle, design: .rounded, weight: .bold)).monospacedDigit()
                .contentTransition(.numericText()).minimumScaleFactor(0.52).lineLimit(1)
                .foregroundStyle(.white)
                .accessibilityLabel(hidden ? "Montant masqué" : fmt.money(snapshot.total))
            if !hidden, let estimate = coverage.total(against: snapshot.total) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Estimation iPhone").font(.caption.weight(.semibold))
                    Text(fmt.money(estimate)).font(.system(.title2, design: .rounded, weight: .bold)).monospacedDigit()
                        .accessibilityIdentifier("atlasHomeQuoteEstimate")
                    Text(coverage.sourceLabel()).font(.caption2)
                }.foregroundStyle(.white.opacity(0.90))
            }
            if !hidden && snapshot.history.count > 1 { heroHistory }

            else if hidden {
                HStack(spacing: 6) {
                    Image(systemName: "lock.fill")
                    Text("Montants masqués")
                }.font(.caption.weight(.medium)).foregroundStyle(.white.opacity(0.78))
            }
            if !demo {
                Text("Copie PC du " + displayDate(snapshot.created) + (coverage.hasEstimate ? " · courbe PC" : ""))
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

    private func accountTile(_ account: AtlasAccount, coverage: AtlasQuoteCoverage?) -> some View {
        let total = account.cash + snapshot.positions.filter { $0.account == account.id }.reduce(0) { $0 + $1.value }
        let estimate = coverage?.total(against: total)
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
            Text(fmt.money(estimate ?? total)).font(.system(.title3, design: .rounded, weight: .bold)).monospacedDigit()
                .lineLimit(1).minimumScaleFactor(0.56)
            if let coverage, estimate != nil, !hidden {
                Text(coverage.isPartial ? "Estimation iPhone · partielle" : "Estimation iPhone")
                    .font(.caption2.weight(.medium)).foregroundStyle(AtlasTheme.brand)
                if let oldest = coverage.oldest {
                    Text(oldest.formatted(date: .abbreviated, time: .shortened))
                        .font(.caption2).foregroundStyle(.secondary)
                }
            } else if !demo && !hidden {
                Text("Copie PC").font(.caption2).foregroundStyle(.secondary)
            }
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
    let active: Bool
    @ObservedObject var localQuotes: AtlasLocalQuotes
    @State private var mode = 0
    @State private var search = ""
    var fmt: AtlasFormat { .init(hidden: hidden) }
    func matches(_ text: String) -> Bool { search.isEmpty || text.localizedCaseInsensitiveContains(search) }

    private func positionLabel(name: String, subtitle: String, value: Double, gain: Double, cost: Double, closed: Bool = false) -> some View {
        let tone: Color = gain < 0 ? .red : .green
        return HStack(spacing: 10) {
            AtlasGlyph(icon: closed ? "checkmark" : "chart.line.uptrend.xyaxis", tint: closed ? .secondary : AtlasTheme.brand, size: 33)
            VStack(alignment: .leading, spacing: 4) {
                Text(name).font(.subheadline.weight(.semibold))
                Text(subtitle).font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 6)
            VStack(alignment: .trailing, spacing: 4) {
                Text(fmt.money(value)).font(.subheadline.weight(.semibold)).foregroundStyle(closed && !hidden ? tone : .primary)
                Text((closed ? "" : fmt.money(gain) + " · ") + fmt.percent(cost > 0 ? 100 * gain / cost : nil))
                    .font(.caption).foregroundStyle(hidden ? Color.secondary : tone)
            }.monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
        }.padding(.vertical, 5)
    }
    private var symbols: [String] {
        snapshot.positions.compactMap { AtlasLocalQuotes.symbol(for: $0, in: snapshot) }
    }
    var body: some View {
        List {
            AtlasScreenLead(kicker: "PORTEFEUILLE", heading: "Positions", hint: "Lignes ouvertes et cycles clôturés", icon: "chart.pie.fill")
            Picker("État", selection: $mode) {
                Text("Ouvertes").tag(0); Text("Fermées").tag(1)
            }.pickerStyle(.segmented).listRowBackground(Color.clear).listRowInsets(.init())
            if mode == 0 {
                if !demo && !hidden {
                    Section {
                        if !symbols.isEmpty {
                            Button("Actualiser", systemImage: "arrow.clockwise") {
                                Task { await localQuotes.refresh(symbols: symbols, manual: true) }
                            }.disabled(!active || localQuotes.loading)
                             .accessibilityIdentifier("atlasRefreshPublicQuotes")
                        }
                        if localQuotes.loading { ProgressView("Vérification des cours…") }
                        if !localQuotes.message.isEmpty { Text(localQuotes.message).font(.footnote).foregroundStyle(.secondary) }
                    } header: {
                        Text("Cours sur iPhone")
                    } footer: {
                        Text("Les estimations locales en euros n’affectent ni le patrimoine ni la performance importée du PC. Les lignes sans symbole vérifié ou en devise étrangère gardent leurs valeurs PC.")
                    }
                }
                let rows = snapshot.positions.filter { matches($0.name + " " + $0.ticker) }
                if rows.isEmpty { Text("Aucune position ouverte").foregroundStyle(.secondary) }
                ForEach(rows) { p in
                    NavigationLink {
                        AtlasPositionDetail(snapshot: snapshot, name: p.name, ticker: p.ticker, account: p.account, security: p.security, open: p, closed: nil, demo: demo, hidden: hidden, localQuotes: localQuotes)
                    } label: {
                        let estimate = !demo ? localQuotes.price(for: p, in: snapshot) : nil
                        let source = estimate == nil ? "PC importé" : "Estimation iPhone"
                        let account = snapshot.accounts.first { $0.id == p.account }?.name ?? p.ticker
                        positionLabel(name: p.name, subtitle: demo || hidden ? account : account + " · " + source,
                                      value: estimate?.value ?? p.value, gain: estimate?.gain ?? p.gain, cost: p.cost)
                         .accessibilityIdentifier("atlasOpenPosition-" + p.id)
                    }
                }
            } else {
                let rows = (snapshot.extras?.closed ?? []).filter { matches($0.name + " " + $0.ticker) }
                if rows.isEmpty { Text(snapshot.extras == nil ? "Refais l’export pour charger les positions fermées." : "Aucune position fermée").foregroundStyle(.secondary) }
                ForEach(rows) { p in
                    NavigationLink {
                        AtlasPositionDetail(snapshot: snapshot, name: p.name, ticker: p.ticker, account: p.account, security: p.security, open: nil, closed: p, demo: demo, hidden: hidden, localQuotes: localQuotes)
                    } label: {
                        positionLabel(name: p.name, subtitle: (snapshot.accounts.first { $0.id == p.account }?.name ?? p.ticker) + " · " + p.date, value: p.gain, gain: p.gain, cost: p.cost, closed: true)
                    }
                }
            }
        }.atlasList().navigationTitle("").navigationBarTitleDisplayMode(.inline).searchable(text: $search, prompt: "Nom ou symbole")
    }
}

struct AtlasTrades: View {
    let snapshot: AtlasSnapshot, hidden: Bool
    var editableTransactionIDs: Set<String> = []
    var onEditTransaction: ((AtlasTrade) -> Void)? = nil
    var localJournal = AtlasPendingQueue.TransactionPage()
    var localSecurities: [AtlasMobileSecurity] = []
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
    private func localTitle(_ row: AtlasLocalTransaction) -> String {
        row.security.flatMap { id in localSecurities.first { $0.id == id }?.name } ?? row.kind
    }
    private var localRows: [AtlasLocalTransaction] {
        localJournal.rows.filter { row in
            (account.isEmpty || row.scope.contains(account)) &&
            (kind.isEmpty || row.type == kind) &&
            (search.isEmpty || localTitle(row).localizedCaseInsensitiveContains(search) ||
             row.kind.localizedCaseInsensitiveContains(search) ||
             localSecurities.first { $0.id == row.security }?.ticker.localizedCaseInsensitiveContains(search) == true)
        }
    }
    private var availableKinds: [String] {
        Set((snapshot.extras?.trades ?? []).map(\.type) + localJournal.rows.map(\.type)).sorted()
    }
    private func kindLabel(_ key: String) -> String {
        snapshot.extras?.trades.first { $0.type == key }?.kind ?? AtlasLocalTransaction.kinds[key] ?? key
    }
    var body: some View {
        List {
            AtlasScreenLead(kicker: "JOURNAL", heading: "Transactions", hint: "Achats, ventes et mouvements", icon: "arrow.left.arrow.right")
            if snapshot.extras != nil {
                HStack(spacing: 8) {
                    Menu {
                        Picker("Compte", selection: $account) {
                            Text("Tous les comptes").tag("")
                            ForEach(snapshot.accounts) { Text($0.name).tag($0.id) }
                        }
                    } label: {
                        AtlasFilterLabel(title: snapshot.accounts.first { $0.id == account }?.name ?? "Compte", icon: "wallet.bifold", selected: !account.isEmpty)
                    }.accessibilityIdentifier("atlasTradesAccount")
                    Menu {
                        Picker("Type", selection: $kind) {
                            Text("Tous les types").tag("")
                            ForEach(availableKinds, id: \.self) { k in
                                Text(kindLabel(k)).tag(k)
                            }
                        }
                    } label: {
                        AtlasFilterLabel(title: kind.isEmpty ? "Type" : kindLabel(kind), icon: "line.3.horizontal.decrease", selected: !kind.isEmpty)
                    }.accessibilityIdentifier("atlasTradesKind")
                    Spacer(minLength: 0)
                }.listRowBackground(Color.clear).listRowInsets(.init()).listRowSeparator(.hidden)

                if !localRows.isEmpty || localJournal.limited {
                    Section {
                        ForEach(localRows) { row in localRow(row) }
                    } header: {
                        Text("Saisies sur cet iPhone").accessibilityIdentifier("atlasLocalTransactions")
                    } footer: {
                        Text(localJournal.limited
                             ? "Aperçu limité aux saisies récentes de la file. Les anciennes restent conservées. Les saisies ci-dessus ne sont pas incluses dans les calculs."
                             : "Ces saisies ne sont pas incluses dans les calculs avant validation sur le PC.")
                    }
                }
                if rows.isEmpty && localRows.isEmpty { Text("Aucune transaction trouvée").foregroundStyle(.secondary) }
                let days = Dictionary(grouping: rows, by: { String($0.date.prefix(10)) })
                ForEach(days.keys.sorted(by: >), id: \.self) { day in
                    Section {
                        ForEach(days[day] ?? []) { t in
                            NavigationLink {
                                transactionDetail(t)
                            } label: {
                                transactionRow(t)
                            }.accessibilityIdentifier("atlasTransactionRow-" + t.id)
                        }
                    } header: {
                        Label(AtlasChartMath.date(day).map { AtlasChartMath.label($0, wide: true) } ?? day, systemImage: "circle.fill")
                            .font(.caption.weight(.bold)).foregroundStyle(.secondary)
                    }
                }
            } else { Text("Refais ton export Atlas Windows pour charger le journal.").foregroundStyle(.secondary) }
        }.atlasList().navigationTitle("").navigationBarTitleDisplayMode(.inline).searchable(text: $search, prompt: "Rechercher une transaction")
    }

    private func localRow(_ row: AtlasLocalTransaction) -> some View {
        let accounts = row.scope.compactMap { id in snapshot.accounts.first { $0.id == id }?.name }
        let date = AtlasChartMath.date(row.date).map { AtlasChartMath.label($0, wide: true) } ?? row.date
        return HStack(spacing: 10) {
            AtlasGlyph(icon: row.status == .pending ? "clock" : "exclamationmark.circle",
                       tint: row.status == .pending ? AtlasTheme.brand : .orange, size: 31)
            VStack(alignment: .leading, spacing: 4) {
                ValueRow(title: localTitle(row), value: fmt.money(row.amount),
                         detail: ([row.kind, date] + accounts).joined(separator: " · "))
                Text(row.statusLabel).font(.caption.weight(.semibold))
                  .foregroundStyle(row.status == .pending ? Color.secondary : Color.orange)
            }
        }
        .padding(.vertical, 3)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("atlasLocalTransaction")
    }

    private func transactionRow(_ t: AtlasTrade) -> some View {
        let icon = t.type == "buy" ? "arrow.down.left" : (t.type == "sell" ? "arrow.up.right" : "arrow.left.arrow.right")
        let tone: Color = t.type == "buy" ? AtlasTheme.brand : (t.type == "sell" ? .green : .secondary)
        return HStack(spacing: 10) {
            AtlasGlyph(icon: icon, tint: tone, size: 31)
            ValueRow(title: t.name ?? t.kind, value: fmt.money(t.amount),
                     detail: t.kind + (t.account.flatMap { id in snapshot.accounts.first { $0.id == id }?.name }.map { " · " + $0 } ?? ""))
        }
        .padding(.vertical, 3)
    }

    private func transactionDetail(_ t: AtlasTrade) -> some View {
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
        }.atlasList().navigationTitle(t.kind).toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if editableTransactionIDs.contains(t.id), let onEditTransaction {
                    Button { onEditTransaction(t) } label: { Image(systemName: "pencil") }
                        .accessibilityLabel("Modifier la transaction").accessibilityIdentifier("atlasEditTransaction")
                }
            }
        }
    }

}

struct AtlasPerformance: View {
    let snapshot: AtlasSnapshot, hidden: Bool
    @State private var selectedAccounts: Set<String> = []
    @State private var choosingAccounts = false
    @State private var period = 0
    @State private var showReturn = false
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
            VStack(alignment: .leading, spacing: 8) {
                Button { choosingAccounts = true } label: {
                    AtlasFilterLabel(title: scopeName, icon: "line.3.horizontal.decrease", selected: !allSelected)
                }.buttonStyle(.plain).accessibilityIdentifier("atlasPerformanceScope")
                if !allSelected {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 7) {
                            ForEach(snapshot.accounts.filter { selectedAccounts.contains($0.id) }) { row in
                                Button { selectedAccounts.remove(row.id) } label: {
                                    AtlasFilterLabel(title: row.name, icon: "xmark", selected: true)
                                }.buttonStyle(.plain).accessibilityLabel("Retirer " + row.name)
                            }
                        }
                    }
                }
            }.listRowBackground(Color.clear).listRowInsets(.init(top: 0, leading: 2, bottom: 4, trailing: 2))
            if let l = performance?.totals {
                Section {
                    VStack(alignment: .leading, spacing: 11) {
                        HStack(spacing: 14) {
                            keyFigure("Gain depuis l’ouverture", fmt.money(l.totalGain))
                            keyFigure("TWR estimé", fmt.percent(l.twr))
                        }
                        Picker("Période", selection: $period) {
                            Text("Tout").tag(0); Text("1 mois").tag(1); Text("6 mois").tag(6); Text("1 an").tag(12)
                        }.pickerStyle(.segmented)
                        if !hidden {
                            HistoryChart(points: trimmed(showReturn ? l.flowAdjustedHistory : (performance?.history ?? [])),
                                         title: showReturn ? "Rendement TWR estimé" : "Valeur du portefeuille", percent: showReturn, prominent: true)
                            if l.flowAdjustedHistory.count > 1 {
                                Picker("Série", selection: $showReturn) {
                                    Text("Valeur").tag(false); Text("Rendement").tag(true)
                                }.pickerStyle(.segmented)
                            }
                        }
                    }.padding(16).modifier(AtlasSurface(radius: 26))
                }.listRowBackground(Color.clear).listRowInsets(.init()).listRowSeparator(.hidden)
                Section("Depuis l’ouverture") {
                    Metrics(pairs: [
                        ("Rendement annualisé", fmt.percent(l.xirr)),
                        ("Plus-value réalisée", fmt.money(l.realized))
                    ])
                    if l.xirr == nil || l.twr == nil { Text("Un tiret indique un historique ou des flux insuffisants.").font(.caption).foregroundStyle(.secondary) }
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

    private func keyFigure(_ title: String, _ amount: String) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(title).font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
            Text(amount).font(.system(.title3, design: .rounded, weight: .bold)).monospacedDigit()
                .lineLimit(1).minimumScaleFactor(0.65)
        }.frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine)
    }

}

struct AtlasBudget: View {
    let snapshot: AtlasSnapshot, hidden: Bool
    var editRecords: [String: AtlasBudgetEditRecord] = [:]
    var conflicts: [String: AtlasBudgetConflict] = [:]
    var submitBudgetEdit: ((AtlasWriteIntent) async throws -> Void)? = nil
    var keepPCForBudget: ((String, AtlasBudgetConflict) async throws -> Void)? = nil
    var onSettings: (() -> Void)? = nil
    @Environment(\.scenePhase) private var phase
    @State private var activeEdit: AtlasMovement?

    @State private var month = AtlasBudgetMonth.previous()
    @State private var account = ""
    @State private var onlyReview = false
    var fmt: AtlasFormat { .init(hidden: hidden) }
    private var months: [String] { Set(snapshot.movements.map { String($0.date.prefix(7)) } + [AtlasBudgetMonth.previous()]).sorted(by: >) }
    private var monthIndex: Int? { months.firstIndex(of: month) }
    private func stepMonth(_ shift: Int) {
        guard let index = monthIndex, months.indices.contains(index + shift) else { return }
        month = months[index + shift]
    }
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
            HStack(spacing: 9) {
                monthArrow("chevron.left", title: "Mois précédent", shift: 1)
                Spacer(minLength: 0)
                Menu {
                    Picker("Mois", selection: $month) {
                        Text("Tous les mois").tag("")
                        ForEach(months, id: \.self) { Text(AtlasBudgetMonth.label($0)).tag($0) }
                    }
                } label: {
                    AtlasFilterLabel(title: month.isEmpty ? "Tous les mois" : AtlasBudgetMonth.label(month), icon: "calendar", selected: !month.isEmpty)
                }.accessibilityIdentifier("atlasBudgetMonth")
                Spacer(minLength: 0)
                monthArrow("chevron.right", title: "Mois suivant", shift: -1)
            }.listRowInsets(.init()).listRowBackground(Color.clear)
            if !bankAccounts.isEmpty {
                Picker("Compte bancaire", selection: $account) {
                    Text("Tous").tag("")
                    ForEach(bankAccounts, id: \.self) { Text($0).tag($0) }
                }
            }
            VStack(alignment: .leading, spacing: 12) {
                Text("Reste après investissements").font(.subheadline.weight(.medium)).foregroundStyle(.white.opacity(0.83))
                Text(amount(income + refunds - fixed - variable - investment))
                    .font(.system(.largeTitle, design: .rounded, weight: .bold)).monospacedDigit()
                    .lineLimit(1).minimumScaleFactor(0.65).foregroundStyle(.white)
                HStack(spacing: 18) {
                    budgetMetric("Revenus", amount(income), color: AtlasTheme.lime)
                    budgetMetric("Dépenses", amount(fixed + variable), color: .white)
                }
            }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
                .background(LinearGradient(colors: [AtlasTheme.midnight, Color(red: 0.12, green: 0.31, blue: 0.34)],
                                           startPoint: .bottomLeading, endPoint: .topTrailing), in: RoundedRectangle(cornerRadius: 24))
                .listRowBackground(Color.clear).listRowInsets(.init()).listRowSeparator(.hidden)
            Section("Dépenses par catégorie") {
                if categories.isEmpty { Text("Aucune dépense classée.").foregroundStyle(.secondary) }
                ForEach(categories.indices, id: \.self) { i in
                    let category = categories[i]
                    DisclosureGroup {
                        ForEach(items.filter { $0.category == category.name && ["Fixe", "Variable"].contains($0.nature) }) { m in
                            ValueRow(title: m.merchant, value: amount(m.amountCents), detail: m.date)
                        }
                    } label: {
                        VStack(alignment: .leading, spacing: 6) {
                            ValueRow(title: category.name, value: amount(category.cents))
                            if !hidden {
                                GeometryReader { g in
                                    let ratio = Double(max(0, category.cents)) / Double(max(1, categories.first?.cents ?? 0))
                                    Capsule().fill(AtlasTheme.brand.opacity(0.10))
                                        .overlay(alignment: .leading) {
                                            Capsule().fill(AtlasTheme.brand.opacity(0.70))
                                                .frame(width: g.size.width * min(1, max(0, ratio)))
                                        }
                                }.frame(height: 4).accessibilityHidden(true)
                            }
                        }.padding(.vertical, 3)
                    }
                }
            }
            Section("Bilan détaillé") {
                ValueRow(title: "Avant investissements", value: amount(income + refunds - fixed - variable))
                ValueRow(title: "Charges fixes", value: amount(fixed))
                ValueRow(title: "Dépenses variables", value: amount(variable))
                ValueRow(title: "Remboursements", value: amount(refunds))
                ValueRow(title: "Investissements", value: amount(investment))
            }
            Section("Opérations") {
                Toggle("À vérifier (\(reviewCount))", isOn: $onlyReview)
                if let onSettings {
                    Button(action: onSettings) { Label("Règles et catégories", systemImage: "slider.horizontal.3") }
                        .accessibilityIdentifier("atlasBudgetSettings")
                }
                ForEach(items.filter { !onlyReview || ($0.review ?? ($0.category == "À vérifier")) }) { m in
                    budgetOperationRow(m)
                }
            }
        }.atlasList().navigationTitle("").navigationBarTitleDisplayMode(.inline)
            .sheet(item: $activeEdit) { row in
                if let record = editRecords[row.id], let submitBudgetEdit {
                    AtlasBudgetEditSheet(movement: row, record: record, conflict: conflicts[row.id],
                        categories: snapshot.movements.map(\.category), hidden: hidden, submit: submitBudgetEdit,
                        keepPC: keepPCForBudget.map { handle in { try await handle(row.id, $0) } })
                        .overlay { if phase != .active { AtlasBackground().ignoresSafeArea() } }
                }
            }
    }

    @ViewBuilder private func budgetOperationRow(_ m: AtlasMovement) -> some View {
        let row = ValueRow(title: m.merchant, value: amount(m.amountCents), detail: m.date + " · " + m.category)
        if let record = editRecords[m.id], record.fields.valid, submitBudgetEdit != nil {
            Button { activeEdit = m } label: {
                HStack(spacing: 8) {
                    row
                    if conflicts[m.id] != nil {
                        Image(systemName: "exclamationmark.circle.fill").foregroundStyle(.orange)
                            .accessibilityLabel("Conflit à vérifier")
                    }
                    Image(systemName: "chevron.right").font(.caption).foregroundStyle(.secondary).accessibilityHidden(true)
                }
                .contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityIdentifier("atlasEditBudget-" + m.id)
        } else { row }
    }

    private func monthArrow(_ icon: String, title: String, shift: Int) -> some View {
        Button { stepMonth(shift) } label: {
            Image(systemName: icon).font(.subheadline.weight(.semibold)).frame(width: 44, height: 44)
        }.buttonStyle(.plain).foregroundStyle(AtlasTheme.brand)
            .disabled(!months.indices.contains((monthIndex ?? -20) + shift)).accessibilityLabel(title)
    }

    private func budgetMetric(_ title: String, _ value: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(title).font(.caption).foregroundStyle(.white.opacity(0.8))
            Text(value).font(.subheadline.weight(.bold)).monospacedDigit().foregroundStyle(color)
                .lineLimit(1).minimumScaleFactor(0.65)
        }.frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine)
    }

    private func amount(_ cents: Int) -> String { fmt.money(Double(cents) / 100) }
}
