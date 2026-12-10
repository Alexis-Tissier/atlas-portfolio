import Foundation

let url=URL(fileURLWithPath:CommandLine.arguments[1])
let bytes=try Data(contentsOf:url)
let snap=try AtlasCrypto.decode(bytes,password:"atlas-demo-2026")
precondition(snap.total == 1200 && snap.movements.count == 1)
do { _=try AtlasCrypto.decode(bytes,password:"wrong");fatalError("Wrong password accepted") } catch {}
var changed=bytes
changed[changed.count-1] ^= 1
do { _=try AtlasCrypto.decode(changed,password:"atlas-demo-2026");fatalError("Tampered data accepted") } catch {}
if CommandLine.arguments.count > 2 {
    let v2 = try AtlasCrypto.decode(Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[2])), password: "atlas-test-fixture")
    precondition(v2.version == 2 && abs(v2.total - 9622.5) < 0.0001)
    precondition(v2.extras?.trades.count == 9 && v2.extras?.assets.count == 3)
    precondition(v2.extras?.performance["b"]?.realized == 36 && v2.extras?.accountHistory[""]?.count == 5)
    precondition(v2.movements.first(where: { $0.merchant == "Livret A" })?.nature == "Transfert")
    let accountScope = AtlasScope.performance(v2, selected: ["a", "c"])!
    precondition(abs(accountScope.totals.value - 5700.0) < 0.00001)
    precondition(abs(accountScope.totals.opening - 5600.0) < 0.00001)
    precondition(abs(accountScope.totals.totalGain - 100.0) < 0.00001)
    precondition(AtlasScope.performance(v2, selected: ["b"])?.totals.realized == 36)
    // Moving money between selected accounts must not create artificial deposits or withdrawals.
    let x = v2.extras!
    let inner = AtlasTrade(id: "transfer", date: "2026-10-10", type: "transfer",
        account: nil, from: "a", to: "c", security: nil, name: nil, ticker: nil,
        quantity: nil, price: nil, amount: 200, fees: 0)
    let added = AtlasExtras(assets: x.assets, trades: x.trades + [inner], closed: x.closed,
        accountHistory: x.accountHistory, performance: x.performance, quoteSymbols: x.quoteSymbols)
    let internalFixture = AtlasSnapshot(version: v2.version, created: v2.created, accounts: v2.accounts, positions: v2.positions,
        history: v2.history, movements: v2.movements, extras: added)
    let pair = AtlasScope.performance(internalFixture, selected: ["a", "c"])!.totals
    precondition(pair.deposits == 0 && pair.withdrawals == 0)
    let mixed = AtlasScope.performance(internalFixture, selected: ["a", "b"])!.totals
    precondition(mixed.deposits == 1000 && mixed.withdrawals == 200)

}
let localMidnight = ISO8601DateFormatter().date(from: "2026-09-10T23:10:00Z")!
precondition(AtlasChartMath.day(localMidnight, zone: AtlasChartMath.paris) == "2026-09-11")
precondition(AtlasChartMath.day(localMidnight) == "2026-09-10")
precondition(AtlasChartMath.ticks(0) == [])
precondition(AtlasChartMath.ticks(1) == [0])
precondition(AtlasChartMath.ticks(134) == [0, 44, 89, 133])
precondition(AtlasChartMath.candleBounds(low: 53.1, high: 63.0).contains(57.03))
precondition(AtlasChartMath.isComplete(open: 57, high: 61, low: 55, close: 58))
precondition(!AtlasChartMath.isComplete(open: 57, high: 56, low: 55, close: 58))
let later = AtlasSnapshot(version: 1, created: "2026-01-10T12:10:00Z", accounts: snap.accounts, positions: snap.positions, history: snap.history, movements: snap.movements)
let regressed = AtlasSnapshot(version: 1, created: "2026-01-10T12:00:00Z", accounts: snap.accounts, positions: snap.positions, history: snap.history, movements: snap.movements)
precondition(AtlasCopyUpdate.acceptable(later, after: snap))
precondition(!AtlasCopyUpdate.acceptable(regressed, after: later))
precondition(!AtlasCopyUpdate.acceptable(snap, after: snap))
precondition(AtlasCopyUpdate.acceptableFilename("Atlas-Perso.atlasenc"))
precondition(!AtlasCopyUpdate.acceptableFilename("../Atlas-Perso.atlasenc"))
precondition(!AtlasCopyUpdate.acceptableFilename("Atlas-Perso.sqlite"))
print("Encrypted interoperability, chart precision and copy-update policy checks passed")

let budgetJanuary = ISO8601DateFormatter().date(from: "2027-01-03T11:00:00Z")!
let budgetDecember = ISO8601DateFormatter().date(from: "2026-12-10T11:00:00Z")!
precondition(AtlasBudgetMonth.previous(from: budgetJanuary) == "2026-12")
precondition(AtlasBudgetMonth.previous(from: budgetDecember) == "2026-11")
