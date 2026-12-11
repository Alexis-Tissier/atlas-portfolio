import Foundation

/// A task started by the scene only while visibly active. Sleep follows each completed check;
/// a slow cloud provider cannot accumulate overlapping or missed jobs.
enum AtlasForegroundCadence {
    static let interval: Duration = .seconds(60)

    @MainActor static func run(
        isActive: @MainActor () -> Bool,
        sleep: (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        check: @MainActor () async -> Void
    ) async {
        while !Task.isCancelled && isActive() {
            await check()
            guard !Task.isCancelled && isActive() else { return }
            do { try await sleep(interval) } catch { return }
        }
    }
}

/// All manual and automatic reads/publications share one lane. A new foreground scene gets a
/// fresh pass even if the previous canceled pass is still unwinding coordinated file access.
@MainActor final class AtlasForegroundSyncGate {
    private var running = false
    private var waiters: [CheckedContinuation<Void, Never>] = []

    func run(isActive: @MainActor () -> Bool, operation: @MainActor () async -> Void) async {
        while running && !Task.isCancelled && isActive() {
            await withCheckedContinuation { waiters.append($0) }
        }
        guard !Task.isCancelled && isActive() else { return }
        running = true
        defer {
            running = false
            let ready = waiters
            waiters.removeAll()
            ready.forEach { $0.resume() }
        }
        await operation()
    }
}
