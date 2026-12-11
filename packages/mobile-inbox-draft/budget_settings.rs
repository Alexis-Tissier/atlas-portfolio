use rusqlite::Transaction;
use serde::Deserialize;
use serde_json::{json,Value};
use super::super::mobile_inbox::{merge,Patch,Receipt};
use crate::{load_budget_from,save_budget_to};

const KEYS:&[&str]=&["rules","merchants","categories"];
const NATURES:&[&str]=&["Fixe","Variable","Épargne","Transfert","Revenu","Remboursement","Hors budget","À vérifier"];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Rule{keyword:String,category:String,nature:String}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Merchant{key:String,category:String,nature:String,confidence:String}

fn rejected(code:&str)->Receipt {Receipt::Rejected{code:code.into()}}
fn unique(values:impl Iterator<Item=String>)->bool {
    let mut seen=std::collections::BTreeSet::new();
    values.into_iter().all(|v|seen.insert(v.trim().to_lowercase()))
}
fn data_text(value:&str,cap:usize)->bool{
    !value.trim().is_empty() && super::safe_text(value,cap) && !value.contains('\n')
}

pub fn patch(c:&Transaction<'_>,p:&Patch)->Result<Receipt,String>{
    let Some(mut bud)=load_budget_from(c)? else{return Ok(rejected("budget_not_initialized"));};
    let cur=json!({"rules":bud["rules"],"merchants":bud["merchants"],"categories":bud["categories"]});
    let next=match merge(cur.as_object().unwrap(),&p.expected,&p.changes,KEYS){
       Ok(Ok(next))=>next,Ok(Err(fields))=>return Ok(Receipt::Conflict{fields}),Err(_)=>return Ok(rejected("invalid_patch")),
    };
    let Ok(cats)=serde_json::from_value::<Vec<String>>(next["categories"].clone()) else{return Ok(rejected("invalid_budget_categories"));};
    let Ok(rules)=serde_json::from_value::<Vec<Rule>>(next["rules"].clone()) else{return Ok(rejected("invalid_budget_rules"));};
    let Ok(merchants)=serde_json::from_value::<Vec<Merchant>>(next["merchants"].clone()) else{return Ok(rejected("invalid_budget_merchants"));};
    if cats.len()>1000||rules.len()>1000||merchants.len()>5000||!cats.iter().all(|v|data_text(v,80)){
        return Ok(rejected("invalid_budget_settings"));
    }
    if p.changes.contains_key("categories") {
        if !unique(cats.iter().cloned()){return Ok(rejected("duplicate_category"));}
        if cur["categories"].as_array().is_some_and(|before|before.iter().any(|v|v.as_str().is_some_and(|x|!cats.iter().any(|k|k==x)))){
            return Ok(rejected("cannot_remove_budget_category"));
        }
    }
    if p.changes.contains_key("rules") && (!unique(rules.iter().map(|r|r.keyword.clone()))
        ||rules.iter().any(|r|!data_text(&r.keyword,150)||!cats.contains(&r.category)||!NATURES.contains(&r.nature.as_str()))) {
        return Ok(rejected("invalid_budget_rules"));
    }
    if p.changes.contains_key("merchants") && (!unique(merchants.iter().map(|r|r.key.clone()))
        ||merchants.iter().any(|r|!data_text(&r.key,160)||!cats.contains(&r.category)||!NATURES.contains(&r.nature.as_str())
           ||!matches!(r.confidence.as_str(),"Fiable"|"À confirmer"|"À vérifier"))) {
        return Ok(rejected("invalid_budget_merchants"));
    }
    if p.changes.contains_key("categories") && (rules.iter().any(|r|!cats.contains(&r.category))
          ||merchants.iter().any(|r|!cats.contains(&r.category))) {return Ok(rejected("category_in_use"));}
    for key in KEYS{
        bud[*key]=next[*key].clone();
    }
    save_budget_to(c,bud)?;
    Ok(Receipt::Applied{record:p.id.clone()})
}

#[cfg(test)]
mod tests{
    use super::*;
    use crate::{INITIAL_SCHEMA,mobile_inbox::{ingest,register_dataset,Collection,Envelope,Ingest,Mutation}};
    use rusqlite::Connection;
    #[test]
    fn settings_can_change_without_erasing_budget_lines_or_other_fields(){
        let mut c=Connection::open_in_memory().unwrap();
        c.execute_batch(INITIAL_SCHEMA).unwrap();
        let dataset="11111111-1111-4111-8111-111111111111";
        register_dataset(&c,dataset).unwrap();
        let base=json!({"version":1,"operations":[{"id":"pc-recent","amountCents":-300}],
            "rules":[],"merchants":[{"key":"Boulangerie","category":"Courses","nature":"Variable","confidence":"Fiable"}],
            "categories":["Courses","Abonnements"],"imports":[]});
        save_budget_to(&c,base.clone()).unwrap();
        let patch=Patch{collection:Collection::Budget,id:"budget-settings-v1".into(),
            expected:json!({"rules":[]}).as_object().unwrap().clone(),
            changes:json!({"rules":[{"keyword":"VIDEO","category":"Abonnements","nature":"Fixe"}]}).as_object().unwrap().clone()};
        let packet=Envelope{version:1,dataset_id:dataset.into(),device_id:"22222222-2222-4222-8222-222222222222".into(),
            operation_id:"33333333-3333-4333-8333-000000000311".into(),after:None,mutation:Mutation::PatchRecord(patch.clone())};
        assert!(matches!(ingest(&mut c,&packet,crate::mobile_inbox_bridge::apply).unwrap(),
            Ingest::Complete{receipt:Receipt::Applied{..},..}));
        let b=load_budget_from(&c).unwrap().unwrap();
        assert_eq!(b["operations"],base["operations"]);
        assert_eq!(b["merchants"],base["merchants"]);
        assert_eq!(b["rules"][0]["category"],"Abonnements");
        let mut other=packet;
        other.operation_id="33333333-3333-4333-8333-000000000312".into();
        let mut patch=patch;
        patch.changes=json!({"rules":[{"keyword":"VIDEO","category":"Courses","nature":"Variable"}]}).as_object().unwrap().clone();
        other.mutation=Mutation::PatchRecord(patch);
        assert!(matches!(ingest(&mut c,&other,crate::mobile_inbox_bridge::apply).unwrap(),
            Ingest::Complete{receipt:Receipt::Conflict{..},..}));
    }
}
