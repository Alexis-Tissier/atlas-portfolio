import SwiftUI
import UniformTypeIdentifiers

@main struct AtlasMobileApp: App {
    var body: some Scene { WindowGroup { AtlasRoot().tint(Color(red: 0.13, green: 0.33, blue: 0.73)) } }
}

struct AtlasRoot: View {
    @State private var snapshot = AtlasSnapshot.demo
    @State private var demo = true
    @State private var hidden = false
    @State private var importing = false
    @State private var pending: Data?
    @State private var password = ""
    @State private var error = ""
    @State private var hasLocal = false
    @State private var isLocalUnlock = false
    @State private var selected = 0
    @State private var resetting = false
    @State private var showSync = false
    @Environment(\.scenePhase) private var phase

    var body: some View {
        TabView(selection: $selected) {
            NavigationStack {
                AtlasHome(snapshot: snapshot, demo: demo, hidden: hidden)
                    .toolbar {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button { hidden.toggle() } label: { Image(systemName: hidden ? "eye.slash" : "eye") }
                                .accessibilityLabel(hidden ? "Afficher les montants" : "Masquer les montants")
                        }
                        ToolbarItem(placement: .topBarTrailing) {
                            Button { showSync = true } label: { Image(systemName: "arrow.triangle.2.circlepath") }
                                .accessibilityLabel("Synchroniser").accessibilityIdentifier("atlasSync")
                        }
                    }
            }.tabItem { Label("Accueil", systemImage: "house") }.tag(0)
            NavigationStack { AtlasPositions(snapshot: snapshot, demo: demo, hidden: hidden) }
                .tabItem { Label("Positions", systemImage: "chart.pie") }.tag(1)
            NavigationStack { AtlasTrades(snapshot: snapshot, hidden: hidden) }
                .tabItem { Label("Transactions", systemImage: "list.bullet.rectangle") }.tag(2)
            NavigationStack { AtlasPerformance(snapshot: snapshot, hidden: hidden) }
                .tabItem { Label("Performance", systemImage: "chart.xyaxis.line") }.tag(3)
            NavigationStack { AtlasBudget(snapshot: snapshot, hidden: hidden) }
                .tabItem { Label("Budget", systemImage: "wallet.bifold") }.tag(4)
        }.sheet(isPresented: $showSync) {
            NavigationStack { syncForm.toolbar { ToolbarItem(placement: .cancellationAction) { Button("Fermer") { showSync = false } } } }
        }
        .onAppear { hasLocal = ((try? LocalVault().read()) ?? nil) != nil }
        .onChange(of: phase) { _, next in if next == .background { lock() } }
    }

    private var syncForm: some View {
        Form {
            Section("Copie locale") {
                LabeledContent("Mode", value: demo ? "Démonstration" : "Copie locale")
                if !demo { LabeledContent("Export", value: String(snapshot.created.prefix(10))) }
                if !demo && snapshot.extras == nil { Text("Ancien export : refais une copie pour récupérer le journal, les biens et les performances détaillées.").font(.footnote) }
                Button("Importer depuis Fichiers / iCloud Drive") { importing = true }.accessibilityIdentifier("atlasFileImport")
                if hasLocal {
                    Button("Déverrouiller la dernière copie") {
                        do { pending = try LocalVault().read(); isLocalUnlock = true; error = "" }
                        catch { self.error = error.localizedDescription }
                    }
                }
                if pending != nil {
                    SecureField("Phrase secrète", text: $password).textContentType(.password)
                    Button("Déchiffrer et ouvrir") { unlock() }.disabled(password.isEmpty)
                    Button("Annuler", role: .cancel) { pending = nil; password = ""; error = "" }
                }
                if !error.isEmpty { Text(error).font(.footnote).foregroundStyle(.red) }
            }
            Section {
                Toggle("Masquer les montants", isOn: $hidden)
                Button("Verrouiller les données") { lock() }
                if hasLocal { Button("Effacer la copie iPhone", role: .destructive) { resetting = true } }
            } header: { Text("Confidentialité") } footer: { Text("Import manuel et chiffré. L’iPhone ne modifie pas la base Windows.") }
        }.navigationTitle("Synchroniser")
        .fileImporter(isPresented: $importing, allowedContentTypes: [.data], allowsMultipleSelection: false) { result in
            do {
                guard let url = try result.get().first else { return }
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                guard size <= AtlasCrypto.maximum else { throw AtlasError.invalid }
                let bytes = try Data(contentsOf: url)
                guard bytes.count <= AtlasCrypto.maximum else { throw AtlasError.invalid }
                pending = bytes; isLocalUnlock = false; password = ""; error = ""
            } catch { self.error = error.localizedDescription }
        }.alert("Effacer la copie iPhone ?", isPresented: $resetting) {
            Button("Effacer", role: .destructive) {
                do { try LocalVault().clear(); lock(); hasLocal = false }
                catch { self.error = error.localizedDescription }
            }
            Button("Annuler", role: .cancel) {}
        } message: { Text("Cette action ne touche ni Atlas Windows ni les fichiers iCloud Drive.") }
    }
    private func lock() { snapshot = .demo; demo = true; password = ""; pending = nil; error = ""; isLocalUnlock = false }
    private func unlock() {
        guard let data = pending else { return }
        do {
            let next = try AtlasCrypto.decode(data, password: password)
            let vault = try LocalVault()
            if !isLocalUnlock {
                if let old = try vault.read() {
                    let previous = try AtlasCrypto.decode(old, password: password)
                    guard next.created >= previous.created else { throw AtlasError.older }
                }
                try vault.write(data)
            }
            snapshot = next; demo = false; hasLocal = true; pending = nil; password = ""; error = ""; showSync = false; selected = 0
        } catch { self.error = error.localizedDescription; password = "" }
    }
}
