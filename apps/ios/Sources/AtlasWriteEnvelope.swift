import Foundation
import CryptoKit
import CommonCrypto
import Security

enum AtlasQueueError: Error, Equatable {
    case invalidIdentifier, invalidCiphertext, invalidPhrase, invalidEnvelope
    case oversized, isolatedDataset, readFailed, noEntropy
}

struct AtlasWriteEnvelope: Codable, Equatable {
    let version: Int
    let datasetId: String
    let deviceId: String
    let operationId: String
    let after: String?
    let mutation: AtlasWriteIntent

    init(datasetId: String, deviceId: String, operationId: String, after: String?, mutation: AtlasWriteIntent) throws {
        self.version = 1
        self.datasetId = datasetId
        self.deviceId = deviceId
        self.operationId = operationId
        self.after = after
        self.mutation = mutation
        try validate()
    }

    static func uuid(_ value: String) -> Bool {
        guard let id = UUID(uuidString: value) else { return false }
        return id.uuidString.lowercased() == value
    }

    func validate() throws {
        guard version == 1, Self.uuid(datasetId), Self.uuid(deviceId), Self.uuid(operationId),
              after.map({ Self.uuid($0) && $0 != operationId }) ?? true else {
            throw AtlasQueueError.invalidIdentifier
        }
    }
}

enum AtlasWriteCrypto {
    static let magic = Data("ATLASE01".utf8)
    static let domain = Array("atlas/mobile-inbox/v1\0".utf8)
    static let limit = 64 * 1024
    static let overhead = 8 + 16 + 12 + 16

    static func seal(_ envelope: AtlasWriteEnvelope, phrase: String) throws -> Data {
        try envelope.validate()
        let plaintext = try JSONEncoder().encode(envelope)
        guard plaintext.count <= limit else { throw AtlasQueueError.oversized }
        var salt = [UInt8](repeating: 0, count: 16)
        let random = salt.withUnsafeMutableBytes { raw in
            guard let pointer = raw.baseAddress else { return errSecAllocate }
            return SecRandomCopyBytes(kSecRandomDefault, raw.count, pointer)
        }
        guard random == errSecSuccess else { throw AtlasQueueError.noEntropy }
        let key = try derive(phrase, salt: salt)
        let sealed = try AES.GCM.seal(plaintext, using: key, authenticating: magic)
        guard let combined = sealed.combined else { throw AtlasQueueError.invalidCiphertext }
        return magic + Data(salt) + combined
    }

    static func open(_ input: Data, phrase: String) throws -> AtlasWriteEnvelope {
        guard input.count >= overhead, input.count <= overhead + limit, input.prefix(8) == magic else {
            throw AtlasQueueError.invalidCiphertext
        }
        let salt = Array(input.dropFirst(8).prefix(16))
        let key = try derive(phrase, salt: salt)
        let plaintext: Data
        do {
            let box = try AES.GCM.SealedBox(combined: Data(input.dropFirst(24)))
            plaintext = try AES.GCM.open(box, using: key, authenticating: magic)
        } catch { throw AtlasQueueError.invalidCiphertext }
        let envelope = try JSONDecoder().decode(AtlasWriteEnvelope.self, from: plaintext)
        try envelope.validate()
        return envelope
    }

    private static func derive(_ phrase: String, salt: [UInt8]) throws -> SymmetricKey {
        guard phrase.unicodeScalars.count >= 16, phrase.utf8.count <= 1024, salt.count == 16 else {
            throw AtlasQueueError.invalidPhrase
        }
        var secret = Array(phrase.utf8)
        let saltWithDomain = domain + salt
        var bytes = [UInt8](repeating: 0, count: 32)
        defer {
            for i in secret.indices { secret[i] = 0 }
            for i in bytes.indices { bytes[i] = 0 }
        }
        let status = bytes.withUnsafeMutableBufferPointer { output in
            secret.withUnsafeBytes { pass in
                saltWithDomain.withUnsafeBufferPointer { fullSalt in
                    CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2),
                        pass.baseAddress?.assumingMemoryBound(to: CChar.self), pass.count,
                        fullSalt.baseAddress, fullSalt.count, CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
                        600_000, output.baseAddress, output.count)
                }
            }
        }
        guard status == kCCSuccess else { throw AtlasQueueError.invalidPhrase }
        return SymmetricKey(data: Data(bytes))
    }
}
