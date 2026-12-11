import XCTest

final class AtlasPairedFormsUITests: XCTestCase {
    func testPairedEditingRoutesAndProtectedTransaction() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments += ["--atlas-paired-forms-test"]
        app.launch()
        func show(_ element: XCUIElement, in scroll: XCUIElement, times: Int = 6) {
            for _ in 0..<times where !element.isHittable { scroll.swipeUp() }
            XCTAssertTrue(element.isHittable)
        }
        let recap = app.buttons["atlasAccountRecap-b"].firstMatch
        XCTAssertTrue(recap.waitForExistence(timeout: 20))
        show(recap, in: app)
        recap.tap()
        let account = app.buttons["atlasEditAccount-b"].firstMatch
        XCTAssertTrue(account.waitForExistence(timeout: 20))
        show(account, in: app)
        account.tap()
        XCTAssertTrue(app.navigationBars["Modifier le compte"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["atlasSaveAccountEdit"].isEnabled)
        app.buttons["Fermer"].tap()
        app.navigationBars.buttons.firstMatch.tap()
        let asset = app.buttons["atlasEditAsset-v1"].firstMatch
        show(asset, in: app)
        asset.tap()
        XCTAssertTrue(app.navigationBars["Modifier le bien"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["atlasDeleteAsset"].exists)
        app.buttons["Fermer"].tap()

        app.atlasTab("transactions","Transactions").tap()
        app.buttons["atlasAddTransactionOrSecurity"].tap()
        app.buttons["Ajouter un titre"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Ajouter un titre"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["atlasSaveNewSecurity"].isEnabled)
        app.buttons["Fermer"].tap()

        let protected = app.buttons["atlasTransactionRow-t4"].firstMatch
        show(protected, in: app)
        protected.tap()
        app.buttons["atlasEditTransaction"].tap()
        XCTAssertTrue(app.navigationBars["Modifier la transaction"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["atlasDeleteTransaction"].exists)
        XCTAssertFalse(app.datePickers["Date"].exists)
        app.buttons["Fermer"].tap()
        app.navigationBars.buttons.firstMatch.tap()

        let editable = app.buttons["atlasTransactionRow-t5"].firstMatch
        XCTAssertTrue(editable.waitForExistence(timeout: 10))
        editable.tap()
        app.buttons["atlasEditTransaction"].tap()
        XCTAssertTrue(app.buttons["atlasDeleteTransaction"].waitForExistence(timeout: 10))
        app.buttons["atlasDeleteTransaction"].tap()
        XCTAssertTrue(app.buttons["Confirmer la suppression"].waitForExistence(timeout: 10))
        app.buttons["Annuler"].tap()
        app.buttons["Fermer"].tap()

        app.atlasTab("budget","Budget").tap()
        let settings = app.buttons["atlasBudgetSettings"].firstMatch
        show(settings, in: app, times: 7)
        settings.tap()
        XCTAssertTrue(app.navigationBars["Réglages du budget"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["atlasSaveBudgetSettings"].isEnabled)
        app.buttons["Fermer"].tap()
    }
}
