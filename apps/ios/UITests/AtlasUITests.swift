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
    func testUnlockedCopyResumesAfterGoingHomeAndRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments += ["--atlas-vault-test", "--atlas-reset-test-keychain", "-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        XCTAssertTrue(app.staticTexts["atlasVaultLocked"].waitForExistence(timeout: 12))
        app.buttons["atlasUnlockSaved"].tap()
        let field = app.secureTextFields["atlasVaultPassword"]
        XCTAssertTrue(field.waitForExistence(timeout: 12))
        field.tap()
        field.typeText("atlas-test-fixture")
        app.buttons["atlasVaultConfirm"].tap()
        XCTAssertTrue(app.staticTexts["Copie locale"].waitForExistence(timeout: 12))
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(app.staticTexts["Copie locale"].waitForExistence(timeout: 12))
        XCTAssertFalse(app.staticTexts["atlasVaultLocked"].exists)
        app.terminate()
        app.launchArguments.removeAll { $0 == "--atlas-reset-test-keychain" }
        app.launch()
        XCTAssertTrue(app.staticTexts["Copie locale"].waitForExistence(timeout: 12))
        XCTAssertFalse(app.staticTexts["atlasVaultLocked"].exists)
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
        let privacy = app.buttons["atlasPrivacy"]
        privacy.tap()
        check("Montants masqués"); shot("01b-Confidentialite")
        privacy.tap()
        app.tabBars.buttons["Positions"].tap()
        check("ETF Monde exemple"); shot("02-Positions")
        app.staticTexts["ETF Monde exemple"].firstMatch.tap()
        check("PRU")
        let bottom = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.80))
        let top = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.49))
        bottom.press(forDuration: 0.08, thenDragTo: top)
        check("bougies")
        check("Clôture")
        shot("03-Fiche")
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["Fermées"].tap()
        check("Action exemple"); shot("04-Fermées")
        app.staticTexts["Action exemple"].firstMatch.tap()
        let bottomChart = app.coordinate(withNormalizedOffset: CGVector(dx: 0.53, dy: 0.79))
        let topChart = app.coordinate(withNormalizedOffset: CGVector(dx: 0.53, dy: 0.54))
        bottomChart.press(forDuration: 0.08, thenDragTo: topChart)
        check("Achats"); check("Ventes"); shot("04b-Reperes")
        app.tabBars.buttons["Transactions"].tap()
        check("Journal")
        XCTAssertTrue(app.buttons["atlasTradesAccount"].exists)
        XCTAssertTrue(app.buttons["atlasTradesKind"].exists)
        shot("05-Transactions")
        app.tabBars.buttons["Performance"].tap()
        check("Gain depuis l’ouverture"); check("Valeur du portefeuille"); shot("06-Performance")
        app.buttons["atlasPerformanceScope"].tap()
        app.buttons["PEA"].tap()
        app.buttons["Livret A"].tap()
        app.buttons["OK"].tap()
        check("2 comptes")
        check("Valeur du portefeuille")
        shot("06b-Courbe")
        app.tabBars.buttons["Budget"].tap()
        XCTAssertTrue(app.buttons["atlasBudgetMonth"].exists)
        check("Reste après investissements"); shot("07-Budget")
    }
}
