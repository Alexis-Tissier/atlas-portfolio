import SwiftUI

enum AtlasWriteSheetKind: String, Identifiable {
    case account, transaction, budget
    var id: String { rawValue }
    var title: String {
        switch self {
        case .account: return "Nouveau compte"
        case .transaction: return "Nouvelle transaction"
        case .budget: return "Nouvelle opération"
        }
    }
}

struct AtlasWriteButton: View {
    let title: String
    let id: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: "plus").font(.body.weight(.semibold))
                .frame(minWidth: 38, minHeight: 38)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(title)
        .accessibilityIdentifier(id)
    }
}

struct AtlasWriteSheet: View {
    let kind: AtlasWriteSheetKind
    let snapshot: AtlasSnapshot
    var catalogue: [AtlasMobileSecurity] = []
    // Atomically queue or reject the typed intent; no direct persistence from views.
    let submit: (AtlasWriteIntent) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var date = Date()
    @State private var title = ""
    @State private var amount = ""
    @State private var accountKind = "current_account"
    @State private var includesAccount = true
    @State private var transaction = "buy"
    @State private var account = ""
    @State private var from = ""
    @State private var to = ""
    @State private var security = ""
    @State private var qty = ""
    @State private var price = ""
    @State private var fees = ""
    @State private var bankName = ""
    @State private var category = "Courses"
    @State private var nature = "Variable"
    @State private var isCredit = false
    @State private var note = ""
    @State private var sending = false
    @State private var failed = false

    private struct Option: Identifiable {
        let id: String
        let label: String
        init(_ id: String, _ label: String) { self.id = id; self.label = label }
    }

    private let accountKinds: [Option] = [
        .init("current_account", "Compte courant"), .init("pea", "PEA"),
        .init("pea_pme", "PEA-PME"), .init("cto", "Compte-titres"),
        .init("assurance_vie", "Assurance-vie"), .init("livret_a", "Livret A"),
        .init("ldds", "LDDS"), .init("pel", "PEL"), .init("savings_account", "Compte épargne"),
        .init("pee", "PEE"), .init("per", "PER"), .init("crypto_wallet", "Crypto"),
        .init("other", "Autre")
    ]
    private let transactionKinds: [Option] = [
        .init("buy", "Achat"), .init("sell", "Vente"), .init("deposit", "Dépôt"),
        .init("withdrawal", "Retrait"), .init("transfer", "Virement"),
        .init("dividend", "Dividende"), .init("fee", "Frais")
    ]
    private let categories = ["Logement", "Courses", "Snacks / cafés", "Restaurants", "Carburant", "Péages / parking", "Transports", "Auto / entretien", "Abonnements", "Santé", "Sport", "Shopping", "Maison", "Loisirs", "Beauté", "Dons", "Frais bancaires", "Épargne", "Salaire", "Aides", "Autres revenus", "Remboursements divers", "Virements internes", "À vérifier", "Étude", "Vacances"]
    private var allowedNatures: [String] {
        isCredit ? ["Revenu", "Remboursement", "Transfert", "Hors budget", "À vérifier"] :
            ["Variable", "Fixe", "Épargne", "Transfert", "Hors budget", "À vérifier"]
    }
    private var allCategories: [String] {
        (categories + Set(snapshot.movements.map(\.category)).subtracting(categories).sorted()).filter { !$0.isEmpty }
    }
    private var knownBanks: [String] {
        Set(snapshot.movements.compactMap(\.account).filter { !$0.isEmpty }).sorted()
    }
    private var knownSecurities: [Option] {
        var options: [String: String] = [:]
        for p in snapshot.positions {
            if let id = p.security, !id.isEmpty { options[id] = p.name + " · " + p.ticker }
        }
        for t in (snapshot.extras?.trades ?? []) {
            if let id = t.security, let name = t.name, options[id] == nil, !id.isEmpty {
                options[id] = t.ticker.map { name + " · " + $0 } ?? name
            }
        }
        for entry in catalogue where !entry.id.isEmpty && !entry.name.isEmpty {
            options[entry.id] = entry.name + (entry.ticker.isEmpty ? "" : " · " + entry.ticker)
        }
        return options.map { Option($0.key, $0.value) }.sorted { $0.label.localizedStandardCompare($1.label) == .orderedAscending }
    }
    private var accounts: [Option] { snapshot.accounts.map { Option($0.id, $0.name) } }
    private var draft: AtlasWriteIntent? {
        let day = AtlasDraftValidation.date(date)
        let optionalNote = AtlasDraftValidation.boundedText(note, limit: 500)
        if !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && optionalNote == nil { return nil }
        switch kind {
        case .account:
            guard let name = AtlasDraftValidation.boundedText(title, limit: 100),
                  !snapshot.accounts.contains(where: { $0.name.caseInsensitiveCompare(name) == .orderedSame }),
                  let cash = AtlasDraftValidation.value(amount.isEmpty ? "0" : amount, scale: 2) else { return nil }
            return .account(.init(name: name, account_type: accountKind, currency: "EUR", initial_cash: cash,
                                  opening_date: day, include_in_net_worth: includesAccount))
        case .transaction:
            let valid = Set(accounts.map(\.id))
            if transaction == "buy" || transaction == "sell" {
                guard valid.contains(account), knownSecurities.contains(where: { $0.id == security }),
                      let units = AtlasDraftValidation.value(qty, scale: 10), units > 0,
                      let unitPrice = AtlasDraftValidation.value(price, scale: 8), unitPrice > 0,
                      let charges = AtlasDraftValidation.value(fees.isEmpty ? "0" : fees, scale: 2) else { return nil }
                return .trade(.init(transaction_type: transaction, date: day, account_id: account,
                                    security_id: security, quantity: units, price: unitPrice, fees: charges, note: optionalNote))
            }
            guard let value = AtlasDraftValidation.value(amount, scale: 2), value > 0 else { return nil }
            if ["withdrawal", "transfer", "fee"].contains(transaction) && !valid.contains(from) { return nil }
            if ["deposit", "transfer", "dividend"].contains(transaction) && !valid.contains(to) { return nil }
            if transaction == "transfer" && from == to { return nil }
            return .cash(.init(transaction_type: transaction, date: day,
                               from_account_id: ["withdrawal", "transfer", "fee"].contains(transaction) ? from : nil,
                               to_account_id: ["deposit", "transfer", "dividend"].contains(transaction) ? to : nil,
                               security_id: (transaction == "dividend" || transaction == "fee") && knownSecurities.contains(where: { $0.id == security }) ? security : nil,
                               amount: value, note: optionalNote))
        case .budget:
            guard let merchant = AtlasDraftValidation.boundedText(title, limit: 180),
                  let bank = AtlasDraftValidation.boundedText(bankName, limit: 100),
                  let cents = AtlasDraftValidation.cents(amount), allowedNatures.contains(nature) else { return nil }
            return .budget(.init(account: bank, date: day, merchant: merchant, amountCents: isCredit ? cents : -cents,
                                 category: category, nature: nature, note: optionalNote))
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    switch kind {
                    case .account: accountFields
                    case .transaction: transactionFields
                    case .budget: budgetFields
                    }
                    DatePicker("Date", selection: $date, displayedComponents: .date)
                } footer: {
                    if kind == .transaction {
                        Text("Enregistrement dans Atlas uniquement. Aucun ordre n’est envoyé au courtier.")
                    }
                }
                Section {
                    DisclosureGroup("Options") {
                        if kind == .account { Toggle("Inclure dans le patrimoine", isOn: $includesAccount) }
                        else { TextField("Note facultative", text: $note, axis: .vertical).lineLimit(1...4) }
                    }
                }
                if failed { Text("La saisie n’a pas pu être mise en attente. Rien n’a été enregistré.").foregroundStyle(.red) }
            }
            .disabled(sending)
            .navigationTitle(kind.title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Annuler") { dismiss() }.disabled(sending)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Enregistrer") { save() }.disabled(draft == nil || sending)
                        .accessibilityIdentifier("atlasWriteSave")
                }
            }
            .onAppear {
                if kind == .budget && bankName.isEmpty { bankName = knownBanks.first ?? "" }
                if kind == .transaction && account.isEmpty {
                    account = snapshot.accounts.first { $0.kind == "pea" }?.id ?? snapshot.accounts.first?.id ?? ""
                }
            }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .interactiveDismissDisabled(sending)
    }

    private var accountFields: some View {
        Group {
            TextField("Nom du compte", text: $title).accessibilityIdentifier("atlasWriteName")
            optionPicker("Type de compte", selection: $accountKind, options: accountKinds)
            decimalField("Solde d’ouverture (€)", value: $amount)
        }
    }
    private var transactionFields: some View {
        Group {
            optionPicker("Type", selection: $transaction, options: transactionKinds)
            if transaction == "buy" || transaction == "sell" {
                optionPicker("Compte", selection: $account, options: accounts, blank: "Choisir")
                optionPicker("Titre", selection: $security, options: knownSecurities, blank: "Choisir")
                if knownSecurities.isEmpty { Text("Aucun titre connu. Ajoute d’abord le titre sur le PC.").font(.footnote).foregroundStyle(.secondary) }
                decimalField("Quantité", value: $qty)
                decimalField("Prix unitaire (€)", value: $price)
                decimalField("Frais (€)", value: $fees)
            } else {
                if ["withdrawal", "transfer", "fee"].contains(transaction) {
                    optionPicker("Compte source", selection: $from, options: accounts, blank: "Choisir")
                }
                if ["deposit", "transfer", "dividend"].contains(transaction) {
                    optionPicker("Compte de destination", selection: $to, options: accounts, blank: "Choisir")
                }
                if transaction == "dividend" || transaction == "fee" {
                    optionPicker("Titre associé", selection: $security, options: knownSecurities, blank: "Aucun")
                }
                if transaction == "transfer" && !from.isEmpty && from == to {
                    Text("Choisis deux comptes différents.").font(.footnote).foregroundStyle(.secondary)
                }
                decimalField("Montant (€)", value: $amount)
            }
        }
    }
    private var budgetFields: some View {
        Group {
            Picker("Sens", selection: $isCredit) {
                Text("Sortie").tag(false); Text("Entrée").tag(true)
            }.pickerStyle(.segmented)
                .onChange(of: isCredit) { _, credit in
                    nature = credit ? "Revenu" : "Variable"
                    category = credit ? "Autres revenus" : "Courses"
                }
            TextField("Libellé", text: $title).accessibilityIdentifier("atlasWriteName")
            HStack {
                TextField("Compte bancaire", text: $bankName)
                if !knownBanks.isEmpty {
                    Menu {
                        ForEach(knownBanks, id: \.self) { name in Button(name) { bankName = name } }
                    } label: { Image(systemName: "chevron.up.chevron.down") }
                    .accessibilityLabel("Comptes bancaires connus")
                }
            }
            decimalField("Montant (€)", value: $amount)
            optionPicker("Catégorie", selection: $category, options: allCategories.map { Option($0, $0) })
            optionPicker("Nature", selection: $nature, options: allowedNatures.map { Option($0, $0) })
        }
    }
    private func optionPicker(_ title: String, selection: Binding<String>, options: [Option], blank: String? = nil) -> some View {
        Picker(title, selection: selection) {
            if let blank { Text(blank).tag("") }
            ForEach(options) { Text($0.label).tag($0.id) }
        }.accessibilityIdentifier("atlasWritePicker-" + title)
    }
    private func decimalField(_ label: String, value: Binding<String>) -> some View {
        TextField(label, text: value).keyboardType(.decimalPad).accessibilityIdentifier("atlasWriteValue-" + label)
    }
    private func save() {
        guard !sending, let value = draft else { return }
        sending = true
        failed = false
        Task { @MainActor in
            defer { sending = false }
            do { try await submit(value); dismiss() }
            catch { failed = true }
        }
    }
}
