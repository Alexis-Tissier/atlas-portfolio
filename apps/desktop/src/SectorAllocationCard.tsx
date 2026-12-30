import { useMemo, useState } from "react";
import type { DashboardAccount, DbSecurity, PositionPageRow } from "./lib/tauriApi";
import { buildExposure, fundLike, isEquity, issuerFor, legacySector, profileFor, standardSectors, unknown, validateProfiles, type EquityHolding, type EquitySector, type EtfProfile, type ExposureRow } from "./core/equityExposure";
import world from "./core/worldMapPaths.json";
import "./SectorAllocationCard.css";
import "./Diversification.css";

type SectorName = string;
function normalizeText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function matchesAny(value: string, keywords: string[]) {
  return keywords.some((keyword) => value.includes(keyword));
}

function inferSector(position: Pick<PositionPageRow, "asset_class" | "security_name" | "ticker">): SectorName {
  const assetClass = normalizeText(position.asset_class);
  const ticker = position.ticker.toUpperCase().trim();
  const tickerRoot = ticker.split(/[.:-]/)[0];
  const text = normalizeText(`${position.security_name} ${position.ticker}`);

  if (assetClass.includes("crypto")) return "Crypto";
  if (assetClass.includes("cash") || assetClass.includes("monetaire")) return "Liquidités";
  if (assetClass.includes("obligation")) return "Obligations";
  if (assetClass.includes("immobilier")) return "Immobilier";
  if (assetClass.includes("matiere")) return "Matériaux";

  const tickerIn = (...values: string[]) => values.includes(tickerRoot);

  if (
    tickerIn("MC", "RMS", "KER", "CDI", "CFR", "MONC", "PRDSY", "BRBY")
    || matchesAny(text, [
      "lvmh", "hermes", "kering", "christian dior", "richemont", "moncler",
      "prada", "burberry", "brunello cucinelli", "ferragamo", "luxury",
    ])
  ) return "Luxe";

  if (
    tickerIn("AIR", "SAF", "HO", "AM", "LDO", "RHM", "BA", "RR")
    || matchesAny(text, [
      "airbus", "safran", "thales", "dassault aviation", "leonardo", "rheinmetall",
      "bae systems", "rolls royce", "aeronaut", "aerospace", "defence", "defense",
    ])
  ) return "Aéronautique & défense";

  if (
    tickerIn("SU", "LR", "SGO", "DG", "EN", "ALO", "SIEMENS", "ABB", "CAT")
    || matchesAny(text, [
      "schneider", "legrand", "saint gobain", "vinci", "bouygues", "alstom",
      "siemens", "abb ", "caterpillar", "industrial", "industrie", "automation",
    ])
  ) return "Industrie";

  if (
    tickerIn("SAN", "EL", "ERF", "DIM", "BIO", "NVO", "PFE", "MRK", "JNJ", "AZN")
    || matchesAny(text, [
      "sanofi", "essilor", "eurofins", "sartorius", "biomerieux", "novo nordisk",
      "pfizer", "merck", "johnson", "astrazeneca", "health", "sante", "pharma",
      "medical", "biotech",
    ])
  ) return "Santé";

  if (
    tickerIn("CAP", "DSY", "STMPA", "ASML", "SAP", "MSFT", "AAPL", "NVDA", "GOOGL", "AMD")
    || matchesAny(text, [
      "capgemini", "dassault systemes", "stmicro", "asml", "sap ", "microsoft",
      "apple", "nvidia", "alphabet", "google", "semiconductor", "software",
      "technolog", "informatique", "cyber",
    ])
  ) return "Technologie";

  if (
    tickerIn("BNP", "ACA", "GLE", "CS", "AMUN", "V", "MA", "BLK", "ALV")
    || matchesAny(text, [
      "bnp", "credit agricole", "societe generale", "axa", "amundi", "allianz",
      "blackrock", "visa", "mastercard", "bank", "banque", "assurance", "finance",
    ])
  ) return "Finance";

  if (
    tickerIn("TTE", "SHEL", "BP", "XOM", "CVX", "ENI", "EQNR")
    || matchesAny(text, [
      "totalenergies", "shell", "exxon", "chevron", "equinor", "petrol", "oil",
      "gas", "energie", "energy",
    ])
  ) return "Énergie";

  if (
    tickerIn("RNO", "STLAP", "VOW", "MBG", "BMW", "TSLA", "ML", "RACE")
    || matchesAny(text, [
      "renault", "stellantis", "volkswagen", "mercedes", "bmw", "tesla", "michelin",
      "ferrari", "automobile", "automotive", "auto ",
    ])
  ) return "Automobile";

  if (
    tickerIn("OR", "ADS", "NKE", "BN", "RI", "CA", "UL", "NESN", "MDLZ", "KO", "PEP")
    || matchesAny(text, [
      "l'oreal", "loreal", "adidas", "nike", "danone", "pernod", "carrefour",
      "unilever", "nestle", "mondelez", "coca cola", "pepsico", "consumer",
      "consommation", "retail", "aliment",
    ])
  ) return "Consommation";

  if (
    tickerIn("ORA", "PUB", "VIV", "NFLX", "META", "TMUS", "VZ")
    || matchesAny(text, [
      "orange", "publicis", "vivendi", "netflix", "meta platforms", "telecom",
      "media", "communication",
    ])
  ) return "Télécommunications & médias";

  if (
    tickerIn("ENGI", "VIE", "IBE", "EDP", "NG", "RWE")
    || matchesAny(text, [
      "engie", "veolia", "iberdrola", "electricite", "utilities", "utility",
      "eau ", "water", "reseau electrique",
    ])
  ) return "Services aux collectivités";

  if (
    tickerIn("URW", "ICAD", "GFC", "VNA", "SPG", "O")
    || matchesAny(text, [
      "unibail", "icade", "vonovia", "realty income", "simon property", "reit",
      "immobilier", "real estate",
    ])
  ) return "Immobilier";

  if (
    tickerIn("AI", "MT", "AKE", "BAS", "RIO", "BHP", "GLEN")
    || matchesAny(text, [
      "air liquide", "arcelormittal", "arkema", "basf", "rio tinto", "bhp",
      "glencore", "chimie", "chemical", "acier", "steel", "mining", "materiau",
    ])
  ) return "Matériaux";

  if (assetClass.includes("etf") || assetClass.includes("fonds")) {
    return "Diversifié";
  }

  return "Autre";
}


const storage = {
  countries: "allocation.countryOverrides.v1",
  sectors: "allocation.equitySectorOverrides.v2",
  legacy: "allocation.sectorOverrides.v1",
  profiles: "allocation.etfProfiles.v1",
};
const palette=["#326DE8","#0F9C98","#8B5CF6","#D55D79","#E6A133","#5888B8","#6CA87F","#C76E4D","#8C9FBC","#58B3C4","#AB8C9D","#9AABBF","#B8BFC9"];
const colorFor=(key:string)=>palette[Math.max(0,standardSectors.indexOf(key as EquitySector))]??palette[12];
const percent=(n:number)=>new Intl.NumberFormat("fr-FR",{maximumFractionDigits:1,minimumFractionDigits:1}).format(n)+" %";
const money=(n:number,privacy:boolean)=>privacy?"••••••":new Intl.NumberFormat("fr-FR",{style:"currency",currency:"EUR",maximumFractionDigits:0}).format(n);
function readObject(key:string):Record<string,string>{
  try{const x=JSON.parse(localStorage.getItem(key)??"{}");return Object.fromEntries(Object.entries(x).filter(([,v])=>typeof v==="string")) as Record<string,string>;}catch{return {};}
}
function readProfiles(){try{return validateProfiles(JSON.parse(localStorage.getItem(storage.profiles)??"[]"));}catch{return [];}}
function save(key:string,value:unknown){try{localStorage.setItem(key,JSON.stringify(value));}catch{/* local-only preference still works in current session */}}
const names:Record<string,string>=Object.fromEntries(world.map(x=>[x.code,x.name]));
Object.assign(names,{FR:"France",US:"États-Unis",GB:"Royaume-Uni",TW:"Taïwan",KR:"Corée du Sud",CN:"Chine",CH:"Suisse",SG:"Singapour",HK:"Hong Kong",MT:"Malte",LU:"Luxembourg",MC:"Monaco",BH:"Bahreïn",OTHER:"Autres pays",UNCLASSIFIED:"Non renseigné"});
const countries=Object.entries(names).filter(([k])=>k.length===2).sort((a,b)=>a[1].localeCompare(b[1],"fr"));
function mapColor(value:number){return value>=10?"#1D4ED8":value>=1?"#5D94E9":value>0?"#B5D2F5":"var(--atlas-map-empty)";}
function Donut({rows}:{rows:ExposureRow[]}){
  let start=0;const segments=rows.map(r=>{const from=start;start+=r.percent;return `${colorFor(r.key)} ${from}% ${start}%`});
  return <div className="atlas-equity-donut" role="img" aria-label="Diagramme des secteurs" style={{background:`conic-gradient(${segments.join(",")})`}}><div><b>{rows.filter(r=>r.key!=="Non renseigné").length}</b><span>secteurs</span></div></div>;
}
function WorldMap({rows}:{rows:ExposureRow[]}){
  const values=Object.fromEntries(rows.map(r=>[r.key,r.percent]));
  return <svg className="atlas-world-map" viewBox="0 0 720 300" role="img" aria-label="Carte du monde de l’exposition géographique">
    {world.map((country,i)=><path key={country.code+"-"+i} d={country.d} fill={mapColor(values[country.code]??0)}><title>{names[country.code]??country.name} : {values[country.code]!==undefined?percent(values[country.code]):"non détaillé"}</title></path>)}
  </svg>;
}
function ExposureList({rows,privacy,geo=false}:{rows:ExposureRow[];privacy:boolean;geo?:boolean}){
  return <div className="atlas-exposure-list">{rows.map(row=><div key={row.key} className="atlas-exposure-row"><span className="atlas-exposure-dot" style={{background:geo?mapColor(row.key===unknown||row.key==="OTHER"?0:row.percent):colorFor(row.key)}} /><span>{geo?names[row.key]??row.key:row.key}</span><b>{percent(row.percent)}</b><small>{money(row.value,privacy)}</small></div>)}</div>;
}
export default function SectorAllocationCard({isPrivacyMode,positions,securities=[],accounts=[]}:{isPrivacyMode:boolean;positions:PositionPageRow[];securities?:DbSecurity[];accounts?:DashboardAccount[]}){
  const [scope,setScope]=useState("all");
  const [sectorOverrides,setSectorOverrides]=useState(()=>({...readObject(storage.legacy),...readObject(storage.sectors)}));
  const [countryOverrides,setCountryOverrides]=useState(()=>readObject(storage.countries));
  const [imported,setImported]=useState<EtfProfile[]>(readProfiles);
  const [message,setMessage]=useState("");
  const accountChoices=useMemo(()=>[...new Map(positions.map(p=>[p.account_id,p.account_name])).entries()], [positions]);
  const peaIds=useMemo(()=>new Set(accounts.filter(a=>/^pea(?:_|$)/i.test(a.account_type)||/\bpea\b/i.test(a.name)).map(a=>a.id)),[accounts]);
  const activeScope=scope==="all"||scope==="pea"||accountChoices.some(([id])=>id===scope)?scope:"all";
  const holdings=useMemo(()=>{
    const ids=new Map(securities.map(s=>[s.id,s]));
    const out=new Map<string,EquityHolding>();
    for(const p of positions){
      if(activeScope==="pea"&&!peaIds.has(p.account_id)&&!/\bpea\b/i.test(p.account_name))continue;
      if(activeScope!=="all"&&activeScope!=="pea"&&p.account_id!==activeScope)continue;
      const h:EquityHolding={id:p.security_id,name:p.security_name,ticker:p.ticker,isin:ids.get(p.security_id)?.isin,assetClass:p.asset_class,value:p.value};
      if(!isEquity(h))continue;
      const prior=out.get(h.id); if(prior)prior.value+=h.value;else out.set(h.id,h);
    }return [...out.values()].sort((a,b)=>b.value-a.value);
  },[positions,securities,activeScope,peaIds]);
  const automaticSector=(h:EquityHolding)=>issuerFor(h)?.sector??legacySector(inferSector({asset_class:h.assetClass,security_name:h.name,ticker:h.ticker}));
  const automaticCountry=(h:EquityHolding)=>issuerFor(h)?.country??unknown;
  const exposure=buildExposure(holdings,h=>sectorOverrides[h.id]&&sectorOverrides[h.id]!=="auto"?legacySector(sectorOverrides[h.id]):automaticSector(h),h=>names[countryOverrides[h.id]]?countryOverrides[h.id]:automaticCountry(h),imported);
  function override(key:string,id:string,value:string,setter:React.Dispatch<React.SetStateAction<Record<string,string>>>){
    setter(current=>{const next={...current};if(value==="auto"){if(key===storage.sectors)next[id]="auto";else delete next[id];}else next[id]=value;save(key,next);return next;});
  }
  async function importFile(file?:File){
    if(!file)return;
    try{if(file.size>2_000_000)throw new Error("Fichier trop volumineux.");
      const next=validateProfiles(JSON.parse(await file.text()));
      const merged=new Map(imported.map(x=>[x.isin,x]));
      for(const row of next){const existing=merged.get(row.isin);if(!existing||row.date>=existing.date)merged.set(row.isin,row);}
      const result=[...merged.values()];save(storage.profiles,result);setImported(result);setMessage("Compositions enregistrées sur cet appareil.");
    }catch(e){setMessage(e instanceof Error?e.message:"Import invalide.");}
  }
  const main=exposure.countries.filter(x=>x.key!==unknown&&x.key!=="OTHER").slice(0,2);
  return <article className="card allocation-wide-card atlas-diversification">
    <div className="atlas-diversification-header"><div><h2>Diversification</h2><p className="muted">Actions et fonds, hors liquidités et crypto · ETF analysés à travers leur indice.</p></div>
      <label className="atlas-scope-label">Périmètre<select value={activeScope} onChange={e=>setScope(e.target.value)}><option value="all">Tous les comptes</option>{accountChoices.some(([id,n])=>peaIds.has(id)||/\bpea\b/i.test(n))&&<option value="pea">Tous les PEA</option>}{accountChoices.map(([id,n])=><option key={id} value={id}>{n}</option>)}</select></label></div>
    {!exposure.total?<div className="sector-allocation-empty">Aucune action ou ETF dans ce périmètre.</div>:<>
      <div className="atlas-diversification-columns">
        <section className="atlas-exposure-panel atlas-geo-panel"><h3>Pays des entreprises</h3><div className="atlas-geo-kpis">{main.map(r=><div key={r.key}><span>{names[r.key]??r.key}</span><b>{percent(r.percent)}</b></div>)}</div><WorldMap rows={exposure.countries}/><div className="atlas-map-legend">{[[20,"≥ 10 %"],[5,"1 à 9,9 %"],[.5,"< 1 %"],[0,"Non détaillé"]].map(([n,label])=><span key={String(label)}><i style={{background:mapColor(Number(n))}}/>{label}</span>)}</div><div className="atlas-country-ranking"><ExposureList rows={exposure.countries} privacy={isPrivacyMode} geo/></div></section>
        <section className="atlas-exposure-panel atlas-sector-panel"><h3>Secteurs</h3><div className="atlas-exposure-main"><Donut rows={exposure.sectors}/><ExposureList rows={exposure.sectors} privacy={isPrivacyMode}/></div></section>
      </div>
      <div className="atlas-diversification-meta"><span>{money(exposure.total,isPrivacyMode)} analysés</span><span>{exposure.etfValue?percent(exposure.covered/exposure.etfValue*100):"—"} de la valeur ETF couverte</span><span>Les poids recalculent à chaque variation de positions.</span></div>
      <details className="sector-classification-details"><summary>Corriger les secteurs et pays des actions</summary><p>Le pays désigne le domicile de la société, pas son chiffre d’affaires ni sa devise. Corrections locales, sans modifier les transactions.</p>
      <div className="atlas-exposure-editor">{holdings.filter(h=>!fundLike(h)).map(h=><div key={h.id}><div><strong>{h.name}</strong><small>{h.ticker}</small></div><select aria-label={"Secteur de "+h.name} value={sectorOverrides[h.id]&&sectorOverrides[h.id]!=="auto"?legacySector(sectorOverrides[h.id]):"auto"} onChange={e=>override(storage.sectors,h.id,e.target.value,setSectorOverrides)}><option value="auto">Auto · {automaticSector(h)}</option>{standardSectors.map(s=><option key={s}>{s}</option>)}</select><select aria-label={"Pays de "+h.name} value={countryOverrides[h.id]??"auto"} onChange={e=>override(storage.countries,h.id,e.target.value,setCountryOverrides)}><option value="auto">Auto · {names[automaticCountry(h)]}</option><option value={unknown}>Non renseigné</option>{countries.map(([k,n])=><option key={k} value={k}>{n}</option>)}</select></div>)}</div></details>
      <details className="sector-classification-details"><summary>Compositions ETF et sources</summary><p>Les indices sont utilisés pour les ETF synthétiques, pas le panier de substitution. Les rapports datés ne sont pas des données temps réel. Les fonds sans composition connue restent non renseignés.</p>
        <div className="atlas-etf-sources">{exposure.funds.map(({holding:h})=>{const p=profileFor(h,imported);return <div key={h.id}><strong>{h.name}</strong>{p?<span>{p.isin} · {p.date} · <a href={p.source} target="_blank" rel="noreferrer">Source</a></span>:<span>Composition inconnue · {h.isin??h.ticker}</span>}</div>})}</div>
        <label className="atlas-import-profile">Importer un catalogue JSON de compositions<input type="file" accept=".json,application/json" onChange={e=>{void importFile(e.target.files?.[0]);e.target.value="";}}/></label><small role="status">{message}</small>
      </details>
      <small className="muted">Carte Natural Earth (domaine public) · Répartition estimative, source et date disponibles par ETF.</small>
    </>}
  </article>;
}
