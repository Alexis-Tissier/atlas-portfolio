import { useState, type ReactNode } from "react";
import { createEvent, createStage, funds } from "./core/forecastEngine.mjs";
import type { Amounts, EventKind, ExtraKey, ForecastEvent, Fund, Scenario } from "./core/simulatorTypes";

export type EditScenario = (change: (draft: Scenario) => void) => void;
export const total = (a:Amounts) => Object.values(a).reduce((sum,n) => sum + n, 0);
export const baseNet = (s:Scenario) => total(s.initAmounts) + s.baseline.other + s.baseline.personal + s.baseline.property - s.baseline.debt;
export const ratios = (a:Amounts) => {
  const divisor = total(a);
  return Object.fromEntries(funds.map(f => [f.id, divisor > 0 ? Math.round(a[f.id] / divisor * 1000) / 10 : 0])) as Amounts;
};
export const rebalance = (a:Amounts, n:number) => Object.fromEntries(funds.map(f => [f.id, Math.round(n * a[f.id] / 100)])) as Amounts;
export const euros = new Intl.NumberFormat("fr-FR", { style:"currency", currency:"EUR", maximumFractionDigits:0 });
export const precise = new Intl.NumberFormat("fr-FR", { style:"currency", currency:"EUR", minimumFractionDigits:2 });
export const envelope = (id:Fund) => funds.find(f => f.id === id)?.label ?? id;
export const eventNames:Record<EventKind,string>={immo:"Immobilier",transfer:"Arbitrage",inflow:"Rentrée",expense:"Dépense"};
export const extraNames:Record<ExtraKey,string>={other:"Autres comptes et placements",personal:"Véhicules et biens",property:"Immobilier existant, valeur brute",debt:"Dettes existantes, à déduire"};

export function NumberField({ label, value, set, min=0, max=1e9, step=.01, unit, disabled, testId }:
  {label:string;value:number;set:(n:number)=>void;min?:number;max?:number;step?:number;unit?:string;disabled?:boolean;testId?:string}) {
  const [draft,setDraft] = useState<string|null>(null);
  const bound = (x:number) => Math.min(max,Math.max(min,x));
  return <label className="fc-field"><span>{label}</span><div className="fc-input">
    <input data-testid={testId} type="number" value={draft ?? value} min={min} max={max} step={step} disabled={disabled}
      onFocus={e=>setDraft(e.currentTarget.value)} onChange={e=>{
        const text=e.currentTarget.value,n=e.currentTarget.valueAsNumber;
        setDraft(text);
        if(Number.isFinite(n)) set(bound(n));
      }} onBlur={e=>{ if(e.currentTarget.value==="") set(min); setDraft(null); }}/>
    {unit && <span className="fc-unit">{unit}</span>}
  </div></label>;
}
function Check({label,on,set}:{label:string;on:boolean;set:(b:boolean)=>void}) {
  return <label className="fc-check"><input type="checkbox" checked={on} onChange={e=>set(e.currentTarget.checked)}/>{label}</label>;
}
function Choice<V extends string>({label,value,options,set}:{label:string;value:V;options:readonly (readonly [V,string])[];set:(value:V)=>void}) {
  return <label className="fc-field"><span>{label}</span><select value={value} onChange={e=>set(e.currentTarget.value as V)}>
    {options.map(([id,text])=><option key={id} value={id}>{text}</option>)}
  </select></label>;
}
function TextField({label,value,set}:{label:string;value:string;set:(v:string)=>void}) {
  return <label className="fc-field"><span>{label}</span><input value={value} maxLength={100} onChange={e=>set(e.currentTarget.value)}/></label>;
}
const fundsOptions = funds.map(f=>[f.id,f.label] as const);
const tmis = ["0","11","30","41","45"].map(t=>[t,t+" %"] as const);
const optionModes = [["eur","En euros"],["pct","En pourcentage"]] as const;
function Subsection({title,hint,children}:{title:string;hint?:string;children:ReactNode}) {
  return <div className="fc-subsection"><h4>{title}</h4>{hint && <p className="fc-note">{hint}</p>}{children}</div>;
}

export function ForecastCapital({scenario:s,edit}:{scenario:Scenario;edit:EditScenario}) {
  const normalise=()=>edit(d=>{
    const sum=total(d.initPcts); if(!sum) return;
    d.initPcts=Object.fromEntries(funds.map(f=>[f.id,Math.round(d.initPcts[f.id]*1000/sum)/10])) as Amounts;
    d.initAmounts=rebalance(d.initPcts,d.initTotal);
  });
  const put=(id:Fund,n:number)=>edit(d=>{
    if(d.initMode==="pct"){d.initPcts[id]=n;d.initAmounts=rebalance(d.initPcts,d.initTotal);}
    else {d.initAmounts[id]=n;d.initTotal=total(d.initAmounts);d.initPcts=ratios(d.initAmounts);}
  });
  return <>
    <Subsection title="Enveloppes financières" hint="Les montants sont modifiables sans toucher aux comptes Atlas.">
      <Choice label="Mode de saisie" options={optionModes} value={s.initMode} set={mode=>edit(d=>{d.initMode=mode;})}/>
      {s.initMode==="pct" && <div className="fc-row"><NumberField label="Capital à répartir" value={s.initTotal} unit="€" set={n=>edit(d=>{d.initTotal=n;d.initAmounts=rebalance(d.initPcts,n);})}/>
        <button type="button" className="fc-command" onClick={normalise}>Ramener à 100 %</button></div>}
      <div className="fc-funds">{funds.map(f=><div key={f.id}>
        <NumberField label={f.label} testId={"forecast-fund-"+f.id} value={s.initMode==="eur"?s.initAmounts[f.id]:s.initPcts[f.id]} unit={s.initMode==="eur"?"€":"%"} max={s.initMode==="eur"?1e9:100} set={n=>put(f.id,n)}/>
        {s.initAmounts[f.id]>f.cap && <small className="fc-warn">Au-dessus du seuil simulé. Le solde n’est pas le cumul versé.<button type="button" className="fc-inline" onClick={()=>edit(d=>{
          const target=f.id==="pea"?"cto":"pea";
          d.initAmounts[target]+=Math.max(0,d.initAmounts[f.id]-f.cap); d.initAmounts[f.id]=f.cap;
          d.initTotal=total(d.initAmounts);d.initPcts=ratios(d.initAmounts);
        })}>Rediriger l’excédent vers {envelope(f.id==="pea"?"cto":"pea")}</button></small>}
      </div>)}</div>
    </Subsection>
    <Subsection title="Actifs et dettes hors rendement" hint="Valeurs nominales constantes dans le scénario : pas de rente ni de retraits sur ces montants.">
      <div className="fc-funds">{(Object.keys(extraNames) as ExtraKey[]).map(k=><NumberField key={k} label={extraNames[k]} testId={"forecast-base-"+k} value={s.baseline[k]} unit="€" set={n=>edit(d=>{d.baseline[k]=n;})}/>)}</div>
    </Subsection>
  </>;
}

export function ForecastStages({scenario:s,edit}:{scenario:Scenario;edit:EditScenario}) {
  const st=s.stages[s.selectedStageIdx] ?? s.stages[0];
  const change=(job:(stage:Scenario["stages"][number])=>void)=>edit(d=>job(d.stages[d.selectedStageIdx] ?? d.stages[0]));
  const normalise=()=>change(x=>{const sum=total(x.pcts);if(!sum)return;x.pcts=Object.fromEntries(funds.map(f=>[f.id,Math.round(x.pcts[f.id]*1000/sum)/10])) as Amounts;x.amounts=rebalance(x.pcts,x.monthlyTotal);});
  return <>
    <Subsection title="Paliers d’épargne" hint="Jusqu’à cinq paliers. La projection est plafonnée à 40 ans.">
      <div className="fc-stage-deck">{s.stages.map((row,i)=><button type="button" key={i} aria-pressed={i===s.selectedStageIdx} onClick={()=>edit(d=>{d.selectedStageIdx=i;})}><strong>{i+1}</strong><span>{row.name}</span><small>{row.duration} ans</small></button>)}</div>
      <div className="fc-row fc-wrap">
        <button type="button" className="fc-command" disabled={s.stages.length>=5} onClick={()=>edit(d=>{d.stages.push(createStage({name:"Palier "+(d.stages.length+1),duration:5,amounts:{livretA:150,pea:400,pee:200}}));d.selectedStageIdx=d.stages.length-1;})}>Ajouter un palier</button>
        <button type="button" className="fc-command" disabled={s.stages.length>=5} onClick={()=>edit(d=>{const copy=structuredClone(d.stages[d.selectedStageIdx]);copy.name=(copy.name+" (copie)").slice(0,40); d.stages.splice(d.selectedStageIdx+1,0,copy);d.selectedStageIdx++;})}>Dupliquer</button>
        <button type="button" className="fc-command fc-danger" disabled={s.stages.length<=1} onClick={()=>edit(d=>{d.stages.splice(d.selectedStageIdx,1);d.selectedStageIdx=Math.max(0,d.selectedStageIdx-1);})}>Supprimer</button>
      </div>
    </Subsection>
    <Subsection title="Versements du palier">
      <div className="fc-funds">
        <TextField label="Nom du palier" value={st.name} set={n=>change(x=>{x.name=n;})}/>
        <NumberField label="Durée du palier" value={st.duration} min={1} max={40} step={1} unit="ans" set={n=>change(x=>{x.duration=Math.round(n);})}/>
        <Choice label="Mode de saisie" value={st.allocMode} options={optionModes} set={m=>change(x=>{x.allocMode=m;})}/>
        <NumberField label="Épargne mensuelle" value={st.monthlyTotal} unit="€" disabled={st.allocMode==="eur"} set={n=>change(x=>{x.monthlyTotal=n;x.amounts=rebalance(x.pcts,n);})}/>
      </div>
      {st.allocMode==="pct" && <button type="button" className="fc-command" onClick={normalise}>Ramener à 100 %</button>}
      <div className="fc-funds">{funds.map(f=><NumberField key={f.id} label={f.label} value={st.allocMode==="eur"?st.amounts[f.id]:st.pcts[f.id]} unit={st.allocMode==="eur"?"€":"%"} max={st.allocMode==="eur"?1e9:100} set={n=>change(x=>{
        if(x.allocMode==="pct"){x.pcts[f.id]=n;x.amounts=rebalance(x.pcts,x.monthlyTotal);}
        else{x.amounts[f.id]=n;x.monthlyTotal=total(x.amounts);x.pcts=ratios(x.amounts);}
      })}/>)}</div>
    </Subsection>
  </>;
}

export function ForecastEvents({scenario:s,edit}:{scenario:Scenario;edit:EditScenario}) {
  const [opened,setOpened] = useState<string>("");
  const event=s.events.find(e=>e.id===opened);
  const patch=(values:Partial<ForecastEvent>)=>edit(d=>{const row=d.events.find(e=>e.id===opened);if(row)Object.assign(row,values);});
  return <>
    <Subsection title="Événements de vie" hint="Place un achat, un arbitrage ou une rentrée à l’année de ton choix.">
      <div className="fc-row fc-wrap">{(Object.keys(eventNames) as EventKind[]).map(k=><button type="button" className="fc-command" key={k} onClick={()=>{const e=createEvent(k);edit(d=>d.events.push(e));setOpened(e.id);}}>+ {eventNames[k]}</button>)}</div>
      {s.events.length===0 && <p className="fc-note">Aucun événement pour le moment.</p>}
      <div className="fc-event-list">{[...s.events].sort((a,b)=>a.year-b.year).map(e=><button type="button" className="fc-command" aria-pressed={opened===e.id} key={e.id} onClick={()=>setOpened(e.id)}><small>An {e.year} · {eventNames[e.type]}</small><span>{e.label}</span></button>)}</div>
    </Subsection>
    {event && <Subsection title={eventNames[event.type]}>
      <div className="fc-funds">
        <TextField label="Nom de l’événement" value={event.label} set={label=>patch({label})}/>
        <NumberField label="Année" value={event.year} min={1} max={40} step={1} set={n=>patch({year:Math.round(n)})}/>
        {event.type==="immo" && <>
          <Choice label="Type de bien" value={event.immoType} set={immoType=>patch({immoType})} options={[["RP","Résidence principale"],["NU","Locatif nu"],["LMNP","LMNP"],["SCPI","SCPI"]]} />
          <NumberField label="Prix du bien" value={event.price} set={price=>patch({price})} unit="€"/>
          <NumberField label="Frais de notaire" value={event.notaryPct} set={notaryPct=>patch({notaryPct})} max={100} unit="%"/>
          <NumberField label="Apport souhaité" value={event.apport} set={apport=>patch({apport})} unit="€"/>
          <Choice label="Financement de l’apport" value={event.apportMode} set={apportMode=>patch({apportMode})} options={[["auto","Cascade automatique"],["manual","Choisir les enveloppes"]]} />
          <NumberField label="Durée de l’emprunt" value={event.duration} set={n=>patch({duration:Math.round(n)})} min={1} max={50} step={1} unit="ans"/>
          <NumberField label="Taux d’emprunt" value={event.rate} set={rate=>patch({rate})} max={30} unit="%"/>
          <NumberField label="Loyer mensuel" value={event.rent} set={rent=>patch({rent})} unit="€"/>
          <NumberField label="Charges mensuelles" value={event.chargesMonthly} set={chargesMonthly=>patch({chargesMonthly})} unit="€"/>
          <NumberField label="Revalorisation par an" value={event.revalPct} set={revalPct=>patch({revalPct})} min={-30} max={30} unit="%"/>
        </>}
        {event.type==="transfer" && <>
          <Choice label="Enveloppe source" value={event.source} set={source=>patch({source})} options={fundsOptions}/>
          <Choice label="Enveloppe cible" value={event.target} set={target=>patch({target})} options={fundsOptions}/>
          <Choice label="Mode de l’arbitrage" value={event.amountMode} set={amountMode=>patch({amountMode})} options={optionModes}/>
          {event.amountMode==="eur"?<NumberField label="Montant transféré" value={event.amount} set={amount=>patch({amount})} unit="€"/>:<NumberField label="Part transférée" value={event.pct} max={100} set={pct=>patch({pct})} unit="%"/>}
        </>}
        {event.type==="inflow" && <><Choice label="Enveloppe cible" value={event.target} set={target=>patch({target})} options={fundsOptions}/><NumberField label="Montant reçu" value={event.amount} set={amount=>patch({amount})} unit="€"/></>}
        {event.type==="expense" && <>
          <Choice label="Source du retrait" value={event.source} set={source=>patch({source})} options={[["cascade","Cascade automatique"],["allLivrets","Vider les livrets A, LDDS et LEP"],...fundsOptions]}/>
          <NumberField label="Montant du retrait" value={event.amount} set={amount=>patch({amount})} unit="€" disabled={event.source==="allLivrets"}/>
        </>}
      </div>
      {event.type==="immo" && event.apportMode==="manual" && <div className="fc-subsection"><h4>Montants bruts de l’apport</h4>
        <p className="fc-note">{euros.format(total(event.apportSources))} répartis sur {euros.format(event.apport)} d’apport visé.</p>
        <div className="fc-funds">{funds.map(f=><div key={f.id}><NumberField label={f.label} value={event.apportSources[f.id]} unit="€" set={n=>patch({apportSources:{...event.apportSources,[f.id]:n}})}/>
          <button type="button" className="fc-inline" onClick={()=>patch({apportSources:{...event.apportSources,[f.id]:Math.max(0,event.apport-(total(event.apportSources)-event.apportSources[f.id]))}})}>Affecter le reste</button>
        </div>)}</div>
        <button type="button" className="fc-command" onClick={()=>patch({apportSources:Object.fromEntries(funds.map(f=>[f.id,0])) as Amounts})}>Effacer la répartition</button>
      </div>}
      <button type="button" className="fc-command fc-danger" onClick={()=>{edit(d=>{d.events=d.events.filter(e=>e.id!==opened);});setOpened("");}}>Supprimer cet événement</button>
    </Subsection>}
  </>;
}

export function ForecastAssumptions({scenario:s,edit}:{scenario:Scenario;edit:EditScenario}) {
  return <>
    <Subsection title="Rendement et frais" hint="Hypothèses illustratives, non garanties. L’ancienneté et le prix de revient fiscaux réels ne sont pas importés.">
      <div className="fc-funds"><Choice label="TMI simulé" options={tmis} value={String(s.tmi)} set={v=>edit(d=>{d.tmi=Number(v);})}/>
        <NumberField label="Inflation annuelle" value={s.inflationRate} max={6} unit="%" set={n=>edit(d=>{d.inflationRate=n;})}/></div>
      <Check label="Afficher les euros constants" on={s.inflationActive} set={v=>edit(d=>{d.inflationActive=v;})}/>
      <Check label="Afficher la fourchette de rendement ±2,5 points" on={s.showCone} set={v=>edit(d=>{d.showCone=v;})}/>
      <div className="fc-assumptions-table">{funds.map(f=><div key={f.id}><strong>{f.label}</strong>
        <NumberField label="Rendement" value={s.expert[f.id].rate} min={-40} max={100} unit="%" set={rate=>edit(d=>{d.expert[f.id].rate=rate;})}/>
        <NumberField label="Frais" value={s.expert[f.id].fee} max={20} unit="%" set={fee=>edit(d=>{d.expert[f.id].fee=fee;})}/></div>)}</div>
    </Subsection>
    <Subsection title="PEE et PER">
      <div className="fc-funds">
        <NumberField label="Abondement PEE" value={s.peeConfig.abondementPct} max={300} unit="%" set={n=>edit(d=>{d.peeConfig.abondementPct=n;})}/>
        <NumberField label="Plafond annuel PEE" value={s.peeConfig.abondementCapAnnual} unit="€" set={n=>edit(d=>{d.peeConfig.abondementCapAnnual=n;})}/>
        <NumberField label="Plafond de déduction PER" value={s.perConfig.deductCapAnnual} unit="€" set={n=>edit(d=>{d.perConfig.deductCapAnnual=n;})}/>
        <Choice label="TMI à la sortie du PER" options={tmis} value={String(s.perConfig.exitTmi)} set={v=>edit(d=>{d.perConfig.exitTmi=Number(v);})}/>
        <Choice label="Usage de l’économie d’impôt" options={[["reinvest","Réinvestir"],["reduceEffort","Réduire l’effort d’épargne"]]} value={s.perConfig.taxSavingMode} set={v=>edit(d=>{d.perConfig.taxSavingMode=v;})}/>
      </div><Check label="Simuler la déduction des versements PER" on={s.perConfig.deductEnabled} set={v=>edit(d=>{d.perConfig.deductEnabled=v;})}/>
    </Subsection>
    <Subsection title="Objectif de rente">
      <div className="fc-funds"><NumberField label="Rente cible par mois" value={s.fire.targetMonthly} min={1} unit="€" set={n=>edit(d=>{d.fire.targetMonthly=n;})}/>
        <Choice label="Taux annuel de retrait" options={[["3","3 %"],["3.5","3,5 %"],["4","4 %"],["4.5","4,5 %"],["5","5 %"]]} value={String(s.fire.swr)} set={n=>edit(d=>{d.fire.swr=Number(n);})}/></div>
      <Check label="Inclure les revenus locatifs simulés" on={s.fire.includeImmoRent} set={b=>edit(d=>{d.fire.includeImmoRent=b;})}/>
      <Check label="Afficher le seuil de capital sur le graphique" on={s.fire.showLine} set={b=>edit(d=>{d.fire.showLine=b;})}/>
    </Subsection>
  </>;
}
