import XCTest

final class AtlasPublicQuotesUITests: XCTestCase {
    func testReadOnlyQuoteAndOfflineRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--atlas-public-quotes-test", "--atlas-public-quotes-reset"]
        app.launch()
        app.atlasTab("positions","Positions").tap()
        let update = app.buttons["atlasRefreshPublicQuotes"]
        XCTAssertTrue(update.waitForExistence(timeout: 10))
        update.tap()
        let estimate = app.staticTexts.containing(NSPredicate(format:"label CONTAINS %@", "Estimation iPhone")).firstMatch
        XCTAssertTrue(estimate.waitForExistence(timeout: 12))
        app.terminate()
        app.launchArguments = ["--atlas-public-quotes-test", "--atlas-public-quotes-offline"]
        app.launch()
        app.atlasTab("positions","Positions").tap()
        XCTAssertTrue(estimate.waitForExistence(timeout: 12))
        app.buttons.containing(.staticText, identifier:"Action synthétique").firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Cours PC importé"].waitForExistence(timeout: 12))
        for _ in 0..<4 where !app.staticTexts["Heure du cours"].exists { app.swipeUp() }
        XCTAssertTrue(app.staticTexts["Heure du cours"].exists)
        app.atlasTab("home","Accueil").tap()
        app.buttons["atlasPrivacy"].tap()
        app.atlasTab("positions","Positions").tap()
        XCTAssertFalse(app.staticTexts["Heure du cours"].exists)
    }
}
