import test from "node:test";
import assert from "node:assert/strict";
import {parseBudgetSheets} from "../src/core/budget.ts";
import {readBudgetFile} from "../src/core/budgetWorkbook.ts";

for(const separator of [";", "\t"]){
 test("reads a bank CSV with an unaccented header, using " + JSON.stringify(separator),async()=>{
  const text=[
   ["Date de comptabilisation","Libellé simplifié","Debit","Credit"].join(separator),
   ["26/11/2026","TEST","-3,60",""].join(separator),
   ["27/11/2026","TEST CREDIT","","10,50"].join(separator),
  ].join("\r\n");
  const file=new File(["\uFEFF"+text],"export.csv");
  const {sheets,date1904}=await readBudgetFile(file);
  const data=parseBudgetSheets(sheets,"Compte test",date1904);
  assert.deepEqual(data.errors,[]);
  assert.deepEqual(data.operations.map(o=>o.amountCents),[-360,1050]);
 });
}
