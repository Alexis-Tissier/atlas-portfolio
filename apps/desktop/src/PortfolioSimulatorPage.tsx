import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getAccounts, getPositionsPage } from "./lib/tauriApi";
import { buildSimulatorSeed, simulatorFundKeys } from "./core/simulatorSeed";
import { createDefaultScenario, createExample, funds, simulate } from "./core/forecastEngine.mjs";
import type { Amounts, Example, ExtraKey, Frozen, Projection, Scenario } from "./core/simulatorTypes";
import type { PersonalProperty, Vehicle } from "./core/personalAssets";
import {
  ForecastAssumptions, ForecastCapital, ForecastEvents, ForecastStages,
  baseNet, envelope, euros, extraNames, precise, ratios, total, type EditScenario,
} from "./ForecastControls";
import { ForecastChart } from "./ForecastChart";
import "./PortfolioSimulatorPage.css";

type Seed = ReturnType<typeof buildSimulatorSeed>;
type Tab = "base" | "stages" | "events" | "assume";
const tabs:readonly [Tab,string][] = [["base","Capital"],["stages","Paliers"],["events","Événements"],["assume","Hypothèses"]];
const emptyCompare:Frozen={A:null,B:null};

function useSeed(next:Scenario,seed:Seed) {
  const values=seed.payload.slice(1).map(x=>x/100);
  next.initMode="eur";
  next.initAmounts=Object.fromEntries(simulatorFundKeys.map((k,i)=>[k,values[i]])) as Amounts;
  next.initTotal=total(next.initAmounts);
  next.initPcts=ratios(next.initAmounts);
  next.baseline={other:values[9],personal:values[10],property:values[11],debt:values[12]};
}
const pct=(x:number)=>new Intl.NumberFormat("fr-FR",{maximumFractionDigits:2}).format(x)+" %";
function Stat({label,value,note,testId}:{label:string;value:string;note:string;testId?:string}) {
  return <article className="card fc-stat"><p>{label}</p><strong data-testid={testId}>{value}</strong><small>{note}</small></article>;
}

export default function PortfolioSimulatorPage({ isPrivacyMode, active, isDarkMode }:
  {isPrivacyMode:boolean;active:boolean;isDarkMode:boolean}) {
  const allowMoney=useRef(!isPrivacyMode);
  allowMoney.current=!isPrivacyMode;
  const mounted=useRef(false);
  const inFlight=useRef(false);
  const [scenario,setScenario]=useState(createDefaultScenario);
  const [frozen,setFrozen]=useState<Frozen>(emptyCompare);
  const [tab,setTab]=useState<Tab>("base");
  const [year,setYear]=useState(0);
  const [seed,setSeed]=useState<Seed|null>(null);
  const [loading,setLoading]=useState(false);
  const [message,setMessage]=useState("");
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const edit:EditScenario=useCallback(change=>setScenario(old=>{
    const draft=structuredClone(old);change(draft);return draft;
  }),[]);
  const loadCapital=useCallback(async(reset:boolean)=>{
    if(!allowMoney.current||inFlight.current)return;
    inFlight.current=true;setLoading(true);setMessage("");
    try {
      const [accounts,positions,vehicles,properties]=await Promise.all([
        getAccounts(),getPositionsPage(),invoke<Vehicle[]>("get_personal_vehicles"),
        invoke<PersonalProperty[]>("get_personal_properties"),
      ]);
      if(!mounted.current||!allowMoney.current)return;
      const capital=buildSimulatorSeed(accounts,positions,vehicles,properties);
      edit(d=>useSeed(d,capital));setSeed(capital);
      if(reset)setMessage("Capital rechargé depuis Atlas. Tes paliers, événements et scénarios A/B sont conservés.");
    } catch {
      if(mounted.current&&allowMoney.current)setMessage("Impossible de charger le patrimoine Atlas. Tu peux réessayer sans perdre ton scénario.");
    } finally {inFlight.current=false;if(mounted.current)setLoading(false);}
  },[edit]);
  useEffect(()=>{if(active&&!isPrivacyMode&&!seed)void loadCapital(false);},[active,isPrivacyMode,seed,loadCapital]);
  const projection=useMemo(()=>!seed||isPrivacyMode||!active?null:simulate(scenario),[scenario,seed,isPrivacyMode,active]);
  const p=projection;
  const compared=scenario.chartMode==="comparison";
  const horizon=p?Math.max(p.totalYears,...(compared?[frozen.A?.totalYears??0,frozen.B?.totalYears??0]:[])):0;
  const focus=Math.min(horizon,year);
  const freeze=(slot:"A"|"B")=>{
    if(!p)return;
    setFrozen(old=>({...old,[slot]:structuredClone(p)}));
    edit(d=>{d.chartMode="comparison";});
  };
  const presets:readonly [Example,string][]=[["achatRp","Achat de résidence"],["fire4","Accumulation FIRE"],["complet","Immo et épargne salariale"]];
  const loadDemo=(key:Example)=>{
    setScenario(old=>createExample(key,old));setYear(0);
    setMessage("Exemple chargé avec son capital fictif. « Reprendre mon patrimoine actuel » remet uniquement le capital Atlas.");
  };

  return <section className="page fc-page">
    <header className="title-block fc-page-head">
      <div><p className="fc-kicker">PLANIFICATION</p><h1>Prévisionnel</h1><p className="fc-note">Projette ton patrimoine, teste tes choix, compare les résultats.</p></div>
      {!isPrivacyMode&&<button type="button" className="fc-command fc-main-button" disabled={loading} onClick={()=>void loadCapital(true)}>
        {loading?"Lecture d’Atlas…":"Reprendre mon patrimoine actuel"}</button>}
    </header>
    {isPrivacyMode ? <article className="card fc-banner"><strong>Montants masqués</strong><p>Le scénario reste en mémoire. Aucun montant ni calcul n’est affiché.</p></article>
      : <>
        {message && <p className="fc-status" role="status">{message}</p>}
        {seed && seed.excluded>0 && <p className="fc-note fc-notice">Les comptes et biens marqués hors patrimoine sont exclus.</p>}
        {seed && seed.foreignBalances>0 && <p className="fc-note fc-notice">{seed.foreignBalances} solde(s) en devise non convertis. Ajoute leur contre-valeur en euros dans « Autres comptes et placements » si tu veux les inclure.</p>}
        {!p ? (active && <article className="card fc-banner">{loading?"Lecture du patrimoine…":"Le patrimoine Atlas n’a pas encore été chargé."}</article>) : <>
          <div className="fc-summary">
            <Stat label="Capital de départ" value={precise.format(baseNet(scenario))} note="Patrimoine net au début du scénario" testId="forecast-starting"/>
            <Stat label={"Patrimoine projeté · "+p.totalYears+" ans"} value={euros.format(p.kpis.finalNet)} note={scenario.inflationActive?"Net en euros constants":"Net selon les hypothèses du scénario"} testId="forecast-final"/>
            <Stat label="Rente mensuelle estimée" value={euros.format(p.fire.renteFinal)} note={"Taux de retrait simulé : "+pct(scenario.fire.swr)}/>
          </div>
          <div className="fc-grid">
            <div className="fc-results">
              <article className="card fc-chart-card">
                <header className="fc-card-head"><div><h2>Trajectoire du patrimoine</h2><p className="fc-note">Déplace le curseur pour lire les valeurs exactes, année par année.</p></div>
                  <div className="fc-segment" aria-label="Affichage du graphique">
                    <button type="button" aria-pressed={!compared} onClick={()=>edit(d=>{d.chartMode="detailed";})}>Projection</button>
                    <button type="button" aria-pressed={compared} onClick={()=>edit(d=>{d.chartMode="comparison";})}>Comparer</button>
                  </div>
                </header>
                <div className="fc-exact"><div><span>Année {focus}</span><strong data-testid="forecast-value">{p.series.totalNet[focus]===undefined?"—":precise.format(p.series.totalNet[focus])}</strong></div>
                  {compared && (["A","B"] as const).map(slot=><div key={slot}><span>Scénario {slot}</span><strong data-testid={"forecast-frozen-"+slot}>{frozen[slot]?.series.totalNet[focus]===undefined?"—":precise.format(frozen[slot]!.series.totalNet[focus])}</strong></div>)}
                  {!compared&&<div><span>Capital versé</span><strong>{precise.format(p.series.capitalVerses[focus])}</strong></div>}
                </div>
                <ForecastChart projection={p} frozen={frozen} scenario={scenario} dark={isDarkMode} onYear={setYear}/>
                <label className="fc-range"><span>An 0</span><input aria-label="Année affichée" type="range" min={0} max={horizon} value={focus} onChange={e=>setYear(Number(e.currentTarget.value))}/><span>An {horizon}</span></label>
                <div className="fc-chapters">{p.stageBoundaries.filter(b=>b.startYear<p.totalYears).map(b=><button type="button" key={b.index} className="fc-command" onClick={()=>setYear(b.startYear)}><small>{b.startYear}–{Math.min(b.endYear,p.totalYears)} ans</small>{b.name}</button>)}</div>
                <div className="fc-row fc-wrap fc-compare-bar">
                    <button type="button" className="fc-command" onClick={()=>freeze("A")}>{frozen.A?"Remplacer A":"Figer le scénario A"}</button>
                    <button type="button" className="fc-command" onClick={()=>freeze("B")}>{frozen.B?"Remplacer B":"Figer le scénario B"}</button>
                    {(frozen.A||frozen.B)&&<button type="button" className="fc-inline" onClick={()=>{setFrozen(emptyCompare);edit(d=>{d.chartMode="detailed";});}}>Effacer A/B</button>}
                </div>
              </article>
              <ForecastResults projection={p} scenario={scenario} frozen={frozen}/>
            </div>
            <article className="card fc-editor" aria-label="Hypothèses du scénario">
              <header className="fc-card-head"><div><p className="fc-kicker">SIMULATION</p><h2>Ton scénario</h2></div><span className="fc-chip">Sans écriture</span></header>
              <nav className="fc-editor-tabs" aria-label="Sections du scénario">{tabs.map(([k,label])=><button key={k} type="button" aria-pressed={tab===k} onClick={()=>setTab(k)}>{label}</button>)}</nav>
              {tab==="base"&&<ForecastCapital scenario={scenario} edit={edit}/>}
              {tab==="stages"&&<ForecastStages scenario={scenario} edit={edit}/>}
              {tab==="events"&&<ForecastEvents scenario={scenario} edit={edit}/>}
              {tab==="assume"&&<ForecastAssumptions scenario={scenario} edit={edit}/>}
              <details className="fc-example-box"><summary>Charger un parcours exemple</summary><p className="fc-note">Les exemples remplacent les hypothèses du scénario actuel. Les copies A/B restent intactes.</p>
              <div className="fc-row fc-wrap">{presets.map(([k,label])=><button key={k} className="fc-command" type="button" onClick={()=>loadDemo(k)}>{label}</button>)}</div></details>
            </article>
          </div>
          <p className="fc-note fc-disclaimer">Simulation indicative, hors ligne et non garantie. Fiscalité simplifiée et non personnalisée. Atlas conserve tes comptes, biens, opérations et anciennes préférences intacts.</p>
        </>}
      </>}
  </section>;
}

function ForecastResults({projection:p,scenario:s,frozen}:{projection:Projection;scenario:Scenario;frozen:Frozen}) {
  const breakdown=[...funds.map(f=>[f.label,p.finalByFund[f.id],f.color] as const),
    ["Immobilier simulé net",p.finalByFund.immo,"#c37a27"] as const,
    ...((Object.keys(extraNames) as ExtraKey[]).map(k=>[extraNames[k],p.baseline[k]*(k==="debt"?-1:1),k==="debt"?"#c45063":"#68829e"] as const))].filter(row=>Math.abs(row[1])>=.01).sort((a,b)=>b[1]-a[1]);
  const gross=Math.max(1,breakdown.reduce((sum,row)=>sum+Math.max(0,row[1]),0));
  const warnings=[...p.alertsFlags.apportShortfall,...p.alertsFlags.expenseShortfall,...p.alertsFlags.transferWarnings,
    ...(p.alertsFlags.capOverflow?["Un versement dépasse un plafond simulé : l’excédent a suivi la règle de redirection."]:[]),
    ...(p.alertsFlags.effortOverflow?["La charge immobilière dépasse l’effort mensuel d’au moins un palier."]:[]),
    ...(p.alertsFlags.rpUnlockUsed?["Le scénario a simulé un déblocage pour la résidence principale."]:[])];
  const info=(label:string,value:string)=><div className="fc-pair" key={label}><span>{label}</span><strong>{value}</strong></div>;
  return <>
    <div className="fc-result-pair">
      <article className="card fc-result-card"><h2>Rente &amp; liquidité</h2>
        <div className="fc-progress" title={pct(p.fire.progressPct)}><span style={{width:Math.min(100,Math.max(0,p.fire.progressPct))+"%"}}/></div>
        {info("Objectif de rente",euros.format(s.fire.targetMonthly)+" / mois")}{info("Rente simulée",euros.format(p.fire.renteFinal)+" / mois")}
        {info("Part financière",euros.format(p.fire.renteFinFinal)+" / mois")}{info("Part locative",euros.format(p.fire.renteImmoFinal)+" / mois")}
        {info("Capital productif",euros.format(p.fire.productiveFinal))}{info("Seuil de capital",euros.format(p.fire.capitalTarget))}
        {info("Seuil de rente atteint",p.fire.crossoverYear===null?"Non sur cet horizon":"Année "+p.fire.crossoverYear)}
        <h3>Disponibilité à terme</h3>{info("Accessible",euros.format(p.liquidity.avail))}{info("Semi-liquide",euros.format(p.liquidity.semi))}{info("Bloqué ou en immobilier simulé",euros.format(p.liquidity.locked))}
      </article>
      <article className="card fc-result-card"><h2>Répartition à terme</h2>
        {breakdown.length===0&&<p className="fc-note">Aucun capital dans ce scénario.</p>}
        {breakdown.map(([title,value,tone])=><div className="fc-breakdown" key={title}>
          {info(title,euros.format(value))}<div className="fc-progress"><span style={{width:Math.min(100,100*Math.abs(value)/gross)+"%",background:tone}}/></div>
        </div>)}
      </article>
    </div>
    {(frozen.A||frozen.B)&&<article className="card fc-result-card"><h2>Scénarios A/B</h2><div className="fc-table-wrap"><table className="fc-table"><thead><tr><th>À leur horizon</th><th>Actuel</th><th>Scénario A</th><th>Scénario B</th></tr></thead><tbody>
      {(["finalNet","gains","effort","cagr","peeAbondement","perTaxSaving","fireRenteFinal"] as const).map((key,i)=>{
        const labels=["Patrimoine projeté","Gains nets simulés","Capital versé","Rendement annualisé estimé","Abondement PEE","Économie fiscale PER","Rente mensuelle"];
        const fmt=(v:number|undefined)=>v===undefined?"—":key==="cagr"?pct(v):euros.format(v);
        return <tr key={key}><th>{labels[i]}</th><td>{fmt(p.kpis[key])}</td><td>{fmt(frozen.A?.kpis[key])}</td><td>{fmt(frozen.B?.kpis[key])}</td></tr>;
      })}
    </tbody></table></div></article>}
    <article className="card fc-result-card"><h2>Résultats détaillés</h2>
      <div className="fc-results-numbers">{info("Capital versé",euros.format(p.kpis.effort))}{info("Gains simulés",euros.format(p.kpis.gains))}
        {info("Rendement annualisé estimé",pct(p.kpis.cagr))}{info("Abondement PEE",euros.format(p.kpis.peeAbondement))}{info("Économie fiscale PER",euros.format(p.kpis.perTaxSaving))}</div>
      {warnings.length>0&&<div className="fc-warn-panel"><h3>Points à regarder</h3><ul>{warnings.map((w,i)=><li key={i}>{w}</li>)}</ul></div>}
      <details className="fc-detail"><summary>Bilan des paliers</summary><div className="fc-table-wrap"><table className="fc-table"><thead><tr><th>Palier</th><th>Versé / mois</th><th>Livrets</th><th>Bourse</th><th>PEE/PER</th><th>Immo net</th><th>Patrimoine net</th></tr></thead><tbody>
        {p.stageSummaries.map((r,i)=><tr key={i}><th>{r.name}<small>{r.period}</small></th><td>{euros.format(r.monthly)}</td><td>{euros.format(r.safe)}</td><td>{euros.format(r.bourse)}</td><td>{euros.format(r.salRet)}</td><td>{euros.format(r.immo)}</td><td>{euros.format(r.total)}</td></tr>)}
      </tbody></table></div></details>
      <details className="fc-detail"><summary>Chronologie et journal d’exécution</summary>
        {[...s.events].sort((a,b)=>a.year-b.year).map(e=><div className="fc-pair" key={e.id}><span>An {e.year}</span><strong>{e.label}</strong></div>)}
        {p.executionLog.length===0 && <p className="fc-note">Aucun retrait, apport ou arbitrage exécuté sur cet horizon.</p>}
        {p.executionLog.map((row,i)=><details className="fc-detail" key={i}><summary>An {row.year} · {row.label}</summary>
          {row.requested!==undefined&&info("Montant demandé",euros.format(row.requested))}
          {info("Net",euros.format(row.net))}{info("Impôt simulé",euros.format(row.tax))}
          {!!row.shortfall&&info("Manque",euros.format(row.shortfall))}
          {row.details.map((d,k)=><div className="fc-pair" key={k}><span>{envelope(d.id)} · {euros.format(d.gross)} brut</span><strong>{euros.format(d.net)} net ({euros.format(d.tax)} d’impôt)</strong></div>)}
        </details>)}
      </details>
    </article>
  </>;
}
