import CryptoKit
import SwiftUI
import UniformTypeIdentifiers

@main struct AtlasMobileApp: App {
    var body: some Scene {
        WindowGroup { AtlasRoot().tint(AtlasTheme.brand) }
    }
}

struct AtlasRoot: View {
    // Provided by the durable encrypted write queue in the upcoming sync phase.
    // Missing in normal builds until the integration is verified.
    var onWrite: ((AtlasWriteIntent) async throws -> Void)? = nil
    @State private var activeWrite: AtlasWriteSheetKind?
    @StateObject private var localQuotes = AtlasLocalQuotes()
    @State private var localJournalDataset: String?
    @State private var localJournal = AtlasPendingQueue.TransactionPage()
    @State private var localJournalGeneration = UUID()

    #if DEBUG && targetEnvironment(simulator)
    private var localJournalTest: Bool { ProcessInfo.processInfo.arguments.contains("--atlas-local-journal-test") }
    private func localJournalTestQueue() -> AtlasPendingQueue {
        AtlasPendingQueue(root: FileManager.default.temporaryDirectory.appendingPathComponent("SyntheticAtlasLocalJournal"))
    }
    #endif

    private var localJournalCapability: AtlasMobileWriteCapability? {
        #if DEBUG && targetEnvironment(simulator)
        if localJournalTest { return vaultReady ? AtlasSyntheticPair.capability : nil }
        #endif
        guard !demo && vaultReady && !sessionPhrase.isEmpty,
              let cap = snapshot.extras?.mobileSync, cap.valid else { return nil }
        return cap
    }
    private var visibleLocalJournal: AtlasPendingQueue.TransactionPage {
        guard let cap = localJournalCapability, cap.datasetId == localJournalDataset else { return .init() }
        var result = localJournal
        let canonicalIDs = Set((snapshot.extras?.trades ?? []).map(\.id))
        let live = Dictionary(grouping: cap.receipts, by: \.operationId)
        result.rows = result.rows.compactMap { row -> AtlasLocalTransaction? in
            guard !canonicalIDs.contains("mobile-" + row.id) else { return nil }
            guard let receipt = live[row.id]?.filter({ row.deviceId == nil || $0.deviceId == row.deviceId }).max(by: { $0.revision < $1.revision }) else { return row }
            if receipt.receipt.state == .applied { return nil }
            var value = row
            value.status = receipt.receipt.state == .rejected ? .rejected : .conflict
            return value
        }
        return result
    }

    @MainActor private func showQueuedTransaction(_ item: AtlasPendingQueue.Pending, intent: AtlasWriteIntent, dataset: String, phrase: String) {
        if localJournalCapability?.datasetId == dataset, sessionPhrase == phrase, let row = AtlasLocalTransaction(id: item.operationId, deviceId: item.deviceId, mutation: intent) {
            localJournalGeneration = UUID()
            if localJournalDataset != dataset { localJournalDataset = dataset; localJournal = .init() }
            localJournal.rows.insert(row, at: 0)
            if localJournal.rows.count > 24 {
                localJournal.rows = Array(localJournal.rows.prefix(24))
                localJournal.limited = true
            }
        }

    }

    @MainActor private func loadLocalJournal() async {
        let generation = UUID()
        localJournalGeneration = generation
        guard let capability = localJournalCapability else {
            localJournalDataset = nil; localJournal = .init(); return
        }
        if localJournalDataset != capability.datasetId {
            localJournalDataset = capability.datasetId; localJournal = .init()
        }
        let phrase = sessionPhrase
        let queue: AtlasPendingQueue?
        #if DEBUG && targetEnvironment(simulator)
        queue = localJournalTest ? localJournalTestQueue() : try? AtlasPendingQueue.appLocal()
        #else
        queue = try? AtlasPendingQueue.appLocal()
        #endif
        guard let queue,
              let page = try? await queue.recentTransactions(authenticated: capability, phrase: phrase),
              !Task.isCancelled, generation == localJournalGeneration,
              localJournalCapability?.datasetId == capability.datasetId, sessionPhrase == phrase else { return }
        localJournal = page
    }

    private enum RecordTarget: Identifiable {
        case account(AtlasAccount), trade(AtlasTrade), newAsset, asset(AtlasAsset), budgetSettings, newSecurity, transactionImport, bankImport, budgetLink, marketTasks
        var id: String {
            switch self {
            case .account(let a): return "account:" + a.id
            case .trade(let t): return "trade:" + t.id
            case .newAsset: return "new-asset"
            case .budgetSettings: return "budget-settings"
            case .newSecurity: return "new-security"
            case .transactionImport: return "transaction-import"
            case .bankImport: return "bank-import"
            case .budgetLink: return "budget-link"
            case .marketTasks: return "market-tasks"
            case .asset(let a): return "asset:" + a.id
            }
        }
    }
    @State private var activeRecord: RecordTarget?
    @State private var exportingTrades = false
    @State private var tradeExportDocument: AtlasCSVFile?

    private var pairedCapability: AtlasMobileWriteCapability? {
        #if DEBUG && targetEnvironment(simulator)
        if localJournalTest || ProcessInfo.processInfo.arguments.contains("--atlas-paired-forms-test") {
            return AtlasSyntheticPair.capability
        }
        #endif
        #if ATLAS_DRAFT_SYNC_UPLOADS
        if let pair = writePair, pair.2 == writeBinding { return pair.1 }
        #endif
        return nil
    }
    private var editableAssets: [String: AtlasAssetEditRecord] {
        guard let c = pairedCapability, c.canEditAssets else { return [:] }
        return c.assetEditRecords.filter { $0.value.valid }
    }
    private var editableAccounts: [String: AtlasAccountEditRecord] {
        guard let c = pairedCapability, c.canEditAccounts else { return [:] }
        return c.accountEditRecords.filter { $0.value.valid }
    }
    private var editableTransactions: [String: AtlasTransactionEditRecord] {
        guard let c = pairedCapability, c.canEditTransactions else { return [:] }
        return c.transactionEditRecords.filter { $0.value.valid }
    }
    private var securityChoices: [AtlasMobileSecurity] {
        var items: [String:AtlasMobileSecurity] = [:]
        for position in snapshot.positions {
            if let id = position.security, !id.isEmpty {
                items[id] = .init(id: id, name: position.name, ticker: position.ticker)
            }
        }
        for trade in snapshot.extras?.trades ?? [] {
            if let id = trade.security, let name = trade.name, items[id] == nil, !id.isEmpty {
                items[id] = .init(id: id, name: name, ticker: trade.ticker ?? "")
            }
        }
        for entry in pairedCapability?.securityCatalogue ?? [] where !entry.id.isEmpty && !entry.name.isEmpty {
            items[entry.id] = entry
        }
        return items.values.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }
    #if ATLAS_DRAFT_SYNC_UPLOADS
    @AppStorage("atlas.mobile.write.binding") private var writeBinding = ""
    @State private var writePendingCount = 0
    @State private var writeConflicts = 0
    @State private var budgetConflicts = [String: AtlasBudgetConflict]()
    @State private var writeRejections = AtlasRejectionSummary(codes: [])
    @State private var writeFlushing = false
    @State private var writePublishCursor: String?
    @State private var writeLastBinding = ""
    private var writePair: (AtlasSyncSource, AtlasMobileWriteCapability, String)? {
        guard !demo && vaultReady && sessionPhrase.unicodeScalars.count >= 16,
              let source = followSource, source.folder,
              let capability = snapshot.extras?.mobileSync, capability.valid else { return nil }
        return (source, capability, source.writeBinding(for: capability.datasetId))
    }
    #endif
    private var writeHandler: ((AtlasWriteIntent) async throws -> Void)? {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--atlas-write-form-test") {
            return { _ in }
        }
        #if targetEnvironment(simulator)
        if localJournalTest {
            return { intent in
                guard let dataset = AtlasSyntheticPair.capability?.datasetId else { throw AtlasQueueError.invalidEnvelope }
                let item = try await localJournalTestQueue().enqueue(intent, datasetId: dataset,
                    operationId: UUID().uuidString.lowercased(), phrase: sessionPhrase)
                showQueuedTransaction(item, intent: intent, dataset: dataset, phrase: sessionPhrase)
            }
        }
        if ProcessInfo.processInfo.arguments.contains("--atlas-paired-forms-test") {
            return { _ in }
        }
        #endif
        #endif
        guard !demo && vaultReady && !sessionPhrase.isEmpty else { return nil }
        #if ATLAS_DRAFT_SYNC_UPLOADS
        if let pair = writePair, pair.2 == writeBinding {
            return { intent in try await submitDraftWrite(intent) }
        }
        #endif
        return onWrite
    }
    private var budgetEditRecords: [String: AtlasBudgetEditRecord] {
        guard let capability = pairedCapability, capability.canEditBudget else { return [:] }
        return capability.budgetEditRecords
    }
    private var shownBudgetConflicts: [String: AtlasBudgetConflict] {
        #if ATLAS_DRAFT_SYNC_UPLOADS
        if let pair = writePair, pair.2 == writeBinding, pair.2 == writeLastBinding { return budgetConflicts }
        #endif
        return [:]
    }
    private var classifyBudgetConflict: ((String, AtlasBudgetConflict) async throws -> Void)? {
        #if ATLAS_DRAFT_SYNC_UPLOADS
        if let pair = writePair, pair.2 == writeBinding, pair.1.canEditBudget {
            return { id, conflict in try await keepPCBudgetVersion(id: id, conflict: conflict) }
        }
        #endif
        return nil
    }
    private func writeAction(_ kind: AtlasWriteSheetKind, _ id: String) -> AtlasWriteButton {
        AtlasWriteButton(title: kind.title, id: id) { activeWrite = kind }
    }
    @State private var snapshot = AtlasSnapshot.demo
    @State private var demo = true
    @State private var hidden = false
    @State private var importing = false
    @State private var importingFolder = false
    @State private var filename = "Atlas-Perso.atlasenc"
    @State private var followSource: AtlasSyncSource?
    @State private var importedSource: AtlasSyncSource?
    @State private var refreshing = false
    @State private var syncGate = AtlasForegroundSyncGate()
    @State private var lastSourceReadDate: Date?
    @State private var syncNote = ""
    // An unlocked session may use its phrase in memory; iOS Keychain is the only persistent location.
    @State private var sessionPhrase = ""
    @State private var hasCandidate = false
    @State private var pending: Data?
    @State private var password = ""
    @State private var error = ""
    @State private var hasLocal = false
    @State private var vaultReady = false
    @State private var isLocalUnlock = false
    @State private var selected: AtlasTab = .home
    @State private var resetting = false
    @State private var showSync = false
    @Environment(\.scenePhase) private var phase
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    private var usesInsetSelectionBar: Bool {
        if #available(iOS 26.0, *) { return horizontalSizeClass == .compact }
        return false
    }

    @available(iOS 26.0, *)
    private var insetSelectionBar: some View {
        HStack(spacing: 0) {
            ForEach([AtlasTab.home, .positions, .transactions, .performance, .budget], id: \.self) { tab in
                let active = selected == tab
                Button {
                    selected = tab
                } label: {
                    VStack(spacing: 4) {
                        Image(systemName: tab.icon)
                            .font(.system(size: 19, weight: .semibold))
                            .accessibilityHidden(true)
                        Text(tab.name)
                            .font(.system(size: 10, weight: .medium))
                            .lineLimit(1)
                            .minimumScaleFactor(0.75)
                            .padding(.horizontal, 2)
                    }
                    .foregroundStyle(active ? AtlasTheme.brand : Color.primary)
                    .frame(maxWidth: .infinity)
                    .frame(height: 52)
                    .background {
                        if active {
                            Capsule()
                                .fill(AtlasTheme.brand.opacity(0.13))
                                .padding(.horizontal, 6)
                                .padding(.vertical, 4)
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tab.name)
                .accessibilityAddTraits(active ? .isSelected : [])
                .accessibilityIdentifier("atlasTab-\(tab)")
            }
        }
        .padding(4)
        .glassEffect(.regular, in: .capsule)
        .padding(.horizontal, 16)
        .padding(.vertical, 4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("atlasGlassTabBar")
    }

    var body: some View {
        TabView(selection: $selected) {
            NavigationStack {
                AtlasHome(snapshot: snapshot, demo: demo, hidden: hidden, onSync: { showSync = true },
                          onAddAccount: writeHandler == nil ? nil : { activeWrite = .account },
                          onEditAccount: writeHandler == nil ? nil : { activeRecord = .account($0) },
                          editableAccountIDs: Set(editableAccounts.keys),
                          accountPending: visibleLocalJournal,
                          onAddAsset: pairedCapability?.canEditAssets == true ? { activeRecord = .newAsset } : nil,
                          onEditAsset: writeHandler == nil ? nil : { activeRecord = .asset($0) },
                          editableAssetIDs: Set(editableAssets.keys))
                    .toolbar {
                        ToolbarItem(placement: .principal) {
                            HStack(spacing: 8) {
                                Image("AtlasBrand").resizable().scaledToFit()
                                    .frame(width: 30, height: 30)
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
            .toolbar(usesInsetSelectionBar ? .hidden : .automatic, for: .tabBar)
                .tabItem { Label(AtlasTab.home.name, systemImage: AtlasTab.home.icon) }.tag(AtlasTab.home)
            NavigationStack {
                AtlasPositions(snapshot: snapshot, demo: demo, hidden: hidden,
                               active: phase == .active && selected == .positions, localQuotes: localQuotes)
            }
                .toolbar(usesInsetSelectionBar ? .hidden : .automatic, for: .tabBar)
                .tabItem { Label(AtlasTab.positions.name, systemImage: AtlasTab.positions.icon) }.tag(AtlasTab.positions)
            NavigationStack {
                AtlasTrades(snapshot: snapshot, hidden: hidden, editableTransactionIDs: Set(editableTransactions.keys),
                            onEditTransaction: writeHandler == nil ? nil : { activeRecord = .trade($0) },
                            localJournal: visibleLocalJournal, localSecurities: securityChoices)
                    .toolbar {
                        ToolbarItem(placement: .topBarTrailing) {
                            if writeHandler != nil {
                                if pairedCapability?.canCreateSecurity == true || pairedCapability?.canImportTransactions == true {
                                    Menu {
                                        Button("Nouvelle transaction", systemImage: "arrow.left.arrow.right") { activeWrite = .transaction }
                                        if pairedCapability?.canCreateSecurity == true {
                                            Button("Ajouter un titre", systemImage: "chart.line.uptrend.xyaxis") { activeRecord = .newSecurity }
                                        }
                                        if pairedCapability?.canImportTransactions == true {
                                            Button("Importer un CSV", systemImage: "doc.badge.plus") { activeRecord = .transactionImport }
                                        }
                                    } label: { Image(systemName: "plus") }
                                    .accessibilityLabel("Ajouter").accessibilityIdentifier("atlasAddTransactionOrSecurity")
                                } else { writeAction(.transaction, "atlasAddTransaction") }
                            }
                        }
                        ToolbarItem(placement: .topBarTrailing) {
                            if !demo && !hidden && !(snapshot.extras?.trades.isEmpty ?? true) {
                                Button("Exporter les transactions",systemImage:"square.and.arrow.up",action:exportTrades).labelStyle(.iconOnly)
                            }
                        }
                    }
            }
                .toolbar(usesInsetSelectionBar ? .hidden : .automatic, for: .tabBar)
                .tabItem { Label(AtlasTab.transactions.name, systemImage: AtlasTab.transactions.icon) }.tag(AtlasTab.transactions)
            NavigationStack {
                AtlasPerformance(snapshot: snapshot, hidden: hidden)
                    .toolbar {
                        ToolbarItem(placement:.topBarTrailing) {
                            if pairedCapability?.canRequestMarketUpdate == true {
                                Button("Cours et historique",systemImage:"arrow.clockwise") {activeRecord = .marketTasks}
                                    .labelStyle(.iconOnly)
                            }
                        }
                    }
            }
                .toolbar(usesInsetSelectionBar ? .hidden : .automatic, for: .tabBar)
                .tabItem { Label(AtlasTab.performance.name, systemImage: AtlasTab.performance.icon) }.tag(AtlasTab.performance)
            NavigationStack {
                AtlasBudget(snapshot: snapshot, hidden: hidden, editRecords: budgetEditRecords,
                            conflicts: shownBudgetConflicts, submitBudgetEdit: writeHandler, keepPCForBudget: classifyBudgetConflict,
                            onSettings: pairedCapability?.canEditBudgetSettings == true ? { activeRecord = .budgetSettings } : nil)
                    .toolbar {
                        ToolbarItem(placement: .topBarTrailing) {
                            if writeHandler != nil {
                                if pairedCapability?.canImportBudget == true || pairedCapability?.canEditBudgetLink == true {
                                    Menu {
                                        Button("Ajouter une opération",systemImage:"plus") { activeWrite = .budget }
                                        if pairedCapability?.canImportBudget == true {
                                            Button("Importer un relevé",systemImage:"doc.badge.plus") { activeRecord = .bankImport }
                                        }
                                        if pairedCapability?.canEditBudgetLink == true {
                                            Button("Liaison des comptes",systemImage:"link") { activeRecord = .budgetLink }
                                        }
                                    } label: { Image(systemName:"plus") }
                                    .accessibilityLabel("Ajouter au budget")
                                    .accessibilityIdentifier("atlasAddBudgetOperation")
                                } else { writeAction(.budget, "atlasAddBudgetOperation") }
                            }
                        }
                    }
            }
                .toolbar(usesInsetSelectionBar ? .hidden : .automatic, for: .tabBar)
                .tabItem { Label(AtlasTab.budget.name, systemImage: AtlasTab.budget.icon) }.tag(AtlasTab.budget)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if #available(iOS 26.0, *), usesInsetSelectionBar {
                insetSelectionBar
            }
        }
        .background { AtlasBackground() }
        .overlay {
            if !vaultReady {
                ZStack { AtlasBackground(); ProgressView() }.ignoresSafeArea()
            } else if demo && hasLocal {
                lockedView
            }
        }
        .overlay { if phase != .active && hasLocal { privateCover } }
        .sheet(isPresented: $showSync) {
            NavigationStack { syncForm.toolbar { ToolbarItem(placement: .cancellationAction) { Button("Fermer") { showSync = false } } } }
                .overlay { if phase == .background && hasLocal { privateCover } }
        }
        .sheet(item: $activeWrite) { kind in
            if let submit = writeHandler {
                AtlasWriteSheet(kind: kind, snapshot: snapshot, catalogue: pairedCapability?.securityCatalogue ?? [], submit: submit)
                    .overlay { if phase != .active { privateCover } }
            }
        }
        .fileExporter(isPresented:$exportingTrades,document:tradeExportDocument,contentType:.commaSeparatedText,defaultFilename:"Transactions-Atlas") {_ in tradeExportDocument = nil }
        .sheet(item: $activeRecord) { target in
            if let submit = writeHandler {
                Group {
                    switch target {
                    case .account(let a):
                        if let record = editableAccounts[a.id] {
                            AtlasAccountEditSheet(account: a, record: record, submit: submit)
                        }
                    case .newAsset:
                        if pairedCapability?.canEditAssets == true { AtlasAssetEditSheet(submit: submit) }
                    case .marketTasks:
                        if let cap=pairedCapability, cap.canRequestMarketUpdate {
                            AtlasMarketTaskSheet(tasks:cap.marketTasks,submit:submit)
                        }
                    case .budgetLink:
                        if let capability = pairedCapability, capability.canEditBudgetLink, let bank = capability.budgetLink {
                            AtlasBudgetLinkSheet(view:bank,accounts:snapshot.accounts,names:Array(Set(snapshot.movements.compactMap(\.account))).sorted(),submit:submit)
                        }
                    case .bankImport:
                        if pairedCapability?.canImportBudget == true {
                            AtlasBudgetImportSheet(names:Array(Set(snapshot.movements.compactMap(\.account))).sorted(),submit:submit)
                        }
                    case .transactionImport:
                        if pairedCapability?.canImportTransactions == true {
                            AtlasTransactionImportSheet(accounts:snapshot.accounts,securities:securityChoices,submit:submit)
                        }
                    case .newSecurity:
                        if pairedCapability?.canCreateSecurity == true {
                            AtlasSecurityCreateSheet(catalogue: securityChoices, submit: submit)
                        }
                    case .budgetSettings:
                        if let capability = pairedCapability, capability.canEditBudgetSettings, let record = capability.budgetSettings {
                            AtlasBudgetSettingsSheet(record: record, submit: submit)
                        }
                    case .asset(let a):
                        if let record = editableAssets[a.id] {
                            AtlasAssetEditSheet(asset: a, authenticated: record, submit: submit)
                        }
                    case .trade(let t):
                        if let record = editableTransactions[t.id] {
                            AtlasTransactionEditSheet(trade: t, record: record, accounts: snapshot.accounts,
                                                      securities: securityChoices, submit: submit)
                        }
                    }
                }.overlay { if phase != .active { privateCover } }
            }
        }
        .onAppear { loadVaultStatus() }
        .task(id: localJournalCapability.map { $0.datasetId + ":" + String(describing: snapshot.created) }) {
            await loadLocalJournal()
        }
        .task(id: phase) {
            #if DEBUG && targetEnvironment(simulator)
            if localJournalTest || AtlasLocalQuotes.testing || AtlasAccountRecapFixture.testing || ProcessInfo.processInfo.arguments.contains("--atlas-paired-forms-test") { return }
            #endif
            await AtlasForegroundCadence.run(isActive: { phase == .active }) {
                await refreshWithDraftWrites(showUnchanged: false)
            }
        }
    }

    private var privateCover: some View {
        ZStack {
            AtlasBackground()
            VStack(spacing: 10) {
                Image(systemName: "lock.shield.fill").font(.system(size: 28, weight: .semibold)).foregroundStyle(AtlasTheme.brand)
                Text("Atlas").font(.system(.title2, design: .rounded, weight: .bold))
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity).ignoresSafeArea()
    }

    private var lockedView: some View {
        ZStack {
            AtlasBackground()
            VStack(spacing: 14) {
                AtlasGlyph(icon: "lock.fill", size: 59)
                Text("Copie verrouillée").font(.system(.title2, design: .rounded, weight: .bold))
                    .accessibilityIdentifier("atlasVaultLocked")
                Text("Tes données sont conservées sur cet iPhone. Pas besoin de réimporter le fichier.")
                    .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                if pending != nil && isLocalUnlock {
                    SecureField("Phrase secrète", text: $password)
                        .textContentType(.password).textFieldStyle(.roundedBorder)
                        .accessibilityIdentifier("atlasVaultPassword")
                        .onSubmit { if !password.isEmpty { unlock() } }
                    Button("Déchiffrer et ouvrir") { unlock() }
                        .buttonStyle(.borderedProminent).disabled(password.isEmpty)
                        .accessibilityIdentifier("atlasVaultConfirm")
                } else {
                    Button("Déverrouiller la dernière copie") { openSavedCopy() }
                        .buttonStyle(.borderedProminent).accessibilityIdentifier("atlasUnlockSaved")
                }
                if !error.isEmpty { Text(error).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center) }
                Button("Gérer la synchronisation") { showSync = true }.font(.footnote.weight(.semibold))
            }.padding(24).frame(maxWidth: 350).modifier(AtlasSurface())
        }.frame(maxWidth: .infinity, maxHeight: .infinity).ignoresSafeArea(.container)
    }

    private func exportTrades() {
        guard !demo && !hidden, let trades = snapshot.extras?.trades else { return }
        let types = Set(["buy","sell","deposit","withdrawal","transfer","dividend","fee"])
        let names = Dictionary(snapshot.accounts.map{($0.id,$0.name)},uniquingKeysWith:{a,_ in a})
        var grid = [AtlasLocalCSV.transactionsHeader]
        func accountName(_ id:String?) -> String { id.flatMap{names[$0]} ?? "" }
        func number(_ value:Double?) -> String { value.map { String($0) } ?? "" }
        for t in trades where types.contains(t.type) {
            let note = editableTransactions[t.id]?.fields["note"]?.text ?? ""
            grid.append([String(t.date.prefix(10)),t.type,accountName(t.from),accountName(t.to),
                         accountName(t.account),t.ticker ?? "",number(t.quantity),number(t.price),
                         number(t.fees),number(t.amount),note])
        }
        guard grid.count > 1 else { return }
        tradeExportDocument = AtlasCSVFile(AtlasLocalCSV.document(rows:grid,trustedNumericColumns:[6,7,8,9]))
        exportingTrades = true
    }

    private func loadVaultStatus() {
        #if DEBUG && targetEnvironment(simulator)
        if AtlasAccountRecapFixture.testing { snapshot = AtlasAccountRecapFixture.snapshot; demo = false; vaultReady = true; return }
        if AtlasLocalQuotes.testing { snapshot = AtlasLocalQuotes.testSnapshot; demo = false; vaultReady = true; return }

        if localJournalTest {
            if ProcessInfo.processInfo.arguments.contains("--atlas-local-journal-reset") {
                try? FileManager.default.removeItem(at: FileManager.default.temporaryDirectory.appendingPathComponent("SyntheticAtlasLocalJournal"))
            }
            snapshot = .demo; demo = true; sessionPhrase = "Synthetic fixture phrase for Atlas local journal"; vaultReady = true; return
        }
        if ProcessInfo.processInfo.arguments.contains("--atlas-paired-forms-test") {
            snapshot = .demo; demo = true; vaultReady = true; return
        }
        #endif
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--atlas-reset-test-keychain") { AtlasKeychain.clear() }
        if ProcessInfo.processInfo.arguments.contains("--atlas-vault-test"),
           let fixture = Bundle.main.url(forResource: "AtlasUITest", withExtension: "atlasenc"),
           let data = try? Data(contentsOf: fixture) {
            try? LocalVault().write(data)
        }
        #endif
        guard !vaultReady else { return }
        let local = (try? LocalVault().read()) ?? nil
        hasLocal = local != nil
        if let local, let phrase = AtlasKeychain.read(),
           let decoded = try? AtlasCrypto.decode(local, password: phrase) {
            snapshot = decoded; demo = false; sessionPhrase = phrase
        }
        vaultReady = true
    }

    private func openSavedCopy() {
        do { pending = try LocalVault().read(); importedSource = nil; isLocalUnlock = true; error = "" }
        catch { self.error = error.localizedDescription }
    }

    private var syncForm: some View {
        Form {
            Section("Copie locale") {
                LabeledContent("Mode", value: demo ? (hasLocal ? "Copie locale verrouillée" : "Démonstration") : "Copie locale")
                if !demo {
                    LabeledContent("Export affiché", value: AtlasCopyUpdate.displayTimestamp(snapshot.created))
                }
                if !demo && snapshot.extras == nil { Text("Ancien export : refais une copie pour récupérer le journal, les biens et les performances détaillées.").font(.footnote) }
                Button("Importer depuis Fichiers / iCloud Drive") { importingFolder = false; importing = true }.accessibilityIdentifier("atlasFileImport")
                if hasLocal {
                    Button("Déverrouiller la dernière copie") {
                        openSavedCopy()
                    }
                }
                if pending != nil {
                    SecureField("Phrase secrète", text: $password).textContentType(.password).accessibilityIdentifier("atlasVaultPassword")
                    Button("Déchiffrer et ouvrir") { unlock() }.disabled(password.isEmpty).accessibilityIdentifier("atlasVaultConfirm")
                    Button("Annuler", role: .cancel) { pending = nil; importedSource = nil; password = ""; error = "" }
                }
                if !error.isEmpty { Text(error).font(.footnote).foregroundStyle(.red) }
            }
            Section {
                Toggle("Masquer les montants", isOn: $hidden)
                Button("Verrouiller les données") { lock() }
                if hasLocal { Button("Effacer la copie iPhone", role: .destructive) { resetting = true } }
            } header: { Text("Confidentialité") } footer: { Text("L’iPhone ne remplace jamais la copie publiée par Windows ni sa base. Après le premier déverrouillage, Atlas garde la phrase dans le trousseau de cet iPhone pour rouvrir la copie.") }
            Section {
                if let activeSource = followSource {
                    LabeledContent("Fichier suivi", value: activeSource.filename)
                    LabeledContent("Source", value: activeSource.folder ? "Dossier suivi" : "Fichier suivi directement")
                    if let date = lastSourceReadDate {
                        LabeledContent("Fichier iCloud lu", value: AtlasCopyUpdate.displayDate(date))
                    }
                    if !activeSource.folder {
                        Text("Sur PC, Atlas remplace ce fichier à chaque export. Choisis son dossier pour suivre les remplacements et autoriser les saisies.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                    if refreshing { ProgressView("Vérification en cours…") }
                    else { Button("Vérifier maintenant") { Task { await refreshWithDraftWrites(showUnchanged: true) } } }
                    Button("Arrêter le suivi", role: .destructive) {
                        Task {
                            await AtlasFileSync.shared.stop()
                            followSource = nil; lastSourceReadDate = nil; hasCandidate = false; syncNote = "Copie locale conservée."
                        }
                    }
                }
                TextField("Nom du fichier", text: $filename)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                Button(followSource == nil ? "Choisir un dossier dans Fichiers" : "Changer de dossier") {
                    importingFolder = true; importing = true
                }.disabled(!AtlasSyncSource.valid(filename.trimmingCharacters(in: .whitespacesAndNewlines)))
                if hasCandidate && demo {
                    if hasLocal { Text("Une copie chiffrée attend ton déverrouillage.").font(.footnote).foregroundStyle(.secondary) }
                    else {
                        Button("Ouvrir la copie détectée") {
                            Task {
                                pending = await AtlasFileSync.shared.loadCandidate()
                                importedSource = nil; isLocalUnlock = false; error = ""
                            }
                        }
                    }
                }
                if !syncNote.isEmpty { Text(syncNote).font(.footnote).foregroundStyle(.secondary) }
            } header: { Text("Suivi du fichier") } footer: {
                Text("Atlas vérifie à l’ouverture, au retour dans l’app, puis toutes les minutes tant qu’elle est à l’écran. Pas de vérification en arrière-plan. Pour suivre un fichier que le PC remplace, choisis son dossier iCloud et garde le même nom.")
            }
            #if ATLAS_DRAFT_SYNC_UPLOADS
            draftWriteSettings
            #endif
        }.atlasList().navigationTitle("Synchroniser").navigationBarTitleDisplayMode(.inline)
        .fileImporter(isPresented: $importing, allowedContentTypes: importingFolder ? [.folder] : [.data], allowsMultipleSelection: false) { result in
            do {
                guard let url = try result.get().first else { return }
                if importingFolder {
                    let source = try AtlasSyncSource.make(from: url, filename: filename.trimmingCharacters(in: .whitespacesAndNewlines))
                    Task {
                        do {
                            try await AtlasFileSync.shared.follow(source)
                            followSource = source
                            lastSourceReadDate = nil
                            await refreshWithDraftWrites(showUnchanged: false)
                        } catch { self.error = error.localizedDescription }
                    }
                    return
                }
                guard url.startAccessingSecurityScopedResource() else { throw AtlasSyncError.access }
                defer { url.stopAccessingSecurityScopedResource() }
                let bytes = try AtlasFileSync.readEnvelope(url)
                importedSource = try? AtlasSyncSource.make(from: url)
                pending = bytes; isLocalUnlock = false; password = ""; error = ""
            } catch { self.error = error.localizedDescription }
        }.alert("Effacer la copie iPhone ?", isPresented: $resetting) {
            Button("Effacer", role: .destructive) {
                do {
                    try LocalVault().clear(); lock(); hasLocal = false
                    Task {
                        await AtlasFileSync.shared.stop()
                        followSource = nil; hasCandidate = false; syncNote = ""
                    }
                }
                catch { self.error = error.localizedDescription }
            }
            Button("Annuler", role: .cancel) {}
        } message: { Text("La copie locale et le suivi seront retirés de cet iPhone. Ni Atlas Windows ni les fichiers iCloud Drive ne changent.") }
    }
    private func lock() {
        AtlasKeychain.clear()
        localJournalGeneration = UUID(); localJournalDataset = nil; localJournal = .init()
        snapshot = .demo; demo = true; password = ""; sessionPhrase = ""
        pending = nil; importedSource = nil; error = ""; isLocalUnlock = false
    }

    private func unlock() {
        guard let data = pending else { return }
        do {
            let phrase = password
            let next = try AtlasCrypto.decode(data, password: phrase)
            let vault = try LocalVault()
            let chosenSource = importedSource
            if !isLocalUnlock {
                if let old = try vault.read() {
                    let previous = try AtlasCrypto.decode(old, password: phrase)
                    guard next.created >= previous.created else { throw AtlasError.older }
                }
                try vault.write(data)
            }
            snapshot = next; demo = false; hasLocal = true; pending = nil; password = ""
            sessionPhrase = phrase
            if !AtlasKeychain.save(phrase) { syncNote = "Le trousseau iOS n’est pas accessible : Atlas ne pourra pas rouvrir automatiquement cette copie au prochain lancement." }
            importedSource = nil; error = ""; showSync = false; selected = .home
            Task {
                // A folder tracks a stable path when the desktop replaces the file atomically.
                // Keep that folder binding when re-importing its file manually.
                if let chosenSource {
                    let current = await AtlasFileSync.shared.source()
                    if current?.folder != true || current?.filename != chosenSource.filename {
                        try? await AtlasFileSync.shared.follow(chosenSource, accepted: data)
                        followSource = await AtlasFileSync.shared.source()
                    } else { try? await AtlasFileSync.shared.markHandled(data) }
                }
                await refreshWithDraftWrites(showUnchanged: false)
            }
        } catch { self.error = error.localizedDescription; password = "" }
    }

    @MainActor private func refreshWithDraftWrites(showUnchanged: Bool) async {
        await syncGate.run(isActive: { phase == .active }) {
            refreshing = true
            defer { refreshing = false }
            await syncNow(showUnchanged: showUnchanged)
            #if ATLAS_DRAFT_SYNC_UPLOADS
            await flushDraftWrites()
            #endif
        }
    }

    #if ATLAS_DRAFT_SYNC_UPLOADS
    private var draftWriteSettings: some View {
        Section("Édition sur l’iPhone") {
            if let pair = writePair {
                Toggle("Autoriser les saisies sur cet iPhone", isOn: Binding(
                    get: { writeBinding == pair.2 },
                    set: { enabled in
                        writeBinding = enabled ? pair.2 : ""
                        writePublishCursor = nil
                        if enabled { Task { await refreshWithDraftWrites(showUnchanged: false) } }
                    }
                ))
                if writeBinding == pair.2 && writeLastBinding == pair.2 && writePendingCount > 0 {
                    let queued = max(0, writePendingCount - writeConflicts - writeRejections.total)
                    LabeledContent("En attente du PC", value: String(queued))
                    if writeConflicts > 0 { Text("\(writeConflicts) à vérifier dans Atlas Windows. Aucune version n’est remplacée.").font(.footnote) }
                    if writeRejections.total > 0 { AtlasRejectionSummaryView(summary: writeRejections) }
                }
            } else {
                Text("Une copie Windows compatible et le suivi de son dossier sont nécessaires.").font(.footnote)
            }
        }
    }

    @MainActor private func submitDraftWrite(_ intent: AtlasWriteIntent) async throws {
        guard phase == .active, let pair = writePair, pair.2 == writeBinding else { throw AtlasQueueError.invalidEnvelope }
        switch intent {
        case .budgetPatch(let p):
            guard p.collection == "budget", let current = budgetEditRecords[p.id], current.fields.valid,
                  !p.changes.isEmpty, Set(p.expected.keys) == Set(p.changes.keys) else { throw AtlasQueueError.invalidEnvelope }
            let source = ["note": current.fields.note, "categoryOverride": current.fields.categoryOverride,
                          "natureOverride": current.fields.natureOverride]
            guard p.expected.allSatisfy({ source[$0.key] == $0.value }) else { throw AtlasQueueError.invalidEnvelope }
        case .budgetDelete(let p):
            guard p.collection == "budget", let current = budgetEditRecords[p.id]?.confirmedDelete,
                  current == p.expected else { throw AtlasQueueError.invalidEnvelope }
        case .recordPatch(let p):
            let allowed: Set<String>
            let current: [String: AtlasRecordValue]?
            switch p.collection {
            case "accounts":
                allowed = ["name", "accountType", "included"]; current = editableAccounts[p.id]?.fields
            case "transactions":
                allowed = ["note"]; current = editableTransactions[p.id]?.fields
            case "assets":
                allowed = ["name","valueCents","purchaseCents","debtCents","included"]; current = editableAssets[p.id]?.fields
            case "budget":
                guard let cap = pairedCapability, cap.canEditBudgetSettings, let settings = cap.budgetSettings,
                      p.id == settings.id else { throw AtlasQueueError.invalidEnvelope }
                allowed = ["rules","merchants","categories"]; current = settings.fields.wire
                if let categories = p.changes["categories"] {
                    guard case .list(let new) = categories, new.count <= 250,
                          settings.fields.categories.allSatisfy({ new.contains(.text($0)) })
                    else { throw AtlasQueueError.invalidEnvelope }
                }
            default: throw AtlasQueueError.invalidEnvelope
            }
            guard let current, !p.changes.isEmpty, Set(p.expected.keys) == Set(p.changes.keys),
                  Set(p.changes.keys).isSubset(of: allowed),
                  p.expected.allSatisfy({ current[$0.key] == $0.value }) else { throw AtlasQueueError.invalidEnvelope }
        case .recordReplace(let p):
            guard p.collection == "transactions", let current = editableTransactions[p.id], current.canEditFinancial,
                  p.expected == current.fields, Set(p.values.keys) == Set(current.fields.keys),
                  p.values != p.expected else { throw AtlasQueueError.invalidEnvelope }
        case .recordDelete(let p):
            if p.collection == "assets" {
                guard let current = editableAssets[p.id], current.canDelete, p.expected == current.fields else { throw AtlasQueueError.invalidEnvelope }
            } else {
                guard p.collection == "transactions", let current = editableTransactions[p.id], current.canDelete,
                      p.expected == current.fields else { throw AtlasQueueError.invalidEnvelope }
            }
        case .assetCreate(let values):
            guard pairedCapability?.canEditAssets == true, AtlasAssetEditRecord.validCreate(values) else { throw AtlasQueueError.invalidEnvelope }
        case .stageImportPart, .commitLargeImport: throw AtlasQueueError.invalidEnvelope
        case .requestMarketUpdate(let fields):
            guard pairedCapability?.canRequestMarketUpdate == true,fields.count==1,
                  let kind=fields["kind"]?.text,["quotes","history"].contains(kind),
                  pairedCapability?.marketTasks[kind]?.pending != true else {throw AtlasQueueError.invalidEnvelope}
        case .configureBudgetLink(let fields):
            guard let cap = pairedCapability, cap.canEditBudgetLink,
                  Set(fields.keys)==Set(["expected","source","currentId","savingsId","cutoff"]),
                  fields["expected"] == (cap.budgetLink?.settings.map { .text($0.anchor) } ?? .null)
                  else { throw AtlasQueueError.invalidEnvelope }
        case .applyBudgetLink(let fields):
            guard let cap = pairedCapability, cap.canEditBudgetLink, let plan = cap.budgetLink?.preview,
                  plan.blocked == nil, plan.count>0, let anchor = plan.anchor,
                  fields == ["anchor":.text(anchor)] else { throw AtlasQueueError.invalidEnvelope }
        case .bankImport(let batch):
            guard pairedCapability?.canImportBudget == true, batch.valid else { throw AtlasQueueError.invalidEnvelope }
        case .transactionImport(let batch):
            guard pairedCapability?.canImportTransactions == true, batch.valid else { throw AtlasQueueError.invalidEnvelope }
        case .securityCreate(let values):
            guard pairedCapability?.canCreateSecurity == true, AtlasNewSecurity.valid(values),
                  let ticker = values["ticker"]?.text,
                  !securityChoices.contains(where: { $0.ticker.uppercased() == ticker }) else { throw AtlasQueueError.invalidEnvelope }
        default: break
        }
        let queue = try AtlasPendingQueue.appLocal()
        let phrase=sessionPhrase
        var packets=[intent]
        switch intent {
        case .bankImport(let batch):
            let bytes=try JSONEncoder().encode(batch).count
            if batch.rows.count>100 || bytes>58_000 {
                guard pair.1.canImportLarge else{throw AtlasQueueError.oversized}
                packets=try AtlasLargeImport.plan(kind:"budget",payload:batch)
            }
        case .transactionImport(let batch):
            let bytes=try JSONEncoder().encode(batch).count
            if batch.rows.count>100 || bytes>58_000 {
                guard pair.1.canImportLarge else{throw AtlasQueueError.oversized}
                packets=try AtlasLargeImport.plan(kind:"transactions",payload:batch)
            }
        default: break
        }
        let uuids=packets.map{_ in UUID().uuidString.lowercased()}
        let saved=try await queue.enqueueGroup(packets,datasetId:pair.1.datasetId,ids:uuids,phrase:phrase)
        if let item = saved.first { showQueuedTransaction(item, intent: intent, dataset: pair.1.datasetId, phrase: phrase) }
        // The form success means persisted on this iPhone, never received or applied on the PC.
        if writePair?.2==pair.2 && writeBinding==pair.2 {writePendingCount+=saved.count}
        Task {
            await syncGate.run(isActive: { phase == .active }) {
                for part in saved {
                    guard !Task.isCancelled, phase == .active, writeBinding == pair.2, writePair?.2 == pair.2 else { break }
                    try? await AtlasFileSync.shared.publishWriteIntent(part, expected: pair.0)
                }
                await flushDraftWrites()
            }
        }
    }

    @MainActor private func keepPCBudgetVersion(id: String, conflict: AtlasBudgetConflict) async throws {
        guard phase == .active, let pair = writePair, pair.2 == writeBinding, pair.1.canEditBudget else {
            throw AtlasQueueError.invalidEnvelope
        }
        let queue = try AtlasPendingQueue.appLocal()
        try await queue.keepPCVersion(authenticated: pair.1, budgetId: id,
                                      operationId: conflict.operationId, revision: conflict.revision, phrase: sessionPhrase)
        // State is refreshed from protected local classifications, not guessed from a financial row.
        let result = try await queue.resolve(authenticated: pair.1, phrase: sessionPhrase)
        let total = try await queue.count(datasetId: pair.1.datasetId)
        if writePair?.2 == pair.2, writeBinding == pair.2 {
            writePendingCount = max(0, total - result.dismissed.count)
            writeConflicts = result.conflicts.count
            writeRejections = AtlasRejectionSummary(codes: Array(result.rejections.values))
            budgetConflicts = result.budgetConflicts
        }
    }

    @MainActor private func flushDraftWrites() async {
        guard !writeFlushing, !Task.isCancelled, phase == .active,
              let eligible = writePair, eligible.2 == writeBinding else { return }
        if writeLastBinding != eligible.2 {
            writePublishCursor = nil
            budgetConflicts = [:]
            writeRejections = AtlasRejectionSummary(codes: [])
            writeConflicts = 0
            writePendingCount = 0
            writeLastBinding = eligible.2
        }
        writeFlushing = true
        defer { writeFlushing = false }
        do {
            let queue = try AtlasPendingQueue.appLocal()
            // The capability comes only from the accepted local AES-GCM copy.
            let results = try await queue.resolve(authenticated: eligible.1, phrase: sessionPhrase)
            let total = try await queue.count(datasetId: eligible.1.datasetId)
            guard writePair?.2 == eligible.2, writeBinding == eligible.2 else { return }
            writeConflicts = results.conflicts.count
            budgetConflicts = results.budgetConflicts
            writeRejections = AtlasRejectionSummary(codes: Array(results.rejections.values))
            writePendingCount = max(0, total - results.dismissed.count)
            let excluded = Set(results.conflicts.keys).union(results.rejections.keys).union(results.dismissed)
            var cursor = writePublishCursor
            var page = try await queue.pending(datasetId: eligible.1.datasetId, afterOperationId: cursor, limit: 32)
            if page.isEmpty && cursor != nil {
                cursor = nil; writePublishCursor = nil
                page = try await queue.pending(datasetId: eligible.1.datasetId, limit: 32)
            }
            for item in page {
                guard !Task.isCancelled, phase == .active, writeBinding == eligible.2,
                      writePair?.2 == eligible.2 else { break }
                if !excluded.contains(item.operationId) {
                    // Preserve failed uploads, but don't block later items with
                    // a bad/locked final filename. They retry on the next pass.
                    try? await AtlasFileSync.shared.publishWriteIntent(item, expected: eligible.0)
                }
                writePublishCursor = item.operationId
            }
        } catch {
            // Loss of access or connectivity never changes a pending intent.
        }
    }
    #endif

    @MainActor private func syncNow(showUnchanged: Bool) async {
        guard !Task.isCancelled, phase == .active else { return }
        var outcome = await AtlasFileSync.shared.check()
        // First foreground reads can wake a provider whose file is still
        // hydrating. Retry here instead of waiting the next scheduled check.
        for delay in [UInt64(1_000_000_000), 2_500_000_000, 6_000_000_000] where outcome == .downloading {
            try? await Task.sleep(nanoseconds: delay)
            guard !Task.isCancelled, phase == .active else { return }
            outcome = await AtlasFileSync.shared.check()
        }
        guard !Task.isCancelled, phase == .active else { return }
        followSource = await AtlasFileSync.shared.source()
        lastSourceReadDate = await AtlasFileSync.shared.lastReadDate()
        let candidate = await AtlasFileSync.shared.loadCandidate()
        guard !Task.isCancelled, phase == .active else { return }
        hasCandidate = candidate != nil
        if let candidate, !sessionPhrase.isEmpty, !demo {
            do {
                let vault = try LocalVault()
                if try vault.read() == candidate {
                    try await AtlasFileSync.shared.markHandled(candidate)
                    hasCandidate = false
                    syncNote = "Copie locale à jour."
                    return
                }
                let next = try AtlasCrypto.decode(candidate, password: sessionPhrase)
                if AtlasCopyUpdate.acceptable(next, after: snapshot) {
                    try vault.write(candidate)
                    snapshot = next
                    hasLocal = true
                    syncNote = "Nouvelle copie prête sur l’iPhone."
                } else {
                    syncNote = "Ce fichier n’est pas plus récent. La copie locale a été conservée."
                }
                try await AtlasFileSync.shared.markHandled(candidate)
                hasCandidate = false
                return
            } catch {
                syncNote = "Impossible d’ouvrir la nouvelle copie avec cette phrase. La copie locale a été conservée."
                return
            }
        }
        switch outcome {
        case .unavailable(let explanation): syncNote = explanation
        case .downloading: syncNote = "iCloud prépare toujours le téléchargement. La copie locale n’a pas changé."
        case .staged: syncNote = "Copie chiffrée détectée."
        case .unchanged: if showUnchanged { syncNote = "Pas de nouvelle copie détectée." }
        case .notConfigured: break
        }
    }
}
