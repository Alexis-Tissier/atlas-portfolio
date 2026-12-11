import Foundation

struct AtlasLocalPrice {
    let quote: AtlasPublicQuote
    let value: Double
    let gain: Double

    init?(quote: AtlasPublicQuote, expectedSymbol: String, positionCurrency: String?,
          quantity: Double, average: Double, pcQuoteTime: Date? = nil, now: Date = Date()) {
        guard quote.symbol == expectedSymbol, quote.valid(at: now), quote.currency == "EUR",
              positionCurrency == "EUR", pcQuoteTime.map({ $0 < quote.marketTime }) ?? true,
              quantity.isFinite, quantity > 0, average.isFinite, average >= 0 else { return nil }
        let value = quantity * quote.price, gain = value - quantity * average
        guard value.isFinite, gain.isFinite else { return nil }
        self.quote = quote; self.value = value; self.gain = gain
    }
}

/// Public quotes only. This store has no knowledge of the vault, portfolio, sync or quantities.
actor AtlasPublicQuoteCache {
    typealias Fetch = @Sendable (String) async throws -> AtlasPublicQuote
    static let batchLimit = 12
    static let automaticInterval: TimeInterval = 15 * 60
    static let manualInterval: TimeInterval = 60
    static let shared = AtlasPublicQuoteCache(url: {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent("AtlasPublicMarket", isDirectory: true)
            .appendingPathComponent("quotes-v1.json")
    }())

    private let url: URL?
    private var loaded = false
    private var cache = [String: AtlasPublicQuote]()
    private var attempted = [String: Date]()
    private var updating = false

    init(url: URL?) { self.url = url }

    func values(now: Date = Date()) -> [String: AtlasPublicQuote] {
        if !loaded {
            loaded = true
            if let url, let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= 100_000,
               let data = try? Data(contentsOf: url),
               let records = try? JSONDecoder().decode([String:AtlasPublicQuote].self, from:data), records.count <= 256 {
                cache = records.filter { $0.key == $0.value.symbol && $0.value.valid(at: now) }
            }
        }
        return cache
    }

    struct Result: Sendable {
        let values: [String: AtlasPublicQuote]
        let requested: Int
        let succeeded: Int
        let limited: Bool
    }

    func refresh(symbols: [String], manual: Bool, now: Date = Date(),
                 fetch: @escaping Fetch = { try await AtlasMarketSearch.datedQuote($0) }) async -> Result {
        _ = values(now: now)
        guard !updating, !Task.isCancelled else { return .init(values: cache, requested: 0, succeeded: 0, limited: false) }
        updating = true
        defer { updating = false }
        let window = manual ? Self.manualInterval : Self.automaticInterval
        attempted = attempted.filter { now.timeIntervalSince($0.value) < Self.automaticInterval }
        var seen = Set<String>()
        let candidates = symbols.filter { seen.insert($0).inserted && AtlasMarketSearch.validTicker($0) }
        let eligible = candidates.filter { symbol in
            attempted[symbol].map { now.timeIntervalSince($0) >= window } ?? true
        }
        // Prefer symbols least recently contacted, not a repeatedly selected first page.
        let ordered = eligible.sorted { (attempted[$0] ?? .distantPast) < (attempted[$1] ?? .distantPast) }
        let chosen = Array(ordered.prefix(Self.batchLimit))
        var succeeded = 0
        for start in stride(from: 0, to: chosen.count, by: 3) {
            guard !Task.isCancelled else { break }
            let group = Array(chosen[start..<min(start + 3, chosen.count)])
            group.forEach { attempted[$0] = now }
            let found = await withTaskGroup(of: AtlasPublicQuote?.self) { tasks in
                for symbol in group {
                    tasks.addTask {
                        guard !Task.isCancelled, let quote = try? await fetch(symbol),
                              quote.symbol == symbol, quote.valid(at: now) else { return nil }
                        return quote
                    }
                }
                var results = [AtlasPublicQuote]()
                for await quote in tasks { if let quote { results.append(quote) } }
                return results
            }
            guard !Task.isCancelled else { break }
            for quote in found {
                succeeded += 1
                if cache[quote.symbol].map({ $0.marketTime <= quote.marketTime }) ?? true {
                    cache[quote.symbol] = quote
                }
            }
        }
        if succeeded > 0 {
            if cache.count > 256 {
                let latest = cache.values.sorted { $0.marketTime > $1.marketTime }.prefix(256)
                cache = Dictionary(uniqueKeysWithValues: latest.map { ($0.symbol, $0) })
            }
            save()
        }
        return .init(values: cache, requested: chosen.count, succeeded: succeeded, limited: eligible.count > chosen.count)
    }

    private func save() {
        guard let url, let data = try? JSONEncoder().encode(cache) else { return }
        var folder = url.deletingLastPathComponent()
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            var metadata = URLResourceValues()
            metadata.isExcludedFromBackup = true
            try folder.setResourceValues(metadata)
            #if os(iOS)
            try data.write(to: url, options: [.atomic, .completeFileProtection])
            #else
            try data.write(to: url, options: .atomic)
            #endif
        } catch { /* The in-memory public quote remains usable. */ }
    }
}
