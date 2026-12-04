import SwiftUI
import Charts
import UniformTypeIdentifiers

private let ink = Color(red:0.11,green:0.18,blue:0.28)
private let accent = Color(red:0.14,green:0.35,blue:0.73)
private func euro(_ v:Double) -> String { v.formatted(.currency(code:"EUR").locale(Locale(identifier:"fr_FR"))) }

@main struct AtlasMobileApp: App {
    var body: some Scene { WindowGroup { AtlasRoot().tint(accent) } }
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
    @Environment(\.scenePhase) private var phase
    func amount(_ value:Double) -> String { hidden ? "•••• €" : euro(value) }
    var body: some View {
        TabView(selection:$selected) {
            NavigationStack {
                ScrollView {
                    VStack(alignment:.leading,spacing:22) {
                        VStack(alignment:.leading,spacing:7) {
                            Text("ATLAS / PATRIMOINE").font(.caption.weight(.semibold)).tracking(2).foregroundStyle(.secondary)
                            Text(amount(snapshot.total)).font(.system(size:39,weight:.medium,design:.default)).monospacedDigit().minimumScaleFactor(0.55).lineLimit(1)
                            Text(demo ? "Données fictives" : "Copie locale · EUR").font(.footnote).foregroundStyle(.secondary)
                        }
                        if !hidden && !snapshot.history.isEmpty {
                            Chart(snapshot.history.sorted { $0.date < $1.date }) { p in
                                LineMark(x:.value("Date",p.date),y:.value("Patrimoine",p.value)).foregroundStyle(accent)
                            }.chartXAxis(.hidden).chartYAxis(.hidden).chartYScale(domain:.automatic(includesZero:false)).frame(height:130).accessibilityLabel("Historique des valorisations enregistrées")
                        }
                        Text("Mes comptes").font(.title3.weight(.semibold))
                        ForEach(snapshot.accounts) { a in
                            let value = a.cash + snapshot.positions.filter { $0.account == a.id }.reduce(0) { $0 + $1.value }
                            HStack {
                                VStack(alignment:.leading,spacing:4) {
                                    Text(a.name).font(.subheadline.weight(.medium))
                                    if !a.included { Text("Hors patrimoine").font(.caption).foregroundStyle(.secondary) }
                                }
                                Spacer()
                                Text(amount(value)).monospacedDigit().font(.subheadline.weight(.semibold))
                            }.padding(.vertical,9)
                            Divider()
                        }
                        Text("Valorisations enregistrées par Atlas Windows. Aucun cours récupéré en ligne.").font(.caption).foregroundStyle(.secondary)
                    }.padding(22)
                }.navigationTitle("Atlas.").toolbar { ToolbarItem(placement:.topBarTrailing) { Button { hidden.toggle() } label: { Image(systemName:hidden ? "eye.slash":"eye") }.accessibilityLabel("Masquer ou afficher les montants") } }
            }.tabItem { Label("Accueil",systemImage:"house") }.tag(0)
            NavigationStack {
                List(snapshot.positions) { p in
                    HStack { VStack(alignment:.leading,spacing:4) { Text(p.name).font(.subheadline.weight(.semibold));Text(p.ticker).font(.caption).foregroundStyle(.secondary) };Spacer();Text(amount(p.value)).monospacedDigit() }
                }.navigationTitle("Positions")
            }.tabItem { Label("Positions",systemImage:"chart.pie") }.tag(1)
            NavigationStack {
                List {
                    Section("Dernières opérations · lecture seule") {
                        ForEach(snapshot.movements.sorted { $0.date > $1.date }.prefix(300)) { m in
                            HStack {
                                VStack(alignment:.leading,spacing:4) {
                                    Text(m.merchant).font(.subheadline.weight(.medium))
                                    Text(m.date+" · "+m.category).font(.caption).foregroundStyle(.secondary)
                                };Spacer()
                                Text(amount(Double(m.amountCents)/100)).font(.subheadline.weight(.semibold)).monospacedDigit()
                            }
                        }
                    }
                }.navigationTitle("Budget")
            }.tabItem { Label("Budget",systemImage:"wallet.bifold") }.tag(2)
            NavigationStack {
                Form {
                    Section("Synchronisation") {
                        LabeledContent("Mode",value:demo ? "Démonstration" : "Copie locale")
                        Text(snapshot.created).font(.footnote)
                        Button("Importer depuis Fichiers / iCloud Drive") { importing = true }
                        if hasLocal { Button("Déverrouiller la dernière copie") {
                            do { pending = try LocalVault().read(); isLocalUnlock = true; error = "" }
                            catch { self.error = error.localizedDescription }
                        } }
                        if pending != nil {
                            SecureField("Phrase secrète",text:$password).textContentType(.password)
                            Button("Déchiffrer et ouvrir") { unlock() }.disabled(password.isEmpty)
                            Button("Annuler",role:.cancel) { pending=nil;password="";error="" }
                        }
                        if !error.isEmpty { Text(error).font(.footnote).foregroundStyle(.red) }
                    }
                    Section("Confidentialité") {
                        Toggle("Masquer les montants",isOn:$hidden)
                        Button("Verrouiller les données") { lock() }
                        if hasLocal { Button("Effacer la copie iPhone",role:.destructive) { resetting=true } }
                        Text("Aucun serveur, compte Atlas ou envoi réseau. Les copies importées sont chiffrées au repos. Cette version ne modifie jamais le PC et ne conserve pas la phrase secrète.").font(.footnote).foregroundStyle(.secondary)
                    }
                    Section("Version") { Text("Atlas iOS · Prototype 0.0.1");Text("Import manuel, lecture seule. Pas de synchronisation automatique dans cet essai.").font(.footnote).foregroundStyle(.secondary) }
                }.navigationTitle("Synchroniser")
            }.tabItem { Label("Synchro",systemImage:"arrow.triangle.2.circlepath") }.tag(3)
        }.fileImporter(isPresented:$importing,allowedContentTypes:[.data],allowsMultipleSelection:false) { result in
            do {
                guard let url = try result.get().first else { return }
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                let attributes = try url.resourceValues(forKeys:[.fileSizeKey])
                guard (attributes.fileSize ?? 0) <= AtlasCrypto.maximum else { throw AtlasError.invalid }
                let bytes = try Data(contentsOf:url)
                guard bytes.count <= AtlasCrypto.maximum else { throw AtlasError.invalid }
                pending=bytes;isLocalUnlock=false;password="";error="";selected=3
            } catch { self.error=error.localizedDescription }
        }.alert("Effacer la copie iPhone ?",isPresented:$resetting) {
            Button("Effacer",role:.destructive) {
                do { try LocalVault().clear();lock();hasLocal=false;error="" }
                catch { self.error=error.localizedDescription }
            }
            Button("Annuler",role:.cancel) {}
        } message: { Text("Cette action ne touche ni Atlas Windows ni les fichiers iCloud. Elle permet notamment de passer de la démonstration à tes données personnelles.") }
        .onAppear { hasLocal = ((try? LocalVault().read()) ?? nil) != nil }
         .onChange(of:phase) { _, next in if next == .background { lock() } }
    }
    private func lock() { snapshot = .demo;demo=true;password="";pending=nil;isLocalUnlock=false }
    private func unlock() {
        guard let data=pending else { return }
        do {
            let next=try AtlasCrypto.decode(data,password:password)
            let vault=try LocalVault()
            if !isLocalUnlock {
                if let old=try vault.read() {
                    // A change of password needs a fresh install or explicit future reset workflow.
                    let previous=try AtlasCrypto.decode(old,password:password)
                    guard next.created >= previous.created else { throw AtlasError.older }
                }
                try vault.write(data)
            }
            snapshot=next;demo=false;hasLocal=true;pending=nil;password="";error="";selected=0
        } catch { self.error=error.localizedDescription;password="" }
    }
}
