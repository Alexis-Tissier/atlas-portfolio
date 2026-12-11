import XCTest

final class AtlasLocalJournalUITests: XCTestCase {
    func testPurchaseAppearsImmediatelyAndAfterOfflineRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--atlas-local-journal-test", "--atlas-local-journal-reset"]
        app.launch()
        app.atlasTab("transactions","Transactions").tap()
        app.buttons["atlasAddTransactionOrSecurity"].tap()
        app.buttons["Nouvelle transaction"].firstMatch.tap()
        let picker = app.descendants(matching: .any)["atlasWritePicker-Titre"].firstMatch
        XCTAssertTrue(picker.waitForExistence(timeout: 10))
        picker.tap()
        app.buttons["ETF Monde exemple · DEMO.PA"].firstMatch.tap()
        let quantity = app.textFields["atlasWriteValue-Quantité"]
        quantity.tap(); quantity.typeText("3")
        let price = app.textFields["atlasWriteValue-Prix unitaire (€)"]
        price.tap(); price.typeText("31.23")
        let save = app.buttons["atlasWriteSave"]
        XCTAssertTrue(save.isEnabled)
        save.tap()

        func assertLocalPurchase(timeout: TimeInterval = 20) -> XCUIElement {
            let row = app.descendants(matching: .any)["atlasLocalTransaction"].firstMatch
            XCTAssertTrue(row.waitForExistence(timeout: timeout))
            XCTAssertTrue(row.label.contains("ETF Monde exemple"))
            XCTAssertTrue(row.label.contains("En attente du PC"))
            return row
        }
        let first = assertLocalPurchase()
        XCTAssertTrue(first.label.contains("93"))
        app.terminate()
        app.launchArguments = ["--atlas-local-journal-test"]
        app.launch()
        app.atlasTab("transactions","Transactions").tap()
        _ = assertLocalPurchase()
        app.atlasTab("home","Accueil").tap()
        app.buttons["atlasPrivacy"].tap()
        app.atlasTab("transactions","Transactions").tap()
        let masked = assertLocalPurchase()
        XCTAssertFalse(masked.label.contains("93"))
    }
}
