import Foundation
import SQLite3

// Keep only the authenticated encrypted envelope on disk. No plaintext financial database.
final class LocalVault {
    private let url: URL
    init() throws {
        #if DEBUG
        let label = ProcessInfo.processInfo.arguments.contains("--atlas-vault-test") ? "Atlas-Vault-Integration-Test" : "Atlas"
        #else
        let label = "Atlas"
        #endif
        let dir = try FileManager.default.url(for:.applicationSupportDirectory, in:.userDomainMask, appropriateFor:nil, create:true).appendingPathComponent(label,isDirectory:true)
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true,attributes:[.protectionKey:FileProtectionType.complete])
        var protectedDir = dir
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try protectedDir.setResourceValues(values)
        url = dir.appendingPathComponent("atlas-mobile.sqlite")
    }
    private func access<T>(_ action:(OpaquePointer) throws -> T) throws -> T {
        var db:OpaquePointer?
        guard sqlite3_open_v2(url.path,&db,SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX,nil) == SQLITE_OK, let db else {
            if let db { sqlite3_close(db) }
            throw AtlasError.storage
        }
        defer { sqlite3_close(db) }
        try FileManager.default.setAttributes([.protectionKey:FileProtectionType.complete],ofItemAtPath:url.path)
        guard sqlite3_exec(db,"CREATE TABLE IF NOT EXISTS vault(id INTEGER PRIMARY KEY CHECK(id=1), payload BLOB NOT NULL)",nil,nil,nil) == SQLITE_OK else { throw AtlasError.storage }
        return try action(db)
    }
    func read() throws -> Data? {
        try access { db in
            var stmt:OpaquePointer?
            guard sqlite3_prepare_v2(db,"SELECT payload FROM vault WHERE id=1",-1,&stmt,nil)==SQLITE_OK else { throw AtlasError.storage }
            defer { sqlite3_finalize(stmt) }
            let rc = sqlite3_step(stmt)
            if rc == SQLITE_DONE { return nil }
            guard rc == SQLITE_ROW, let bytes = sqlite3_column_blob(stmt,0) else { throw AtlasError.storage }
            let count = Int(sqlite3_column_bytes(stmt,0))
            guard count > 0, count <= AtlasCrypto.maximum else { throw AtlasError.invalid }
            return Data(bytes:bytes,count:count)
        }
    }
    func clear() throws {
        try access { db in
            guard sqlite3_exec(db,"DELETE FROM vault WHERE id=1",nil,nil,nil)==SQLITE_OK else { throw AtlasError.storage }
        }
    }
    func write(_ data:Data) throws {
        try access { db in
            var stmt:OpaquePointer?
            guard sqlite3_prepare_v2(db,"INSERT INTO vault(id,payload) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",-1,&stmt,nil)==SQLITE_OK else { throw AtlasError.storage }
            defer { sqlite3_finalize(stmt) }
            let transient = unsafeBitCast(-1,to:sqlite3_destructor_type.self)
            let rc = data.withUnsafeBytes { sqlite3_bind_blob(stmt,1,$0.baseAddress,Int32(data.count),transient) }
            guard rc==SQLITE_OK,sqlite3_step(stmt)==SQLITE_DONE else { throw AtlasError.storage }
        }
    }
}
