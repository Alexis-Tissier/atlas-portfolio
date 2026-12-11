import XCTest

final class AtlasHomeQuotesUITests: XCTestCase {
    func testHomeAndAccountUseSameLiveEstimateWithoutRewritingPCBalance() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--atlas-home-quotes-test", "--atlas-public-quotes-reset"]
        app.launch()
        let liveTotal = app.staticTexts["atlasHomeQuoteEstimate"]
        XCTAssertTrue(liveTotal.waitForExistence(timeout: 20))
        XCTAssertTrue(liveTotal.label.contains("210"))
        XCTAssertTrue(app.staticTexts["atlasHomePCTotal"].label.contains("200"))
        let pea = app.buttons["atlasAccountRecap-q-pea"]
        XCTAssertTrue(pea.waitForExistence(timeout: 15))
        for _ in 0..<4 where !pea.isHittable { app.swipeUp() }
        XCTAssertTrue(pea.label.contains("210"))
        pea.tap()
        let estimate = app.descendants(matching: .any)["atlasAccountQuoteEstimate"].firstMatch
        for _ in 0..<4 where !estimate.exists { app.swipeUp() }
        XCTAssertTrue(estimate.exists)
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format:"label CONTAINS %@", "210")).firstMatch.exists)
        app.navigationBars.buttons.firstMatch.tap()

        let life = app.buttons["atlasAccountRecap-q-av"]
        XCTAssertTrue(life.waitForExistence(timeout: 15))
        XCTAssertTrue(life.label.localizedCaseInsensitiveContains("partielle"))
        life.tap()
        for _ in 0..<4 where !app.staticTexts.containing(NSPredicate(format:"label CONTAINS %@", "certains supports")).firstMatch.exists { app.swipeUp() }
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format:"label CONTAINS[c] %@", "certains supports")).firstMatch.exists)
        app.navigationBars.buttons.firstMatch.tap()

        app.atlasTab("positions","Positions").tap()
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format:"label CONTAINS %@", "110")).firstMatch.waitForExistence(timeout: 15))
        app.atlasTab("home","Accueil").tap()
        app.buttons["atlasPrivacy"].tap()
        XCTAssertFalse(app.staticTexts["atlasHomeQuoteEstimate"].exists)
        XCTAssertFalse(app.staticTexts["atlasHomePCTotal"].label.contains("200"))
    }
}
