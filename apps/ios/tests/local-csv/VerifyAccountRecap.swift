import Foundation

@main enum VerifyAccountRecap {
    static func main() throws {
        let snapshot = AtlasAccountRecapFixture.snapshot
        try snapshot.validate()
        let pea = AtlasAccountRecap(account: snapshot.accounts[0], snapshot: snapshot)
        let saving = AtlasAccountRecap(account: snapshot.accounts[1], snapshot: snapshot)
        let missing = AtlasAccountRecap(account: snapshot.accounts[2], snapshot: snapshot)
        precondition(pea.cash == 120 && pea.positionValue == 192 && pea.total == 312)
        precondition(pea.history.map(\.value) == [0,2.4] && pea.kind == .returnAdjusted && pea.twr == 2.4)
        precondition(pea.operations.map(\.id) == ["recap-tr-1"])
        precondition(saving.kind == .balance && saving.history.map(\.value) == [380,486] && saving.twr == nil)
        precondition(saving.operations.map(\.id) == ["recap-tr-2"])
        precondition(missing.kind == .unavailable && missing.history.isEmpty && missing.twr == nil)
        print("Account-only totals and authoritative return series, observed-only savings, no fallback to all accounts or invented history.")
    }
}
