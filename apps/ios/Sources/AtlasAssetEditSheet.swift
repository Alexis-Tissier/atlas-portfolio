import SwiftUI

struct AtlasAssetEditSheet: View {
    let asset: AtlasAsset?
    let submit: (AtlasWriteIntent) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var baseline: AtlasAssetEditRecord?
    @State private var kind: String
    @State private var name: String
    @State private var value: String
    @State private var purchase: String
    @State private var debt: String
    @State private var included: Bool
    @State private var busy = false
    @State private var failed = false
    @State private var confirmDelete = false

    init(asset: AtlasAsset? = nil, authenticated record: AtlasAssetEditRecord? = nil,
         submit: @escaping (AtlasWriteIntent) async throws -> Void) {
        self.asset = asset; self.submit = submit
        _baseline = State(initialValue: record)
        let f = record?.fields ?? [:]
        _kind = State(initialValue: f["kind"]?.text ?? "vehicle")
        _name = State(initialValue: f["name"]?.text ?? "")
        _value = State(initialValue: Self.amountString(f["valueCents"]?.number))
        _purchase = State(initialValue: Self.amountString(f["purchaseCents"]?.number))
        _debt = State(initialValue: Self.amountString(f["debtCents"]?.number))
        _included = State(initialValue: f["included"]?.flag ?? true)
    }

    private static func amountString(_ cents: Double?) -> String {
        guard let cents else { return "" }
        return (cents / 100).formatted(.number.grouping(.never).precision(.fractionLength(0...2)).locale(Locale(identifier: "fr_FR")))
    }
    private func cents(_ text: String, optional: Bool = false) -> AtlasRecordValue? {
        if optional && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return .null }
        guard let value = AtlasDraftValidation.decimal(text, scale: 2), value >= 0 else { return nil }
        let x = AtlasRecordValue.number(NSDecimalNumber(decimal: value * 100).doubleValue)
        return AtlasAssetEditRecord.wholeCents(x) ? x : nil
    }
    private var change: AtlasWriteIntent? {
        guard let boundedName = AtlasDraftValidation.boundedText(name, limit: 150),
              let updatedValue = cents(value),
              let updatedPurchase: AtlasRecordValue = kind == "vehicle" ? cents(purchase, optional: true) : .null,
              let updatedDebt: AtlasRecordValue = kind == "property" ? cents(debt, optional: true) : .null else { return nil }
        let updatedName = baseline?.fields["name"]?.text == name ? name : boundedName
        let fields: [String:AtlasRecordValue] = ["kind":.text(kind),"name":.text(updatedName),
            "valueCents":updatedValue,"purchaseCents":updatedPurchase,"debtCents":updatedDebt,"included":.flag(included)]
        guard AtlasAssetEditRecord.validCreate(fields) else { return nil }
        guard let asset else { return .assetCreate(fields) }
        guard let baseline, baseline.valid, baseline.fields["kind"] == fields["kind"] else { return nil }
        return AtlasRecordPatch.build(collection: "assets", id: asset.id, source: baseline.fields,
            proposed: fields.filter { $0.key != "kind" }).map(AtlasWriteIntent.recordPatch)
    }
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if baseline == nil {
                        Picker("Type de bien", selection: $kind) {
                            Text("Véhicule").tag("vehicle")
                            Text("Immobilier").tag("property")
                        }.pickerStyle(.segmented)
                    } else { LabeledContent("Type", value: kind == "vehicle" ? "Véhicule" : "Immobilier") }
                    TextField("Nom du bien", text: $name)
                    TextField("Valeur estimée (€)", text: $value).keyboardType(.decimalPad)
                    if kind == "vehicle" { TextField("Prix d’achat (€), facultatif", text: $purchase).keyboardType(.decimalPad) }
                    if kind == "property" { TextField("Capital restant dû (€)", text: $debt).keyboardType(.decimalPad) }
                    Toggle("Inclure dans le patrimoine", isOn: $included)
                }
                if let baseline, baseline.valid, baseline.canDelete, asset != nil {
                    Button("Supprimer le bien", role: .destructive) { confirmDelete = true }
                        .accessibilityIdentifier("atlasDeleteAsset")
                }
                if failed { Text("Saisie non enregistrée. Ferme la fiche et rouvre-la sur une copie à jour.").foregroundStyle(.red).font(.footnote) }
            }
            .disabled(busy)
            .navigationTitle(asset == nil ? "Ajouter un bien" : "Modifier le bien").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Fermer") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Enregistrer") { if let change { send(change) } }.disabled(change == nil || busy)
                }
            }
            .confirmationDialog("Supprimer ce bien ?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Confirmer la suppression", role: .destructive) {
                    guard let asset, let baseline, baseline.valid, baseline.canDelete else { return }
                    send(.recordDelete(.init(collection: "assets", id: asset.id, expected: baseline.fields)))
                }
                Button("Annuler", role: .cancel) {}
            } message: { Text("Atlas vérifie la version du PC. Le bien reste visible jusqu’à confirmation.") }
        }.presentationDragIndicator(.visible).interactiveDismissDisabled(busy)
    }

    private func send(_ intent: AtlasWriteIntent) {
        guard !busy else { return }
        busy = true; failed = false
        Task { @MainActor in
            defer { busy = false }
            do { try await submit(intent); dismiss() }
            catch { failed = true }
        }
    }
}
