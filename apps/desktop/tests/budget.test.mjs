import test from "node:test";
import assert from "node:assert/strict";
import {parseBudgetSheets,applyImport,emptyBudget,mergeOperations,classify,summary,parseDate,cents} from "../src/core/budget.ts";
const header=["Date comptabilisation","Libellé simplifié","Libellé opération","Référence","Informations complémentaires","Type opération","Catégorie banque","Sous-catégorie banque","Débit","Crédit","Date opération","Date de valeur","Pointage"];
const row=(date,merchant,reference,debit,credit)=>[date,merchant,merchant,reference,"","Carte","Autres","",""+debit,""+credit,date,date,"0"];
test("bank headers can occur after metadata, repeated imports are idempotent and signed debit is handled",()=>{
 const data=parseBudgetSheets([{name:"Banque",rows:[["Relevé"],[],header,row("03/02/2026","TEST ALIMENTATION","a","-12,50",""),header,row("04/02/2026","TEST REVENU","b","","1000")]}],"Test");
 assert.equal(data.operations.length,2);assert.equal(data.errors.length,0);assert.equal(data.operations[0].amountCents,-1250);
 const b=applyImport(emptyBudget(),data,"test.xlsx","Test");
 assert.equal(applyImport(b,data,"test.xlsx","Test").operations.length,2);
 assert.equal(mergeOperations(b.operations,parseBudgetSheets([{name:"B",rows:[header,row("03/02/2026","TEST ALIMENTATION","a","-12,50","")]}],"Autre").operations).added.length,1);
});
test("migration reconciles raw bank rows with legacy journal, preserves one-off override and enriches bank reference",()=>{
 const legacy=["Date","Commerçant","Détail","Dépense €","Entrée €","Catégorie banque","Pré-tri initial","Catégorie ponctuelle ▼","Catégorie retenue","Nature initiale","Nature ponctuelle ▼","Nature retenue","Mois relevé","Mois suivi (date réelle)","À vérifier ?","Notes personnelles"];
 const data=parseBudgetSheets([{name:"Import Banque",rows:[header,row("03/02/2026","TEST","ref1","-10","")]},{name:"Opérations",rows:[legacy,["03/02/2026","TEST","TEST","10","","","Courses","Sport","Sport","Variable","","Variable","","","","note"]]}],"Test");
 assert.equal(data.operations.length,1);assert.equal(data.internalDuplicates,1);assert.equal(data.operations[0].reference,"ref1");assert.equal(data.operations[0].note,"note");
 const b=applyImport(emptyBudget(),data,"test.xlsx","Test");assert.equal(classify(b.operations[0],b).category,"Sport");
});
test("budget separates actual expenses, savings, internal transfers and refunds",()=>{
 const data=parseBudgetSheets([{name:"B",rows:[header,row("03/02/2026","PAY","r1","","1000"),row("04/02/2026","RENT","r2","-200",""),row("04/02/2026","SAVE","r3","-100",""),row("05/02/2026","TRANSFER","r4","","50"),row("06/02/2026","REFUND","r5","","20")]}],"Test");
 const b=applyImport(emptyBudget(),data,"test.xlsx","Test");b.rules=[{keyword:"PAY",category:"Salaire",nature:"Revenu"},{keyword:"RENT",category:"Logement",nature:"Fixe"},{keyword:"SAVE",category:"Épargne",nature:"Épargne"},{keyword:"TRANSFER",category:"Virements internes",nature:"Transfert"},{keyword:"REFUND",category:"Remboursements divers",nature:"Remboursement"}];
 const r=summary(b.operations,b);assert.equal(r.balance,72000);assert.equal(r.transfersReceived,5000);assert.equal(r.savings,10000);assert.equal(r.review,0);
});
test("dates and cent amounts are parsed deterministically; malformed rows reported",()=>{
 assert.equal(parseDate("46023"),"2026-01-01");assert.equal(parseDate("31/02/2026"),"");assert.equal(cents("1 234,56 €"),123456);
 const data=parseBudgetSheets([{name:"B",rows:[header,row("31/02/2026","TEST","ref","-10","")]}],"Test");assert.equal(data.errors.length,1);
});
test("identical reference-less bank rows preserve multiplicity across repeated files",()=>{
 const data=parseBudgetSheets([{name:"B",rows:[header,row("01/02/2026","TEST","","-5",""),row("01/02/2026","TEST","","-5","")]}],"Test");assert.equal(data.operations.length,2);
 const b=applyImport(emptyBudget(),data,"test.xlsx","Test");assert.equal(applyImport(b,data,"test.xlsx","Test").operations.length,2);
});
test("classified imports retain repeated bank references and learn exact savings routes",()=>{
 const legacy=["Date","Commerçant","Détail","Dépense €","Entrée €","Catégorie banque","Pré-tri initial","Catégorie ponctuelle ▼","Catégorie retenue","Nature initiale","Nature ponctuelle ▼","Nature retenue","Référence","Compte contrepartie"];
 const initial=parseBudgetSheets([{name:"Opérations",rows:[legacy,["2025-01-01","TEST SAVINGS","TEST SAVINGS","10","","","Virements internes","Virements internes","Virements internes","Transfert","Transfert","Transfert","same","Livret A"],["2025-01-01","TEST SAVINGS","TEST SAVINGS","10","","","Virements internes","Virements internes","Virements internes","Transfert","Transfert","Transfert","same","Livret A"]]}],"Test");
 let b=applyImport(emptyBudget(),initial,"test.xlsx","Test");
 assert.equal(b.operations.length,2);
 assert.equal(applyImport(b,initial,"test.xlsx","Test").operations.length,2);
 const next=parseBudgetSheets([{name:"B",rows:[header,row("02/01/2025","TEST SAVINGS","new","","5"),row("02/01/2025","TEST SAVINGS BROKER","other","-5","")]}],"Test");
 b=applyImport(b,next,"bank.xlsx","Test");
 assert.equal(b.operations.length,4);
 assert.equal(b.operations[2].counterparty,"Livret A");
 assert.equal(b.operations[3].counterparty,undefined);
 assert.equal(classify(b.operations[2],b).nature,"Transfert");
});

test("Livret A inflows and outflows never count as investment; keep broker-card grocery correction",()=>{
 const data=parseBudgetSheets([{name:"B",rows:[header,row("03/02/2026","PAY","r1","","1000"),row("04/02/2026","BROKER","r2","-100",""),row("04/02/2026","BROKER","r3","-80",""),row("04/02/2026","CRYPTO","r4","-25",""),row("05/02/2026","VIR LIVRET A","r5","-200",""),row("06/02/2026","VIR LIVRET A","r6","","100")]}],"Test");
 let b=applyImport(emptyBudget(),data,"test.xlsx","Test");
 b.rules=[{keyword:"PAY",category:"Salaire",nature:"Revenu"},{keyword:"BROKER",category:"Épargne",nature:"Épargne"},{keyword:"CRYPTO",category:"Épargne",nature:"Épargne"}];
 b.operations[1]={...b.operations[1],categoryOverride:"Courses",natureOverride:"Variable"};
 b.operations[4]={...b.operations[4],categoryOverride:"Épargne",natureOverride:"Épargne"};
 assert.deepEqual(classify(b.operations[1],b),{category:"Courses",nature:"Variable"});
 assert.deepEqual(classify(b.operations[4],b),{category:"Virements internes",nature:"Transfert"});
 const s=summary(b.operations,b);
 assert.equal(s.investments,10500);assert.equal(s.livretDeposits,20000);assert.equal(s.livretWithdrawals,10000);assert.equal(s.beforeInvestments,90000);assert.equal(s.balance,79500);
 assert.equal(s.transfersReceived,10000);
});

test("recognizes unmodified bank headers and keeps original categories and operation details",()=>{
 const exported=["Date de comptabilisation","Libellé simplifié","Libellé opération","Reference","Informations complémentaires","Type opération","Catégorie","Sous catégorie","Debit","Credit","Date opération","Date de valeur","Pointage opération"];
 const debit=["04/12/2026","TEST ALIMENTATION","CARTE TEST","ref1","","Carte","Alimentation","Supermarché","-12,50","","03/12/2026","",""];
 const credit=["05/12/2026","TEST REVENU","VIR TEST","ref2","","Virement","Revenus","Salaire","","45,60","04/12/2026","",""];
 const order=[1,0,9,8,2,3,7,6,5];
 const data=parseBudgetSheets([{name:"Relevé",rows:[["Mon relevé"],exported,debit,order.map(i=>exported[i]),order.map(i=>credit[i])]}],"Compte test");
 assert.deepEqual(data.errors,[]);
 assert.deepEqual(data.operations.map(({date,amountCents,bankCategory,bankSubcategory,bankType,detail,reference})=>({date,amountCents,bankCategory,bankSubcategory,bankType,detail,reference})),[
  {date:"2026-12-04",amountCents:-1250,bankCategory:"Alimentation",bankSubcategory:"Supermarché",bankType:"Carte",detail:"CARTE TEST",reference:"ref1"},
  {date:"2026-12-05",amountCents:4560,bankCategory:"Revenus",bankSubcategory:"Salaire",bankType:"Virement",detail:"VIR TEST",reference:"ref2"},
 ]);
 const b=applyImport(emptyBudget(),data,"releve.xlsx","Compte test");
 assert.equal(applyImport(b,data,"releve.xlsx","Compte test").operations.length,2);
});
