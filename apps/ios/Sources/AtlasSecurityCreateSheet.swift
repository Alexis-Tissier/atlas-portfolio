import SwiftUI

struct AtlasSecurityCreateSheet: View {
    let catalogue: [AtlasMobileSecurity]
    let submit: (AtlasWriteIntent) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var ticker = ""
    @State private var isin = ""
    @State private var assetClass = "ETF"
    @State private var currency = "EUR"
    @State private var price = ""
    @State private var failed = false
    @State private var busy = false

    private func trimmed(_ value: String) -> String { value.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var duplicate: Bool {
        let ident = trimmed(ticker).uppercased()
        return !ident.isEmpty && catalogue.contains { $0.ticker.uppercased() == ident }
    }
    private var change: [String:AtlasRecordValue]? {
        let code = trimmed(isin).uppercased()
        var start: AtlasRecordValue = .null
        if !trimmed(price).isEmpty {
            guard let x = AtlasDraftValidation.value(price, scale: 8), x > 0 else { return nil }
            start = .number(x)
        }
        let proposed: [String:AtlasRecordValue] = ["name":.text(trimmed(name)),"ticker":.text(trimmed(ticker).uppercased()),
            "isin":code.isEmpty ? .null : .text(code),"assetClass":.text(assetClass),
            "currency":.text(trimmed(currency).uppercased()),"initialPriceEur":start]
        guard !duplicate, AtlasNewSecurity.valid(proposed) else { return nil }
        return proposed
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Nom du titre", text: $name)
                    TextField("Symbole du titre", text: $ticker).textInputAutocapitalization(.characters).autocorrectionDisabled()
                    if duplicate { Text("Ce symbole existe déjà dans Atlas.").foregroundStyle(.secondary).font(.footnote) }
                    Picker("Classe", selection: $assetClass) {
                        ForEach(AtlasNewSecurity.classes, id: \.self) { Text($0).tag($0) }
                    }
                    TextField("Devise du titre (ex. EUR)", text: $currency).textInputAutocapitalization(.characters).autocorrectionDisabled()
                }
                Section("Facultatif") {
                    TextField("ISIN (12 caractères)", text: $isin).textInputAutocapitalization(.characters).autocorrectionDisabled()
                    TextField("Cours initial en euros", text: $price).keyboardType(.decimalPad)
                }
                Text("Le titre devient disponible après validation par le PC. Aucun ordre d’achat n’est passé.")
                    .foregroundStyle(.secondary).font(.footnote)
                if failed { Text("Titre non enregistré. Rouvre la fiche lorsque la copie est à jour.").foregroundStyle(.red).font(.footnote) }
            }
            .disabled(busy)
            .navigationTitle("Ajouter un titre").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Fermer") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Enregistrer") { save() }.disabled(change == nil || busy)
                        .accessibilityIdentifier("atlasSaveNewSecurity")
                }
            }
        }.presentationDragIndicator(.visible).interactiveDismissDisabled(busy)
    }

    private func save() {
        guard !busy, let change else { return }
        busy = true; failed = false
        Task { @MainActor in
            defer { busy = false }
            do { try await submit(.securityCreate(change)); dismiss() }
            catch { failed = true }
        }
    }
}
