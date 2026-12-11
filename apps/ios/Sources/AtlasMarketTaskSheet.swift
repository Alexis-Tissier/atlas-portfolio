import SwiftUI

struct AtlasMarketTaskSheet: View {
    let tasks:[String:AtlasMarketTask]
    let submit:(AtlasWriteIntent) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var active=""
    @State private var confirmingHistory=false
    @State private var queued:[String:Int64]=[:]
    @State private var error=""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    editor("quotes", "Actualiser les cotations", icon:"arrow.clockwise") { stage("quotes") }
                    editor("history", "Compléter l’historique", icon:"chart.line.uptrend.xyaxis") { confirmingHistory=true }
                } header: { Text("Depuis Atlas Windows") } footer: {
                    Text("Laisse Atlas ouvert sur ton PC pour traiter les demandes. Elles ne passent aucun ordre et ne modifient pas tes transactions.")
                }
                if !error.isEmpty { Text(error).font(.footnote).foregroundStyle(.secondary) }
            }
            .navigationTitle("Cours et historique")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar{ToolbarItem(placement:.cancellationAction){Button("Fermer"){dismiss()}}}
            .alert("Compléter l’historique des cours ?",isPresented:$confirmingHistory) {
                Button("Annuler",role:.cancel){}
                Button("Compléter"){stage("history")}
            } message: {Text("Le PC ajoute les cours manquants sans écraser ses anciennes observations. Cela peut prendre plusieurs minutes.")}
        }
    }

    private func editor(_ kind:String,_ title:String,icon:String,action:@escaping ()->Void)->some View {
        VStack(alignment:.leading,spacing:8) {
            Button(title,systemImage:icon,action:action)
                .disabled(!active.isEmpty || tasks[kind]?.pending==true || stillQueued(kind))
            if let text=status(kind) {Text(text).font(.footnote).foregroundStyle(.secondary)}
        }
    }
    private func stillQueued(_ kind:String)->Bool {
        guard let at=queued[kind] else {return false}
        return (tasks[kind]?.updatedAt ?? 0)<at
    }
    private func status(_ kind:String)->String? {
        if active==kind {return "Enregistrement…"}
        if stillQueued(kind){return "Demande enregistrée sur l’iPhone, en attente du PC."}
        guard let t=tasks[kind],t.valid else{return nil}
        switch t.state{
        case "waiting":return "Le PC a reçu la demande."
        case "running":return "Le PC traite les cours."
        case "done":
            let count=t.updated ?? 0
            let errors=t.warnings ?? 0
            return errors==0 ? "\(count) cours ajoutés ou mis à jour." : "\(count) cours ajoutés ou mis à jour, \(errors) éléments indisponibles."
        case "failed":return "Le PC n’a pas pu terminer. Les cours déjà présents restent disponibles."
        default:return nil
        }
    }
    private func stage(_ kind:String) {
        active=kind;error=""
        Task{
            defer{active=""}
            do{
                try await submit(.requestMarketUpdate(["kind":.text(kind)]))
                queued[kind]=Int64(Date().timeIntervalSince1970)
            }catch{self.error=error.localizedDescription}
        }
    }
}
