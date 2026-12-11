# Atlas: acceptance for the final paired installation

Do not publish individual drafts or partial betas. The last paired beta remains available for the user to keep using. Nothing in test jobs may depend on their private database, Apple ID, or cloud folder. Version the two packages together only after the combined release candidate passes.

## Baseline and capability checks

- Preserve read-only mode on iPhone until Windows explicitly enables writes and a supported encrypted snapshot announces capabilities. The iPhone must follow the authorized folder, not a single file being replaced. Existing bookmarks, retained copy, and durable pending queue must survive a version update. Confirm no secrets are put in logs or Git, and no data is silently moved to another folder/account.
- The PC publishes a new valid encrypted export after database mutations, and on startup/cadence. Test phone launch, refresh, resuming after background, download pending, file replacement under unchanged folder, app termination, PC offline and later resumed. Verify old/duplicate/out-of-order files never replace a newer visible copy. Keep display timestamps distinct for the snapshot vs the observed provider timestamp; no claims about guaranteed iCloud background delivery.
- Deduplicate one operation sent repeatedly, test invalid envelope and wrong key/dataset/device, replay, partially downloaded file, and after-restart retries. Reject only the invalid operation; the remaining batch must keep progressing. Verify pending expires only upon a matching accepted receipt (or an explicit local dismissal of a resolved conflict), never upon upload alone.
- Pins, public price lookups, and historical backfill must never send private transactions to market-data providers. No feature sends orders or logs in to a broker.

## Inventory to verify against Windows

| Surface | Required behavior | Evidence before release |
| --- | --- | --- |
| Accounts | Create, edit name/type/wealth inclusion; preserve opening and current cash; account scope | Dual-device fixture with stale and disjoint edits |
| Transactions | Journal/search/details; buy, sell, deposit, withdrawal, transfer, dividend and fee; correct and delete with confirmation and baseline; use known catalog and permit adding new titles | Post-edit cash, position quantities, PRU and imported history; oversell/stale/partial-on-failure tests |
| Assets | Vehicle purchase/current estimate, property value/debt, inclusion and edits/deletion | Compare unlinked net worth before/after; portfolio cash unchanged |
| Budget | Ledger, month, classes/notes, create/correct/remove eligible manual entries; rules/merchants/categories; review bank import and any account linkage | Desktop and phone edit concurrently; bank/import multiplicity and linkage protected; synthetic privacy fixtures |
| Performance/market | Dashboard/per-account scopes, time windows, graphs and fills, latest quote and position history, open and closed positions | Identical policy for missing points and scope; synthetic figures, iPhone touch/UI and differential tests |
| Import/export/maintenance | Existing supported CSV/Excel and transaction import flows, export/share locally, price refresh/rebuilt history, desktop backups remain non-destructive | Small and malformed sample files, no duplicate imports, no private paths, confirmations for appended/deleted rows |

The PC has separate hooks for online asset search, creating a security, price updates, backfilled history, targeted opening-balance reconciliation, budget link, batch transaction ingestion, CSV export and both kinds of personal asset. Track each entry point rather than declaring parity based on tab names. iPhone constraints may require routing work to the PC, but do not claim a control exists until the path has actually passed.

## Integration scenarios

1. Complete Windows → iPhone update after atomic file replacement and repeat on resumed iOS instance without reselecting a folder. Exercise stale bookmark recovery only if the existing security scope still authorizes the same location.
2. With both apps acting from different copies, edit nonoverlapping fields, then competing monetary fields. Use an authenticated fresh baseline for a new attempt; never silently overwrite. Reconcile or warn where legacy ledger positions cannot be reconstructed before a trade correction.
3. Closed position replay: partial correction of a final sell must use prior buy basis, not the sell quote, and restore position/cash atomically. Reject sequence corruption without partial side effects. Include buy/sell reversal on different days and late receipt after restart.
4. Create/correct/delete a phone-created budget row. Attempt deletion of a bank-imported or already applied linked row and verify rejection. PC save of a stale budget form must preserve phone additions. Compare rule/category changes without overwriting imported operations.
5. On clean test devices / signed fixture, install both packages from release artifacts, retain old database and app ID; validate version/hash independently and ensure optional sync stays disabled by default.
