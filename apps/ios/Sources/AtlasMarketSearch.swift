import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

struct AtlasMarketMatch: Equatable, Identifiable {
    let ticker:String
    let name:String
    let assetClass:String
    let exchange:String?
    var id:String {ticker}
}

enum AtlasMarketSearch {
    static let provider="query1.finance.yahoo.com"
    private struct Reply: Decodable {
        struct Candidate: Decodable {
            let symbol:String?
            let shortname:String?
            let longname:String?
            let quoteType:String?
            let exchDisp:String?
        }
        let quotes:[Candidate]
    }
    private struct Chart: Decodable {
        struct Row:Decodable {
            struct Result:Decodable {
                struct Metadata:Decodable {let currency:String?; let regularMarketPrice:Double?; let symbol:String?; let regularMarketTime:Double?}
                let meta:Metadata
            }
            let result:[Result]?
        }
        let chart:Row
    }
    struct LastQuote:Equatable {let currency:String;let euros:Double?}
    enum Failure:Error {case query,reply}
    final class NoRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
        func urlSession(_ session:URLSession,task:URLSessionTask,willPerformHTTPRedirection response:HTTPURLResponse,
                        newRequest request:URLRequest,completionHandler:@escaping @Sendable(URLRequest?)->Void) {
            completionHandler(nil)
        }
    }

    static func results(_ query:String) async throws -> [AtlasMarketMatch] {
        let q=query.trimmingCharacters(in:.whitespacesAndNewlines)
        guard (2...100).contains(q.count),!q.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) })
        else {throw Failure.query}
        var target=URLComponents()
        target.scheme="https";target.host=provider;target.path="/v1/finance/search"
        target.queryItems=[.init(name:"q",value:q),.init(name:"quotesCount",value:"12"),.init(name:"newsCount",value:"0"),.init(name:"enableFuzzyQuery",value:"true")]
        return try decodeSearch(await data(target.url))
    }
    static func quote(_ ticker:String) async throws -> LastQuote {
        guard validTicker(ticker) else {throw Failure.query}
        var target=URLComponents()
        target.scheme="https";target.host=provider;target.path="/v8/finance/chart/"+ticker
        target.queryItems=[.init(name:"range",value:"5d"),.init(name:"interval",value:"1d")]
        return try decodeQuote(await data(target.url))
    }

    /// Price and market timestamp for an exact, previously verified symbol. No fuzzy search,
    /// order, currency conversion, portfolio ID, or caller data goes to this endpoint.
    static func datedQuote(_ symbol:String) async throws -> AtlasPublicQuote {
        guard validTicker(symbol) else { throw Failure.query }
        var target = URLComponents()
        target.scheme = "https"; target.host = provider; target.path = "/v8/finance/chart/" + symbol
        target.queryItems = [.init(name:"range",value:"1d"), .init(name:"interval",value:"5m")]
        return try decodeDatedQuote(await data(target.url), expected: symbol)
    }
    static func decodeDatedQuote(_ data:Data, expected:String, now:Date = Date()) throws -> AtlasPublicQuote {
        let reply = try JSONDecoder().decode(Chart.self, from: data)
        guard validTicker(expected), let rows = reply.chart.result, rows.count == 1,
              let meta = rows.first?.meta, meta.symbol == expected,
              let currency = meta.currency, currency.utf8.count == 3,
              currency.utf8.allSatisfy({ (65...90).contains($0) }),
              let price = meta.regularMarketPrice, let timestamp = meta.regularMarketTime else { throw Failure.reply }
        let value = AtlasPublicQuote(symbol: expected, currency: currency, price: price, marketTime: Date(timeIntervalSince1970: timestamp))
        guard value.valid(at: now) else { throw Failure.reply }
        return value
    }

    static func decodeSearch(_ data:Data)throws->[AtlasMarketMatch]{
        let reply=try JSONDecoder().decode(Reply.self,from:data)
        var seen=Set<String>()
        let classes=["EQUITY":"Actions","ETF":"ETF","MUTUALFUND":"Fonds","CRYPTOCURRENCY":"Crypto"]
        return reply.quotes.prefix(24).compactMap{ row in
            guard let symbol=row.symbol?.uppercased(),validTicker(symbol),seen.insert(symbol).inserted,
                  let type=row.quoteType,let assetClass=classes[type] else{return nil}
            let name=(row.longname ?? row.shortname ?? symbol).trimmingCharacters(in:.whitespacesAndNewlines)
            guard !name.isEmpty,name.count<=120,!name.unicodeScalars.contains(where:{CharacterSet.controlCharacters.contains($0)}) else{return nil}
            return AtlasMarketMatch(ticker:symbol,name:name,assetClass:assetClass,exchange:row.exchDisp)
        }
    }
    static func decodeQuote(_ data:Data)throws->LastQuote{
        let reply=try JSONDecoder().decode(Chart.self,from:data)
        guard let meta=reply.chart.result?.first?.meta,
              let currency=meta.currency?.uppercased(),currency.utf8.count==3,
              currency.utf8.allSatisfy({ (65...90).contains($0) }) else {throw Failure.reply}
        var euro:Double?
        if currency=="EUR",let v=meta.regularMarketPrice,v.isFinite,v>0,v<=1_000_000_000 {euro=v}
        return LastQuote(currency:currency,euros:euro)
    }
    static func validTicker(_ s:String)->Bool {
        (1...35).contains(s.utf8.count) && s.utf8.allSatisfy {
            (65...90).contains($0) || (48...57).contains($0) || [UInt8(45),46,61,94,95].contains($0)
        }
    }
    private static func data(_ url:URL?) async throws -> Data {
        guard let url,url.scheme=="https",url.host==provider else {throw Failure.query}
        let options=URLSessionConfiguration.ephemeral
        options.httpShouldSetCookies=false;options.urlCache=nil;options.timeoutIntervalForRequest=10
        let session=URLSession(configuration:options,delegate:NoRedirect(),delegateQueue:nil)
        defer {session.finishTasksAndInvalidate()}
        var request=URLRequest(url:url)
        request.setValue("application/json",forHTTPHeaderField:"Accept")
        request.setValue("Mozilla/5.0",forHTTPHeaderField:"User-Agent")
        let (body,response)=try await session.data(for:request)
        guard (response as? HTTPURLResponse)?.statusCode==200, response.url?.host==provider,
              body.count<=2_000_000 else {throw Failure.reply}
        return body
    }
}

struct AtlasPublicQuote: Codable, Equatable, Sendable {
    let symbol: String
    let currency: String
    let price: Double
    let marketTime: Date

    func valid(at now: Date) -> Bool {
        AtlasMarketSearch.validTicker(symbol) && currency.utf8.count == 3 &&
            currency.utf8.allSatisfy({ (65...90).contains($0) }) &&
            price.isFinite && price > 0 && price <= 1_000_000_000 &&
            marketTime.timeIntervalSince1970 >= 946_684_800 && marketTime <= now.addingTimeInterval(300)
    }
}
