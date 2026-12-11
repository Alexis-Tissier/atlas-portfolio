import Foundation

@main enum VerifyEditBudget {
    static func main() async throws {
        let dataset = "e16a36d1-457a-4f20-8c4c-f7a17bcb9cdb"
        let operation = "cf6b288f-2118-41bd-b563-414a4a232128"
        let oldRecord = AtlasBudgetEditRecord.Fields(note: "", categoryOverride: "", natureOverride: "Fixe")
        let updated = AtlasBudgetEditRecord.Fields(note: "note test", categoryOverride: "", natureOverride: "")
        guard let patch = oldRecord.patch(id: "row", to: updated) else { fatalError("missing patch") }
        precondition(patch.expected == ["note":"", "natureOverride":"Fixe"])
        precondition(patch.changes == ["note":"note test", "natureOverride":""])
        precondition(oldRecord.patch(id: "row", to: oldRecord) == nil)
        let mutation = AtlasWriteIntent.budgetPatch(patch)
        let encoded = try JSONEncoder().encode(mutation)
        let result = try JSONSerialization.jsonObject(with: encoded) as! [String:Any]
        precondition(result["type"] as? String == "patch_record")
        let round = try JSONDecoder().decode(AtlasWriteIntent.self, from: encoded)
        precondition(round == mutation)
        let expected = AtlasBudgetEditRecord.DeleteExpected(note: "", categoryOverride: "", natureOverride: "Fixe",
            date: "2026-12-11", merchant: "Dépense fictive", account: "Courant", amountCents: -1234)
        let deletion = try JSONEncoder().encode(AtlasWriteIntent.budgetDelete(.init(collection: "budget", id: "row", expected: expected)))
        let deleteJSON = try JSONSerialization.jsonObject(with: deletion) as! [String:Any]
        precondition(deleteJSON["type"] as? String == "delete_record")
        let payload = deleteJSON["payload"] as! [String:Any]
        precondition((payload["expected"] as? [String:Any])?["amountCents"] as? Int == -1234)
        precondition(AtlasBudgetEditRecord(fields: oldRecord, canDelete: false, deleteExpected: expected).confirmedDelete == nil)
        precondition(AtlasBudgetEditRecord(fields: updated, canDelete: true, deleteExpected: expected).confirmedDelete == nil)
        let phrase = "phrase de test interop Atlas"
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let queue = AtlasPendingQueue(root: folder)
        let pending = try await queue.enqueue(mutation, datasetId: dataset, operationId: operation, phrase: phrase)
        let envelope = try AtlasWriteCrypto.open(pending.encrypted, phrase: phrase)
        func capability(_ features: Bool) throws -> AtlasMobileWriteCapability {
            var obj: [String:Any] = ["datasetId": dataset, "protocolVersion": 1, "receipts": [
                ["operationId": operation, "deviceId": envelope.deviceId, "revision": 1,
                 "receipt": ["state": "conflict", "fields": [["field": "note", "current": "SERVER CURRENT TEST", "proposed": "SERVER PROPOSED TEST"]]]]
            ]]
            if features { obj["features"] = ["budget_edit_v1"] }
            return try JSONDecoder().decode(AtlasMobileWriteCapability.self, from: JSONSerialization.data(withJSONObject: obj))
        }
        let unresolvedOperation = "4e6b288f-2118-41bd-b563-414a4a232128"
        _ = try await queue.enqueue(mutation, datasetId: dataset, operationId: unresolvedOperation, phrase: phrase)
        let old = try capability(false)
        let current = try capability(true)
        precondition(old.valid && !old.canEditBudget && current.canEditBudget)
        let progress = try await queue.resolve(authenticated: current, phrase: phrase)
        precondition(progress.budgetConflicts["row"]?.fields.first?.current == .text("SERVER CURRENT TEST"))
        precondition(progress.budgetConflicts["row"]?.fields.first?.proposed == .text("SERVER PROPOSED TEST"))
        let marker = folder.appendingPathComponent(dataset).appendingPathComponent("Receipts").appendingPathComponent(operation + ".json")
        let metadata = try String(contentsOf: marker, encoding: .utf8)
        precondition(!metadata.contains("SERVER CURRENT TEST") && !metadata.contains("SERVER PROPOSED TEST"))
        do {
            try await queue.keepPCVersion(authenticated: current, budgetId: "row", operationId: unresolvedOperation, revision: 1, phrase: phrase)
            preconditionFailure("An unacknowledged operation was classified")
        } catch AtlasQueueError.invalidEnvelope {}
        do {
            try await queue.keepPCVersion(authenticated: current, budgetId: "other", operationId: operation, revision: 1, phrase: phrase)
            preconditionFailure("The wrong record was classified")
        } catch AtlasQueueError.invalidEnvelope {}
        let cloud = folder.appendingPathComponent("simulated-cloud")
        try FileManager.default.createDirectory(at: cloud, withIntermediateDirectories: true)
        let published = cloud.appendingPathComponent(operation + ".atlasop")
        try pending.encrypted.write(to: published)
        try await queue.keepPCVersion(authenticated: current, budgetId: "row", operationId: operation, revision: 1, phrase: phrase)
        let relaunched = AtlasPendingQueue(root: folder)
        let refreshed = try await relaunched.resolve(authenticated: current, phrase: phrase)
        let count = try await relaunched.count(datasetId: dataset)
        let publishedBytes = try Data(contentsOf: published)
        precondition(refreshed.dismissed == [operation] && refreshed.budgetConflicts.isEmpty && refreshed.conflicts.isEmpty)
        precondition(count == 2 && count - refreshed.dismissed.count == 1)
        precondition(publishedBytes == pending.encrypted)
        let confirmed = try await relaunched.pending(datasetId: dataset)
        precondition(confirmed.count == 2 && confirmed.first { $0.operationId == operation } == pending)
        print("Verified budget wire types, authenticated conflict projection and local-only classification.")
    }
}
