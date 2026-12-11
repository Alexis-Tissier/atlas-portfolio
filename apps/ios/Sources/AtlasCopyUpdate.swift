import Foundation

enum AtlasCopyUpdate {
    static func acceptableFilename(_ name: String) -> Bool {
        !name.isEmpty && name.utf8.count <= 220 && !name.hasPrefix(".") &&
        !name.contains("/") && !name.contains("\\") &&
        !name.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) &&
        name.lowercased().hasSuffix(".atlasenc")
    }
    static func parseTimestamp(_ value: String) -> Date? {
        let clock = ISO8601DateFormatter()
        if let date = clock.date(from: value) { return date }
        clock.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return clock.date(from: value)
    }
    static func displayDate(_ date: Date) -> String {
        let format = DateFormatter()
        format.locale = Locale(identifier: "fr_FR")
        format.timeZone = TimeZone(identifier: "Europe/Paris") ?? .current
        format.dateStyle = .short
        format.timeStyle = .medium
        return format.string(from: date)
    }
    static func displayTimestamp(_ value: String) -> String {
        parseTimestamp(value).map { displayDate($0) } ?? String(value.prefix(10))
    }
    static func acceptable(_ next: AtlasSnapshot, after previous: AtlasSnapshot) -> Bool {
        guard next.version >= previous.version,
              let a = parseTimestamp(next.created),
              let b = parseTimestamp(previous.created) else { return false }
        return a > b
    }
}

