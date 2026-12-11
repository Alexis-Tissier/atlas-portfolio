import Foundation

@main enum VerifyForegroundCadence {
    enum Stop: Error { case expected }

    @MainActor static func main() async {
        var active = true
        var checks = 0
        var intervals = [Duration]()
        await AtlasForegroundCadence.run(isActive: { active }, sleep: { duration in
            intervals.append(duration)
            if intervals.count == 2 { active = false }
        }, check: { checks += 1 })
        precondition(checks == 2 && intervals == [.seconds(60), .seconds(60)])

        await AtlasForegroundCadence.run(isActive: { active }, sleep: { _ in
            fatalError("Background armed an automatic sleep")
        }, check: { fatalError("Background started an automatic check") })

        active = true
        await AtlasForegroundCadence.run(isActive: { active }, sleep: { _ in
            precondition(checks == 3, "Foreground return must refresh before sleeping")
            throw Stop.expected
        }, check: { checks += 1 })

        let gate = AtlasForegroundSyncGate()
        let latch = Latch()
        var performed = [String]()
        let old = Task { @MainActor in
            await gate.run(isActive: { active }) {
                performed.append("first")
                await latch.block()
                performed.append("first ended")
            }
        }
        while !latch.blocking { await Task.yield() }
        old.cancel()
        let foregroundAgain = Task { @MainActor in
            await gate.run(isActive: { active }) { performed.append("fresh launch") }
        }
        let manual = Task { @MainActor in
            await gate.run(isActive: { active }) { performed.append("manual") }
        }
        for _ in 0..<4 { await Task.yield() }
        precondition(performed == ["first"], "No concurrent refresh can begin")
        latch.release()
        await old.value; await foregroundAgain.value; await manual.value
        precondition(performed.prefix(2) == ["first", "first ended"])
        precondition(Set(performed.suffix(2)) == ["fresh launch", "manual"])
        print("Verified immediate start/resume, minute delay, no work in background and non-overlapping manual/automatic runs.")
    }

    @MainActor private final class Latch {
        var holder: CheckedContinuation<Void, Never>?
        var blocking: Bool { holder != nil }
        func block() async { await withCheckedContinuation { holder = $0 } }
        func release() { holder?.resume(); holder = nil }
    }
}
