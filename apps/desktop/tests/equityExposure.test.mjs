import test from "node:test";
import assert from "node:assert/strict";
import {buildExposure,profileFor,validateProfiles,etfCatalog,issuerFor,legacySector,unknown} from "../src/core/equityExposure.ts";
const holding=(name,ticker,assetClass,value,isin)=>({id:ticker,name,ticker,assetClass,value,isin});
const sector=h=>issuerFor(h)?.sector??"Non renseigné";
const country=h=>issuerFor(h)?.country??unknown;
const close=(a,b)=>assert.ok(Math.abs(a-b)<0.00001,`${a} != ${b}`);
test("ETF look-through values sum to 100%, mixed with direct holding; cash/crypto excluded",()=>{
 const ex=buildExposure([holding("Amundi S&P","PSP5.PA","ETF",100,"FR0011871128"),holding("SPIE","SPIE.PA","Actions",100),holding("BTC","BTC","Crypto",400),holding("Cash","cash","Cash",500)],sector,country);
 close(ex.total,200);close(ex.covered,100);close(ex.countries.find(x=>x.key==="US").percent,50);close(ex.countries.find(x=>x.key==="FR").percent,50);
 close(ex.sectors.reduce((a,b)=>a+b.percent,0),100);close(ex.countries.reduce((a,b)=>a+b.percent,0),100);
 close(ex.sectors.find(x=>x.key==="Technologie").value,35.32/100.01*100);
});
test("ISIN has precedence, unknown fund never inferred from listing country",()=>{
 const conflicting=holding("ETF","PSP5.PA","ETF",100,"FR0000000000");
 assert.equal(profileFor(conflicting),undefined);
 const ex=buildExposure([conflicting],sector,country);assert.equal(ex.countries[0].key,unknown);assert.equal(ex.sectors[0].key,"Non renseigné");assert.equal(ex.covered,0);
 assert.equal(profileFor(holding("ETF","PSP5.PA","ETF",100)).isin,"FR0011871128");
});
test("all built-in profiles pass validation, conserve amount and separately cover sectors and countries",()=>{
 assert.equal(validateProfiles(etfCatalog).length,4);
 for(const p of etfCatalog){const ex=buildExposure([holding(p.name,p.tickers[0],"ETF",321,p.isin)],sector,country);close(ex.sectors.reduce((a,b)=>a+b.value,0),321);close(ex.countries.reduce((a,b)=>a+b.value,0),321);}
});
test("user corrections classify direct shares, unknown fraction is visible for partial profiles",()=>{
 const partial={isin:"IE0000000001",tickers:["ZZ"],name:"Synthetic test",date:"2026-12-01",source:"https://example.com",sectors:{Finance:65},countries:{US:40}};
 const ex=buildExposure([holding("ETF","ZZ","ETF",100,partial.isin),holding("Unknown share","XYZ","Actions",100)],()=>"Santé",()=>"DE",[partial]);
 close(ex.sectors.find(x=>x.key==="Non renseigné").value,35);close(ex.countries.find(x=>x.key===unknown).value,60);close(ex.countries.find(x=>x.key==="DE").value,100);
 assert.throws(()=>validateProfiles([{...partial,countries:{US:110}}]));
 assert.throws(()=>validateProfiles([{...partial,source:"javascript:alert(1)"}]));
});
test("legacy manual overrides map to matching standard sectors",()=>{assert.equal(legacySector("Luxe"),"Consommation discrétionnaire");assert.equal(legacySector("Aéronautique & défense"),"Industrie");});
test("newer issuer data wins over old imported profile",()=>{const p=etfCatalog[0];assert.equal(profileFor(holding(p.name,p.tickers[0],"ETF",100,p.isin),[{...p,date:"2025-01-01"}]).date,p.date);});
