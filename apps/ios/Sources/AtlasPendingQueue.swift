import Foundation

/// Local, encrypted staging only. Never contacts iCloud or alters the portfolio snapshot.
/// Every file remains a pending intent. Only a future verified receipt can resolve it.
actor AtlasPendingQueue {
    struct Pending: Equatable {
        let operationId: String
        let encrypted: Data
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
            return Pending(operationId: operationId, encrypted: old)
        }
        guard try pendingFiles(folder).count < maxPending else { throw AtlasQueueError.oversized }
        let encrypted = try AtlasWriteCrypto.seal(envelope, phrase: phrase)
        try encrypted.write(to: url, options: secureWrite)
        return Pending(operationId: operationId, encrypted: encrypted)
    }

    /// Exportable bytes, still pending even if transport transmits them.
    /// Entries belonging to another local dataset are never returned.
    func pending(datasetId: String, afterOperationId: String? = nil, limit: Int = 32) throws -> [Pending] {
        guard AtlasWriteEnvelope.uuid(datasetId), afterOperationId.map(AtlasWriteEnvelope.uuid) ?? true,
              (1...128).contains(limit) else { throw AtlasQueueError.invalidIdentifier }
        let folder = root.appendingPathComponent(datasetId, isDirectory: true)
        guard files.fileExists(atPath: folder.path) else { return [] }
        let page = try pendingFiles(folder).filter { url in
            afterOperationId.map { url.deletingPathExtension().lastPathComponent > $0 } ?? true
        }.prefix(limit)
        return try page.map { url in
            Pending(operationId: url.deletingPathExtension().lastPathComponent,
                    encrypted: try readEnvelopeBytes(url))
        }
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
