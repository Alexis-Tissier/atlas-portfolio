import {useEffect,useMemo,useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import InfoHelp from "./InfoHelp";
import type {DbAccount} from "./lib/tauriApi";
import {isLivretA,type Budget} from "./core/budget";
type Link={source:string;current_id:string;savings_id:string;cutoff:string;current_cents:number;savings_cents:number};
type Preview={count:number;current_delta:number;savings_delta:number;ids:string[];blocked:string|null};
type Status={link:Link|null;preview:Preview|null;demo?:boolean};
const euro=(n:number)=>new Intl.NumberFormat("fr-FR",{style:"currency",currency:"EUR"}).format(n/100);
export default function BudgetLinkPanel({budget,accounts,isPrivacyMode,onAccountsChanged}:{budget:Budget;accounts:DbAccount[];isPrivacyMode:boolean;onAccountsChanged:()=>Promise<void>}){
 const names=useMemo(()=>[...new Set(budget.operations.map(o=>o.account))],[budget.operations]);
 const current=accounts.filter(a=>a.account_type==="current_account"&&a.currency==="EUR"),savings=accounts.filter(a=>a.account_type==="livret_a"&&a.currency==="EUR");
 const [status,setStatus]=useState<Status|null>(null),[source,setSource]=useState(""),[currentId,setCurrentId]=useState(""),[savingsId,setSavingsId]=useState(""),[cutoff,setCutoff]=useState(""),[checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState(""),[configure,setConfigure]=useState(false);
 const latest=budget.operations.filter(o=>o.account===(source||names[0])).map(o=>o.date).sort().slice(-1)[0]||"";
 const money=(n:number)=>isPrivacyMode?"•••• €":euro(n);
 const currentAccount=current.find(a=>a.id===(currentId||current[0]?.id)),savingsAccount=savings.find(a=>a.id===(savingsId||savings[0]?.id));
 async function refresh(){try{setStatus(await invoke<Status>("get_budget_link"));}catch(e){setError(String(e));}}
 useEffect(()=>{void refresh();},[budget]);
 async function setup(){
  if(!checked||!currentAccount||!savingsAccount||!(source||names[0])||!(cutoff||latest))return;
  setBusy(true);setError("");setMessage("");
  try{await invoke("set_budget_link",{source:source||names[0],currentId:currentAccount.id,savingsId:savingsAccount.id,cutoff:cutoff||latest});setConfigure(false);setChecked(false);setMessage("Liaison enregistrée. Aucun ancien mouvement n’a été rejoué.");await refresh();}
  catch(e){setError(String(e));}finally{setBusy(false);}
 }
 async function sync(){
  const p=status?.preview;if(!p||p.blocked||!p.count)return;
  setBusy(true);setError("");setMessage("");
  try{const n=await invoke<number>("sync_budget_link",{expectedIds:p.ids,expectedCurrent:p.current_delta,expectedSavings:p.savings_delta});await onAccountsChanged();await refresh();setMessage(n+" mouvement(s) rapproché(s). Sauvegarde SQLite créée avant la mise à jour.");}
  catch(e){setError(String(e));await refresh();}finally{setBusy(false);}
 }
 const l=status?.link,p=status?.preview;
 const routes=[...new Set(budget.operations.filter(o=>o.account===(l?.source||source||names[0])&&isLivretA(o)).map(o=>o.merchant))];
 return <>
 <article className="card budget-panel">
  <h2>Rapprochement bancaire</h2><p className="muted">Seuls les mouvements après la date de référence peuvent modifier les soldes, après validation.</p><InfoHelp label="Fonctionnement du rapprochement bancaire">L’historique du Budget reste indépendant. Les versements au Livret A diminuent le compte courant et augmentent le Livret A ; les retraits font l’inverse.</InfoHelp>
  {status?.demo&&<p className="budget-empty">Mode démo : aucune base réelle. La liaison et la mise à jour des soldes sont réservées à l’application Windows.</p>}
  {error&&<p role="alert" className="form-error">{error}</p>}{message&&<p role="status" className="form-success">{message}</p>}
  {!status?<p className="muted">Lecture de la liaison locale…</p>:(!l||configure)&&<>
    <div className="budget-filters"><label>Compte dans le Budget<select value={source||names[0]||""} onChange={e=>{setSource(e.target.value);setCutoff("");setChecked(false);}}>{!names.length&&<option value="">Importe d’abord un relevé</option>}{names.map(n=><option key={n}>{n}</option>)}</select></label>
    <label>Compte courant Atlas<select value={currentId||current[0]?.id||""} onChange={e=>{setCurrentId(e.target.value);setChecked(false);}}>{!current.length&&<option value="">Aucun compte courant EUR</option>}{current.map(a=><option value={a.id} key={a.id}>{a.name} · {money(Math.round(a.cash_balance*100))}</option>)}</select></label>
    <label>Livret A Atlas<select value={savingsId||savings[0]?.id||""} onChange={e=>{setSavingsId(e.target.value);setChecked(false);}}>{!savings.length&&<option value="">Aucun Livret A EUR</option>}{savings.map(a=><option value={a.id} key={a.id}>{a.name} · {money(Math.round(a.cash_balance*100))}</option>)}</select></label>
    <label>Date de référence (fin de journée)<input type="date" min={latest||undefined} max={new Date().toLocaleDateString("sv-SE")} value={cutoff||latest} onChange={e=>{setCutoff(e.target.value);setChecked(false);}}/></label></div>
    <label className="budget-link-check"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> Je confirme que les deux soldes affichés dans Atlas sont mes soldes de départ à cette date. Seules les variations ultérieures seront ajoutées ; aucun recalcul historique ni alignement automatique sur les anciens soldes bancaires.</label>
    <div className="budget-actions"><button className="primary-action" disabled={busy||!checked||!currentAccount||!savingsAccount||!latest||!!status.demo} onClick={()=>void setup()}>Relier les comptes</button>{l&&<button className="secondary-action" onClick={()=>setConfigure(false)}>Annuler</button>}</div>
  </>}
  {l&&!configure&&<>
   <div className="budget-kpis"><div><span>Compte courant · solde de départ actualisé</span><strong>{money(l.current_cents)}</strong></div><div><span>Livret A · solde de départ actualisé</span><strong>{money(l.savings_cents)}</strong></div><div><span>Historique exclu jusqu’au</span><strong>{l.cutoff}</strong></div></div>
   {p?.blocked?<p role="alert" className="form-error">{p.blocked}</p>:p&&<><h2>Prochains mouvements à synchroniser</h2><div className="budget-kpis"><div><span>Nouvelles opérations</span><strong>{p.count}</strong></div><div><span>Variation compte courant</span><strong>{money(p.current_delta)}</strong><small>Après : {money(l.current_cents+p.current_delta)}</small></div><div><span>Variation Livret A</span><strong>{money(p.savings_delta)}</strong><small>Après : {money(l.savings_cents+p.savings_delta)}</small></div></div></>}
   <div className="budget-actions"><button className="primary-action" disabled={busy||!p?.count||!!p.blocked} onClick={()=>void sync()}>Confirmer la mise à jour des soldes</button><button className="secondary-action" disabled={busy} onClick={()=>void refresh()}>Actualiser</button><button className="secondary-action" disabled={busy} onClick={()=>{setConfigure(true);setSource(l.source);setCurrentId(l.current_id);setSavingsId(l.savings_id);setCutoff("");setChecked(false);}}>Nouvelle date de référence</button></div>
  </>}
 </article>
 <article className="card budget-panel"><h2>Libellés associés au Livret A</h2><InfoHelp label="Comment les libellés Livret A sont reconnus">Atlas reconnaît les libellés associés à une contrepartie Livret A et ceux qui le mentionnent explicitement. Les autres virements ne modifient pas le Livret A ; aucun compte d’investissement n’est modifié.</InfoHelp>{routes.length?<div className="budget-tags">{routes.map(r=><span key={r}>{isPrivacyMode?"••••":r}</span>)}</div>:<p className="budget-empty">Aucune correspondance importée. Utilise le fichier d’historique préparé avec la colonne Compte contrepartie.</p>}</article>
 </>;
}
