import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {pathToFileURL} from "node:url";
import {join} from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
const {chromium}=await import(pathToFileURL(join(process.env.ATLAS_PLAYWRIGHT_ROOT,"node_modules/playwright/index.mjs")).href);
const server=spawn(process.execPath,["node_modules/vite/bin/vite.js","preview","--host","127.0.0.1","--port","1421","--strictPort"],{stdio:"inherit"});
let browser;
try {
  for(let i=0;i<60;i++){if(await fetch("http://127.0.0.1:1421").then(r=>r.ok,()=>false))break;await sleep(250)}
  browser=await chromium.launch({headless:true,executablePath:process.env.ATLAS_CHROME_PATH,args:["--no-sandbox","--disable-dev-shm-usage"]});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const errors=[];const outside=[];page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",route=>{const u=new URL(route.request().url());if(/^https?:$/.test(u.protocol)&&u.hostname!=="127.0.0.1"){outside.push(u.origin);return route.abort()}return route.continue()});
  await page.addInitScript(()=>{
    if (window !== window.top) return;
    localStorage.setItem("appearance.navigationFavorites.v1", JSON.stringify(["Portefeuille", "Répartition"]));
    const accounts=[{id:"p",name:"Compte actions fictif",account_type:"pea",currency:"EUR",cash_balance:200,include_in_net_worth:true},{id:"c",name:"CTO fictif",account_type:"cto",currency:"EUR",cash_balance:0,include_in_net_worth:true}];
    const securities=[{id:"s1",name:"Amundi S&P 500",ticker:"PSP5.PA",isin:"FR0011871128",asset_class:"ETF",currency:"EUR",current_price:100},{id:"s2",name:"SPIE",ticker:"SPIE.PA",isin:"FR0012757854",asset_class:"Actions",currency:"EUR",current_price:100},{id:"s3",name:"ETF non documenté",ticker:"DUMMY",isin:"FR0000000000",asset_class:"ETF",currency:"EUR",current_price:100}];
    const positions=securities.map((s,i)=>({position_id:"pos"+i,account_id:i===2?"c":"p",security_id:s.id,account_name:accounts[i===2?1:0].name,security_name:s.name,ticker:s.ticker,asset_class:s.asset_class,quantity:1,average_price:100,current_price:100,value:100,cost:100,performance_amount:0,performance_percent:0,price_warning:null,price_source:null,price_date:null}));
    const dash={summary:{total:500,performance_amount:0,performance_percent:0,start_date:"2026-01-01"},positions:[],accounts:accounts.map((a,i)=>({...a,positions_value:i?100:200,total_value:i?100:400,weight:i?20:80})),allocation:[],snapshots:[]};
    window.atlasSmokeInvokes=[];let cb=0;window.__TAURI_INTERNALS__={transformCallback:()=>++cb,invoke:async cmd=>{window.atlasSmokeInvokes.push(cmd);if(cmd==="get_accounts")return accounts;if(cmd==="get_positions_page")return positions;if(cmd==="get_securities")return securities;if(cmd.includes("dashboard_data"))return dash;if(cmd.includes("plugin:event|listen"))return ++cb;return []}};window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
  });
  await page.goto("http://127.0.0.1:1421/");
  try {
    await page.locator(".app-shell.atlas-design").waitFor({timeout:15000});
    await page.getByRole("button",{name:"Répartition",exact:true}).click({timeout:10000});
  } catch (e) {
    console.error("Atlas boot failed:", errors);
    console.error("Visible page:", (await page.locator("body").innerText()).slice(0,2000));
    throw e;
  }
  const panel=page.locator(".atlas-diversification");
  await panel.waitFor();await panel.scrollIntoViewIfNeeded();
  await panel.getByLabel("Périmètre").selectOption("pea");
  assert.ok((await panel.locator(".atlas-geo-kpis").innerText()).includes("50,0"));
  assert.equal(await panel.locator(".atlas-world-map path").count()>100,true);
  assert.equal(await panel.locator(".atlas-equity-donut").count(),1);
  const layout=await panel.evaluate(el=>{
    const geo=el.querySelector(".atlas-geo-panel"), sector=el.querySelector(".atlas-sector-panel"), map=geo.querySelector(".atlas-world-map");
    return {geo:geo.getBoundingClientRect().toJSON(),sector:sector.getBoundingClientRect().toJSON(),map:map.getBoundingClientRect().toJSON(),lists:[...el.querySelectorAll(".atlas-exposure-list")].map(x=>({client:x.clientHeight,scroll:x.scrollHeight,overflow:getComputedStyle(x).overflowY}))};
  });
  assert.ok(layout.geo.bottom<=layout.sector.top,"geography precedes sectors");
  assert.ok(layout.map.width>=layout.geo.width*0.9,"map uses the full-width card");
  assert.ok(layout.lists.every(x=>x.scroll<=x.client+1 && x.overflow==="visible"),"no internal scrolling");
  assert.ok((await panel.locator(".atlas-diversification-meta").innerText()).includes("100,0 %"));
  await panel.getByText("Corriger les secteurs et pays des actions",{exact:true}).click();
  await panel.getByLabel("Pays de SPIE").selectOption("DE");
  assert.ok((await panel.locator(".atlas-geo-kpis").innerText()).includes("Allemagne"));
  await panel.getByLabel("Pays de SPIE").selectOption("auto");
  assert.ok((await panel.locator(".atlas-geo-kpis").innerText()).includes("France"));
  await panel.getByLabel("Secteur de SPIE").selectOption("Finance");
  assert.ok((await panel.locator(".atlas-sector-panel .atlas-exposure-list").innerText()).includes("Finance"));
  await panel.getByLabel("Secteur de SPIE").selectOption("auto");
  await panel.getByText("Corriger les secteurs et pays des actions",{exact:true}).click();
  if(process.env.ATLAS_DIVERSIFICATION_SCREENSHOT)await panel.screenshot({path:process.env.ATLAS_DIVERSIFICATION_SCREENSHOT});
  await panel.getByLabel("Périmètre").selectOption("all");
  assert.ok((await panel.locator(".atlas-diversification-meta").innerText()).includes("50,0 %"));
  assert.ok((await panel.locator(".atlas-geo-panel .atlas-exposure-list").innerText()).includes("Non renseigné"));
  await page.getByRole("button",{name:"Masquer prix"}).click();
  assert.ok((await panel.locator(".atlas-diversification-meta").innerText()).includes("••••••"));
  await page.getByRole("button",{name:"Afficher prix"}).click();
  await page.getByRole("button",{name:"Mode sombre",exact:true}).click();
  assert.ok(await page.locator(".app-shell.dark .atlas-world-map").isVisible());
  await page.setViewportSize({width:1100,height:740});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
  const calls=await page.evaluate(()=>window.atlasSmokeInvokes);assert.equal(calls.some(x=>/^(create|update|delete|import|save)_/.test(x)&&x!=="update_open_position_prices"),false);
  console.log("Diversification desktop smoke passed: real allocation view, PEA scope, breakdown, map, manual overrides, unknown ETF, privacy and dark mode.");
}finally{await browser?.close();server.kill()}
