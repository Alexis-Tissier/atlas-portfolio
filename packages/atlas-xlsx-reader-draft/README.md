# Atlas XLSX reader draft

Read-only Swift package; library result is `AtlasWorkbook(date1904, sheets: [Sheet(name, rows: [[String]])])`.

Call `AtlasXLSXReader.read(data:)` off the main actor after a coordinated, bounded read of the **explicitly selected** file. No UI, upload, queue, bank mapping, date parsing or writes are provided here. Link the local SwiftPM package when integrating; do not copy this branch into already distributed Atlas builds until separately tested.

- Follows package/workbook relationships, including relative and package-root targets and named worksheets.
- Preserves explicit row/column gaps, shared/inline rich strings, and cached values. Does not calculate formulas or guess date formatting. Receives the workbook's own 1904-date flag. Formula without a cached value rejects this draft import.
- Office document and worksheet XML supplied as UTF-8 or BOM-marked UTF-16. No encrypted old XLS, external sheets, DTD, nested/escaping references, oversized ZIP expansions or silent import.
- Dependency [ZIPFoundation 0.9.21](https://github.com/weichsel/ZIPFoundation/releases/tag/0.9.21) remains pinned exactly. The parser does not extract any archive part to disk.

`swift test --package-path packages/atlas-xlsx-reader-draft` builds ZIP fixtures in memory from invented OOXML. CI additionally compiles the package for arm64 iOS.
