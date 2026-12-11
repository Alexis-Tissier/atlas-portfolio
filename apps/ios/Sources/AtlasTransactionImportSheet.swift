import SwiftUI
import UniformTypeIdentifiers

struct AtlasCSVFile: FileDocument {
    static var readableContentTypes: [UTType] { [.commaSeparatedText] }
    let bytes: Data
    init(_ bytes: Data) { self.bytes = bytes }
    init(configuration: ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents else { throw AtlasLocalCSVError.file }
        bytes = data
    }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: bytes) }
}

struct AtlasTransactionImportSheet: View {
    let accounts: [AtlasAccount]
    let securities: [AtlasMobileSecurity]
    let submit: (AtlasWriteIntent) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var choosing = false
    @State private var busy = false
    @State private var sent = false
    @State private var rows: [AtlasLocalCSV.Item] = []
    @State private var message = ""
    var body: some View {
        NavigationStack {
            List {
                Section {
                    Button("Choisir un fichier CSV", systemImage: "doc.badge.plus") { choosing = true }
                        .disabled(busy || sent)
                    if !message.isEmpty { Text(message).font(.footnote).foregroundStyle(.secondary) }
                } footer: {
                    Text("Atlas n’envoie rien avant confirmation. Le PC applique le lot en une seule fois ou le refuse, sans appliquer une partie.")
                }
                if !rows.isEmpty {
                    Section {
                        ForEach(rows, id: \.line) { r in
                            VStack(alignment:.leading,spacing:4) {
                                Text("\(r.date) • \(kindLabel(r.kind))")
                                Text(rowLabel(r)).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    } header: { Text("\(rows.count) lignes reconnues") }
                    Section {
                        Button(busy ? "Enregistrement…" : "Envoyer le lot au PC", action: stage)
                            .disabled(busy || sent)
                    } footer: {
                        Text("Le PC ignore les opérations déjà présentes. Rouvre la synchronisation pour voir si le lot a été accepté.")
                    }
                }
            }
            .navigationTitle("Importer les transactions")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement:.cancellationAction) { Button("Fermer") { dismiss() } } }
            .fileImporter(isPresented:$choosing,allowedContentTypes:[.commaSeparatedText,.tabSeparatedText,.plainText]) { result in
                rows = []; message = ""
                do {
                    let url = try result.get()
                    let scoped = url.startAccessingSecurityScopedResource()
                    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                    let reported = (try? url.resourceValues(forKeys:[.fileSizeKey]).fileSize) ?? 0
                    guard reported <= 2_000_000 else { throw AtlasLocalCSVError.size }
                    rows = try AtlasLocalCSV.transactions(
                        Data(contentsOf:url),accounts:accounts.map{($0.id,$0.name)},securities:securities.map{($0.id,$0.ticker)})
                } catch { message = error.localizedDescription }
            }
        }
    }
    private func kindLabel(_ kind: String) -> String {
        ["buy":"Achat","sell":"Vente","deposit":"Dépôt","withdrawal":"Retrait","transfer":"Virement","dividend":"Dividende","fee":"Frais"][kind] ?? kind
    }
    private func rowLabel(_ row: AtlasLocalCSV.Item) -> String {
        let tags = [row.from,row.to,row.account].compactMap { $0 }
        let sourceOrDestination = tags.first.flatMap { id in accounts.first { $0.id == id }?.name }
        let ticker = row.security.flatMap { id in securities.first { $0.id == id }?.ticker }
        return [sourceOrDestination,ticker].compactMap{$0}.joined(separator:" · ")
    }
    private func stage() {
        busy = true; message = ""
        Task {
            defer { busy = false }
            do {
                let payload = try JSONSerialization.data(withJSONObject:["rows":rows.map(\.payload)])
                let batch = try JSONDecoder().decode(AtlasTransactionBatch.self,from:payload)
                guard batch.valid else { throw AtlasLocalCSVError.size }
                try await submit(.transactionImport(batch))
                sent = true
                message = "Lot enregistré sur l’iPhone. Il n’est pas encore confirmé par le PC."
            } catch { message = error.localizedDescription }
        }
    }
}
