import Foundation

@main enum VerifyDraftIntegration {
    static func main() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let cloud = directory.appendingPathComponent("simulated", isDirectory: true)
        try FileManager.default.createDirectory(at: cloud, withIntermediateDirectories: true)
        let queueFolder = directory.appendingPathComponent("queue", isDirectory: true)
        let queue = AtlasPendingQueue(root: queueFolder)
        let phrase = "phrase de test interop Atlas"
        let dataset = "e16a36d1-457a-4f20-8c4c-f7a17bcb9cdb"
        let foreign = "72ecbcac-56af-44fb-aa98-c9ddaf535263"
        let operation = "cf6b288f-2118-41bd-b563-414a4a232128"
        let mutation = AtlasWriteIntent.budget(.init(account: "Fictif", date: "2026-12-11",
             merchant: "Dépense confidentielle", amountCents: -2199, category: "Courses", nature: "Variable", note: nil))
        let pending = try await queue.enqueue(mutation, datasetId: dataset, operationId: operation, phrase: phrase)
        let opened = try AtlasWriteCrypto.open(pending.encrypted, phrase: phrase)
        let draftSource = AtlasSyncSource(bookmark: Data([1]), filename: "Atlas-Perso.atlasenc", folder: true)
        let explicitOptIn = draftSource.writeBinding(for: dataset)
        var restored: AtlasSyncSource?
        do {
            try draftSource.withAuthorizedRoot(resolve: { _ in (cloud, true) },
                start: { _ in false }, stop: { _ in fatalError("Denied scope stopped") },
                persist: { _ in fatalError("Denied scope was renewed") },
                read: { try AtlasMobileInboxTransport.send(pending, scopedFolder: $0) })
            fatalError("Inbox allowed without scope")
        } catch AtlasSyncError.access {}
        let afterDenial = try await queue.pending(datasetId: dataset)
        precondition(afterDenial == [pending])
        precondition(!FileManager.default.fileExists(atPath: cloud.appendingPathComponent("Atlas-Entrantes").path))
        try draftSource.withAuthorizedRoot(resolve: { _ in (cloud, true) },
            start: { $0 == cloud }, stop: { _ in }, reissue: { _ in Data([2]) },
            persist: { source in
                precondition(source.writeBinding(for: dataset) == explicitOptIn)
                precondition(source.writeBinding(for: foreign) != explicitOptIn)
                restored = source
            },
            read: { try AtlasMobileInboxTransport.send(pending, scopedFolder: $0) })
        let renewed = restored!
        let unrelated = AtlasSyncSource(bookmark: renewed.bookmark, filename: renewed.filename, folder: true)
        precondition(unrelated.writeBinding(for: dataset) != explicitOptIn)
        try renewed.withAuthorizedRoot(resolve: { _ in (cloud, false) }, start: { $0 == cloud },
            stop: { _ in }, persist: { _ in fatalError("Fresh bookmark needlessly renewed") },
            read: { try AtlasMobileInboxTransport.send(pending, scopedFolder: $0) })
        let afterRenewal = try await queue.pending(datasetId: dataset)
        precondition(afterRenewal == [pending], "Publication cannot acknowledge a local queued mutation")
        let dest = cloud.appendingPathComponent("Atlas-Entrantes").appendingPathComponent(operation + ".atlasop")
        let bytes = try Data(contentsOf: dest)
        precondition(bytes == pending.encrypted)
        let different = try AtlasWriteCrypto.seal(opened, phrase: phrase)
        do {
            try AtlasMobileInboxTransport.send(.init(operationId: operation, encrypted: different), scopedFolder: cloud)
            preconditionFailure("Accepted same-ID replacement")
        } catch AtlasQueueError.invalidEnvelope {}
        let after = try Data(contentsOf: dest)
        precondition(after == bytes)
        let list = try FileManager.default.contentsOfDirectory(atPath: dest.deletingLastPathComponent().path)
        precondition(list == [dest.lastPathComponent])
        func capability(_ dataset: String, _ state: String? = nil, revision: Int = 0, device: String? = nil) throws -> AtlasMobileWriteCapability {
            let receipt: [String: Any]
            switch state {
            case "applied": receipt = ["state": "applied", "record": ["id": "test"]]
            case "conflict": receipt = ["state": "conflict", "fields": [["field": "amountCents", "current": -2199, "proposed": -2300]]]
            case "rejected": receipt = ["state": "rejected", "code": "invalid"]
            default: receipt = [:]
            }
            let rows = state != nil ? [["operationId": operation, "deviceId": device ?? opened.deviceId, "revision": revision, "receipt": receipt]] : []
            let raw = try JSONSerialization.data(withJSONObject: ["datasetId": dataset, "protocolVersion": 1, "receipts": rows])
            return try JSONDecoder().decode(AtlasMobileWriteCapability.self, from: raw)
        }
        let wrongDevice = try await queue.resolve(authenticated: capability(dataset, "applied", revision: 1, device: foreign), phrase: phrase)
        let wrongDataset = try await queue.resolve(authenticated: capability(foreign, "applied", revision: 1), phrase: phrase)
        let conflict = try await queue.resolve(authenticated: capability(dataset, "conflict", revision: 2), phrase: phrase)
        precondition(wrongDevice.resolved.isEmpty && wrongDataset.resolved.isEmpty && conflict.conflicts[operation] == ["amountCents"])
        let reconstructed = AtlasPendingQueue(root: queueFolder)
        let missingEarlier = try await reconstructed.resolve(authenticated: capability(dataset), phrase: phrase)
        let earlier = try await reconstructed.resolve(authenticated: capability(dataset, "applied", revision: 1), phrase: phrase)
        let wrongPhrase = try await reconstructed.resolve(authenticated: capability(dataset, "applied", revision: 3), phrase: "wrong valid-length phrase")
        precondition(missingEarlier == earlier && earlier == wrongPhrase)
        let count = try await reconstructed.count(datasetId: dataset)
        precondition(count == 1)
        let accepted = try await reconstructed.resolve(authenticated: capability(dataset, "applied", revision: 3), phrase: phrase)
        let remaining = try await reconstructed.count(datasetId: dataset)
        precondition(accepted.resolved == [operation] && remaining == 0)
        precondition(FileManager.default.fileExists(atPath: dest.path), "iPhone may not delete published payload")
        let cash = AtlasWriteIntent.cash(.init(transaction_type: "deposit", date: "2026-12-11",
             from_account_id: nil, to_account_id: "a", security_id: nil, amount: 125.32, note: nil))
        _ = try await reconstructed.enqueue(cash, datasetId: dataset, operationId: operation, phrase: phrase)
        let reopenedQueue = AtlasPendingQueue(root: queueFolder)
        let page = try await reopenedQueue.recentTransactions(authenticated: capability(dataset), phrase: phrase)
        precondition(page.rows.count == 1 && page.rows[0].scope == ["a"] && page.rows[0].amount == 125.32 && page.rows[0].status == .pending)
        let foreignPage = try await reopenedQueue.recentTransactions(authenticated: capability(foreign), phrase: phrase)
        let wrongKeyPage = try await reopenedQueue.recentTransactions(authenticated: capability(dataset), phrase: "wrong valid-length phrase")
        let appliedPage = try await reopenedQueue.recentTransactions(authenticated: capability(dataset, "applied", revision: 1), phrase: phrase)
        precondition(foreignPage.rows.isEmpty && wrongKeyPage.rows.isEmpty && appliedPage.rows.isEmpty)
        _ = try await reopenedQueue.resolve(authenticated: capability(dataset, "rejected", revision: 2), phrase: phrase)
        let rejectedPage = try await reopenedQueue.recentTransactions(authenticated: capability(dataset), phrase: phrase)
        precondition(rejectedPage.rows.first?.status == .rejected)
        let protectedCount = try await reopenedQueue.count(datasetId: dataset)
        precondition(protectedCount == 1)
        print("Draft integration verified: coordinated no-replacement write, authentic matching receipt only, persistent unresolved conflict; denied scope and bookmark renewal preserve queued bytes, no cloud touched.")
    }
}
