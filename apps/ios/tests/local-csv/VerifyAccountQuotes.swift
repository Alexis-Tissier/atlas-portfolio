import Foundation

@main enum VerifyAccountQuotes {
    static func main() {
        let accounts: [AtlasAccount] = [
            .init(id:"pea",name:"PEA",kind:"pea",cash:100,included:true),
            .init(id:"life",name:"AV",kind:"assurance_vie",cash:20,included:false),
            .init(id:"pee",name:"PEE",kind:"pee",cash:0,included:false),
            .init(id:"crypto",name:"Crypto",kind:"crypto_wallet",cash:0,included:false)
        ]
        let positions: [AtlasPosition] = [
            .init(id:"p1",account:"pea",name:"ETF",ticker:"FICT.PA",quantity:2,price:50,average:40,security:"etf",currency:"EUR"),
            .init(id:"p2",account:"life",name:"ETF",ticker:"FICT.PA",quantity:1,price:50,average:40,security:"etf",currency:"EUR"),
            .init(id:"p3",account:"life",name:"Fonds euros",ticker:"EURO",quantity:1,price:40,average:40,security:"frog",currency:"EUR"),
            .init(id:"p4",account:"pee",name:"PEE EUR",ticker:"FUND.PA",quantity:3,price:10,average:9,security:"pee",currency:"EUR"),
            .init(id:"p5",account:"crypto",name:"BTC",ticker:"BTC-EUR",quantity:1,price:100,average:80,security:"btc",currency:"EUR"),
            .init(id:"p6",account:"crypto",name:"ETH",ticker:"ETH-USD",quantity:1,price:25,average:15,security:"usd",currency:"USD")
        ]
        let snapshot = AtlasSnapshot(version:2,created:"2026-12-11T00:00:00Z",accounts:accounts,positions:positions,history:[],movements:[],
            extras:.init(assets:[],trades:[],closed:[],accountHistory:[:],performance:[:],
            quoteSymbols:["etf":"FICT.PA","pee":"FUND.PA","btc":"BTC-EUR","usd":"ETH-USD"]))
        let now=Date(timeIntervalSince1970:1_755_600_000)
        let old=now.addingTimeInterval(-172_800)
        func quote(_ symbol:String,_ price:Double,_ date:Date,_ currency:String="EUR")->AtlasPublicQuote {
            .init(symbol:symbol,currency:currency,price:price,marketTime:date)
        }
        let quotes = ["FICT.PA":quote("FICT.PA",55,now),"FUND.PA":quote("FUND.PA",12,old),
                      "BTC-EUR":quote("BTC-EUR",105,now),"ETH-USD":quote("ETH-USD",250,now,"USD")]
        let c = AtlasAccountQuoteProjection.build(snapshot:snapshot, quotes:quotes,now:now)
        precondition(snapshot.total == 200 && snapshot.positions[0].value == 100)
        precondition(c.included.total(against:snapshot.total) == 210 && !c.included.isPartial)
        precondition(c.accounts["pea"]?.total(against:200) == 210)
        precondition(c.accounts["life"]?.isPartial == true && c.accounts["life"]?.total(against:110) == 115)
        precondition(c.accounts["pee"]?.total(against:30) == 36 && c.accounts["pee"]?.sourceLabel(now:now).contains("24 h") == true)
        precondition(c.accounts["crypto"]?.total(against:125) == 130 && c.accounts["crypto"]?.isPartial == true)
        let repriced = AtlasLocalPrice(quote:quotes["FICT.PA"]!,expectedSymbol:"FICT.PA",positionCurrency:"EUR",quantity:2,average:40,now:now)
        precondition(repriced?.value == 110 && repriced?.gain == 30)
        let none = AtlasAccountQuoteProjection.build(snapshot:snapshot,quotes:[:],now:now)
        precondition(none.included.total(against:200) == nil)
        print("PEA, PEE, AV, crypto exact EUR quote coverage, balance alignment and independent PC values verified.")
    }
}
