import SwiftUI
import UniformTypeIdentifiers
#if canImport(AtlasXLSXReader)
import AtlasXLSXReader
#endif

struct AtlasBudgetImportSheet: View {
    let names: [String]
    let submit: (AtlasWriteIntent) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var choosing = false
    @State private var reading = false
    @State private var queued = false
    @State private var account = ""
    @State private var filename = ""
    @State private var message = ""
    @State private var preview: AtlasBankCSV.Preview?
    private var allowed: [UTType] {
        var supported: [UTType] = [.commaSeparatedText,.plainText,.tabSeparatedText]
        #if canImport(AtlasXLSXReader)
        if let excel = UTType(filenameExtension:"xlsx") {supported.append(excel)}
        #endif
        return supported
    }

    var body: some View {
        NavigationStack {
            List {
                Section("Compte bancaire du relevé") {
                    if !names.isEmpty {
                        Menu("Utiliser un compte déjà importé") {
                            ForEach(names,id:\.self) { s in Button(s) { account=s } }
                        }.disabled(reading || queued)
                    }
                    TextField("Nom du compte dans Budget",text:$account).disabled(reading || queued)
                }
                Section {
                    Button("Choisir un fichier",systemImage:"doc.badge.plus"){choosing=true}
                        .disabled(reading || queued)
                    if !filename.isEmpty { Text(filename).font(.footnote).foregroundStyle(.secondary) }
                    if !message.isEmpty { Text(message).font(.footnote).foregroundStyle(.secondary) }
                } footer: { Text("Cet import n’applique aucun mouvement aux soldes de tes comptes.") }
                if let p=preview {
                    Section("Aperçu") {
                        LabeledContent("Lignes reconnues",value:String(p.rows.count))
                        if p.internalDuplicates>0{LabeledContent("Doublons dans le fichier",value:String(p.internalDuplicates))}
                        if !p.rules.isEmpty || !p.merchants.isEmpty{
                            LabeledContent("Règles et commerçants",value:String(p.rules.count+p.merchants.count))
                        }
                        ForEach(Array(p.rows.enumerated()),id:\.offset) { row in
                            LabeledContent(row.element.merchant,value:row.element.date)
                        }
                    }
                    if !p.warnings.isEmpty {
                        Section("Lignes exclues (\(p.warnings.count))") {
                            ForEach(Array(p.warnings.enumerated()),id:\.offset) { warning in Text(warning.element).font(.footnote) }
                        }
                    }
                    Section {
                        Button(p.warnings.isEmpty ? "Envoyer l’import au PC" : "Envoyer seulement les lignes valides") { stage(p) }
                            .disabled(reading || queued || account.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || p.rows.isEmpty)
                    } footer: { Text("Vérifie le compte avant l’envoi. Atlas rapproche les doublons en conservant les notes existantes.") }
                }
            }
            .navigationTitle("Importer un relevé")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement:.cancellationAction) {Button("Fermer"){dismiss()}} }
            .fileImporter(isPresented:$choosing,allowedContentTypes:allowed) { result in
                preview=nil; file(result)
            }
        }
    }
    private func file(_ result:Result<URL,Error>){
        filename="";message=""
        do {
            let url=try result.get()
            let scoped=url.startAccessingSecurityScopedResource()
            defer{if scoped{url.stopAccessingSecurityScopedResource()}}
            let reported=(try? url.resourceValues(forKeys:[.fileSizeKey]).fileSize) ?? 0
            guard reported<=16_000_000 else{throw AtlasLocalCSVError.size}
            let data=try Data(contentsOf:url)
            guard data.count<=16_000_000 else{throw AtlasLocalCSVError.size}
            filename=url.lastPathComponent
            #if canImport(AtlasXLSXReader)
            if url.pathExtension.lowercased()=="xlsx"{
                let workbook=try AtlasXLSXReader.read(data:data)
                preview=try AtlasBankCSV.parse(workbook.sheets.map{.init(name:$0.name,rows:$0.rows)},date1904:workbook.date1904)
                return
            }
            #endif
            preview=try AtlasBankCSV.parse([.init(name:url.lastPathComponent,rows:try AtlasLocalCSV.parse(data))])
        }catch{message=error.localizedDescription}
    }
    private func stage(_ p:AtlasBankCSV.Preview){
        struct Draft:Encodable {
            let name:String, account:String, rows:[AtlasBankCSV.Row]
            let rules:[AtlasBankCSV.Rule], merchants:[AtlasBankCSV.Merchant], categories:[String]
            let internalDuplicates:Int
        }
        let draft=Draft(name:filename,account:account.trimmingCharacters(in:.whitespacesAndNewlines),rows:p.rows,
            rules:p.rules,merchants:p.merchants,categories:p.categories,internalDuplicates:p.internalDuplicates)
        reading=true;message=""
        Task{
            defer{reading=false}
            do{
                let wire=try JSONEncoder().encode(draft)
                let value=try JSONDecoder().decode(AtlasBankImportBatch.self,from:wire)
                guard value.valid else{throw AtlasLocalCSVError.size}
                try await submit(.bankImport(value))
                queued=true;message="Import enregistré sur l’iPhone. Il n’est pas encore confirmé par le PC."
            }catch{message=error.localizedDescription}
        }
    }
}
