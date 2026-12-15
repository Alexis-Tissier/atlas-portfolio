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
  browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.ATLAS_CHROME_PATH, args: process.env.ATLAS_CHROME_PATH ? ["--no-sandbox", "--disable-dev-shm-usage"] : [] });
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
    await page.locator(".app-shell.atlas-design").waitFor();
    await page.getByText("Véhicule fictif", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Comparer : actuel" }).count(), 0, "Demo switch never appears in production");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+2), "Home fits a full desktop");
    await page.setViewportSize({width:1100,height:740});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+2), "Home fits the minimum app width");
    await page.setViewportSize({width:1440,height:900});
    await page.getByRole("button",{name:"Mode sombre",exact:true}).click();
    assert.ok(await page.locator(".app-shell.atlas-design.dark").isVisible());
    await page.getByRole("button",{name:"Mode clair",exact:true}).click();
    await nav.click({ timeout: 5_000 });
  } catch (e) {
    console.error("Atlas boot failed:", pageErrors);
    console.error("Visible page:", (await page.locator("body").innerText()).slice(0, 500));
    throw e;
  }
  const forecast = page.locator(".fc-page");
  await forecast.waitFor();
  assert.equal(await forecast.locator("iframe").count(),0);
  const expectText=async(locator,want)=>{
    for(let i=0;i<60;i++){
      if((await locator.textContent()).replace(/\s/g,"")===want)return;
      await sleep(100);
    }
    throw new Error("Unexpected value: "+await locator.textContent());
  };
  const initial=page.getByTestId("forecast-starting");
  const exact=page.getByTestId("forecast-value");
  await expectText(initial,"2450,00€");
  await expectText(exact,"2450,00€");
  const chart=forecast.locator("canvas");
  assert.ok(await chart.isVisible());
  await page.getByRole("slider",{name:"Année affichée"}).focus();
  await page.keyboard.press("ArrowRight");
  assert.notEqual((await exact.textContent()).replace(/\s/g,""),"2450,00€");
  await page.keyboard.press("Home");
  await expectText(exact,"2450,00€");
  await page.getByRole("button",{name:"Figer le scénario A"}).click();
  await expectText(page.getByTestId("forecast-frozen-A"),"2450,00€");
  const capital=page.getByTestId("forecast-base-personal");
  assert.equal(await capital.inputValue(),"1706.9");
  await capital.fill("1000");
  await capital.press("Tab");
  await expectText(initial,"1743,10€");
  await expectText(page.getByTestId("forecast-frozen-A"),"2450,00€");
  await page.getByRole("button",{name:"Figer le scénario B"}).click();
  await expectText(page.getByTestId("forecast-frozen-B"),"1743,10€");
  await page.getByRole("button",{name:"Masquer prix"}).click();
  assert.equal(await forecast.locator("canvas").count(),0);
  assert.equal(await page.getByTestId("forecast-starting").count(),0);
  await page.getByRole("button",{name:"Afficher prix"}).click();
  await expectText(initial,"1743,10€");
  await page.getByRole("button",{name:"Reprendre mon patrimoine actuel"}).click();
  await expectText(initial,"2450,00€");
  await expectText(page.getByTestId("forecast-frozen-B"),"1743,10€");
  await page.getByRole("button",{name:"Paliers",exact:true}).click();
  await page.getByRole("button",{name:"Ajouter un palier"}).click();
  assert.ok(await page.getByText("Palier 2",{exact:true}).count()>0);
  await page.getByRole("button",{name:"Événements",exact:true}).click();
  await page.getByRole("button",{name:"+ Arbitrage",exact:true}).click();
  await page.getByLabel("Mode de l’arbitrage").selectOption("pct");
  await page.getByLabel("Part transférée").fill("25");
  await page.getByRole("button",{name:"Hypothèses",exact:true}).click();
  assert.ok(await page.getByLabel("Plafond de déduction PER").isVisible());
  await page.setViewportSize({width:1100,height:740});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+2),"No horizontal viewport overflow");
  const pane = await page.locator(".app-shell > .main").boundingBox();
  const view = await forecast.boundingBox();
  const cards = await forecast.locator(".fc-summary").boundingBox();
  assert.ok(view.x>=pane.x-1 && view.x+view.width<=pane.x+pane.width+2,"Forecast stays in the Atlas content pane");
  assert.ok(cards.x>=view.x+12 && cards.x+cards.width<=view.x+view.width-12,"Same left and right inset as native Atlas pages");
  assert.ok(await forecast.locator(".fc-grid").evaluate(el=>el.scrollWidth<=el.clientWidth+2),"No clipped forecast grid at 1100px");
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole("button",{name:"Capital",exact:true}).click();
  await page.getByRole("button",{name:"Projection",exact:true}).click();
  await page.getByRole("button",{name:"Mode sombre",exact:true}).click();
  assert.ok(await page.locator(".app-shell.dark .fc-page canvas").isVisible());
  await page.getByRole("button",{name:"Mode clair",exact:true}).click();
  if (process.env.ATLAS_FORECAST_SCREENSHOT) {
    await page.locator(".app-shell > .main").evaluate(el=>el.scrollTop=0);
    await page.screenshot({path:process.env.ATLAS_FORECAST_SCREENSHOT});
  }
  assert.deepEqual(external,[]);
  assert.deepEqual(pageErrors,[]);
  const calls = await page.evaluate(() => window.atlasSmokeInvokes);
  assert.equal(calls.some(x => /^(create|update|delete|import|save)_/.test(x) && x !== "update_open_position_prices"),false);
  console.log("Native Forecast desktop smoke passed: Atlas panel, precise cursor, A/B isolation, privacy, reset, stages, events, assumptions, narrow viewport and no native write.");
} finally {
  await browser?.close();
  server.kill();
}
