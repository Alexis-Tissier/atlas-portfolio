import BackgroundTasks
import CryptoKit
import Foundation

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
        try storeSource(source)
        if let accepted { try markHandled(accepted) }
    }

    private func storeSource(_ source: AtlasSyncSource) throws {
        try JSONEncoder().encode(source).write(to: item("source.json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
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
        try expected.withAuthorizedRoot(persist: storeSource) { folder in
            try Task.checkCancellation()
            try AtlasMobileInboxTransport.send(pending, scopedFolder: folder)
        }
    }
    #endif

    func check() -> Outcome {
        resetReadDate()
        guard let source = source() else { return .notConfigured }
        do {
            try Task.checkCancellation()
            let result = try source.withAuthorizedRoot(persist: storeSource) { root in
                let url = try source.envelopeURL(in: root)
                let candidate = try Self.readEnvelope(url)
                let modified = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
                return (bytes: candidate, modified: modified)
            }
            try Task.checkCancellation()
            let candidate = result.bytes
            sourceLastModified = result.modified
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
        let metadata = try source.resourceValues(forKeys: [.isUbiquitousItemKey, .ubiquitousItemDownloadingStatusKey, .isSymbolicLinkKey])
        guard metadata.isSymbolicLink != true else { throw AtlasSyncError.access }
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
