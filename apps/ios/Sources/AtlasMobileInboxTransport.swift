import Foundation

enum AtlasMobileInboxTransport {
    private static let directory = "Atlas-Entrantes"

    /// Caller must already hold the exact selected folder's scoped access.
    /// No source snapshot writes and no deletion from the destination.
    static func send(_ pending: AtlasPendingQueue.Pending, scopedFolder: URL) throws {
        guard AtlasWriteEnvelope.uuid(pending.operationId), scopedFolder.isFileURL,
              (AtlasWriteCrypto.overhead...AtlasWriteCrypto.overhead + AtlasWriteCrypto.limit).contains(pending.encrypted.count),
              pending.encrypted.prefix(AtlasWriteCrypto.magic.count) == AtlasWriteCrypto.magic else {
            throw AtlasQueueError.invalidEnvelope
        }

        let fm = FileManager.default
        let inbox = scopedFolder.appendingPathComponent(directory, isDirectory: true)
        try coordinated(inbox) { coordinatedFolder in
            do {
                try fm.createDirectory(at: coordinatedFolder, withIntermediateDirectories: false)
            } catch {
                guard fm.fileExists(atPath: coordinatedFolder.path) else { throw error }
            }
            let meta = try coordinatedFolder.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            guard meta.isDirectory == true, meta.isSymbolicLink != true else { throw AtlasQueueError.readFailed }
        }

        let destination = inbox.appendingPathComponent(pending.operationId + ".atlasop")
        try coordinated(destination) { url in
            if fm.fileExists(atPath: url.path) { try requireIdentical(pending.encrypted, at: url); return }
            // A stable final name is never replaced. Windows ignores hidden .tmp
            // staging files, and the same-directory move is atomic.
            let temp = url.deletingLastPathComponent().appendingPathComponent(".stage-" + UUID().uuidString.lowercased() + ".tmp")
            defer { try? fm.removeItem(at: temp) }
            // File protection is for our local queue. A file-provider directory
            // may not support those attributes, and these bytes already use AEAD.
            try pending.encrypted.write(to: temp, options: .withoutOverwriting)
            do { try fm.moveItem(at: temp, to: url) }
            catch {
                guard fm.fileExists(atPath: url.path) else { throw error }
                try requireIdentical(pending.encrypted, at: url)
            }
        }
    }

    private static func requireIdentical(_ expected: Data, at url: URL) throws {
        let metadata = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey, .isUbiquitousItemKey, .ubiquitousItemDownloadingStatusKey])
        if metadata.isUbiquitousItem == true, let status = metadata.ubiquitousItemDownloadingStatus, status != .current {
            try FileManager.default.startDownloadingUbiquitousItem(at: url)
            throw AtlasQueueError.readFailed
        }
        guard metadata.isRegularFile == true, metadata.isSymbolicLink != true, metadata.fileSize == expected.count,
              try Data(contentsOf: url) == expected else { throw AtlasQueueError.invalidEnvelope }
    }

    private static func coordinated(_ url: URL, _ body: (URL) throws -> Void) throws {
        var coordinationError: NSError?
        var result: Result<Void, Error> = .failure(AtlasQueueError.readFailed)
        NSFileCoordinator().coordinate(writingItemAt: url, options: [], error: &coordinationError) { actual in
            result = Result { try body(actual) }
        }
        if let coordinationError { throw coordinationError }
        try result.get()
    }
}
