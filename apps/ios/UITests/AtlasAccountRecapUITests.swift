import XCTest

extension XCUIApplication {
    func atlasTab(_ id: String, _ label: String) -> XCUIElement {
        let custom = buttons["atlasTab-" + id]
        return custom.exists ? custom : tabBars.buttons[label]
    }
}

final class AtlasAccountRecapUITests: XCTestCase {
    func testAccountCardsShowScopedProjectionAndRespectPrivacy() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--atlas-account-recap-test"]
        app.launch()
        let pea = app.buttons["atlasAccountRecap-recap-pea"]
        XCTAssertTrue(pea.waitForExistence(timeout: 20))
        let homeScreenshot = XCTAttachment(screenshot: app.screenshot())
        homeScreenshot.name = "Atlas-Accueil"
        homeScreenshot.lifetime = .keepAlways
        add(homeScreenshot)
        pea.tap()
        XCTAssertTrue(app.navigationBars["PEA exemple"].waitForExistence(timeout: 12))
        XCTAssertTrue(app.staticTexts["Valeur totale"].exists)
        for _ in 0..<4 where !app.staticTexts["Rendement estimé (TWR)"].exists { app.swipeUp() }
        XCTAssertTrue(app.staticTexts["Rendement estimé (TWR)"].exists)
        XCTAssertFalse(app.staticTexts["Dépôt livret"].exists)
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["atlasAccountRecap-recap-savings"].tap()
        XCTAssertTrue(app.navigationBars["Livret A exemple"].waitForExistence(timeout: 12))
        for _ in 0..<4 where !app.staticTexts["Évolution du solde"].exists { app.swipeUp() }
        XCTAssertTrue(app.staticTexts["Évolution du solde"].exists)
        XCTAssertFalse(app.staticTexts["Rendement estimé (TWR)"].exists)
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["atlasPrivacy"].tap()
        app.buttons["atlasAccountRecap-recap-pea"].tap()
        XCTAssertTrue(app.staticTexts["Montants et courbes masqués."].waitForExistence(timeout: 12))
        XCTAssertFalse(app.staticTexts["Rendement estimé (TWR)"].exists)
        XCTAssertFalse(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "312")).firstMatch.exists)
    }

    func testTabBarRoutingWithCompactSelection() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--atlas-account-recap-test"]
        app.launch()
        XCTAssertTrue(app.atlasTab("home","Accueil").waitForExistence(timeout: 20))
        for (id, label) in [("positions","Positions"), ("transactions","Transactions"), ("performance","Performance"), ("budget","Budget")] {
            let item = app.atlasTab(id,label)
            XCTAssertTrue(item.isHittable)
            item.tap()
            XCTAssertTrue(app.staticTexts[label].firstMatch.exists)
            if id == "transactions" {
                let shot = XCTAttachment(screenshot: app.screenshot())
                shot.name = "Atlas-Transactions"; shot.lifetime = .keepAlways; add(shot)
            }
        }
        app.atlasTab("home","Accueil").tap()
        XCTAssertTrue(app.staticTexts["Mes comptes"].firstMatch.exists)
        if app.buttons["atlasTab-home"].exists {
            XCTAssertTrue(app.buttons["atlasTab-home"].isSelected)
            XCTAssertFalse(app.buttons["atlasTab-transactions"].isSelected)
        }
    }
}
