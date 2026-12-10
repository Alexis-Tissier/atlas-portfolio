import Foundation

let url=URL(fileURLWithPath:CommandLine.arguments[1])
let bytes=try Data(contentsOf:url)
let snap=try AtlasCrypto.decode(bytes,password:"atlas-demo-2026")
precondition(snap.total == 1200 && snap.movements.count == 1)
do { _=try AtlasCrypto.decode(bytes,password:"wrong");fatalError("Wrong password accepted") } catch {}
var changed=bytes
changed[changed.count-1] ^= 1
do { _=try AtlasCrypto.decode(changed,password:"atlas-demo-2026");fatalError("Tampered data accepted") } catch {}
if CommandLine.arguments.count > 2 {
    let v2 = try AtlasCrypto.decode(Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[2])), password: "atlas-test-fixture")
    precondition(v2.version == 2 && abs(v2.total - 9622.5) < 0.0001)
    precondition(v2.extras?.trades.count == 5 && v2.extras?.assets.count == 3)
    precondition(v2.extras?.performance["b"]?.realized == 36 && v2.extras?.accountHistory[""]?.count == 5)
    precondition(v2.movements.first(where: { $0.merchant == "Livret A" })?.nature == "Transfert")
}
print("Cross-platform AES-GCM / PBKDF2 verification passed")
