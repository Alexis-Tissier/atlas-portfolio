import SwiftUI
import UniformTypeIdentifiers

@main struct AtlasMobileApp: App {
    var body: some Scene { WindowGroup { AtlasRoot().tint(AtlasTheme.brand) } }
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
    @State private var selected: AtlasTab = .home
    @State private var resetting = false
    @State private var showSync = false
    @Environment(\.scenePhase) private var phase

    var body: some View {
        TabView(selection: $selected) {
            NavigationStack {
                AtlasHome(snapshot: snapshot, demo: demo, hidden: hidden, onSync: { showSync = true })
                    .toolbar {
                        ToolbarItem(placement: .principal) {
                            HStack(spacing: 8) {
                                Image(systemName: "square.stack.3d.up.fill")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(.white)
                                    .frame(width: 28, height: 28)
                                    .background(AtlasTheme.brand.gradient, in: RoundedRectangle(cornerRadius: 9))
                                    .accessibilityHidden(true)
                                Text("Atlas").font(.system(.title3, design: .rounded, weight: .bold))
                            }.accessibilityLabel("Atlas")
                        }
                        ToolbarItem(placement: .topBarTrailing) {
                            Button { hidden.toggle() } label: { Image(systemName: hidden ? "eye.slash" : "eye") }
                                .accessibilityLabel(hidden ? "Afficher les montants" : "Masquer les montants")
                                .accessibilityIdentifier("atlasPrivacy")
                        }
                        ToolbarItem(placement: .topBarTrailing) {
                            Button { showSync = true } label: { Image(systemName: "arrow.triangle.2.circlepath") }
                                .accessibilityLabel("Synchroniser").accessibilityIdentifier("atlasSync")
                        }
                    }
            }
            .tabItem { Label(AtlasTab.home.name, systemImage: AtlasTab.home.icon) }.tag(AtlasTab.home)
            NavigationStack { AtlasPositions(snapshot: snapshot, demo: demo, hidden: hidden) }
                .tabItem { Label(AtlasTab.positions.name, systemImage: AtlasTab.positions.icon) }.tag(AtlasTab.positions)
            NavigationStack { AtlasTrades(snapshot: snapshot, hidden: hidden) }
                .tabItem { Label(AtlasTab.transactions.name, systemImage: AtlasTab.transactions.icon) }.tag(AtlasTab.transactions)
            NavigationStack { AtlasPerformance(snapshot: snapshot, hidden: hidden) }
                .tabItem { Label(AtlasTab.performance.name, systemImage: AtlasTab.performance.icon) }.tag(AtlasTab.performance)
            NavigationStack { AtlasBudget(snapshot: snapshot, hidden: hidden) }
                .tabItem { Label(AtlasTab.budget.name, systemImage: AtlasTab.budget.icon) }.tag(AtlasTab.budget)
        }
        .background { AtlasBackground() }
        .sheet(isPresented: $showSync) {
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
        }.atlasList().navigationTitle("Synchroniser").navigationBarTitleDisplayMode(.inline)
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
            snapshot = next; demo = false; hasLocal = true; pending = nil; password = ""; error = ""; showSync = false; selected = .home
        } catch { self.error = error.localizedDescription; password = "" }
    }
}
