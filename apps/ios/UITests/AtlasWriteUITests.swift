import XCTest

final class AtlasWriteUITests: XCTestCase {
    func testDraftEntryPointsAndCancelWithoutWriting() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments += ["--atlas-write-form-test"]
        app.launch()

        let account = app.buttons["atlasAddAccount"]
        if !account.isHittable { app.swipeUp() }
        XCTAssertTrue(account.waitForExistence(timeout: 12))
        account.tap()
        let save = app.buttons["atlasWriteSave"]
        XCTAssertTrue(save.waitForExistence(timeout: 12))
        XCTAssertFalse(save.isEnabled)
        let name = app.textFields["atlasWriteName"]
        name.tap()
        name.typeText("Compte fictif")
        XCTAssertTrue(save.isEnabled)
        app.buttons["Annuler"].tap()

        app.tabBars.buttons["Transactions"].tap()
        let addTransaction = app.buttons["atlasAddTransaction"]
        XCTAssertTrue(addTransaction.waitForExistence(timeout: 10))
        addTransaction.tap()
        XCTAssertTrue(save.waitForExistence(timeout: 10))
        XCTAssertFalse(save.isEnabled)
        app.buttons["Annuler"].tap()

        app.tabBars.buttons["Budget"].tap()
        let budget = app.buttons["atlasAddBudgetOperation"]
        XCTAssertTrue(budget.waitForExistence(timeout: 10))
        budget.tap()
        XCTAssertTrue(save.waitForExistence(timeout: 10))
        XCTAssertFalse(save.isEnabled)
        app.buttons["Annuler"].tap()
    }
}
