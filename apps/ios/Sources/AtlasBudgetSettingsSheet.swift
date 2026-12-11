import SwiftUI

struct AtlasBudgetSettingsSheet: View {
    private struct RuleRow: Identifiable {
        let id = UUID()
        var value: AtlasBudgetSettingsRecord.Rule
    }
    private struct MerchantRow: Identifiable {
        let id = UUID()
        var value: AtlasBudgetSettingsRecord.Merchant
    }
    let submit: (AtlasWriteIntent) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var baseline: AtlasBudgetSettingsRecord
    @State private var categories: [String]
    @State private var rules: [RuleRow]
    @State private var merchants: [MerchantRow]
    @State private var categoryName = ""
    @State private var segment = 0
    @State private var busy = false
    @State private var failed = false

    private let natures = ["Fixe", "Variable", "Épargne", "Transfert", "Revenu", "Remboursement", "Hors budget", "À vérifier"]
    private let confidence = ["Fiable","À confirmer","À vérifier"]

    init(record: AtlasBudgetSettingsRecord, submit: @escaping (AtlasWriteIntent) async throws -> Void) {
        self.submit = submit
        _baseline = State(initialValue: record)
        _categories = State(initialValue: record.fields.categories)
        _rules = State(initialValue: record.fields.rules.map { RuleRow(value: $0) })
        _merchants = State(initialValue: record.fields.merchants.map { MerchantRow(value: $0) })
    }

    private func folded(_ value: String) -> String {
        value.trimmingCharacters(in: .whitespacesAndNewlines)
            .folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "fr_FR"))
    }
    private var newCategory: String? {
        guard categories.count < 250, let candidate = AtlasDraftValidation.boundedText(categoryName, limit: 150),
              !categories.contains(where: { folded($0) == folded(candidate) }) else { return nil }
        return candidate
    }
    private var change: AtlasRecordPatch? {
        guard baseline.valid else { return nil }
        let newRules = rules.map(\.value), newMerchants = merchants.map(\.value)
        if newRules != baseline.fields.rules {
            guard newRules.count <= 1000 && newRules.allSatisfy({
                AtlasDraftValidation.boundedText($0.keyword, limit: 180) != nil && !$0.category.isEmpty && !$0.nature.isEmpty
            }) && Set(newRules.map { folded($0.keyword) }).count == newRules.count else { return nil }
        }
        if newMerchants != baseline.fields.merchants {
            guard newMerchants.count <= 1000 && newMerchants.allSatisfy({
                AtlasDraftValidation.boundedText($0.key, limit: 180) != nil && !$0.category.isEmpty && !$0.nature.isEmpty && !$0.confidence.isEmpty
            }) && Set(newMerchants.map { folded($0.key) }).count == newMerchants.count else { return nil }
        }
        let draft = AtlasBudgetSettingsRecord.Fields(rules: newRules, merchants: newMerchants, categories: categories)
        return AtlasRecordPatch.build(collection: "budget", id: baseline.id, source: baseline.fields.wire, proposed: draft.wire)
    }
    var body: some View {
        NavigationStack {
            Form {
                Picker("Afficher", selection: $segment) {
                    Text("Catégories").tag(0)
                    Text("Règles").tag(1)
                    Text("Commerçants").tag(2)
                }.pickerStyle(.segmented)
                if segment == 0 { categoriesSection }
                if segment == 1 { rulesSection }
                if segment == 2 { merchantsSection }
                if failed { Text("Modifications non enregistrées. Rouvre cette page pour partir de la version actuelle du PC.").font(.footnote).foregroundStyle(.red) }
            }
            .disabled(busy)
            .navigationTitle("Réglages du budget").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Fermer") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Enregistrer") { save() }.disabled(change == nil || busy)
                        .accessibilityIdentifier("atlasSaveBudgetSettings")
                }
            }
        }.presentationDragIndicator(.visible).interactiveDismissDisabled(busy)
    }

    private var categoriesSection: some View {
        Section {
            HStack {
                TextField("Nouvelle catégorie", text: $categoryName)
                Button("Ajouter") {
                    if let newCategory { categories.append(newCategory); categoryName = "" }
                }.disabled(newCategory == nil)
            }
            ForEach(categories.indices, id: \.self) { Text(categories[$0]) }
        } header: { Text("Catégories disponibles") } footer: {
            Text("Les catégories existantes restent en place, y compris celles déjà utilisées sur le PC.")
        }
    }
    private var rulesSection: some View {
        Section {
            ForEach($rules) { $row in
                DisclosureGroup(row.value.keyword.isEmpty ? "Nouvelle règle" : row.value.keyword) {
                    TextField("Mot à rechercher", text: $row.value.keyword)
                    option("Catégorie", current: $row.value.category, options: categories)
                    option("Nature", current: $row.value.nature, options: natures)
                    Button("Retirer cette règle", role: .destructive) {
                        let id = row.id
                        rules.removeAll { $0.id == id }
                    }
                }
            }
            Button("Ajouter une règle") { rules.append(RuleRow(value: .init(keyword: "", category: "", nature: ""))) }
                .disabled(rules.count >= 1000)
        } header: { Text("Règles de classement") } footer: {
            Text("Les modifications sont envoyées à Atlas Windows quand tu enregistres.")
        }
    }
    private var merchantsSection: some View {
        Section {
            ForEach($merchants) { $row in
                DisclosureGroup(row.value.key.isEmpty ? "Nouveau commerçant" : row.value.key) {
                    TextField("Nom ou libellé", text: $row.value.key)
                    option("Catégorie", current: $row.value.category, options: categories)
                    option("Nature", current: $row.value.nature, options: natures)
                    option("Confiance", current: $row.value.confidence, options: confidence)
                    Button("Retirer ce classement", role: .destructive) {
                        let id = row.id
                        merchants.removeAll { $0.id == id }
                    }
                }
            }
            Button("Ajouter un commerçant") { merchants.append(MerchantRow(value: .init(key: "", category: "", nature: "", confidence: "Fiable"))) }
                .disabled(merchants.count >= 1000)
        } header: { Text("Classements par commerçant") }
    }
    private func option(_ title: String, current: Binding<String>, options: [String]) -> some View {
        Picker(title, selection: current) {
            Text("Choisir").tag("")
            ForEach(Set(options + [current.wrappedValue]).filter { !$0.isEmpty }.sorted(), id: \.self) { Text($0).tag($0) }
        }
    }
    private func save() {
        guard !busy, let change else { return }
        busy = true; failed = false
        Task { @MainActor in
            defer { busy = false }
            do { try await submit(.recordPatch(change)); dismiss() }
            catch { failed = true }
        }
    }
}
