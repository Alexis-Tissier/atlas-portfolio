import catalog from "./etfExposureCatalog.json" with { type: "json" };

export const standardSectors = ["Technologie","Finance","Industrie","Santé","Consommation discrétionnaire","Communication","Consommation de base","Énergie","Matériaux","Services aux collectivités","Immobilier","Autres secteurs","Non renseigné"] as const;
export type EquitySector = typeof standardSectors[number];
export type ExposureWeights = Record<string, number>;
export type EtfProfile = { isin: string; tickers: string[]; name: string; date: string; source: string; sectors: ExposureWeights; countries: ExposureWeights };
export type EquityHolding = { id: string; name: string; ticker: string; isin?: string | null; assetClass: string; value: number };
export type ExposureRow = { key: string; value: number; percent: number };
export const unknown = "UNCLASSIFIED";
const profiles: EtfProfile[] = validateProfiles(catalog);
export const etfCatalog = profiles;
const normalize = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
const rootTicker = (s: string) => s.toUpperCase().trim().split(/[. :]/)[0];
export const fundLike = (p: EquityHolding) => /etf|fonds|fund|ucits|opcvm/.test(normalize(p.assetClass));
export function isEquity(p: EquityHolding) { return Number.isFinite(p.value) && p.value > 0 && (fundLike(p) || /^(actions?|stocks?|equity|equities)$/.test(normalize(p.assetClass))); }
export function profileFor(p: EquityHolding, imported: EtfProfile[] = []) {
  if (!fundLike(p)) return undefined;
  const all = [...imported, ...profiles].sort((a,b)=>b.date.localeCompare(a.date));
  const isin = p.isin?.trim().toUpperCase() || (/^[A-Z]{2}[A-Z0-9]{10}$/.test(p.ticker.toUpperCase()) ? p.ticker.toUpperCase() : "");
  // An explicit ISIN is authoritative, never use a conflicting ticker.
  if (isin) return all.find(f => f.isin === isin);
  return all.find(f => f.tickers.includes(rootTicker(p.ticker)));
}
export function legacySector(s: string): EquitySector {
  if ((standardSectors as readonly string[]).includes(s)) return s as EquitySector;
  switch (s) {
    case "Luxe": case "Automobile": return "Consommation discrétionnaire";
    case "Aéronautique & défense": return "Industrie";
    case "Consommation": return "Consommation de base";
    case "Télécommunications & médias": return "Communication";
    default: return "Non renseigné";
  }
}
// Explicit issuer mappings, never infer from trading venue, account or fund domicile.
const issuerMappings: [string, string, EquitySector][] = [
  ["spie", "FR", "Industrie"], ["dassault systemes","FR","Technologie"],["dassault aviation","FR","Industrie"],
  ["ldc","FR","Consommation de base"],["societe generale","FR","Finance"],["veolia","FR","Services aux collectivités"],
  ["valeo","FR","Consommation discrétionnaire"],["publicis","FR","Communication"],["essilorluxottica","FR","Santé"],
  ["safran","FR","Industrie"],["assystem","FR","Industrie"],["sanofi","FR","Santé"],
  ["totalenergies","FR","Énergie"],["air liquide","FR","Matériaux"],["schneider electric","FR","Industrie"],
  ["lvmh","FR","Consommation discrétionnaire"],["hermes","FR","Consommation discrétionnaire"],["kering","FR","Consommation discrétionnaire"],
  ["orange","FR","Communication"],["edf","FR","Services aux collectivités"],["vinci","FR","Industrie"],["bouygues","FR","Industrie"],
  ["apple","US","Technologie"],["microsoft","US","Technologie"],["nvidia","US","Technologie"],["alphabet","US","Communication"],
  ["meta platforms","US","Communication"],["amazon","US","Consommation discrétionnaire"],["tesla","US","Consommation discrétionnaire"],
  ["asml","NL","Technologie"],["sap","DE","Technologie"],["nestle","CH","Consommation de base"],["novo nordisk","DK","Santé"],
];
export function issuerFor(p: EquityHolding) {
  const name=normalize(p.name), match=issuerMappings.find(([n]) => name===n || name.startsWith(n+" ") || name.startsWith(n+"-"));
  if (match) return { country:match[1], sector:match[2] };
  return undefined;
}
function normalizedWeights(weights: ExposureWeights, remainder: string) {
  const entries = Object.entries(weights).filter(([,n])=>Number.isFinite(n)&&n>0);
  const sum=entries.reduce((a,[,n])=>a+n,0);
  // A tiny rounding error can be scaled; substantial missing exposure is preserved.
  if (sum>100 && sum<=100.5) return entries.map(([k,n])=>[k,n/sum] as const);
  if(sum>100.5 || sum<=0) return [[remainder,1]] as const;
  const rows=entries.map(([k,n])=>[k,n/100] as const);
  if(sum<99.5) rows.push([remainder,(100-sum)/100]);
  else if(sum<100) return entries.map(([k,n])=>[k,n/sum] as const);
  return rows;
}
export function buildExposure(holdings: EquityHolding[], sectorFor: (h:EquityHolding)=>EquitySector, countryFor:(h:EquityHolding)=>string, imported:EtfProfile[]=[]){
  const sectors=new Map<string,number>(),countries=new Map<string,number>();
  const funds: {holding:EquityHolding;profile?:EtfProfile}[]=[];
  let total=0,covered=0,etfValue=0;
  const add=(m:Map<string,number>,k:string,v:number)=>m.set(k,(m.get(k)??0)+v);
  for(const h of holdings.filter(isEquity)){
    total+=h.value;
    if(fundLike(h)){
      etfValue+=h.value;
      const profile=profileFor(h,imported); funds.push({holding:h,profile});
      if(profile){covered+=h.value; for(const [k,n] of normalizedWeights(profile.sectors,"Non renseigné"))add(sectors,k,h.value*n);for(const [k,n] of normalizedWeights(profile.countries,unknown))add(countries,k,h.value*n);}
      else{add(sectors,"Non renseigné",h.value);add(countries,unknown,h.value);}
    }else{add(sectors,sectorFor(h),h.value);add(countries,countryFor(h),h.value);}
  }
  const rows=(m:Map<string,number>):ExposureRow[]=>[...m.entries()].map(([key,value])=>({key,value,percent:total?value/total*100:0})).sort((a,b)=>b.value-a.value);
  return {total,sectors:rows(sectors),countries:rows(countries),funds,etfValue,covered};
}
export function validateProfiles(value:unknown):EtfProfile[]{
  if(!Array.isArray(value)||!value.length||value.length>500) throw new Error("Catalogue invalide.");
  const weights=(w:unknown,keys:(s:string)=>boolean)=>{
    if(!w||typeof w!=="object"||Array.isArray(w))return false;
    const entries=Object.entries(w); const sum=entries.reduce((a,[,v])=>a+(typeof v==="number"?v:NaN),0);
    return entries.length>0&&entries.every(([k,v])=>keys(k)&&typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=100)&&sum>0&&sum<=100.5;
  };
  const seen=new Set<string>();
  for(const p of value){
    if(!p||typeof p!=="object"||typeof p.isin!=="string"||! /^[A-Z]{2}[A-Z0-9]{10}$/.test(p.isin)||seen.has(p.isin)||typeof p.name!=="string"||!p.name.trim()||typeof p.date!=="string"||! /^\d{4}-\d{2}-\d{2}$/.test(p.date)||typeof p.source!=="string"||! /^https:\/\//.test(p.source)||!Array.isArray(p.tickers)||!p.tickers.every((t:unknown)=>typeof t==="string")||!weights(p.sectors,k=>(standardSectors as readonly string[]).includes(k))||!weights(p.countries,k=>/^[A-Z]{2}$/.test(k)||k==="OTHER"||k===unknown))throw new Error("Profil ETF invalide (ISIN, date, source ou poids).");
    seen.add(p.isin);
  }
  return value as EtfProfile[];
}
