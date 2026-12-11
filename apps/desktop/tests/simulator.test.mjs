import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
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

const h = readFileSync(new URL("../src/simulator/source.html", import.meta.url), "utf8");
const js = readFileSync(new URL("../src/simulator/runtime.js", import.meta.url), "utf8");
test("reviewed simulator has no active markup, network, storage or outbound bridge", () => {
  assert.doesNotMatch(h, /<(?:script|img|link|iframe|form|base|object|a)\b|\s(?:on\w+|href|src)\s*=/i);
  assert.doesNotMatch(js, /https?:\/\/|(?:fetch|postMessage|XMLHttpRequest|WebSocket)\s*\(|navigator\.|window\.location|localStorage|sessionStorage|__TAURI/);
  assert.match(js, /event\.source !== window\.parent/);
  assert.match(js, /\$\{html\(ev\.label\)\}/);
});

test("sandbox code hydrates from numeric parent payload only, zero-return extras, and independent snapshots", () => {
  const parent = {};
  const listeners = {};
  const elements = new Map();
  const el = (id) => {
    if (!elements.has(id)) elements.set(id, { classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {} });
    return elements.get(id);
  };
  const ctx = vm.createContext({window:{parent,addEventListener:(name,f)=>{listeners[name]=f;}},
    document:{addEventListener(){}, getElementById: el, querySelectorAll: () => []},
    setTimeout(){}, requestAnimationFrame(){},
  });
  vm.runInContext(js, ctx);
  vm.runInContext("renderAll = () => { lastSim = simulate(state); }; state.stages = [createStage({duration: 1})];", ctx);
  const seed = [2401, 2600000,0,0,0,100000,0,0,0,0,200000,330000,10000000,9000000];
  listeners.message({source:{},data:seed});
  listeners.message({source:parent,data:[...seed, 0]});
  assert.equal(vm.runInContext("state.initAmounts.livretA",ctx), 0);
  listeners.message({source:parent,data:seed});
  assert.equal(vm.runInContext("lastSim.series.totalNet[0]",ctx), 42300);
  assert.equal(vm.runInContext("lastSim.series.cto",ctx), undefined);
  assert.equal(vm.runInContext("lastSim.series.safeNet[0]",ctx), 26000, "Initial value is not a new capped contribution");
  assert.equal(vm.runInContext("lastSim.series.productiveNet[0]",ctx), 27000);
  assert.equal(vm.runInContext("lastSim.series.staticLiabilities[1]",ctx), -90000);
  assert.equal(vm.runInContext("lastSim.series.staticAssets[1]",ctx), 105300);
  vm.runInContext("freezeScenario('A')", ctx);
  listeners.message({source:parent,data:[2401,...Array(13).fill(0)]});
  assert.equal(vm.runInContext("lastSim.series.totalNet[0]",ctx), 0);
  assert.equal(vm.runInContext("frozen.A.series.totalNet[0]",ctx), 42300);
  vm.runInContext("freezeScenario('B')", ctx);
  assert.equal(vm.runInContext("frozen.B.series.totalNet[0]",ctx), 0);
  assert.equal(vm.runInContext("html('<img>')",ctx), "&lt;img&gt;");
});
