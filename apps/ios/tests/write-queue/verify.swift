import Foundation

@main enum VerifyAtlasWriteQueue {
    static func main() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let fixtureInput = URL(fileURLWithPath: CommandLine.arguments[1])
        let fixtureOutput = URL(fileURLWithPath: CommandLine.arguments[2])
        let phrase = "phrase de test interop Atlas"
        let dataset = "e16a36d1-457a-4f20-8c4c-f7a17bcb9cdb"
        let operation = "cf6b288f-2118-41bd-b563-414a4a232128"
        let otherDataset = "72ecbcac-56af-44fb-aa98-c9ddaf535263"
        let mutation = AtlasWriteIntent.budget(.init(account: "Fictif", date: "2026-12-11",
             merchant: "Dépense confidentielle", amountCents: -2199, category: "Courses", nature: "Variable", note: nil))
        let queue = AtlasPendingQueue(root: directory)
        let published = try await queue.enqueue(mutation, datasetId: dataset, operationId: operation, phrase: phrase)
        precondition(published.encrypted.range(of: Data("Dépense confidentielle".utf8)) == nil)
        let opened = try AtlasWriteCrypto.open(published.encrypted, phrase: phrase)
        precondition(opened.mutation == mutation && opened.operationId == operation)
        try published.encrypted.write(to: fixtureOutput)
        let recovered = AtlasPendingQueue(root: directory)
        let pending = try await recovered.pending(datasetId: dataset)
        let isolated = try await recovered.pending(datasetId: otherDataset)
        let retry = try await recovered.enqueue(mutation, datasetId: dataset, operationId: operation, phrase: phrase)
        precondition(pending == [published] && isolated.isEmpty && retry == published)
        let next = "df6b288f-2118-41bd-b563-414a4a232128"
        _ = try await recovered.enqueue(mutation, datasetId: dataset, operationId: next, after: operation, phrase: phrase)
        let page1 = try await recovered.pending(datasetId: dataset, limit: 1)
        let page2 = try await recovered.pending(datasetId: dataset, afterOperationId: operation, limit: 1)
        precondition(page1.map(\.operationId) == [operation] && page2.map(\.operationId) == [next])
        let nextOpened = try AtlasWriteCrypto.open(page2[0].encrypted, phrase: phrase)
        precondition(opened.deviceId == nextOpened.deviceId && nextOpened.after == operation)
        var corrupt = published.encrypted
        corrupt[corrupt.index(before: corrupt.endIndex)] ^= 1
        do { _ = try AtlasWriteCrypto.open(corrupt, phrase: phrase); preconditionFailure("Accepted tampering") }
        catch AtlasQueueError.invalidCiphertext { }
        do { _ = try AtlasWriteCrypto.open(published.encrypted, phrase: "invalid wrong phrase"); preconditionFailure("Accepted wrong phrase") }
        catch AtlasQueueError.invalidCiphertext { }
        let forged = AtlasWriteIntent.budget(.init(account: "Fictif", date: "2026-12-11",
            merchant: "Duplicate ID", amountCents: -500, category: "Courses", nature: "Variable", note: nil))
        do { _ = try await recovered.enqueue(forged, datasetId: dataset, operationId: operation, phrase: phrase); preconditionFailure("Overwrote unconfirmed request") }
        catch AtlasQueueError.invalidEnvelope { }
        let python = try AtlasWriteCrypto.open(Data(contentsOf: fixtureInput), phrase: phrase)
        precondition(python.mutation == mutation && python.operationId == operation && python.datasetId == dataset)
        print("Encrypted queue verifies restart, dataset isolation, idempotency, pagination, tampering, Python→Swift.")
    }
}
