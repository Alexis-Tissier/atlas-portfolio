import Foundation
import CryptoKit
@main struct VerifyLargeImport {
    static func main() throws {
        let rows=(0..<221).map{n in ["date":"2026-10-10","merchant":"Transaction fictive \(n)",
                                      "detail":String(repeating:"étape",count:40)]}
        let plan=try AtlasLargeImport.plan(kind:"budget",payload:["rows":rows])
        precondition(plan.count>=3)
        var combined=Data()
        for (i,p) in plan.dropLast().enumerated() {
            guard case .stageImportPart(let m)=p,
                  let s=m["base64"]?.text,let data=Data(base64Encoded:s),
                  m["index"]?.number==Double(i) else{fatalError("Invalid fragment")}
            let check=try AtlasWriteEnvelope(datasetId:"11111111-1111-4111-8111-111111111111",
                 deviceId:"22222222-2222-4222-8222-222222222222",operationId:UUID().uuidString.lowercased(),
                 after:nil,mutation:p)
            let sealed=try AtlasWriteCrypto.seal(check,phrase:"atlas fictif phrase longue")
            let back=try AtlasWriteCrypto.open(sealed,phrase:"atlas fictif phrase longue")
            precondition(back==check)
            combined.append(data)
        }
        guard let final=plan.last, case .commitLargeImport(let meta)=final else {fatalError("No commit")}
        precondition(meta["digest"]?.text==SHA256.hash(data:combined).map{String(format:"%02x",$0)}.joined())
        let recovered=try JSONDecoder().decode([String:[[String:String]]].self,from:combined)
        precondition(recovered["rows"]==rows)
        print("Chiffrage de plusieurs tronçons, ordre, empreinte et validation vérifiés.")
    }
}
