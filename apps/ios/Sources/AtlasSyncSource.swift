import CryptoKit
import Foundation

struct AtlasSyncSource: Codable, Equatable, Sendable {
    let bookmark: Data
    let filename: String
    let folder: Bool
    // Older versions tied the user's write opt-in to a hash of the bookmark.
    // Preserve that identity only when reissuing this same authorized bookmark.
    private var preservedBindingDigest: String? = nil

    init(bookmark: Data, filename: String, folder: Bool) {
        self.bookmark = bookmark
        self.filename = filename
        self.folder = folder
    }

    var bindingDigest: String {
        preservedBindingDigest ?? SHA256.hash(data: bookmark + Data(filename.utf8))
            .map { String(format: "%02x", $0) }.joined()
    }

    func writeBinding(for dataset: String) -> String {
        dataset + ":" + bindingDigest
    }

    static func make(from url: URL, filename: String? = nil) throws -> Self {
        let name = filename ?? url.lastPathComponent
        guard valid(name), url.isFileURL else { throw AtlasSyncError.name }
        guard url.startAccessingSecurityScopedResource() else { throw AtlasSyncError.access }
        defer { url.stopAccessingSecurityScopedResource() }
        let value = try url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        guard value.isDirectory == (filename != nil), value.isSymbolicLink != true else { throw AtlasSyncError.access }
        return Self(bookmark: try bookmarkFor(url), filename: name, folder: filename != nil)
    }

    static func valid(_ name: String) -> Bool {
        AtlasCopyUpdate.acceptableFilename(name)
    }

    private static func resolve(_ data: Data) throws -> (URL, Bool) {
        var stale = false
        let url = try URL(resolvingBookmarkData: data, options: [.withoutUI], relativeTo: nil, bookmarkDataIsStale: &stale)
        return (url, stale)
    }

    private static func bookmarkFor(_ url: URL) throws -> Data {
        try url.bookmarkData(options: [.minimalBookmark], includingResourceValuesForKeys: nil, relativeTo: nil)
    }

    func withAuthorizedRoot<T>(
        resolve: (Data) throws -> (URL, Bool) = AtlasSyncSource.resolve,
        start: (URL) -> Bool = { $0.startAccessingSecurityScopedResource() },
        stop: (URL) -> Void = { $0.stopAccessingSecurityScopedResource() },
        reissue: (URL) throws -> Data = AtlasSyncSource.bookmarkFor,
        persist: (Self) throws -> Void,
        read: (URL) throws -> T
    ) throws -> T {
        guard Self.valid(filename) else { throw AtlasSyncError.name }
        let resolved: (URL, Bool)
        do {
            resolved = try resolve(bookmark)
        } catch { throw AtlasSyncError.access }
        let (root, stale) = resolved
        guard root.isFileURL, start(root) else { throw AtlasSyncError.access }
        defer { stop(root) }
        if stale {
            // A standalone file may have been atomically replaced. Its old
            // bookmark does not authorize looking up its parent directory.
            guard folder else { throw AtlasSyncError.access }
            do {
                let values = try root.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                guard values.isDirectory == true, values.isSymbolicLink != true else { throw AtlasSyncError.access }
                var refreshed = Self(bookmark: try reissue(root), filename: filename, folder: true)
                refreshed.preservedBindingDigest = bindingDigest
                try persist(refreshed)
            } catch { throw AtlasSyncError.access }
        }
        return try read(root)
    }

    func envelopeURL(in root: URL) throws -> URL {
        guard root.isFileURL, Self.valid(filename) else { throw AtlasSyncError.name }
        if folder { return root.appendingPathComponent(filename, isDirectory: false) }
        guard root.lastPathComponent == filename else { throw AtlasSyncError.access }
        return root
    }
}

enum AtlasSyncError: LocalizedError {
    case name, access, downloading, unavailable
    var errorDescription: String? {
        switch self {
        case .name: return "Choisis le nom d’un fichier .atlasenc dans ce dossier."
        case .access: return "Fichiers ne donne plus accès à la source. Choisis à nouveau ton dossier iCloud une seule fois ; la copie locale est conservée."
        case .downloading: return "iCloud prépare le téléchargement. La copie locale reste disponible."
        case .unavailable: return "La source est indisponible. La copie locale n’a pas changé."
        }
    }
}
