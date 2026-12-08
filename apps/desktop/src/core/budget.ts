export const categories=["Logement","Courses","Snacks / cafés","Restaurants","Carburant","Péages / parking","Transports","Auto / entretien","Abonnements","Santé","Sport","Shopping","Maison","Loisirs","Beauté","Dons","Frais bancaires","Épargne","Salaire","Aides","Autres revenus","Remboursements divers","Virements internes","À vérifier","Étude","Vacances"];
export const natures=["Fixe","Variable","Épargne","Transfert","Revenu","Remboursement","Hors budget","À vérifier"];
export type Classification={category:string;nature:string};
export type Rule=Classification&{keyword:string};
export type Merchant=Classification&{key:string;confidence:string};
export type Operation={id:string;account:string;date:string;merchant:string;detail:string;reference:string;bankCategory:string;bankSubcategory:string;bankType:string;amountCents:number;initialCategory:string;initialNature:string;categoryOverride:string; natureOverride:string;note:string;counterparty?:string};
export type Budget={version:1;operations:Operation[];rules:Rule[];merchants:Merchant[];categories:string[];imports:{name:string;date:string;account:string;added:number;duplicates:number}[]};
export type Row=string[];
export type Sheets={name:string;rows:Row[]}[];
export const emptyBudget=():Budget=>({version:1,operations:[],rules:[],merchants:[],categories:[...categories],imports:[]});
export const normalize=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().replace(/\s+/g," ").toUpperCase();
export function parseDate(s:string,date1904=false):string {
 const t=s.trim();let iso=t;
 if(/^\d+(?:\.\d+)?$/.test(t)){const n=Number(t);if(n<1||n>100000)return "";iso=new Date(Date.UTC(date1904?1904:1899,date1904?0:11,date1904?1:30)+Math.floor(n)*86400000).toISOString().slice(0,10);}
 else if(/^\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4}$/.test(t)){const [d,m,y]=t.split(/[\/.\-]/);iso=y+"-"+m.padStart(2,"0")+"-"+d.padStart(2,"0");}
 else if(/^\d{4}-\d{2}-\d{2}/.test(t))iso=t.slice(0,10);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(iso))return "";
 const d=new Date(iso+"T00:00:00Z");return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===iso?iso:"";
}
export function cents(s:string):number {
 let t=s.trim().replace(/[\s\u00a0\u202f€]/g,"");
 if(!t)return 0;
 if(t.includes(","))t=t.replace(/\./g,"").replace(",",".");
 if(!/^[+-]?\d+(?:\.\d+)?$/.test(t))throw Error("Montant invalide");
 const n=Math.round(Number(t)*100);if(!Number.isSafeInteger(n))throw Error("Montant hors limite");return n;
}
// A named Livret A is an internal transfer, never an investment. Exact
// counterparty associations are learned from the locally imported journal.
export function isLivretA(op:Operation):boolean {
 return normalize(op.counterparty||"")==="LIVRET A"||/\bLIVRET A\b/.test(normalize([op.merchant,op.detail,op.bankSubcategory,op.initialCategory,op.categoryOverride].join(" ")));
}
export function classify(op:Operation,b:Budget):Classification {
 const key=normalize(op.merchant);
 const merchant=b.merchants.find(m=>normalize(m.key)===key);
 const rule=b.rules.find(r=>normalize(r.keyword)&&normalize(op.merchant+" "+op.detail).includes(normalize(r.keyword)));
 const linked=isLivretA(op);
 if(linked)return {category:"Virements internes",nature:"Transfert"};
 const category=op.categoryOverride||merchant?.category||(op.initialCategory!=="À vérifier"?op.initialCategory:"")||rule?.category||"À vérifier";
 let nature=op.natureOverride||merchant?.nature||(op.initialNature!=="À vérifier"?op.initialNature:"")||rule?.nature||"À vérifier";
 // A specific consumption category must not inherit an investment/transfer nature from a broker rule.
 if(op.categoryOverride&&!op.natureOverride&&!["Épargne","Virements internes","À vérifier"].includes(category)&&["Épargne","Transfert"].includes(nature))nature=op.amountCents<0?"Variable":"Remboursement";
 if(!op.natureOverride){
  if(category==="Épargne")nature="Épargne";
  else if(category==="Virements internes")nature="Transfert";
  else if(op.amountCents>0&&["Salaire","Aides","Autres revenus"].includes(category))nature="Revenu";
  else if(op.amountCents>0&&category!=="À vérifier"&&nature!=="Hors budget"&&nature!=="Revenu")nature="Remboursement";
 }
 return {category,nature};
}
export function needsReview(op:Operation,b:Budget):boolean {
 if(isLivretA(op))return false;
 const c=classify(op,b), m=b.merchants.find(m=>normalize(m.key)===normalize(op.merchant));
 return c.category==="À vérifier"||c.nature==="À vérifier"||(!op.categoryOverride&&!op.natureOverride&&!!m&&m.confidence!=="Fiable");
}
export function summary(ops:Operation[],b:Budget){
 let income=0,fixed=0,variable=0,savings=0,refunds=0,transfers=0,transfersReceived=0,livretDeposits=0,livretWithdrawals=0,unclassified=0,other=0,review=0;
 const spending=new Map<string,number>();
 for(const o of ops){
  const {category,nature}=classify(o,b), a=o.amountCents;
  if(needsReview(o,b))review++;
  if(isLivretA(o)){livretDeposits+=Math.max(0,-a);livretWithdrawals+=Math.max(0,a);}
  switch(nature){
   case "Revenu":income+=a;break;
   case "Fixe":fixed-=a;spending.set(category,(spending.get(category)||0)-a);break;
   case "Variable":variable-=a;spending.set(category,(spending.get(category)||0)-a);break;
   case "Épargne":savings+=Math.max(0,-a);if(a>0){transfers+=a;transfersReceived+=a;}break;
   case "Remboursement":refunds+=a;break;
   case "Transfert":transfers+=a;if(a>0)transfersReceived+=a;break;
   case "Hors budget":other+=a;break;
   default:unclassified+=a;
  }
 }
 const beforeInvestments=income+refunds-fixed-variable;
 return {income,fixed,variable,savings,investments:savings,refunds,transfers,transfersReceived,livretDeposits,livretWithdrawals,unclassified,other,review,beforeInvestments,balance:beforeInvestments-savings,spending:[...spending.entries()].sort((a,b)=>b[1]-a[1])};
}
const bankHeaderAliases:Record<string,string>={
 "DATE DE COMPTABILISATION":"DATE COMPTABILISATION",
 "LIBELLE DE L'OPERATION":"LIBELLE OPERATION",
 "LIBELLE DE L’OPERATION":"LIBELLE OPERATION",
 "TYPE D'OPERATION":"TYPE OPERATION",
 "TYPE D’OPERATION":"TYPE OPERATION",
 "CATEGORIE":"CATEGORIE BANQUE",
 "SOUS CATEGORIE":"SOUS-CATEGORIE BANQUE",
 "SOUS-CATEGORIE":"SOUS-CATEGORIE BANQUE",
 "SOUS CATEGORIE BANQUE":"SOUS-CATEGORIE BANQUE",
};
function bankHeader(s:string){const key=normalize(s);return Object.prototype.hasOwnProperty.call(bankHeaderAliases,key)?bankHeaderAliases[key]:key;}
const bankHeaderKeys=["Date comptabilisation","Libellé simplifié","Débit","Crédit"];
function locate(rows:Row[],keys:string[],headerKey=normalize){
 const expected=keys.map(headerKey);
 return rows.findIndex(row=>{const labels=new Set(row.map(headerKey));return expected.every(key=>labels.has(key));});
}
function cols(row:Row,headerKey=normalize){const map=new Map(row.map((v,i)=>[headerKey(v),i]));return (r:Row,key:string)=>r[map.get(headerKey(key))??-1]??"";}
const stable=(o:Operation)=>JSON.stringify([normalize(o.account),o.date,normalize(o.merchant),o.amountCents,normalize(o.detail)]);
const refKey=(o:Operation)=>o.reference?JSON.stringify([normalize(o.account),normalize(o.reference),o.date,o.amountCents]):"";
export function mergeOperations(existing:Operation[],incoming:Operation[]){
 // Prefer exact bank references; only pair reference-less history by full fingerprint.
 const result=[...existing], matches=new Set<number>(), duplicates:Operation[]=[], added:Operation[]=[];
 const byRef=new Map<string,number[]>(), byFingerprint=new Map<string,number[]>();
 existing.forEach((op,i)=>{const k=refKey(op),f=stable(op);if(k)byRef.set(k,[...(byRef.get(k)||[]),i]);byFingerprint.set(f,[...(byFingerprint.get(f)||[]),i]);});

 for(const o of incoming){
  const ref=refKey(o);

  const sameRef=ref?(byRef.get(ref)||[]).find(i=>!matches.has(i)):undefined;
  const same= sameRef??(byFingerprint.get(stable(o))||[]).find(i=>!matches.has(i)&&(!o.reference||!existing[i].reference));
  if(same!==undefined){matches.add(same);duplicates.push(o);
   if((o.reference&&!result[same].reference)||(o.counterparty&&!result[same].counterparty))result[same]={...result[same],reference:result[same].reference||o.reference,counterparty:result[same].counterparty||o.counterparty,bankSubcategory:o.bankSubcategory||result[same].bankSubcategory,bankType:o.bankType||result[same].bankType};
  }else{const next={...o,id:o.id||globalThis.crypto.randomUUID()};result.push(next);added.push(next);}
 }
 return {operations:result,duplicates,added};
}
export function parseBudgetSheets(sheets:Sheets,account:string,date1904=false){
 if(!account.trim())throw Error("Indique le compte bancaire.");
 const operations:Operation[]=[],rules:Rule[]=[],merchants:Merchant[]=[],errors:string[]=[],customCategories:string[]=[];
 const base=(date:string,merchant:string,detail:string,amountCents:number):Operation=>({id:"",account:account.trim(),date,merchant,detail,amountCents,reference:"",bankCategory:"",bankSubcategory:"",bankType:"",initialCategory:"",initialNature:"",categoryOverride:"",natureOverride:"",note:""});
 let found=false;
 // A historical workbook has a classified journal. Import it before its raw bank sheet.
 const ordered=[...sheets].sort((a,b)=>Number(normalize(b.name)==="OPERATIONS")-Number(normalize(a.name)==="OPERATIONS"));
 let all:Operation[]=[];let internalDuplicates=0;
 for(const sheet of ordered){
  const rows=sheet.rows;
  const legacy=locate(rows,["Date","Commerçant","Dépense €","Entrée €"]);
  const bank=locate(rows,bankHeaderKeys,bankHeader);
  if(legacy>=0||bank>=0){
   found=true;const h=legacy>=0?legacy:bank, parsed:Operation[]=[];
   let g=cols(rows[h],legacy>=0?normalize:bankHeader);
   for(let i=h+1;i<rows.length;i++){
    const r=rows[i];
    if(legacy<0&&locate([r],bankHeaderKeys,bankHeader)===0){g=cols(r,bankHeader);continue;}
    const rawDate=g(r,legacy>=0?"Date":"Date comptabilisation"), merchant=g(r,legacy>=0?"Commerçant":"Libellé simplifié").trim(), detail=g(r,legacy>=0?"Détail":"Libellé opération").trim();
    if(!rawDate&&!merchant)continue;
    if(bankHeader(rawDate)==="DATE COMPTABILISATION"||normalize(rawDate)==="DATE")continue;
    try{
     const date=parseDate(rawDate,date1904);if(!date||!merchant)throw Error("Date ou libellé absent");
     const debit=Math.abs(cents(g(r,legacy>=0?"Dépense €":"Débit"))),credit=Math.abs(cents(g(r,legacy>=0?"Entrée €":"Crédit")));
     if((debit&&credit)||(!debit&&!credit))throw Error("Débit/crédit ambigu ou nul");
     const o=base(date,merchant,detail,credit-debit);
     if(legacy>=0){
      o.bankCategory=g(r,"Catégorie banque");
      o.initialCategory=g(r,"Catégorie retenue")||g(r,"Pré-tri initial");
      o.initialNature=g(r,"Nature retenue")||g(r,"Nature initiale");
      o.categoryOverride=g(r,"Catégorie ponctuelle ▼");
      o.natureOverride=g(r,"Nature ponctuelle ▼");
      o.note=g(r,"Notes personnelles");
      o.reference=g(r,"Référence");o.bankSubcategory=g(r,"Sous-catégorie banque");o.bankType=g(r,"Type opération");o.counterparty=g(r,"Compte contrepartie");
     }else{
      o.reference=g(r,"Référence");o.bankCategory=g(r,"Catégorie banque");o.bankSubcategory=g(r,"Sous-catégorie banque");o.bankType=g(r,"Type opération");
     }
     parsed.push(o);
    }catch(e){errors.push(sheet.name+" · ligne "+(i+1)+" : "+String(e));}
   }
   const merged=mergeOperations(all,parsed);all=merged.operations;internalDuplicates+=merged.duplicates.length;
  }
  const rh=locate(rows,["Mot-clé","Catégorie","Nature"]);
  if(rh>=0){const g=cols(rows[rh]);for(const r of rows.slice(rh+1)){
   const keyword=g(r,"Mot-clé").trim(),category=g(r,"Catégorie").trim(),nature=g(r,"Nature").trim(),custom=g(r,"Catégories possibles").trim();
   if(keyword&&category&&natures.includes(nature))rules.push({keyword,category,nature});if(custom)customCategories.push(custom);
  }}
  const mh=locate(rows,["Commerçant (clé)","Catégorie commune ▼","Nature commune ▼"]);
  if(mh>=0){const g=cols(rows[mh]);for(const r of rows.slice(mh+1)){
   const key=g(r,"Commerçant (clé)").trim(),category=g(r,"Catégorie commune ▼"),nature=g(r,"Nature commune ▼"),confidence=g(r,"Fiabilité du pré-tri");
   if(key&&category&&natures.includes(nature))merchants.push({key,category,nature,confidence});
  }}
 }
 if(!found)throw Error("Entête bancaire ou feuille Opérations introuvable. Pour un relevé, vérifie les colonnes Date de comptabilisation, Libellé simplifié, Débit et Crédit.");
 operations.push(...all);
 return {operations,rules,merchants,categories:customCategories,errors,internalDuplicates};
}
export function applyImport(b:Budget,parsed:ReturnType<typeof parseBudgetSheets>,name:string,account:string){
 const merged=mergeOperations(b.operations,parsed.operations);
 const routes=new Set(merged.operations.filter(isLivretA).map(o=>normalize(o.account)+"|"+normalize(o.merchant)));
 const linked=merged.operations.map(o=>isLivretA(o)||routes.has(normalize(o.account)+"|"+normalize(o.merchant))?{...o,counterparty:"Livret A"}:o);
 const rules=[...b.rules,...parsed.rules.filter(r=>!b.rules.some(x=>normalize(x.keyword)===normalize(r.keyword)))];
 const merchants=[...b.merchants,...parsed.merchants.filter(r=>!b.merchants.some(x=>normalize(x.key)===normalize(r.key)))];
 return {...b,operations:linked,rules,merchants,categories:[...new Set([...b.categories,...parsed.categories,...rules.map(x=>x.category),...merchants.map(x=>x.category),...parsed.operations.flatMap(x=>[x.initialCategory,x.categoryOverride]).filter(Boolean)])],imports:[{name,date:new Date().toISOString(),account,added:merged.added.length,duplicates:merged.duplicates.length+parsed.internalDuplicates},...b.imports]};
}
