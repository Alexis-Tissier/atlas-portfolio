import Foundation
@main struct VerifyMarketSearch {
    static func main() throws {
        let hits = try AtlasMarketSearch.decodeSearch(Data(#"{"quotes":[{"symbol":"ABCD.PA","shortname":"ETF exemple","quoteType":"ETF","exchDisp":"Paris"},{"symbol":"ABCD.PA","shortname":"Duplicate","quoteType":"ETF"},{"symbol":"../unsafe","quoteType":"ETF"},{"symbol":"^TEST","quoteType":"INDEX"},{"symbol":"EX.PA","shortname":"Action exemple","quoteType":"EQUITY"}]}"#.utf8))
        precondition(hits.map(\.ticker)==["ABCD.PA","EX.PA"])
        precondition(hits.map(\.assetClass)==["ETF","Actions"])
        let good = try AtlasMarketSearch.decodeQuote(Data(#"{"chart":{"result":[{"meta":{"currency":"EUR","regularMarketPrice":32.10}}]}}"#.utf8))
        precondition(good.currency=="EUR" && good.euros==32.10)
        let foreign = try AtlasMarketSearch.decodeQuote(Data(#"{"chart":{"result":[{"meta":{"currency":"USD","regularMarketPrice":32.10}}]}}"#.utf8))
        precondition(foreign.currency=="USD" && foreign.euros==nil)
        print("Quotes: exact source currency, no guessed conversion, permitted search results.")
    }
}
