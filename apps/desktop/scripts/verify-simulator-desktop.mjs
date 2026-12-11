import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const playwright = await import(pathToFileURL(join(process.env.ATLAS_PLAYWRIGHT_ROOT, "node_modules/playwright/index.mjs")).href);
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "1420", "--strictPort"], { stdio: "inherit" });
let browser;
try {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await fetch("http://127.0.0.1:1420/").then(r => r.ok, () => false)) break;
    await sleep(200);
  }
  browser = await playwright.chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const external = [];
  const pageErrors = [];
  page.on("pageerror", e => { pageErrors.push(e.message); console.error("Page error:", e.message); });
  page.on("console", line => {
    if (line.type() === "error") console.error("Browser console:", line.text());
  });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.protocol.startsWith("http") && url.hostname !== "127.0.0.1") {
      external.push(url.origin); return route.abort();
    }
    return route.continue();
  });
  await page.addInitScript(() => {
    if (window !== window.top) return;
    localStorage.setItem("appearance.navigationFavorites.v1", JSON.stringify(["Portefeuille", "Prévisionnel"]));
    const account = { id:"fixture-pea", name:"PEA fictif", account_type:"pea", currency:"EUR", cash_balance:123.10, include_in_net_worth:true };
    const position = { position_id:"fixture-position", account_id:account.id, security_id:"fixture-symbol", account_name:account.name,
      security_name:"ETF fictif", ticker:"DUMMY", asset_class:"ETF", quantity:1, average_price:500, current_price:620,
      value:620, cost:500, performance_amount:120, performance_percent:24, price_warning:null, price_source:null, price_date:null };
    const dashboard = { summary:{ total:743.1, performance_amount:120, performance_percent:24,start_date:"2026-01-01" },
       positions:[],accounts:[{...account,positions_value:620,total_value:743.1,weight:100}],allocation:[],snapshots:[] };
    window.atlasSmokeInvokes = [];
    let callback = 0;
    window.__TAURI_INTERNALS__ = { transformCallback: () => ++callback, invoke: async command => {
      window.atlasSmokeInvokes.push(command);
      if (command === "get_accounts") return [account];
      if (command === "get_positions_page") return [position];
      if (command.includes("dashboard_data")) return dashboard;
      if (command === "get_personal_vehicles") return [{ id:2, name:"Véhicule fictif", estimated_cents:170690, purchase_cents:null, valued_on:"2026-01-01", include_in_net_worth:true }];
      if (command === "get_personal_properties") return [];
      if (command.includes("plugin:event|listen")) return ++callback;
      return [];
    }};
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  });
  await page.goto("http://127.0.0.1:1420/");
  const nav = page.getByRole("button",{name:"Prévisionnel",exact:true});
  try {
    await page.locator(".app-shell").waitFor({ timeout: 12_000 });
    await nav.click({ timeout: 5_000 });
  } catch (e) {
    console.error("Atlas boot failed:", pageErrors);
    console.error("Visible page:", (await page.locator("body").innerText()).slice(0, 500));
    throw e;
  }
  const iframe = page.locator("iframe.atlas-simulator-frame");
  await iframe.waitFor();
  assert.equal(await iframe.getAttribute("sandbox"), "allow-scripts");
  const frameBounds = await iframe.boundingBox();
  const mainBounds = await page.locator(".app-shell > .main").boundingBox();
  assert.ok(frameBounds.x > mainBounds.x && frameBounds.x + frameBounds.width <= mainBounds.x + mainBounds.width,
            "Forecast must fit in the Atlas content pane, with sidebar and padding preserved");
  const content = page.frameLocator("iframe.atlas-simulator-frame");
  await content.locator("#atlas-base-net").waitFor();
  const expectText = async (control, value) => {
    for (let i=0;i<50;i++) {
      if ((await control.textContent()).replace(/\s/g,"") === value) return;
      await sleep(100);
    }
    throw new Error("Unexpected value: " + await control.textContent());
  };
  await expectText(content.locator("#atlas-base-net"), "2450€");
  assert.ok(await content.locator("#mainChart").isVisible());
  assert.equal(await content.locator("#atlas-base-personal").inputValue(), "1706.9");
  await content.locator("#atlas-base-personal").fill("1000");
  await content.locator("#atlas-base-personal").press("Tab");
  await expectText(content.locator("#atlas-base-net"),"1743€");
  await page.getByRole("button",{name:"Masquer prix"}).click();
  assert.equal(await iframe.isVisible(), false);
  await page.getByRole("button",{name:"Afficher prix"}).click();
  await expectText(content.locator("#atlas-base-net"),"1743€");
  await page.getByRole("button",{name:"Reprendre mon patrimoine actuel"}).click();
  await expectText(content.locator("#atlas-base-net"),"2450€");
  assert.deepEqual(external,[]);
  assert.deepEqual(pageErrors,[]);
  const calls = await page.evaluate(() => window.atlasSmokeInvokes);
  assert.equal(calls.some(x => /^(create|update|delete|import|save)_/.test(x) && x !== "update_open_position_prices"),false);
  console.log("Prévisionnel desktop smoke passed: initial capital, offline chart, edit, privacy, reset, no native write.");
} finally {
  await browser?.close();
  server.kill();
}
