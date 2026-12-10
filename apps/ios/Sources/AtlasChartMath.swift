import Foundation

enum AtlasChartMath {
    static let paris = TimeZone(identifier: "Europe/Paris") ?? TimeZone(secondsFromGMT: 0)!
    static let utc = TimeZone(secondsFromGMT: 0)!
    static let fr = Locale(identifier: "fr_FR")
    static func day(_ date: Date, zone: TimeZone = utc) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let dateParts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", dateParts.year ?? 0, dateParts.month ?? 0, dateParts.day ?? 0)
    }
    static func date(_ string: String) -> Date? {
        let str = String(string.prefix(10))
        guard str.count == 10 else { return nil }
        return try? Date(str, strategy: Date.ISO8601FormatStyle().year().month().day().dateSeparator(.dash))
    }
    static func label(_ date: Date, wide: Bool = false, zone: TimeZone = utc) -> String {
        let format = DateFormatter()
        format.locale = fr
        format.timeZone = zone
        format.dateFormat = wide ? "d MMMM yyyy" : "dd/MM"
        return format.string(from: date)
    }
    static func ticks(_ count: Int) -> [Int] {
        guard count > 0 else { return [] }
        return Array(Set((0...3).map { Int((Double($0) * Double(count - 1) / 3).rounded()) })).sorted()
    }
    static func candleBounds(low: Double, high: Double) -> ClosedRange<Double> {
        let margin = max((high - low) * 0.095, abs(high) * 0.005, 0.0001)
        return (max(0, low - margin))...(high + margin)
    }
    static func isComplete(open: Double, high: Double, low: Double, close: Double) -> Bool {
        [open, high, low, close].allSatisfy { $0.isFinite && $0 > 0 } &&
        low <= min(open, close) && high >= max(open, close) && low <= high
    }
}
