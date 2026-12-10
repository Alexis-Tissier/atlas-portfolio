import XCTest

final class AtlasUITests: XCTestCase {
    func testFilePickerCanOpenFromSyncSheet() {
        let app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        app.buttons["atlasSync"].tap()
        let input = app.buttons["atlasFileImport"]
        XCTAssertTrue(input.waitForExistence(timeout: 10))
        input.tap()
        let cancel = app.buttons["Cancel"].firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 15), "The system Files picker did not open")
        cancel.tap()
        XCTAssertTrue(input.waitForExistence(timeout: 10))
    }
    func testCoreScreens() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        func check(_ text: String) {
            XCTAssertTrue(app.descendants(matching: .any).containing(NSPredicate(format: "label CONTAINS[c] %@", text)).firstMatch.waitForExistence(timeout: 10), text)
        }
        func shot(_ name: String) {
            let item = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            item.name = name; item.lifetime = .keepAlways; add(item)
        }
        check("Données fictives"); shot("01-Accueil")
        let tabs = app.tabBars.firstMatch
        tabs.buttons["Positions"].tap()
        check("ETF Monde exemple"); shot("02-Positions")
        app.staticTexts["ETF Monde exemple"].firstMatch.tap()
        check("PRU")
        let bottom = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.80))
        let top = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.49))
        bottom.press(forDuration: 0.08, thenDragTo: top)
        check("bougies"); shot("03-Fiche")
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["Fermées"].tap()
        check("Action exemple"); shot("04-Fermées")
        tabs.buttons["Transactions"].tap()
        check("Journal"); shot("05-Transactions")
        tabs.buttons["Performance"].tap()
        check("Rendement annualisé"); shot("06-Performance")
        tabs.buttons["Budget"].tap()
        check("Avant investissements"); shot("07-Budget")
    }
}
