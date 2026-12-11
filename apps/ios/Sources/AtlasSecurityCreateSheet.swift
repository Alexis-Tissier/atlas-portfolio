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
    @State private var query = ""
    @State private var matches: [AtlasMarketMatch] = []
    @State private var searching = false
    @State private var searchNote = ""
    @State private var request = UUID()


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
                    TextField("Nom coté ou symbole",text:$query).autocorrectionDisabled().textInputAutocapitalization(.never)
                    Button(searching ? "Recherche…" : "Chercher un titre coté",systemImage:"magnifyingglass",action:search)
                        .disabled(searching || trimmed(query).count<2)
                    ForEach(matches) { candidate in
                        Button {
                            use(candidate)
                        } label: {
                            VStack(alignment:.leading,spacing:4){
                                Text(candidate.name)
                                Text([candidate.ticker,candidate.exchange ?? ""].filter{!$0.isEmpty}.joined(separator:" · "))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    if !searchNote.isEmpty { Text(searchNote).font(.footnote).foregroundStyle(.secondary) }
                } header: { Text("Recherche en ligne") } footer: {
                    Text("Seul le nom ou symbole que tu saisis est envoyé à Yahoo Finance.")
                }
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

    private func search() {
        let q=query
        let key=UUID()
        request=key;searching=true;matches=[];searchNote=""
        Task { @MainActor in
            defer {if request==key {searching=false}}
            do {
                let hits=try await AtlasMarketSearch.results(q)
                guard request==key else {return}
                matches=hits
                if hits.isEmpty {searchNote="Aucun titre compatible trouvé. Tu peux saisir son symbole à la main."}
            } catch {
                if request==key{searchNote="Recherche indisponible. Tu peux saisir le titre à la main."}
            }
        }
    }

    private func use(_ match:AtlasMarketMatch) {
        let key=UUID()
        request=key;searching=false;matches=[];searchNote="Vérification de la devise…"
        name=match.name;ticker=match.ticker;assetClass=match.assetClass;price="";currency=""
        Task { @MainActor in
            do{
                let quote=try await AtlasMarketSearch.quote(match.ticker)
                guard request==key,ticker==match.ticker else {return}
                if currency.isEmpty {currency=quote.currency}
                if let p=quote.euros,price.isEmpty,currency=="EUR"{
                    let f=NumberFormatter()
                    f.locale=Locale(identifier:"en_US_POSIX")
                    f.maximumFractionDigits=8
                    f.usesGroupingSeparator=false
                    price=f.string(from:NSNumber(value:p)) ?? ""
                    searchNote="Cours indicatif en euros, modifiable avant l’enregistrement."
                }else{searchNote="Devise vérifiée. Le cours initial en euros reste facultatif."}
            }catch{
                if request==key{searchNote="Renseigne la devise : le cours n’a pas pu être vérifié."}
            }
        }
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
