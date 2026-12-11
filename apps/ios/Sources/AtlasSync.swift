import BackgroundTasks
import CryptoKit
import Foundation

struct AtlasSyncSource: Codable, Equatable, Sendable {
    let bookmark: Data
    let filename: String
    let folder: Bool

    static func make(from url: URL, filename: String? = nil) throws -> Self {
        let name = filename ?? url.lastPathComponent
        guard valid(name) else { throw AtlasSyncError.name }
        guard url.startAccessingSecurityScopedResource() else { throw AtlasSyncError.access }
        defer { url.stopAccessingSecurityScopedResource() }
        let bookmark = try url.bookmarkData(options: [.minimalBookmark], includingResourceValuesForKeys: nil, relativeTo: nil)
        return Self(bookmark: bookmark, filename: name, folder: filename != nil)
    }

    static func valid(_ name: String) -> Bool {
        AtlasCopyUpdate.acceptableFilename(name)
    }
}

enum AtlasSyncError: LocalizedError {
    case name, access, downloading, unavailable
    var errorDescription: String? {
        switch self {
        case .name: return "Choisis le nom d’un fichier .atlasenc dans ce dossier."
        case .access: return "L’accès à la source a expiré. Sélectionne à nouveau le fichier ou le dossier dans Fichiers."
        case .downloading: return "iCloud prépare le téléchargement. La copie locale reste disponible."
        case .unavailable: return "La source est indisponible. La copie locale n’a pas changé."
        }
    }
}

actor AtlasFileSync {
    static let shared = AtlasFileSync()
    static let identifier = "com.atlasportfolio.mobile.file-refresh"
    static let interval: TimeInterval = 600

    enum Outcome: Equatable, Sendable {
        case notConfigured, unchanged, staged, downloading, unavailable(String)
    }

    private(set) var sourceLastModified: Date?

    func lastReadDate() -> Date? { sourceLastModified }

    private func resetReadDate() { sourceLastModified = nil }



    private func dir() throws -> URL {
        let fm = FileManager.default
        var root = try fm.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("AtlasFileSync", isDirectory: true)
        try fm.createDirectory(at: root, withIntermediateDirectories: true,
                               attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        var metadata = URLResourceValues()
        metadata.isExcludedFromBackup = true
        try root.setResourceValues(metadata)
        return root
    }

    private func item(_ name: String) throws -> URL { try dir().appendingPathComponent(name) }

    func source() -> AtlasSyncSource? {
        guard let url = try? item("source.json"), let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(AtlasSyncSource.self, from: data)
    }

    func follow(_ source: AtlasSyncSource, accepted: Data? = nil) throws {
        guard AtlasSyncSource.valid(source.filename) else { throw AtlasSyncError.name }
        if self.source() != source {
            resetReadDate()
            try? FileManager.default.removeItem(at: item("pending.atlasenc"))
            try? FileManager.default.removeItem(at: item("accepted.sha256"))
        }
        try JSONEncoder().encode(source).write(to: item("source.json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        if let accepted { try markHandled(accepted) }
    }

    func stop() {
        resetReadDate()
        for name in ["source.json", "pending.atlasenc", "accepted.sha256"] {
            try? FileManager.default.removeItem(at: item(name))
        }
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.identifier)
    }

    func scheduleIfPossible() {
        guard source() != nil else { return }
        BGTaskScheduler.shared.getPendingTaskRequests { requests in
            guard !requests.contains(where: { $0.identifier == Self.identifier }) else { return }
            Task { await self.submitIfStillFollowing() }
        }
    }

    private func submitIfStillFollowing() {
        guard source() != nil else { return }
        let request = BGAppRefreshTaskRequest(identifier: Self.identifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: Self.interval)
        try? BGTaskScheduler.shared.submit(request)
    }

    func loadCandidate() -> Data? {
        guard let url = try? item("pending.atlasenc") else { return nil }
        guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
              size <= AtlasCrypto.maximum, size >= 51 else { return nil }
        return try? Data(contentsOf: url)
    }

    func markHandled(_ data: Data) throws {
        let digest = Data(SHA256.hash(data: data))
        try digest.write(to: item("accepted.sha256"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        if loadCandidate() == data { try FileManager.default.removeItem(at: item("pending.atlasenc")) }
    }

    #if ATLAS_DRAFT_SYNC_UPLOADS
    func publishWriteIntent(_ pending: AtlasPendingQueue.Pending, expected: AtlasSyncSource) throws {
        try Task.checkCancellation()
        guard expected.folder, source() == expected else { throw AtlasSyncError.access }
        var stale = false
        let folder = try URL(resolvingBookmarkData: expected.bookmark, options: [.withoutUI],
                             relativeTo: nil, bookmarkDataIsStale: &stale)
        guard !stale, folder.startAccessingSecurityScopedResource() else { throw AtlasSyncError.access }
        defer { folder.stopAccessingSecurityScopedResource() }
        try AtlasMobileInboxTransport.send(pending, scopedFolder: folder)
    }
    #endif

    func check() -> Outcome {
        resetReadDate()
        guard let source = source() else { return .notConfigured }
        do {
            try Task.checkCancellation()
            var stale = false
            let root = try URL(resolvingBookmarkData: source.bookmark, options: [.withoutUI], relativeTo: nil, bookmarkDataIsStale: &stale)
            guard !stale, root.startAccessingSecurityScopedResource() else { throw AtlasSyncError.access }
            defer { root.stopAccessingSecurityScopedResource() }
            let url = source.folder ? root.appendingPathComponent(source.filename, isDirectory: false) : root
            let candidate = try Self.readEnvelope(url)
            try Task.checkCancellation()
            sourceLastModified = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
            let digest = Data(SHA256.hash(data: candidate))
            let accepted = try? Data(contentsOf: item("accepted.sha256"))
            if accepted == digest || loadCandidate() == candidate { return .unchanged }
            try candidate.write(to: item("pending.atlasenc"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            return .staged
        } catch is CancellationError {
            return .unchanged
        } catch AtlasSyncError.downloading {
            return .downloading
        } catch let error as AtlasSyncError {
            return .unavailable(error.localizedDescription)
        } catch {
            return .unavailable(AtlasSyncError.unavailable.localizedDescription)
        }
    }

    static func readEnvelope(_ source: URL) throws -> Data {
        guard source.isFileURL, AtlasSyncSource.valid(source.lastPathComponent) else { throw AtlasSyncError.name }
        let metadata = try source.resourceValues(forKeys: [.isUbiquitousItemKey, .ubiquitousItemDownloadingStatusKey])
        if metadata.isUbiquitousItem == true,
           let status = metadata.ubiquitousItemDownloadingStatus, status != .current {
            try FileManager.default.startDownloadingUbiquitousItem(at: source)
            throw AtlasSyncError.downloading
        }
        var error: NSError?
        var read: Result<Data, Error> = .failure(AtlasSyncError.unavailable)
        NSFileCoordinator().coordinate(readingItemAt: source, options: [.withoutChanges], error: &error) { url in
            read = Result {
                let resource = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
                guard resource.isRegularFile == true, resource.isSymbolicLink != true,
                      let size = resource.fileSize, (51...AtlasCrypto.maximum).contains(size) else { throw AtlasError.invalid }
                let bytes = try Data(contentsOf: url)
                guard (51...AtlasCrypto.maximum).contains(bytes.count),
                      bytes.prefix(AtlasCrypto.magic.count) == AtlasCrypto.magic else { throw AtlasError.invalid }
                return bytes
            }
        }
        if let error { throw error }
        return try read.get()
    }
}
