import SwiftUI

struct AtlasAccountRecapView: View {
    let account: AtlasAccount
    let snapshot: AtlasSnapshot
    let hidden: Bool
    var pending: [AtlasLocalTransaction]
    var pendingLimited: Bool
    let demo: Bool
    @ObservedObject var localQuotes: AtlasLocalQuotes
    var onEdit: (() -> Void)? = nil

    private var fmt: AtlasFormat { .init(hidden: hidden) }

    var body: some View {
        let data = AtlasAccountRecap(account: account, snapshot: snapshot)
        let coverage = !demo && !hidden
            ? AtlasAccountQuoteProjection.build(snapshot: snapshot, quotes: localQuotes.quotes).accounts[account.id]
            : nil
        let queued = Array(pending.filter { $0.scope.contains(account.id) }.prefix(4))
        List {
            AtlasScreenLead(kicker: "MES COMPTES", heading: account.name,
                            hint: account.included ? "Inclus dans le patrimoine" : "Hors patrimoine",
                            icon: "wallet.bifold")
            Section("Dernière copie du PC") {
                LabeledContent("Valeur totale", value: fmt.money(data.total)).font(.headline)
                    .accessibilityIdentifier("atlasAccountRecapTotal")
                LabeledContent("Positions valorisées", value: fmt.money(data.positionValue))
                LabeledContent("Liquidités", value: fmt.money(data.cash))
            }
            if let coverage, let estimate = coverage.total(against: data.total) {
                Section("Estimation iPhone") {
                    LabeledContent("Valeur totale estimée", value: fmt.money(estimate)).font(.headline)
                        .accessibilityIdentifier("atlasAccountQuoteEstimate")
                    LabeledContent("Positions estimées", value: fmt.money(data.positionValue + coverage.delta))
                    Text(coverage.sourceLabel()).font(.footnote).foregroundStyle(.secondary)
                    Text("Cours éventuellement différés. Liquidités et historique restent ceux du PC.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            if hidden {
                Section("Historique") {
                    Text("Montants et courbes masqués.").foregroundStyle(.secondary)
                }
            } else {
                Section(data.kind == .returnAdjusted ? "Performance du compte" : "Historique du compte") {
                    switch data.kind {
                    case .returnAdjusted:
                        HistoryChart(points: data.history, title: "Rendement estimé (TWR)", percent: true)
                            .accessibilityIdentifier("atlasAccountReturnChart")
                        Text("Série du PC ajustée des apports et retraits. Certains points peuvent être reconstitués.")
                            .font(.footnote).foregroundStyle(.secondary)
                    case .balance:
                        HistoryChart(points: data.history, title: "Évolution du solde")
                            .accessibilityIdentifier("atlasAccountBalanceChart")
                        Text("Le solde comprend les dépôts et retraits. Ce n’est pas un indicateur de rendement.")
                            .font(.footnote).foregroundStyle(.secondary)
                    case .unavailable:
                        Text("Historique insuffisant pour tracer une courbe fiable.").foregroundStyle(.secondary)
                            .accessibilityIdentifier("atlasAccountHistoryUnavailable")
                    }
                }
            }
            Section("Dernières opérations confirmées") {
                if data.operations.isEmpty { Text("Aucune opération enregistrée dans cette copie.").foregroundStyle(.secondary) }
                ForEach(data.operations) { t in
                    operation(title: t.name ?? t.kind, detail: t.kind + " · " + t.date, amount: t.amount)
                }
            }
            if !queued.isEmpty || pendingLimited {
                Section {
                    ForEach(queued) { item in
                        operation(title: item.kind, detail: item.statusLabel + " · " + item.date, amount: item.amount)
                    }
                } header: {
                    Text("Saisies iPhone non confirmées")
                } footer: {
                    Text(pendingLimited
                         ? "Saisies locales récentes uniquement. Les montants ne sont pas inclus dans le solde."
                         : "Ces saisies n’affectent ni le solde ni la performance.")
                }
            }
        }
        .atlasList()
        .navigationTitle(account.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let onEdit {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(action: onEdit) { Image(systemName: "pencil") }
                        .accessibilityLabel("Modifier le compte")
                        .accessibilityIdentifier("atlasEditAccount-" + account.id)
                }
            }
        }
    }

    private func operation(title: String, detail: String, amount: Double) -> some View {
        LabeledContent {
            Text(fmt.money(amount)).monospacedDigit()
        } label: {
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                Text(detail).font(.caption).foregroundStyle(.secondary)
            }
        }
    }
}
