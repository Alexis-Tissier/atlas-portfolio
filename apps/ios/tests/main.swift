import Foundation

let url=URL(fileURLWithPath:CommandLine.arguments[1])
let bytes=try Data(contentsOf:url)
let snap=try AtlasCrypto.decode(bytes,password:"atlas-demo-2026")
precondition(snap.total == 1200 && snap.movements.count == 1)
do { _=try AtlasCrypto.decode(bytes,password:"wrong");fatalError("Wrong password accepted") } catch {}
var changed=bytes
changed[changed.count-1] ^= 1
do { _=try AtlasCrypto.decode(changed,password:"atlas-demo-2026");fatalError("Tampered data accepted") } catch {}
print("Cross-platform AES-GCM / PBKDF2 verification passed")
