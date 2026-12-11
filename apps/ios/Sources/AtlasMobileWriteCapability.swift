import Foundation

/// Present only in a compatible, authenticated Windows snapshot.
struct AtlasMobileWriteCapability: Codable, Equatable {
    let datasetId: String
    let protocolVersion: Int
    let receipts: [AtlasMobileReceipt]

    private enum Key: CodingKey { case datasetId, protocolVersion, receipts }

    // A malformed or future capability must disable writes, not block reading the
    // rest of an otherwise valid snapshot.
    init(from decoder: Decoder) throws {
        if let c = try? decoder.container(keyedBy: Key.self),
           let id = try? c.decode(String.self, forKey: .datasetId),
           let version = try? c.decode(Int.self, forKey: .protocolVersion),
           let entries = try? c.decode([AtlasMobileReceipt].self, forKey: .receipts) {
            datasetId = id; protocolVersion = version; receipts = entries
        } else {
            datasetId = ""; protocolVersion = 0; receipts = []
        }
    }

    var valid: Bool {
        guard AtlasWriteEnvelope.uuid(datasetId), protocolVersion == 1, receipts.count <= 10_000 else { return false }
        let grouped = Dictionary(grouping: receipts, by: { $0.deviceId + "/" + $0.operationId })
        return receipts.allSatisfy(\.valid) && grouped.values.allSatisfy { $0.count == 1 }
    }
}

struct AtlasMobileReceipt: Codable, Equatable {
    struct Result: Codable, Equatable {
        enum State: String, Codable { case applied, conflict, rejected }
        struct ConflictField: Codable, Equatable {
            let field: String
            // Current/proposed values remain in the authenticated snapshot. This
            // draft only surfaces field names, never chooses a conflict winner.
        }

        let state: State
        let fields: [ConflictField]?
        let code: String?
    }

    let operationId: String
    let deviceId: String
    let revision: Int
    let receipt: Result

    var valid: Bool {
        AtlasWriteEnvelope.uuid(operationId) && AtlasWriteEnvelope.uuid(deviceId) && revision >= 0 &&
          (receipt.fields?.count ?? 0) <= 64 && (receipt.fields?.allSatisfy { !$0.field.isEmpty && $0.field.utf8.count <= 150 } ?? true)
    }
}
