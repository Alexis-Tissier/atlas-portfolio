import SwiftUI

struct AtlasBudgetLinkSheet: View {
    let view: AtlasBudgetLinkView
    let accounts: [AtlasAccount]
    let names: [String]
    let submit: (AtlasWriteIntent) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var source=""
    @State private var currentId=""
    @State private var savingsId=""
    @State private var cutoff=Date()
    @State private var confirmApply=false
    @State private var confirmConfigure=false
    @State private var busy=false
    @State private var queued=false
    @State private var message=""

    var body: some View {
        NavigationStack {
            Form {
                if let p=view.preview {
                    Section {
                        if let reason=p.blocked { Text(reason).foregroundStyle(.secondary) }
                        else {
                            LabeledContent("Opérations à rapprocher",value:String(p.count))
                            LabeledContent("Compte courant",value:amount(p.currentDelta))
                            LabeledContent("Livret A",value:amount(p.savingsDelta))
                            if let a=p.anchor,p.count>0 && AtlasBudgetLinkView.validAnchor(a) {
                                Button("Confirmer le rapprochement") {confirmApply=true}.disabled(busy || queued)
                            }
                        }
                    } header: { Text("Aperçu du PC") } footer: {
                        Text("Atlas n’applique rien si les opérations ou les soldes ont changé depuis cet aperçu.")
                    }
                }
                Section {
                    if !names.isEmpty{
                        Menu("Choisir un nom de relevé existant"){
                            ForEach(names,id:\.self) { s in Button(s){source=s} }
                        }
                    }
                    TextField("Nom du compte dans Budget",text:$source)
                    Picker("Compte courant",selection:$currentId) {
                        Text("Choisir").tag("")
                        ForEach(accounts.filter{$0.kind=="current_account"}) { a in Text(a.name).tag(a.id) }
                    }
                    Picker("Livret A",selection:$savingsId) {
                        Text("Choisir").tag("")
                        ForEach(accounts.filter{$0.kind=="livret_a"}) { a in Text(a.name).tag(a.id) }
                    }
                    DatePicker("Date de référence",selection:$cutoff,in:...Date(),displayedComponents:.date)
                    Button("Enregistrer la liaison"){confirmConfigure=true}
                        .disabled(busy || queued || source.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty ||
                                  currentId.isEmpty || savingsId.isEmpty || currentId==savingsId)
                } header: { Text("Liaison des comptes") } footer: {
                    Text("La date de référence doit couvrir les mouvements déjà inclus dans tes soldes.")
                }
                if !message.isEmpty{Text(message).font(.footnote).foregroundStyle(.secondary)}
            }
            .navigationTitle("Lier les comptes")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar{ToolbarItem(placement:.cancellationAction){Button("Fermer"){dismiss()}}}
            .alert("Appliquer les mouvements affichés ?",isPresented:$confirmApply){
                Button("Annuler",role:.cancel){}
                Button("Appliquer"){
                    if let anchor=view.preview?.anchor {
                        send(.applyBudgetLink(["anchor":.text(anchor)]))
                    }
                }
            }
            .alert("Valider cette date de référence ?",isPresented:$confirmConfigure){
                Button("Annuler",role:.cancel){}
                Button("Valider"){
                    send(.configureBudgetLink(["expected":view.settings?.anchor.mapRecord ?? .null,
                         "source":.text(source.trimmingCharacters(in:.whitespacesAndNewlines)),
                         "currentId":.text(currentId),"savingsId":.text(savingsId),
                         "cutoff":.text(AtlasDraftValidation.date(cutoff))]))
                }
            } message: {Text("Les mouvements antérieurs ou égaux à cette date ne modifieront pas tes soldes.")}
        }
        .onAppear{
            guard let s=view.settings else {return}
            source=s.source;currentId=s.currentId;savingsId=s.savingsId
            let f=DateFormatter()
            f.dateFormat="yyyy-MM-dd"
            cutoff=f.date(from:s.cutoff) ?? .now
        }
    }

    private func amount(_ cents:Int64)->String{
        (Double(cents)/100).formatted(.currency(code:"EUR").locale(Locale(identifier:"fr_FR")))
    }
    private func send(_ intent:AtlasWriteIntent){
        busy=true
        Task{
            defer{busy=false}
            do{
                try await submit(intent)
                queued=true
                message="Demande enregistrée sur l’iPhone. Le PC n’a pas encore confirmé."
            }catch{message=error.localizedDescription}
        }
    }
}

private extension String {
    var mapRecord: AtlasRecordValue { .text(self) }
}
