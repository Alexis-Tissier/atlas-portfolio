import test from "node:test";
import assert from "node:assert/strict";
import { buildTimeWeightedReturn } from "../src/core/timeWeightedReturn.ts";
const v=(date,total_value)=>({date,total_value});
const f=(date,amount)=>({date:new Date(date+"T12:00:00"),amount});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
test("deposit does not dilute 10% earned on initial capital",()=>{
 const r=buildTimeWeightedReturn([v("2026-01-01",100),v("2026-01-02",110),v("2026-01-03",1000)],[f("2026-01-03",-890)]);
 close(r.percent,10); assert.equal(r.estimated,false);
});
test("returns compound and withdrawals do not create losses",()=>{
 const r=buildTimeWeightedReturn([v("2026-01-01",100),v("2026-01-02",110),v("2026-01-03",60),v("2026-01-04",66)],[f("2026-01-03",50)]);
 close(r.percent,21);
});
test("an unvalued flow date is estimated, not represented as an exact TWR",()=>{
 const r=buildTimeWeightedReturn([v("2026-01-01",100),v("2026-01-11",210)],[f("2026-01-06",-100)]);
 close(r.percent,10/150*100); assert.equal(r.estimated,true); assert.equal(r.gaps,1);
});
test("one valuation cannot establish a return",()=>{
 assert.equal(buildTimeWeightedReturn([v("2026-01-01",100)],[]).percent,null);
});
