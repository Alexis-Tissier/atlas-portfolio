import Foundation
import Security
import OSLog

enum AtlasKeychain {
    private static let log = Logger(subsystem: "com.atlasportfolio.mobile", category: "keychain")
    private static let service = "com.atlasportfolio.mobile.unlock"
    private static var account: String {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--atlas-vault-test") { return "fixture" }
        #endif
        return "atlas-local"
    }
    private static var item: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: account,
         kSecAttrSynchronizable as String: false]
    }
    static func read() -> String? {
        var query = item
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    @discardableResult static func save(_ phrase: String) -> Bool {
        guard !phrase.isEmpty else { return false }
        let data = Data(phrase.utf8)
        let updates: [String: Any] = [kSecValueData as String: data,
                                       kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        let result = SecItemUpdate(item as CFDictionary, updates as CFDictionary)
        if result == errSecSuccess { return true }
        guard result == errSecItemNotFound else {
            log.error("Keychain update unavailable: \(result, privacy: .public)")
            return false
        }
        let inserted = SecItemAdd(item.merging(updates) { _, rhs in rhs } as CFDictionary, nil)
        if inserted != errSecSuccess { log.error("Keychain add unavailable: \(inserted, privacy: .public)") }
        return inserted == errSecSuccess
    }
    @discardableResult static func clear() -> Bool {
        let result = SecItemDelete(item as CFDictionary)
        return result == errSecSuccess || result == errSecItemNotFound
    }
}
