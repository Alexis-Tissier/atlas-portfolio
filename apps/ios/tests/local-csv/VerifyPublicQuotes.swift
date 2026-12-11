import Foundation

@main enum VerifyPublicQuotes {
    enum Failure:Error { case offline }
    static func main() async throws {
        let now = Date(timeIntervalSince1970: 1_755_600_000)
        let id = "FIX.PA"
        let market = now.addingTimeInterval(-120)
        func data(symbol:String = "FIX.PA", currency:String = "EUR", at:Double? = 1_755_599_880) -> Data {
            var meta:[String:Any] = ["symbol":symbol, "currency":currency, "regularMarketPrice":61.23]
            if let at { meta["regularMarketTime"] = at }
            return try! JSONSerialization.data(withJSONObject:["chart":["result":[["meta":meta]]]])
        }
        let decoded = try AtlasMarketSearch.decodeDatedQuote(data(), expected:id, now:now)
        precondition(decoded.marketTime == market && decoded.price == 61.23)
        precondition((try? AtlasMarketSearch.decodeDatedQuote(data(symbol:"ALIAS.PA"),expected:id,now:now)) == nil)
        precondition((try? AtlasMarketSearch.decodeDatedQuote(data(at:nil),expected:id,now:now)) == nil)
        precondition((try? AtlasMarketSearch.decodeDatedQuote(data(at:1_755_690_000),expected:id,now:now)) == nil)
        let foreign = try AtlasMarketSearch.decodeDatedQuote(data(currency:"USD"), expected:id, now:now)
        let value = AtlasLocalPrice(quote:decoded,expectedSymbol:id,positionCurrency:"EUR",quantity:2,average:40,now:now)
        precondition(value?.value == 122.46 && abs((value?.gain ?? 0) - 42.46) < 0.00001)
        precondition(AtlasLocalPrice(quote:foreign,expectedSymbol:id,positionCurrency:"EUR",quantity:1,average:40,now:now) == nil)
        precondition(AtlasLocalPrice(quote:decoded,expectedSymbol:id,positionCurrency:"USD",quantity:1,average:40,now:now) == nil)
        precondition(AtlasLocalPrice(quote:decoded,expectedSymbol:id,positionCurrency:"EUR",quantity:1,average:40,pcQuoteTime:now,now:now) == nil)
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:root) }
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        let vault=root.appendingPathComponent("Synthetic.atlasenc"), inbox=root.appendingPathComponent("Synthetic.atlase")
        let bytes = Data([0,5,10,20])
        try bytes.write(to:vault); try bytes.write(to:inbox)
        let url = root.appendingPathComponent("cache/quotes.json")
        let cache = AtlasPublicQuoteCache(url:url)
        let first = await cache.refresh(symbols:[id,id,"unverified/invalid"],manual:false,now:now) { symbol in
            precondition(symbol == id); return decoded
        }
        precondition(first.requested == 1 && first.succeeded == 1)
        let throttled = await cache.refresh(symbols:[id],manual:false,now:now.addingTimeInterval(60)) { _ in
            fatalError("Auto refreshed before 15 minutes")
        }
        precondition(throttled.requested == 0)
        let older = AtlasPublicQuote(symbol:id,currency:"EUR",price:99,marketTime:market.addingTimeInterval(-60))
        let noRegress = await cache.refresh(symbols:[id],manual:true,now:now.addingTimeInterval(61)) { _ in older }
        precondition(noRegress.values[id] == decoded)
        let reopened = AtlasPublicQuoteCache(url:url)
        let offline = await reopened.refresh(symbols:[id],manual:true,now:now.addingTimeInterval(900)) { _ in throw Failure.offline }
        precondition(offline.values[id] == decoded && offline.succeeded == 0)
        let many = await reopened.refresh(symbols:(0..<30).map { "FIX\($0).PA" },manual:true,now:now) { symbol in
            AtlasPublicQuote(symbol:symbol,currency:"EUR",price:42,marketTime:market)
        }
        precondition(many.requested == 12 && many.succeeded == 12 && many.limited)
        let afterVault = try Data(contentsOf:vault), afterQueue = try Data(contentsOf:inbox)
        precondition(afterVault == bytes && afterQueue == bytes)
        print("Exact symbols and market times, EUR validation, loss of network and reopen, bounded requests and no writes to snapshot/outbox verified.")
    }
}
