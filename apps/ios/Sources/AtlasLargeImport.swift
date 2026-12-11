import Foundation
import CryptoKit

enum AtlasLargeImport {
    static let sectionSize=32_768
    static let maxBytes=64*sectionSize
    static func plan<Payload:Encodable>(kind:String,payload:Payload,id:String=UUID().uuidString.lowercased()) throws -> [AtlasWriteIntent] {
        guard kind=="budget" || kind=="transactions",AtlasWriteEnvelope.uuid(id) else{throw AtlasQueueError.invalidEnvelope}
        let body=try JSONEncoder().encode(payload)
        guard !body.isEmpty,body.count<=maxBytes else{throw AtlasQueueError.oversized}
        let hash=SHA256.hash(data:body).map{String(format:"%02x",$0)}.joined()
        let count=(body.count+sectionSize-1)/sectionSize
        let common:[String:AtlasRecordValue]=["batch":.text(id),"kind":.text(kind),"digest":.text(hash),"total":.number(Double(count))]
        var result:[AtlasWriteIntent]=[]
        for i in 0..<count{
            var part=common
            let lo=i*sectionSize, hi=min(lo+sectionSize,body.count)
            part["index"] = .number(Double(i))
            part["base64"] = .text(body[lo..<hi].base64EncodedString())
            result.append(.stageImportPart(part))
        }
        result.append(.commitLargeImport(common))
        return result
    }
}
