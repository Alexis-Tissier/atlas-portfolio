import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDefaultScenario, createExample, simulate } from "../src/core/forecastEngine.mjs";
import { buildSimulatorSeed, simulatorSeedVersion } from "../src/core/simulatorSeed.ts";

test("precise Atlas capital, disjoint holdings, exclusions and debts", () => {
  const account = (id, account_type, cash_balance, include_in_net_worth = true, currency = "EUR") =>
    ({ id, account_type, cash_balance, currency, include_in_net_worth });
  const result = buildSimulatorSeed([
    account("a", "livret_a", 8200.5), account("p", "pea", 117.05), account("o", "other", 400),
    account("c", "current_account", -125.19), account("x", "pea", 9e5, false),
    account("y", "cto", 400, true, "USD")
  ], [
    { position_id: "1", account_id: "p", value: 2601.17 },
    { position_id: "2", account_id: "x", value: 1e5 },
    { position_id: "3", account_id: "y", value: 35.6 },
  ], [{ estimated_cents: 320000, include_in_net_worth: true }],
  [{ estimated_cents: 12300000, mortgage_cents: 9400000, include_in_net_worth: true },
   { estimated_cents: 1, mortgage_cents: 10000000, include_in_net_worth: false }]);
  assert.deepEqual(result, {
    payload: [simulatorSeedVersion,820050,0,0,0,271822,3560,0,0,0,40000,320000,12300000,9412519],
    foreignBalances: 1, excluded: 2,
  });
  assert.throws(() => buildSimulatorSeed([], [{position_id:"a",account_id:"unknown",value:1}], [], []), /changé/);
  assert.throws(() => buildSimulatorSeed([account("a","pea", Infinity)], [], [], []), /exploitable/);
});


const legacyFixtures=JSON.parse(readFileSync(new URL("./fixtures/forecast-0.1.24.json",import.meta.url),"utf8"));
function comparable(a,b,label) {
  if(typeof b==="number") {
    assert.equal(typeof a,"number",label);
    assert.ok(Math.abs(a-b) <= Math.max(1e-8, Math.abs(b)*1e-11),label+" ("+a+" vs "+b+")");
  } else if(Array.isArray(b)) {
    assert.equal(a.length,b.length,label+".length");
    for(let i=0;i<b.length;i++)comparable(a[i],b[i],label+"["+i+"]");
  } else if(b!==null&&typeof b==="object"){
    assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),label+" keys");
    for(const k in b)comparable(a[k],b[k],label+"."+k);
  } else if(typeof b==="string") {
    assert.equal(a.replace(/\s/g," "),b.replace(/\s/g," "),label);
  } else assert.equal(a,b,label);
}
for(const {name,cfg,variants} of legacyFixtures) {
  test("legacy 0.1.24 numerical parity: "+name,()=>{
    [0,-2,2].forEach((delta,i)=>{
      const copy=structuredClone(cfg);
      if(delta)for(const e of Object.values(copy.expert)) e.rate+=delta;
      comparable(simulate(copy),variants[i],name+" / "+delta);
    });
    if(["achatRp","fire4","complet"].includes(name)) comparable(simulate(createExample(name)),variants[0],name+" preset");
  });
}
test("editable projection remains pure, frozen A/B do not inherit future edits",()=>{
  const cfg=createDefaultScenario();
  cfg.initAmounts.pea=1000;cfg.baseline.personal=1200;cfg.baseline.debt=400;cfg.initTotal=1000;
  const before=structuredClone(cfg), first=simulate(cfg), frozen=structuredClone(first);
  assert.deepEqual(cfg,before);
  assert.equal(first.series.totalNet[0],1800);
  assert.equal(first.series.productiveNet[0],1000);
  cfg.baseline.personal=900;
  assert.equal(simulate(cfg).series.totalNet[0],1500);
  assert.equal(frozen.series.totalNet[0],1800);
});
