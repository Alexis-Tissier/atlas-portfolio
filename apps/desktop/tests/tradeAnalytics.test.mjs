import test from "node:test";
import assert from "node:assert/strict";
import { buildTrades, summarizeTrades, tradeReturn, tradeResult } from "../src/core/tradeAnalytics.ts";

const tx = (id, date, transaction_type, quantity, price, fees = 0, account_id = "pea") => ({
  id, date, transaction_type, quantity, price, fees, account_id, account_name: account_id,
  security_id: "total", security_name: "TotalEnergies", security_ticker: "TTE",
  amount: quantity * price, from_account_id: null, to_account_id: null,
  from_account_name: null, to_account_name: null, note: null,
});
const build = (rows, positions = []) => buildTrades([...rows].reverse(), positions, new Set(["pea"]));
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

test("two full round trips are independent; arithmetic sum is 20 points", () => {
  const { trades, issues } = build([
    tx("a","2025-01-01","buy",1,100), tx("b","2025-02-01","sell",1,110),
    tx("c","2025-03-01","buy",1,200), tx("d","2025-04-01","sell",1,220),
  ]);
  assert.equal(issues,0); assert.equal(trades.length,2);
  close(tradeReturn(trades[0]),10); close(tradeReturn(trades[1]),10);
  close(trades.reduce((sum,t)=>sum+tradeReturn(t),0),20);
  close(summarizeTrades(trades).avgInvested,150);
  close(summarizeTrades(trades).avgGain,15);
  close(summarizeTrades(trades).winRate,100);
});

test("reinforcement and partial sale stay in same cycle, fees counted once", () => {
  const { trades } = build([
    tx("a","2025-01-01","buy",1,100,1), tx("b","2025-02-01","buy",1,120,1),
    tx("c","2025-03-01","sell",1,130,1), tx("d","2025-04-01","sell",1,140,1),
  ]);
  assert.equal(trades.length,1);
  close(tradeResult(trades[0]),46); close(trades[0].fees,4);
  close(tradeReturn(trades[0]),46/222*100);
});

test("closed and reopened position coexist; current market value is not a realized gain", () => {
  const p = { position_id:"p", account_id:"pea", security_id:"total", account_name:"pea", security_name:"TotalEnergies",
    ticker:"TTE", asset_class:"Actions", quantity:1, cost:100, value:120, current_price:120 };
  const { trades, issues } = build([
    tx("a","2025-01-01","buy",1,100), tx("b","2025-02-01","sell",1,110),
    tx("c","2025-03-01","buy",1,100),
  ],[p]);
  assert.equal(issues,0); assert.equal(trades.length,2);
  close(trades[1].realized,0); close(tradeResult(trades[1]),20);
  assert.equal(summarizeTrades(trades).verified,1);
});

test("unknown cost is not treated as profit and excluded from averages", () => {
  const { trades, issues } = build([tx("a","2025-01-01","sell",1,100)]);
  assert.ok(issues>0); assert.equal(trades[0].incomplete,true);
  assert.equal(tradeResult(trades[0]),null); assert.equal(trades[0].realized,0);
  assert.equal(summarizeTrades(trades).verified,0);
});

test("same-day trades retain API creation order, not alphabetical IDs", () => {
  const { trades, issues } = build([
    tx("z","2025-01-01","buy",1,100), tx("a","2025-01-01","sell",1,110),
  ]);
  assert.equal(issues,0); close(tradeResult(trades[0]),10);
});

test("accounts do not share cost basis", () => {
  const { trades } = build([tx("a","2025-01-01","buy",1,100),tx("b","2025-02-01","sell",1,110,0,"cto")]);
  assert.equal(trades.length,1); assert.equal(trades[0].closed,null);
});

test("weighted return before fees uses purchase principal, not total buy and sell fees",()=>{
  const {trades}=build([tx("a","2025-01-01","buy",1,100,2),tx("b","2025-02-01","sell",1,110,3)]);
  const stats=summarizeTrades(trades);
  close(stats.totalGain,5);close(stats.weightedReturn,5/102*100);close(stats.weightedReturnBeforeFees,10);
});
