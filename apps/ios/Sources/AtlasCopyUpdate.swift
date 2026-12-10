import Foundation

enum AtlasCopyUpdate {
    static func acceptableFilename(_ name: String) -> Bool {
        !name.isEmpty && name.utf8.count <= 220 && !name.hasPrefix(".") &&
        !name.contains("/") && !name.contains("\\") &&
        !name.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) &&
        name.lowercased().hasSuffix(".atlasenc")
    }
    static func acceptable(_ next: AtlasSnapshot, after previous: AtlasSnapshot) -> Bool {
        let clock = ISO8601DateFormatter()
        guard next.version >= previous.version,
              let a = clock.date(from: next.created),
              let b = clock.date(from: previous.created) else { return false }
        return a > b
    }
}

