import Foundation

/// Local, encrypted staging only. Never contacts iCloud or alters the portfolio snapshot.
/// Every file remains a pending intent. Only a future verified receipt can resolve it.
actor AtlasPendingQueue {
    struct Pending: Equatable {
        let operationId: String
        let encrypted: Data
        var deviceId: String? = nil
    }

    private let root: URL
    private let files: FileManager
    private let maxPending = 10_000

    init(root: URL, files: FileManager = .default) {
        self.root = root
        self.files = files
    }

    private static let local = Result<AtlasPendingQueue, Error> {
        let p = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                            appropriateFor: nil, create: true)
        return AtlasPendingQueue(root: p.appendingPathComponent("AtlasWriteQueue", isDirectory: true))
    }

    static func appLocal() throws -> AtlasPendingQueue { try local.get() }

    /// The caller must pass the same ID when retrying the same logical operation.
    /// If that ID already exists with different semantics the prior request is preserved.
    func enqueueGroup(_ mutations:[AtlasWriteIntent],datasetId:String,ids:[String],phrase:String) throws -> [Pending] {
        guard mutations.count==ids.count,(1...65).contains(ids.count),Set(ids).count==ids.count,
              AtlasWriteEnvelope.uuid(datasetId),ids.allSatisfy(AtlasWriteEnvelope.uuid) else{throw AtlasQueueError.invalidEnvelope}
        // All ids are generated once by the caller. Never clean up an old
        // file if an unexpected identifier collision is observed.
        let folder=root.appendingPathComponent(datasetId,isDirectory:true)
        guard ids.allSatisfy({!files.fileExists(atPath:folder.appendingPathComponent($0+".atlase").path)}) else {
            throw AtlasQueueError.invalidEnvelope
        }
        var written:[Pending]=[]
        do {
            // Commit is saved last. If Atlas is closed halfway through, an
            // incomplete group has no financial effect on the Windows side.
            for (id,m) in zip(ids,mutations) {
                written.append(try enqueue(m,datasetId:datasetId,operationId:id,phrase:phrase))
            }
        } catch {
            for entry in written{try? files.removeItem(at:folder.appendingPathComponent(entry.operationId+".atlase"))}
            throw error
        }
        return written
    }

    func enqueue(_ mutation: AtlasWriteIntent, datasetId: String, operationId: String,
                 after: String? = nil, phrase: String) throws -> Pending {
        guard AtlasWriteEnvelope.uuid(datasetId), AtlasWriteEnvelope.uuid(operationId) else {
            throw AtlasQueueError.invalidIdentifier
        }
        try ensureDirectory(root)
        let device = try localDevice()
        let folder = root.appendingPathComponent(datasetId, isDirectory: true)
        try ensureDirectory(folder)
        let url = folder.appendingPathComponent(operationId + ".atlase")
        let envelope = try AtlasWriteEnvelope(datasetId: datasetId, deviceId: device, operationId: operationId,
                                             after: after, mutation: mutation)
        if files.fileExists(atPath: url.path) {
            let old = try readEnvelopeBytes(url)
            guard try AtlasWriteCrypto.open(old, phrase: phrase) == envelope else {
                throw AtlasQueueError.invalidEnvelope
            }
            return Pending(operationId: operationId, encrypted: old, deviceId: device)
        }
        guard try pendingFiles(folder).count < maxPending else { throw AtlasQueueError.oversized }
        let encrypted = try AtlasWriteCrypto.seal(envelope, phrase: phrase)
        try encrypted.write(to: url, options: secureWrite)
        return Pending(operationId: operationId, encrypted: encrypted, deviceId: device)
    }

    func count(datasetId: String) throws -> Int {
        guard AtlasWriteEnvelope.uuid(datasetId) else { throw AtlasQueueError.invalidIdentifier }
        let folder = root.appendingPathComponent(datasetId, isDirectory: true)
        guard files.fileExists(atPath: folder.path) else { return 0 }
        return try pendingFiles(folder).count
    }

    /// Exportable bytes, still pending even if transport transmits them.
    /// Entries belonging to another local dataset are never returned.
    func pending(datasetId: String, afterOperationId: String? = nil, limit: Int = 32) throws -> [Pending] {
        guard AtlasWriteEnvelope.uuid(datasetId), afterOperationId.map(AtlasWriteEnvelope.uuid) ?? true,
              (1...128).contains(limit) else { throw AtlasQueueError.invalidIdentifier }
        let folder = root.appendingPathComponent(datasetId, isDirectory: true)
        guard files.fileExists(atPath: folder.path) else { return [] }
        let device = try localDevice()
        let page = try pendingFiles(folder).filter { url in
            afterOperationId.map { url.deletingPathExtension().lastPathComponent > $0 } ?? true
        }.prefix(limit)
        return try page.map { url in
            Pending(operationId: url.deletingPathExtension().lastPathComponent,
                    encrypted: try readEnvelopeBytes(url), deviceId: device)
        }
    }


    struct TransactionPage: Equatable {
        var rows: [AtlasLocalTransaction] = []
        var limited = false
    }

    /// Read-only presentation from the authenticated local dataset, independent of iCloud access.
    /// Bound PBKDF2 work even when a large import leaves many queued envelopes.
    func recentTransactions(authenticated capability: AtlasMobileWriteCapability, phrase: String) throws -> TransactionPage {
        guard capability.valid else { throw AtlasQueueError.invalidEnvelope }
        let folder = root.appendingPathComponent(capability.datasetId, isDirectory: true)
        guard files.fileExists(atPath: folder.path) else { return TransactionPage() }
        let device = try localDevice()
        let live = capability.receipts.filter { $0.deviceId == device }
        let latest = Dictionary(live.map { ($0.operationId, $0) }, uniquingKeysWith: { $0.revision >= $1.revision ? $0 : $1 })
        var candidates: [(url: URL, modified: Date)] = []
        for url in try pendingFiles(folder) {
            let metadata: URLResourceValues? = try? url.resourceValues(forKeys: [.contentModificationDateKey])
            let modified: Date = metadata?.contentModificationDate ?? .distantPast
            candidates.append((url: url, modified: modified))
        }
        candidates.sort { lhs, rhs in
            if lhs.modified != rhs.modified { return lhs.modified > rhs.modified }
            return lhs.url.lastPathComponent > rhs.url.lastPathComponent
        }
        let eligible = candidates.filter { latest[$0.0.deletingPathExtension().lastPathComponent]?.receipt.state != .applied }
        let limit = 24
        let rows = eligible.prefix(limit).compactMap { item -> AtlasLocalTransaction? in
            let url = item.0
            let id = url.deletingPathExtension().lastPathComponent
            guard let data = try? readEnvelopeBytes(url), let e = try? AtlasWriteCrypto.open(data, phrase: phrase),
                  e.datasetId == capability.datasetId && e.deviceId == device && e.operationId == id else { return nil }
            let marker = folder.appendingPathComponent("Receipts", isDirectory: true).appendingPathComponent(id + ".json")
            let old = readReceipt(marker).flatMap { $0.deviceId == device && $0.operationId == id ? $0 : nil }
            let remote = latest[id]
            let state = (remote?.revision ?? -1) >= (old?.revision ?? -1) ? remote?.receipt.state : old?.receipt.state
            guard state != .applied else { return nil }
            return AtlasLocalTransaction(id: id, deviceId: device, mutation: e.mutation,
                status: state == .rejected ? .rejected : state == .conflict ? .conflict : .pending)
        }
        return TransactionPage(rows: rows, limited: eligible.count > limit)
    }

    struct ReceiptProgress: Equatable {
        var conflicts = [String: [String]]()
        var budgetConflicts = [String: AtlasBudgetConflict]()
        var rejections = [String: String]()
        var dismissed = Set<String>()
        var resolved = Set<String>()
    }

    /// Caller may pass capabilities only from an accepted AES-GCM-authenticated copy.
    /// Unknown, foreign, conflicting, rejected or damaged items are never removed.
    func resolve(authenticated capability: AtlasMobileWriteCapability, phrase: String) throws -> ReceiptProgress {
        guard capability.valid else { throw AtlasQueueError.invalidEnvelope }
        let folder = root.appendingPathComponent(capability.datasetId, isDirectory: true)
        guard files.fileExists(atPath: folder.path) else { return ReceiptProgress() }
        let available = Dictionary(uniqueKeysWithValues: try pendingFiles(folder).map { ($0.deletingPathExtension().lastPathComponent, $0) })
        let device = try localDevice()
        var progress = ReceiptProgress()
        let persisted = folder.appendingPathComponent("Receipts", isDirectory: true)
        try ensureDirectory(persisted)
        for remote in capability.receipts where remote.deviceId == device {
            guard let url = available[remote.operationId] else { continue }
            let marker = persisted.appendingPathComponent(remote.operationId + ".json")
            let previous = readReceipt(marker)
            if let previous, previous.revision >= remote.revision { continue }
            guard let bytes = try? readEnvelopeBytes(url),
                  let envelope = try? AtlasWriteCrypto.open(bytes, phrase: phrase),
                  envelope.datasetId == capability.datasetId && envelope.deviceId == device &&
                  envelope.operationId == remote.operationId else { continue }
            switch remote.receipt.state {
            case .applied:
                try files.removeItem(at: url)
                if files.fileExists(atPath: marker.path) { try files.removeItem(at: marker) }
                let classification = persisted.appendingPathComponent(remote.operationId + ".handled")
                if files.fileExists(atPath: classification.path) { try files.removeItem(at: classification) }
                progress.resolved.insert(remote.operationId)
            case .conflict, .rejected:
                // Status/field names only, never amounts or a proposed record.
                let names = remote.receipt.fields?.map {
                    AtlasMobileReceipt.Result.ConflictField(field: $0.field, current: nil, proposed: nil)
                }
                let metadata = AtlasMobileReceipt(operationId: remote.operationId, deviceId: device, revision: remote.revision,
                    receipt: .init(state: remote.receipt.state, fields: names, code: remote.receipt.code))
                try JSONEncoder().encode(metadata).write(to: marker, options: secureWrite)
            }
        }
        let liveReceipts = Dictionary(uniqueKeysWithValues: capability.receipts.filter { $0.deviceId == device }.map { ($0.operationId, $0) })
        for operation in available.keys where !progress.resolved.contains(operation) {
            guard let marker = readReceipt(persisted.appendingPathComponent(operation + ".json")),
                  marker.deviceId == device, marker.operationId == operation else { continue }
            if marker.receipt.state == .conflict,
               readHandledRevision(persisted.appendingPathComponent(operation + ".handled")) == marker.revision {
                progress.dismissed.insert(operation)
                continue
            }
            switch marker.receipt.state {
            case .conflict:
                progress.conflicts[operation] = (marker.receipt.fields ?? []).map(\.field)
                guard capability.canEditBudget, let localURL = available[operation],
                      let encrypted = try? readEnvelopeBytes(localURL),
                      let local = try? AtlasWriteCrypto.open(encrypted, phrase: phrase),
                      local.datasetId == capability.datasetId && local.deviceId == device && local.operationId == operation else { continue }
                let budgetId: String
                switch local.mutation {
                case .budgetPatch(let p) where p.collection == "budget": budgetId = p.id
                case .budgetDelete(let p) where p.collection == "budget": budgetId = p.id
                default: continue
                }
                let live = liveReceipts[operation]
                let fields = live?.revision == marker.revision && live?.receipt.state == .conflict
                    ? live?.receipt.fields ?? [] : []
                if (progress.budgetConflicts[budgetId]?.revision ?? -1) < marker.revision {
                    progress.budgetConflicts[budgetId] = AtlasBudgetConflict(operationId: operation, revision: marker.revision, fields: fields)
                }
            case .rejected: progress.rejections[operation] = marker.receipt.code ?? "rejected"
            case .applied: break
            }
        }
        return progress
    }

    /// Classifies only an already authenticated budget conflict. Keeps both the
    /// local encrypted attempt and the published Windows-bound file untouched.
    func keepPCVersion(authenticated capability: AtlasMobileWriteCapability, budgetId: String,
                       operationId: String, revision: Int, phrase: String) throws {
        guard capability.canEditBudget, AtlasWriteEnvelope.uuid(operationId), revision >= 0 else {
            throw AtlasQueueError.invalidEnvelope
        }
        let folder = root.appendingPathComponent(capability.datasetId, isDirectory: true)
        guard files.fileExists(atPath: folder.path) else { throw AtlasQueueError.invalidEnvelope }
        let receipts = folder.appendingPathComponent("Receipts", isDirectory: true)
        let device = try localDevice()
        guard let marker = readReceipt(receipts.appendingPathComponent(operationId + ".json")),
              marker.receipt.state == .conflict, marker.revision == revision,
              marker.operationId == operationId && marker.deviceId == device else {
            throw AtlasQueueError.invalidEnvelope
        }
        let live = capability.receipts.first { $0.deviceId == device && $0.operationId == operationId }
        if let live, live.revision > revision || live.receipt.state != .conflict {
            throw AtlasQueueError.invalidEnvelope
        }
        let encrypted = try readEnvelopeBytes(folder.appendingPathComponent(operationId + ".atlase"))
        let envelope = try AtlasWriteCrypto.open(encrypted, phrase: phrase)
        guard envelope.datasetId == capability.datasetId && envelope.deviceId == device && envelope.operationId == operationId else {
            throw AtlasQueueError.invalidEnvelope
        }
        switch envelope.mutation {
        case .budgetPatch(let p) where p.collection == "budget" && p.id == budgetId: break
        case .budgetDelete(let p) where p.collection == "budget" && p.id == budgetId: break
        default: throw AtlasQueueError.invalidEnvelope
        }
        try Data(String(revision).utf8).write(to: receipts.appendingPathComponent(operationId + ".handled"), options: secureWrite)
    }

    private func readHandledRevision(_ url: URL) -> Int? {
        guard let metadata = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey]),
              metadata.isRegularFile == true, metadata.isSymbolicLink != true,
              let size = metadata.fileSize, (1...24).contains(size), let bytes = try? Data(contentsOf: url), bytes.count == size,
              let text = String(data: bytes, encoding: .utf8), let revision = Int(text), revision >= 0 else { return nil }
        return revision
    }

    private func readReceipt(_ url: URL) -> AtlasMobileReceipt? {
        guard let meta = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey]),
              meta.isRegularFile == true, meta.isSymbolicLink != true, let size = meta.fileSize,
              size > 0, size <= 16_384, let body = try? Data(contentsOf: url), body.count == size,
              let receipt = try? JSONDecoder().decode(AtlasMobileReceipt.self, from: body), receipt.valid else { return nil }
        return receipt
    }

    private var secureWrite: Data.WritingOptions {
        #if os(iOS)
        [.atomic, .completeFileProtection]
        #else
        [.atomic]
        #endif
    }

    private func localDevice() throws -> String {
        let idURL = root.appendingPathComponent("device-id")
        if files.fileExists(atPath: idURL.path) {
            let attributes = try idURL.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
            guard attributes.fileSize == 36, attributes.isRegularFile == true, attributes.isSymbolicLink != true
            else { throw AtlasQueueError.invalidIdentifier }
            let existing = try String(contentsOf: idURL, encoding: .utf8)
            guard AtlasWriteEnvelope.uuid(existing) else { throw AtlasQueueError.invalidIdentifier }
            return existing
        }
        let id = UUID().uuidString.lowercased()
        try Data(id.utf8).write(to: idURL, options: secureWrite)
        return id
    }

    private func ensureDirectory(_ original: URL) throws {
        let attributes: [FileAttributeKey: Any]
        #if os(iOS)
        attributes = [.posixPermissions: 0o700, .protectionKey: FileProtectionType.complete]
        #else
        attributes = [.posixPermissions: 0o700]
        #endif
        try files.createDirectory(at: original, withIntermediateDirectories: true, attributes: attributes)
        var url = original
        let metadata = try url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        guard metadata.isDirectory == true, metadata.isSymbolicLink != true else { throw AtlasQueueError.readFailed }
        var noBackup = URLResourceValues()
        noBackup.isExcludedFromBackup = true
        try url.setResourceValues(noBackup)
    }

    private func pendingFiles(_ folder: URL) throws -> [URL] {
        let metadata = try folder.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        guard metadata.isDirectory == true, metadata.isSymbolicLink != true else { throw AtlasQueueError.readFailed }
        let all = try files.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.fileSizeKey], options: [.skipsHiddenFiles])
        let matched = all.filter { $0.pathExtension == "atlase" && AtlasWriteEnvelope.uuid($0.deletingPathExtension().lastPathComponent) }
        guard matched.count <= maxPending else { throw AtlasQueueError.oversized }
        return matched.sorted { $0.lastPathComponent < $1.lastPathComponent }
    }

    private func readEnvelopeBytes(_ url: URL) throws -> Data {
        let attributes = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
        guard let size = attributes.fileSize, size >= AtlasWriteCrypto.overhead,
              size <= AtlasWriteCrypto.overhead + AtlasWriteCrypto.limit,
              attributes.isRegularFile == true, attributes.isSymbolicLink != true else {
            throw AtlasQueueError.readFailed
        }
        let input = try Data(contentsOf: url)
        guard input.count == size, input.prefix(8) == AtlasWriteCrypto.magic else { throw AtlasQueueError.readFailed }
        return input
    }
}
