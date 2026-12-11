import SwiftUI

struct AtlasAccountEditSheet: View {
    let account: AtlasAccount
    let submit: (AtlasWriteIntent) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var baseline: AtlasAccountEditRecord
    @State private var name: String
    @State private var kind: String
    @State private var included: Bool
    @State private var busy = false
    @State private var failed = false

    init(account: AtlasAccount, record: AtlasAccountEditRecord, submit: @escaping (AtlasWriteIntent) async throws -> Void) {
        self.account = account; self.submit = submit
        _baseline = State(initialValue: record)
        _name = State(initialValue: record.fields["name"]?.text ?? "")
        _kind = State(initialValue: record.fields["accountType"]?.text ?? "")
        _included = State(initialValue: record.fields["included"]?.flag ?? false)
    }

    private let kinds = ["current_account": "Compte courant","pea": "PEA","pea_pme": "PEA-PME","cto": "Compte-titres",
        "assurance_vie": "Assurance-vie","livret_a": "Livret A","ldds": "LDDS","pel": "PEL","savings_account":"Épargne",
        "pee": "PEE","per": "PER","crypto_wallet": "Crypto","other": "Autre"]
    private var change: AtlasRecordPatch? {
        guard baseline.valid, let cleanedName = AtlasDraftValidation.boundedText(name, limit: 100) else { return nil }
        return AtlasRecordPatch.build(collection: "accounts", id: account.id, source: baseline.fields,
            proposed: ["name": .text(name == baseline.fields["name"]?.text ? name : cleanedName), "accountType": .text(kind), "included": .flag(included)])
    }
    var body: some View {
        NavigationStack {
            Form {
                TextField("Nom du compte", text: $name)
                Picker("Type", selection: $kind) {
                    ForEach(Set(kinds.keys).union([kind]).sorted(), id: \.self) { Text(kinds[$0] ?? $0).tag($0) }
                }
                Toggle("Inclure dans le patrimoine", isOn: $included)
                LabeledContent("Devise", value: "EUR")
                if failed { Text("Modification non enregistrée. Ferme la fiche et rouvre-la sur une copie à jour.").foregroundStyle(.red).font(.footnote) }
            }
            .disabled(busy)
            .navigationTitle("Modifier le compte").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Fermer") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Enregistrer") {
                        guard let change, !busy else { return }
                        busy = true; failed = false
                        Task { @MainActor in
                            defer { busy = false }
                            do { try await submit(.recordPatch(change)); dismiss() }
                            catch { failed = true }
                        }
                    }.disabled(change == nil || busy).accessibilityIdentifier("atlasSaveAccountEdit")
                }
            }
        }.presentationDragIndicator(.visible).interactiveDismissDisabled(busy)
    }
}

struct AtlasTransactionEditSheet: View {
    let trade: AtlasTrade
    let accounts: [AtlasAccount]
    let securities: [AtlasMobileSecurity]
    let submit: (AtlasWriteIntent) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var baseline: AtlasTransactionEditRecord
    @State private var date: Date
    @State private var startingDate: Date
    @State private var kind: String
    @State private var account: String
    @State private var from: String
    @State private var to: String
    @State private var security: String
    @State private var amount: String
    @State private var quantity: String
    @State private var price: String
    @State private var fees: String
    @State private var note: String
    @State private var initialFinancial: [String]
    @State private var confirmDelete = false
    @State private var failed = false
    @State private var busy = false

    private static let kinds = ["buy":"Achat", "sell":"Vente", "deposit":"Dépôt",
        "withdrawal":"Retrait", "transfer":"Virement", "dividend":"Dividende", "fee":"Frais"]

    init(trade: AtlasTrade, record: AtlasTransactionEditRecord, accounts: [AtlasAccount], securities: [AtlasMobileSecurity],
         submit: @escaping (AtlasWriteIntent) async throws -> Void) {
        self.trade = trade; self.accounts = accounts; self.securities = securities; self.submit = submit
        _baseline = State(initialValue: record)
        let f = record.fields
        let dateFormat = Self.iso()
        let d = dateFormat.date(from: f["date"]?.text ?? "") ?? .distantPast
        _date = State(initialValue: d); _startingDate = State(initialValue: d)
        let k = f["type"]?.text ?? ""
        let a = f["accountId"]?.text ?? ""
        let s = f["securityId"]?.text ?? ""
        let fID = f["fromAccountId"]?.text ?? ""
        let tID = f["toAccountId"]?.text ?? ""
        let q = Self.displayDecimal(f["quantity"]?.number)
        let p = Self.displayDecimal(f["price"]?.number)
        let fee = Self.displayDecimal(f["fees"]?.number)
        let am = Self.displayDecimal(f["amount"]?.number)
        _kind = State(initialValue: k); _account = State(initialValue: a)
        _from = State(initialValue: fID); _to = State(initialValue: tID); _security = State(initialValue: s)
        _quantity = State(initialValue: q); _price = State(initialValue: p)
        _fees = State(initialValue: fee); _amount = State(initialValue: am)
        _note = State(initialValue: f["note"]?.text ?? "")
        _initialFinancial = State(initialValue: [k,a,fID,tID,s,am,q,p,fee])
    }

    private static func iso() -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd"
        f.isLenient = false
        return f
    }
    private static func displayDecimal(_ n: Double?) -> String {
        guard let n else { return "" }
        return n.formatted(.number.grouping(.never).precision(.fractionLength(0...10)).locale(Locale(identifier: "en_US_POSIX")))
    }
    private var canEditMoney: Bool {
        baseline.valid && baseline.canEditFinancial && startingDate != .distantPast &&
        Self.kinds[baseline.fields["type"]?.text ?? ""] != nil
    }
    private var isTrade: Bool { ["buy", "sell"].contains(kind) }
    private var showFrom: Bool { ["withdrawal", "transfer", "fee"].contains(kind) }
    private var showTo: Bool { ["deposit", "transfer", "dividend"].contains(kind) }
    private var financialWasEdited: Bool {
        date != startingDate || [kind,account,from,to,security,amount,quantity,price,fees] != initialFinancial
    }
    private var noteValue: AtlasRecordValue {
        let original = baseline.fields["note"] ?? .null
        if note == (original.text ?? "") { return original }
        return note.isEmpty ? .null : .text(note)
    }
    private var change: AtlasWriteIntent? {
        guard baseline.valid, note.utf8.count <= 500 else { return nil }
        if !financialWasEdited {
            return AtlasRecordPatch.build(collection: "transactions", id: trade.id,
                source: baseline.fields, proposed: ["note":noteValue]).map(AtlasWriteIntent.recordPatch)
        }
        guard canEditMoney else { return nil }
        let source = baseline.fields
        func nullable(_ s: String) -> AtlasRecordValue { s.isEmpty ? .null : .text(s) }
        func originalOrValue(_ field: String, _ text: String, unchanged: Bool, scale: Int) -> Double? {
            unchanged ? source[field]?.number : AtlasDraftValidation.value(text, scale: scale)
        }
        let day = date == startingDate ? source["date"] ?? .null : .text(Self.iso().string(from: date))
        var values: [String: AtlasRecordValue] = ["date":day,"type":.text(kind),"accountId":.null,"fromAccountId":.null,
            "toAccountId":.null,"securityId":.null,"quantity":.null,"price":.null,"amount":.null,"fees":.number(0),"note":noteValue]
        if isTrade {
            guard !account.isEmpty, !security.isEmpty,
                  let q = originalOrValue("quantity",quantity,unchanged: quantity == initialFinancial[6],scale: 10), q > 0,
                  let p = originalOrValue("price",price,unchanged: price == initialFinancial[7],scale: 8), p > 0,
                  let f = originalOrValue("fees",fees.isEmpty ? "0" : fees,unchanged: fees == initialFinancial[8],scale: 2), f >= 0 else { return nil }
            guard let net = AtlasTransactionEditRecord.tradeAmount(kind: kind, quantity: q, price: p, fees: f) else { return nil }
            values["accountId"] = .text(account); values["securityId"] = .text(security)
            values["quantity"] = .number(q); values["price"] = .number(p); values["fees"] = .number(f); values["amount"] = .number(net)
        } else {
            guard (!showFrom || !from.isEmpty), (!showTo || !to.isEmpty), kind != "transfer" || from != to,
                  let a = originalOrValue("amount",amount,unchanged: amount == initialFinancial[5] && Self.kinds[kind] != nil,scale: 2), a > 0 else { return nil }
            values["fromAccountId"] = showFrom ? nullable(from) : .null
            values["toAccountId"] = showTo ? nullable(to) : .null
            values["accountId"] = kind == "transfer" ? .null : nullable(showFrom ? from : to)
            if ["fee","dividend"].contains(kind) { values["securityId"] = nullable(security) }
            values["amount"] = .number(a)
        }
        guard values != source else { return nil }
        return .recordReplace(.init(collection: "transactions", id: trade.id, expected: source, values: values))
    }
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(trade.name ?? trade.kind).font(.headline)
                    if canEditMoney { DatePicker("Date", selection: $date, displayedComponents: .date) }
                    else { Text(trade.date).font(.footnote).foregroundStyle(.secondary) }
                }
                if canEditMoney {
                    Section {
                        Picker("Type", selection: $kind) {
                            ForEach(Self.kinds.keys.sorted(), id: \.self) { Text(Self.kinds[$0] ?? $0).tag($0) }
                        }
                        if isTrade {
                            accountPicker("Compte", selected: $account)
                            securityPicker
                            decimalField("Quantité", value: $quantity)
                            decimalField("Prix unitaire (€)", value: $price)
                            decimalField("Frais (€)", value: $fees)
                        } else {
                            if showFrom { accountPicker("Compte source", selected: $from) }
                            if showTo { accountPicker("Compte de destination", selected: $to) }
                            if ["fee","dividend"].contains(kind) { securityPicker }
                            decimalField("Montant (€)", value: $amount)
                        }
                    } header: { Text("Transaction") } footer: { Text("Atlas modifie le journal uniquement, jamais un ordre du courtier.") }
                }
                TextField("Note", text: $note, axis: .vertical).lineLimit(1...4)
                if baseline.valid && baseline.canDelete {
                    Button("Supprimer la transaction", role: .destructive) { confirmDelete = true }
                        .accessibilityIdentifier("atlasDeleteTransaction")
                }
                if failed { Text("Saisie non enregistrée. Ferme la fiche et rouvre-la sur une copie à jour.").foregroundStyle(.red).font(.footnote) }
            }
            .disabled(busy)
            .navigationTitle("Modifier la transaction").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Fermer") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Enregistrer") { if let change { send(change) } }.disabled(change == nil || busy)
                }
            }
            .confirmationDialog("Supprimer cette transaction ?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Confirmer la suppression", role: .destructive) {
                    guard baseline.valid && baseline.canDelete else { return }
                    send(.recordDelete(.init(collection: "transactions", id: trade.id, expected: baseline.fields)))
                }
                Button("Annuler", role: .cancel) {}
            } message: { Text("Le PC vérifie d’abord que la transaction n’a pas changé. Elle reste visible jusqu’à confirmation.") }
        }.presentationDragIndicator(.visible).interactiveDismissDisabled(busy)
    }
    private func accountPicker(_ title: String, selected: Binding<String>) -> some View {
        Picker(title, selection: selected) {
            Text("Choisir").tag("")
            if !selected.wrappedValue.isEmpty && !accounts.contains(where: { $0.id == selected.wrappedValue }) {
                Text("Compte actuel").tag(selected.wrappedValue)
            }
            ForEach(accounts) { Text($0.name).tag($0.id) }
        }
    }
    private var securityPicker: some View {
        Picker("Titre", selection: $security) {
            Text(isTrade ? "Choisir" : "Aucun").tag("")
            if !security.isEmpty && !securities.contains(where: { $0.id == security }) { Text("Titre actuel").tag(security) }
            ForEach(securities) { Text($0.name + " · " + $0.ticker).tag($0.id) }
        }
    }
    private func decimalField(_ label: String, value: Binding<String>) -> some View {
        TextField(label, text: value).keyboardType(.decimalPad)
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
