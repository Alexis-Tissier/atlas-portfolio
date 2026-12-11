// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "AtlasXLSXReader",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [.library(name: "AtlasXLSXReader", targets: ["AtlasXLSXReader"])],
    dependencies: [.package(url: "https://github.com/weichsel/ZIPFoundation.git", exact: "0.9.21")],
    targets: [
        .target(name: "AtlasXLSXReader", dependencies: [.product(name: "ZIPFoundation", package: "ZIPFoundation")]),
        .testTarget(name: "AtlasXLSXReaderTests", dependencies: ["AtlasXLSXReader", .product(name: "ZIPFoundation", package: "ZIPFoundation")])
    ]
)
