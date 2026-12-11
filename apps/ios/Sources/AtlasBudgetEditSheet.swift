import SwiftUI

struct AtlasBudgetEditSheet: View {
    let movement: AtlasMovement
    @State private var record: AtlasBudgetEditRecord
    let conflict: AtlasBudgetConflict?
    let categories: [String]
    let hidden: Bool
    let submit: (AtlasWriteIntent) async throws -> Void
    let keepPC: ((AtlasBudgetConflict) async throws -> Void)?
    @State private var confirmingKeepPC = false
    @Environment(\.dismiss) private var dismiss
    @State private var draft: AtlasBudgetEditRecord.Fields
    @State private var confirmingDelete = false
    @State private var busy = false
    @State private var error = ""

    init(movement: AtlasMovement, record: AtlasBudgetEditRecord, conflict: AtlasBudgetConflict?,
         categories: [String], hidden: Bool, submit: @escaping (AtlasWriteIntent) async throws -> Void,
         keepPC: ((AtlasBudgetConflict) async throws -> Void)? = nil) {
        self.movement = movement; self.conflict = conflict
        _record = State(initialValue: record)
        self.categories = categories; self.hidden = hidden; self.submit = submit; self.keepPC = keepPC
        _draft = State(initialValue: record.fields)
    }

    private var allowedDelete: AtlasBudgetEditRecord.DeleteExpected? {
        guard let d = record.confirmedDelete, d.date == movement.date, d.merchant == movement.merchant,
              d.amountCents == movement.amountCents, d.account == movement.account else { return nil }
        return d
    }
    private var patch: AtlasBudgetPatch? { record.fields.patch(id: movement.id, to: draft) }
    private let kinds = ["Fixe", "Variable", "Épargne", "Transfert", "Revenu", "Remboursement", "Hors budget", "À vérifier"]
    private var seenCats: [String] {
        let defaults = ["Logement", "Courses", "Restaurants", "Transports", "Santé", "Sport", "Shopping",
                        "Abonnements", "Loisirs", "Épargne", "Salaire", "Autres revenus", "Remboursements divers",
                        "Virements internes", "À vérifier"]
        return Set(categories + defaults + [draft.categoryOverride]).filter { !$0.isEmpty }.sorted()
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(movement.merchant).font(.headline)
                    Text(movement.date).font(.footnote).foregroundStyle(.secondary)
                }
                if let conflict { conflictSection(conflict) }
                Section("Classement") {
                    Picker("Catégorie", selection: $draft.categoryOverride) {
                        Text("Automatique").tag("")
                        ForEach(seenCats, id: \.self) { Text($0).tag($0) }
                    }
                    Picker("Nature", selection: $draft.natureOverride) {
                        Text("Automatique").tag("")
                        ForEach(Set(kinds + [draft.natureOverride]).filter { !$0.isEmpty }.sorted(), id: \.self) { Text($0).tag($0) }
                    }
                    TextField("Note", text: $draft.note, axis: .vertical)
                        .lineLimit(1...4).accessibilityIdentifier("atlasBudgetEditNote")
                }
                if allowedDelete != nil {
                    Section {
                        Button("Supprimer l’opération", role: .destructive) { confirmingDelete = true }
                            .accessibilityIdentifier("atlasBudgetDelete")
                    } footer: {
                        Text("La ligne reste visible jusqu’à confirmation du PC.")
                    }
                }
                if !error.isEmpty { Text(error).font(.footnote).foregroundStyle(.red) }
            }
            .disabled(busy)
            .navigationTitle("Opération du budget").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Fermer") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Enregistrer") { if let patch { send(.budgetPatch(patch)) } }
                        .disabled(patch == nil || busy).accessibilityIdentifier("atlasBudgetEditSave")
                }
            }
            .confirmationDialog("Supprimer cette opération ?", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("Confirmer la suppression", role: .destructive) {
                    if let expected = allowedDelete { send(.budgetDelete(.init(collection: "budget", id: movement.id, expected: expected))) }
                }
                Button("Annuler", role: .cancel) {}
            } message: { Text("Atlas vérifiera que la ligne n’a pas changé sur le PC avant de la supprimer.") }
            .confirmationDialog("Garder la version PC ?", isPresented: $confirmingKeepPC, titleVisibility: .visible) {
                Button("Classer le conflit") { classifyConflict() }
                Button("Annuler", role: .cancel) {}
            } message: { Text("Cette tentative sera retirée des conflits à traiter sur cet iPhone. Aucune opération ni copie iCloud ne sera effacée.") }
        }
        .presentationDragIndicator(.visible).interactiveDismissDisabled(busy)
    }

    private func conflictSection(_ conflict: AtlasBudgetConflict) -> some View {
        Section("Écart signalé par le PC") {
            if conflict.fields.isEmpty {
                Text("Le PC a refusé la dernière saisie. Les valeurs du reçu ne sont plus disponibles.").font(.footnote)
            } else {
                ForEach(conflict.fields.indices, id: \.self) { i in
                    let field = conflict.fields[i]
                    VStack(alignment: .leading, spacing: 4) {
                        Text(fieldTitle(field.field)).font(.subheadline.weight(.semibold))
                        Text("Sur PC : " + observed(field.current, field: field.field))
                        Text("Proposé : " + observed(field.proposed, field: field.field))
                    }.font(.footnote)
                }
                if canReuse(conflict) {
                    Button("Reprendre ma proposition") {
                        draft = record.fields
                        for field in conflict.fields {
                            guard case .some(.text(let s)) = field.proposed else { continue }
                            switch field.field {
                            case "note": draft.note = s
                            case "categoryOverride": draft.categoryOverride = s
                            case "natureOverride": draft.natureOverride = s
                            default: break
                            }
                        }
                    }
                }
            }
            if keepPC != nil {
                Button("Garder la version PC") { confirmingKeepPC = true }
                    .accessibilityIdentifier("atlasBudgetKeepPC")
            }
            Text("Vérifie les champs ci-dessous. Rien ne repart tant que tu ne valides pas une nouvelle modification.").font(.footnote).foregroundStyle(.secondary)
        }
    }

    private func fieldTitle(_ key: String) -> String {
        switch key {
        case "note": return "Note"
        case "categoryOverride": return "Catégorie"
        case "natureOverride": return "Nature"
        case "amountCents": return "Montant"
        case "date": return "Date"
        case "merchant": return "Libellé"
        case "account": return "Compte"
        default: return key
        }
    }

    private func observed(_ value: AtlasBudgetObserved?, field: String) -> String {
        if hidden && (field == "amountCents" || field == "note") { return "Masqué" }
        if field == "amountCents", case .some(.count(let cents)) = value {
            return AtlasFormat(hidden: hidden).money(Double(cents) / 100)
        }
        return value?.description ?? "Non fourni"
    }

    private func canReuse(_ conflict: AtlasBudgetConflict) -> Bool {
        !conflict.fields.isEmpty && conflict.fields.allSatisfy {
            guard ["note", "categoryOverride", "natureOverride"].contains($0.field), case .some(.text) = $0.proposed else { return false }
            return true
        }
    }

    private func classifyConflict() {
        guard !busy, let conflict, let keepPC else { return }
        busy = true; error = ""
        Task { @MainActor in
            defer { busy = false }
            do { try await keepPC(conflict); dismiss() }
            catch { self.error = "Conflit non classé. Ferme la fiche et rouvre-la sur la copie la plus récente." }
        }
    }

    private func send(_ intent: AtlasWriteIntent) {
        guard !busy else { return }
        busy = true; error = ""
        Task { @MainActor in
            defer { busy = false }
            do { try await submit(intent); dismiss() }
            catch { self.error = "Saisie non envoyée. Ferme la fiche et rouvre-la sur la copie la plus récente." }
        }
    }
}
