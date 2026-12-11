use rusqlite::{params, Transaction};
use serde::Deserialize;
use serde_json::{json,Value};
use unicode_normalization::UnicodeNormalization;
use super::super::mobile_inbox::Receipt;
use crate::{budget_is_livret_a,load_budget_from,read_budget_link,save_budget_to};

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all="camelCase")]
struct Import{
    name:String,
    account:String,
    rows:Vec<BankOperation>,
    #[serde(default)] rules:Vec<TagRule>,
    #[serde(default)] merchants:Vec<TagMerchant>,
    #[serde(default)] categories:Vec<String>,
    #[serde(default)] internal_duplicates:usize,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all="camelCase")]
struct BankOperation{
    date:String,merchant:String,amount_cents:i64,
    #[serde(default)] detail:String,
    #[serde(default)] reference:String,
    #[serde(default)] bank_category:String,
    #[serde(default)] bank_subcategory:String,
    #[serde(default)] bank_type:String,
    #[serde(default)] initial_category:String,
    #[serde(default)] initial_nature:String,
    #[serde(default)] category_override:String,
    #[serde(default)] nature_override:String,
    #[serde(default)] note:String,
    #[serde(default)] counterparty:String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TagRule {keyword:String,category:String,nature:String}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TagMerchant {key:String,category:String,nature:String,confidence:String}

fn norm(s:&str)->String{
    // Match the desktop JavaScript NFD + [U+0300…U+036F], collapse Unicode
    // whitespace, uppercase. BOM is whitespace in JS; NEL is not.
    let decomposed=s.nfd().filter(|ch|!('\u{0300}'..='\u{036f}').contains(ch)).collect::<String>();
    decomposed.split(|c:char| c=='\u{feff}' || c!='\u{85}' && c.is_whitespace())
        .filter(|s|!s.is_empty()).collect::<Vec<_>>().join(" ").to_uppercase()
}
fn field<'a>(v:&'a Value,k:&str)->&'a str{v.get(k).and_then(Value::as_str).unwrap_or("")}
fn stable(v:&Value)->(String,String,String,i64,String){
    (norm(field(v,"account")),field(v,"date").to_owned(),norm(field(v,"merchant")),
        v["amountCents"].as_i64().unwrap_or_default(),norm(field(v,"detail")))
}
fn reference(v:&Value)->Option<(String,String,String,i64)>{
    let reference=field(v,"reference");
    if reference.is_empty(){return None;}
    Some((norm(field(v,"account")),norm(reference),field(v,"date").to_owned(),v["amountCents"].as_i64().unwrap_or_default()))
}
fn nature(s:&str)->bool{
    matches!(s,""|"Fixe"|"Variable"|"Épargne"|"Transfert"|"Revenu"|"Remboursement"|"Hors budget"|"À vérifier")
}
fn allowed(s:&str,max:usize)->bool{super::safe_text(s,max)}
fn active_link(c:&Transaction<'_>)->Result<std::collections::HashSet<String>,String>{
    Ok(read_budget_link(c)?.map(|l|l.applied.into_iter().collect()).unwrap_or_default())
}
pub fn apply(c:&Transaction<'_>,id:String,raw:&Value)->Result<Receipt,String>{
    let bad=||super::rejected("invalid_budget_import");
    let Ok(batch)=serde_json::from_value::<Import>(raw.clone()) else {return Ok(bad());};
    let label=batch.name.trim();let account=batch.account.trim();
    if label.is_empty() || account.is_empty() || !allowed(label,200) || label.contains(['\\','/']) ||
        !allowed(account,100) || !(1..=2500).contains(&batch.rows.len()) ||
        batch.rules.len()>100 || batch.merchants.len()>100 || batch.categories.len()>100 || batch.internal_duplicates>1_000_000 ||
        batch.categories.iter().any(|x|x.trim().is_empty()|| !allowed(x,180)) {
        return Ok(bad());
    }
    let mut incoming=vec![];
    for (i,r) in batch.rows.into_iter().enumerate(){
        if !super::date_valid(c,&r.date) || r.merchant.trim().is_empty() ||
            r.amount_cents==0 || r.amount_cents.unsigned_abs()>100_000_000_000 ||
            !allowed(&r.merchant,160) || !allowed(&r.detail,500) || !allowed(&r.reference,180) ||
            !allowed(&r.bank_category,180) || !allowed(&r.bank_subcategory,180) || !allowed(&r.bank_type,180) ||
            !allowed(&r.note,500) || !allowed(&r.counterparty,180) || !allowed(&r.initial_category,180) ||
            !allowed(&r.category_override,180) || !nature(&r.initial_nature) || !nature(&r.nature_override) {
            return Ok(bad());
        }
        incoming.push(json!({"id":format!("{id}-{i:03}"),"account":account,"date":r.date,"merchant":r.merchant.trim(),
            "detail":r.detail.trim(),"reference":r.reference,"amountCents":r.amount_cents,"bankCategory":r.bank_category,
            "bankSubcategory":r.bank_subcategory,"bankType":r.bank_type,"initialCategory":r.initial_category,
            "initialNature":r.initial_nature,"categoryOverride":r.category_override,
            "natureOverride":r.nature_override,"note":r.note,"counterparty":r.counterparty}));
    }
    let protected=active_link(c)?;
    let mut budget=load_budget_from(c)?.unwrap_or_else(||json!({
        "version":1,"operations":[],"rules":[],"merchants":[],"categories":[],"imports":[]
    }));
    let old_data=budget.clone();
    let ops=budget.get_mut("operations").and_then(Value::as_array_mut).ok_or("invalid_budget_operations")?;
    let old_len=ops.len();
    let old_ref=ops.iter().map(reference).collect::<Vec<_>>();
    let old_fingerprint=ops.iter().map(stable).collect::<Vec<_>>();
    let mut used=std::collections::HashSet::new();
    let mut n_duplicates=batch.internal_duplicates;
    for o in &incoming{
        let key=reference(o);let fingerprint=stable(o);
        let exact=key.as_ref().and_then(|k|old_ref.iter().enumerate().find(|(i,f)|!used.contains(i)&&f.as_ref()==Some(k)).map(|(i,_)|i));
        let found=exact.or_else(||old_fingerprint.iter().enumerate().find(|(i,f)|!used.contains(i)&&*f==&fingerprint
            &&(key.is_none()||old_ref[*i].is_none())).map(|(i,_)|i));
        if let Some(i)=found {
            used.insert(i);n_duplicates+=1;
            let previous=&mut ops[i];
            if protected.contains(field(previous,"id")) {continue;}
            if (field(previous,"reference").is_empty()&&!field(o,"reference").is_empty()) ||
                (field(previous,"counterparty").is_empty()&&!field(o,"counterparty").is_empty()) {
                for k in ["reference","counterparty"] {
                    if field(previous,k).is_empty() {previous[k]=o[k].clone();}
                }
                for k in ["bankSubcategory","bankType"] {
                    if !field(o,k).is_empty() {previous[k]=o[k].clone();}
                }
            }
        } else {ops.push(o.clone());}
    }
    let added=ops.len()-old_len;
    let livret_routes=ops.iter().filter(|o|budget_is_livret_a(o))
        .map(|o|(norm(field(o,"account")),norm(field(o,"merchant"))))
        .collect::<std::collections::HashSet<_>>();
    for op in ops{
        if !protected.contains(field(op,"id")) &&
            (budget_is_livret_a(op)||livret_routes.contains(&(norm(field(op,"account")),norm(field(op,"merchant"))))) {
            op["counterparty"]=json!("Livret A");
        }
    }

    let mut new_categories=batch.categories;
    let rules=budget.get_mut("rules").and_then(Value::as_array_mut).ok_or("invalid_budget_rules")?;
    for r in batch.rules {
        if r.keyword.trim().is_empty() || !allowed(&r.keyword,180) || r.category.trim().is_empty() ||
            !allowed(&r.category,180) || r.nature.is_empty() || !nature(&r.nature) {return Ok(bad());}
        if !rules.iter().any(|x|norm(field(x,"keyword"))==norm(&r.keyword)){
            rules.push(json!({"keyword":r.keyword,"category":r.category,"nature":r.nature}));
            new_categories.push(r.category);
        }
    }
    let merchants=budget.get_mut("merchants").and_then(Value::as_array_mut).ok_or("invalid_budget_merchants")?;
    for r in batch.merchants {
        if r.key.trim().is_empty() || !allowed(&r.key,180) || r.category.trim().is_empty() ||
            !allowed(&r.category,180) || r.nature.is_empty() || !nature(&r.nature) || !allowed(&r.confidence,100) {return Ok(bad());}
        if !merchants.iter().any(|x|norm(field(x,"key"))==norm(&r.key)){
            merchants.push(json!({"key":r.key,"category":r.category,"nature":r.nature,"confidence":r.confidence}));
            new_categories.push(r.category);
        }
    }
    for o in &incoming{
        for k in ["initialCategory","categoryOverride"]{
            let tag=field(o,k);
            if !tag.is_empty(){new_categories.push(tag.into());}
        }
    }
    let categories=budget.get_mut("categories").and_then(Value::as_array_mut).ok_or("invalid_budget_categories")?;
    for name in new_categories {
        if !categories.iter().any(|c|c.as_str()==Some(&name)){categories.push(json!(name));}
    }
    if budget==old_data {return Ok(super::rejected("budget_import_already_present"));}
    let date:String=c.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')",[],|r|r.get(0)).map_err(super::sql)?;
    budget.get_mut("imports").and_then(Value::as_array_mut).ok_or("invalid_budget_import_history")?
        .insert(0,json!({"name":label,"date":date,"account":account,"added":added,"duplicates":n_duplicates}));
    save_budget_to(c,budget)?;
    Ok(super::applied(id))
}

#[cfg(test)]
mod tests{
    use super::*;
    use rusqlite::Connection;
    use crate::mobile_inbox::{ingest,register_dataset,Envelope,Ingest,Mutation};
    const DATA:&str="11111111-1111-4111-8111-111111111111";
    fn request(n:u32,rows:Value)->Envelope{
        Envelope{version:1,dataset_id:DATA.into(),device_id:"22222222-2222-4222-8222-222222222222".into(),
            operation_id:format!("33333333-3333-4333-8333-{n:012}"),after:None,
            mutation:Mutation::ImportBudget(json!({"name":"releve.csv","account":"Compte A","rows":rows}))}
    }
    #[test]
    fn merge_uses_reference_and_multiplicity_preserves_notes_and_never_touches_cash(){
        let mut db=Connection::open_in_memory().unwrap();
        db.execute_batch(crate::INITIAL_SCHEMA).unwrap();
        register_dataset(&db,DATA).unwrap();
        let base=json!({
          "version":1,"rules":[],"merchants":[],"categories":[],"imports":[],
          "operations":[{"id":"previous","account":"Compte A","date":"2026-11-02","merchant":"Café","detail":"Salle","reference":"","amountCents":-699,"note":"ne pas toucher"}]
        });
        save_budget_to(&db,base).unwrap();
        db.execute("INSERT INTO accounts(id,name,type,cash_balance) VALUES('a','Courant','current_account',1200)",[]).unwrap();
        let r=json!({"date":"2026-11-02","merchant":"Cafe\u{0301}","detail":"  SALLE  ","reference":"ab-01","amountCents":-699});
        let second=json!({"date":"2026-11-02","merchant":"Café","detail":"Salle","reference":"ab-02","amountCents":-699});
        let copy=json!([r,second]);
        assert!(matches!(ingest(&mut db,&request(1,copy.clone()),crate::mobile_inbox_bridge::apply).unwrap(),
            Ingest::Complete{receipt:Receipt::Applied{..},..}));
        assert!(matches!(ingest(&mut db,&request(2,copy),crate::mobile_inbox_bridge::apply).unwrap(),
            Ingest::Complete{receipt:Receipt::Rejected{code},..} if code=="budget_import_already_present"));
        let invalid=json!([{"date":"2026-11-02","merchant":"A","amountCents":-99},{"date":"2026-02-29","merchant":"B","amountCents":-600}]);
        assert!(matches!(ingest(&mut db,&request(3,invalid),crate::mobile_inbox_bridge::apply).unwrap(),
            Ingest::Complete{receipt:Receipt::Rejected{code},..} if code=="invalid_budget_import"));
        let state=load_budget_from(&db).unwrap().unwrap();
        assert_eq!(state["operations"].as_array().unwrap().len(),2);
        assert_eq!(state["operations"][0]["note"],"ne pas toucher");
        assert_eq!(state["operations"][0]["reference"],"ab-01");
        assert_eq!(state["imports"][0]["added"],1);
        assert_eq!(state["imports"][0]["duplicates"],1);
        let cash:f64=db.query_row("SELECT cash_balance FROM accounts WHERE id='a'",[],|r|r.get(0)).unwrap();
        assert_eq!(cash,1200.0);
    }
}

