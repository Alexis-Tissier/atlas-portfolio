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
                    Text(pairs[i].1).font(.headline).monospacedDigit().lineLimit(1).minimumScaleFactor(0.65)
                }.frame(maxWidth: .infinity, alignment: .leading).padding(12)
                    .background(Color.secondary.opacity(0.075), in: RoundedRectangle(cornerRadius: 12))
                    .accessibilityElement(children: .combine)
            }
        }.padding(.vertical, 4)
    }
}
private struct HistoryChart: View {
    let points: [AtlasPoint]
    var percent = false
    var body: some View {
        if points.count > 1 {
            Chart(points) { p in
                LineMark(x: .value("Date", p.date), y: .value(percent ? "Rendement (%)" : "Valorisation (€)", p.value))
                    .foregroundStyle(Color.accentColor)
            }.chartXAxis(.hidden).chartYScale(domain: .automatic(includesZero: false))
                .frame(height: 145)
                .accessibilityLabel(percent ? "Historique du rendement" : "Historique des valorisations")
            HStack {
                Text(points.first?.date ?? "")
                Spacer()
                Text(points.last?.date ?? "")
            }.font(.caption2).foregroundStyle(.secondary)
        } else {
            Text("Historique insuffisant").font(.footnote).foregroundStyle(.secondary)
        }
    }
}

struct AtlasHome: View {
    let snapshot: AtlasSnapshot, demo: Bool, hidden: Bool
    var fmt: AtlasFormat { .init(hidden: hidden) }
    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Patrimoine net").font(.subheadline).foregroundStyle(.secondary)
                    Text(fmt.money(snapshot.total)).font(.largeTitle.weight(.semibold)).monospacedDigit()
                    Text(demo ? "Données fictives" : "Dernier export · " + String(snapshot.created.prefix(10)))
                        .font(.caption).foregroundStyle(.secondary)
                    if !hidden { HistoryChart(points: snapshot.history) }
                }.padding(.vertical, 8)
            }
            Section("Mes comptes") {
                ForEach(snapshot.accounts) { account in
                    let total = account.cash + snapshot.positions.filter { $0.account == account.id }.reduce(0) { $0 + $1.value }
                    ValueRow(title: account.name, value: fmt.money(total), detail: account.included ? nil : "Hors patrimoine")
                }
            }
            Section("Biens personnels") {
                if let extras = snapshot.extras {
                    if extras.assets.isEmpty { Text("Aucun bien personnel enregistré.").foregroundStyle(.secondary) }
                    ForEach(extras.assets) { asset in
                        VStack(alignment: .leading, spacing: 5) {
                            ValueRow(title: asset.name, value: fmt.money(asset.net), detail: asset.kind + (asset.included ? " · Inclus" : " · Hors patrimoine"))
                            if asset.debt != 0 { Text("Estimation " + fmt.money(asset.estimate) + " · Crédit " + fmt.money(asset.debt)).font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                } else { Text("Disponible avec un nouvel export Atlas Windows.").foregroundStyle(.secondary) }
            }
        }.navigationTitle("Atlas")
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
        }.navigationTitle("Positions").searchable(text: $search, prompt: "Nom ou symbole")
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
                            }.navigationTitle(t.kind)
                        } label: { ValueRow(title: t.name ?? t.kind, value: fmt.money(t.amount), detail: t.date + (t.name == nil ? "" : " · " + t.kind)) }
                    }
                }
            } else { Text("Refais ton export Atlas Windows pour charger le journal.").foregroundStyle(.secondary) }
        }.navigationTitle("Transactions").searchable(text: $search, prompt: "Rechercher une transaction")
    }
}

struct AtlasPerformance: View {
    let snapshot: AtlasSnapshot, hidden: Bool
    @State private var account = ""
    @State private var period = 0
    var fmt: AtlasFormat { .init(hidden: hidden) }
    var ledger: AtlasLedgerTotals? { snapshot.extras?.performance[account] }
    private func trimmed(_ values: [AtlasPoint]) -> [AtlasPoint] {
        guard period != 0, let last = values.last?.date, let target = try? Date(last, strategy: Date.ISO8601FormatStyle().year().month().day().dateSeparator(.dash)),
              let start = Calendar(identifier: .gregorian).date(byAdding: .month, value: -period, to: target) else { return values }
        let date = start.formatted(Date.ISO8601FormatStyle().year().month().day().dateSeparator(.dash))
        return values.filter { $0.date >= date }
    }
    var body: some View {
        List {
            Section {
                Picker("Compte", selection: $account) {
                    Text("Tous les comptes").tag("")
                    ForEach(snapshot.accounts) { Text($0.name).tag($0.id) }
                }
            }
            if let l = ledger {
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
                        HistoryChart(points: trimmed(snapshot.extras?.accountHistory[account] ?? []))
                        if l.flowAdjustedHistory.count > 1 { HistoryChart(points: trimmed(l.flowAdjustedHistory), percent: true) }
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
                        HistoryChart(points: trimmed(l.gainsHistory ?? []), percent: true)
                    }
                    Section("Cumul des apports nets") {
                        HistoryChart(points: trimmed(l.contributionsHistory ?? []))
                    }
                }
                if account.isEmpty {
                    Section("Résultat par compte") {
                        ForEach(snapshot.accounts) { a in
                            if let data = snapshot.extras?.performance[a.id] {
                                ValueRow(title: a.name, value: fmt.money(data.totalGain), detail: "Capital net : " + fmt.money(data.capital))
                            }
                        }
                    }
                }
                Section("Plus-value latente par classe") {
                    let groups = Dictionary(grouping: snapshot.positions.filter { account.isEmpty || $0.account == account }, by: { $0.assetClass ?? "other" })
                    ForEach(groups.keys.sorted(), id: \.self) { k in
                        ValueRow(title: ["stock":"Actions","etf":"ETF","crypto":"Crypto","fund":"Fonds","bond":"Obligations"][k] ?? "Autres", value: fmt.money(groups[k]?.reduce(0.0) { $0 + $1.gain } ?? 0))
                    }
                }
                Section("Positions fermées") {
                    let closed = (snapshot.extras?.closed ?? []).filter { account.isEmpty || $0.account == account }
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
        }.navigationTitle("Performance")
    }
}

struct AtlasBudget: View {
    let snapshot: AtlasSnapshot, hidden: Bool
    @State private var month = ""
    @State private var account = ""
    @State private var onlyReview = false
    var fmt: AtlasFormat { .init(hidden: hidden) }
    private var months: [String] { Set(snapshot.movements.map { String($0.date.prefix(7)) }).sorted(by: >) }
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
            Section("Période") {
                Picker("Mois", selection: $month) {
                    Text("Tous").tag("")
                    ForEach(months, id: \.self) { Text($0).tag($0) }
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
        }.navigationTitle("Budget")
    }
    private func amount(_ cents: Int) -> String { fmt.money(Double(cents) / 100) }
}
