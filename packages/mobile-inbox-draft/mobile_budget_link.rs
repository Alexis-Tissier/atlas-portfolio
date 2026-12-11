use rusqlite::{Connection,Transaction};
use serde::Deserialize;
use serde_json::{json,Value};
use std::hash::{Hash,Hasher};
use super::super::mobile_inbox::Receipt;
use crate::{BudgetLink,BudgetSyncPreview,read_budget_link,budget_pending,configure_budget_link,apply_budget_sync};

fn digest(bytes: &[u8])->String {
    let mut h=std::collections::hash_map::DefaultHasher::new();
    bytes.hash(&mut h);
    format!("{:016x}",h.finish())
}
fn link_anchor(link:&BudgetLink)->String{
    digest(&serde_json::to_vec(link).expect("only scalar budget link fields"))
}
fn preview_anchor(link:&BudgetLink,p:&BudgetSyncPreview,rows:&[Value])->String{
    let fields=rows.iter().map(|o|json!({
        "id":o["id"],"date":o["date"],"amountCents":o["amountCents"],
        "livretA":crate::budget_is_livret_a(o)
    })).collect::<Vec<_>>();
    digest(&serde_json::to_vec(&(link_anchor(link),p,fields)).expect("only scalar budget preview fields"))
}
fn valid_anchor(s:&str)->bool{
    s.len()==16 && s.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))
}

pub fn snapshot(c:&Connection)->Result<Value,String>{
    let Some(link)=read_budget_link(c)? else{return Ok(json!({"settings":null,"preview":null}));};
    let setup=json!({"source":link.source,"currentId":link.current_id,"savingsId":link.savings_id,"cutoff":link.cutoff,
        "anchor":link_anchor(&link)});
    let preview=match budget_pending(c,&link){
        Ok((p,rows))=>json!({"count":p.count,"currentDelta":p.current_delta,"savingsDelta":p.savings_delta,
            "anchor":preview_anchor(&link,&p,&rows),"blocked":p.blocked}),
        Err(_)=>json!({"count":0,"currentDelta":0,"savingsDelta":0,"anchor":null,
            "blocked":"Le PC n’a pas pu vérifier les opérations à rapprocher. Rien n’a été appliqué."}),
    };
    Ok(json!({"settings":setup,"preview":preview}))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all="camelCase")]
struct ConfigureLink {expected:Option<String>,source:String,current_id:String,savings_id:String,cutoff:String}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ApplyLink {anchor:String}

pub fn configure(c:&Transaction<'_>,id:String,raw:&Value)->Result<Receipt,String>{
    let invalid=||super::rejected("invalid_budget_link");
    let Ok(a)=serde_json::from_value::<ConfigureLink>(raw.clone()) else{return Ok(invalid());};
    if a.source.trim().is_empty() || !super::safe_text(&a.source,100) || !super::date_valid(c,&a.cutoff) ||
        [a.current_id.as_str(),a.savings_id.as_str()].iter().any(|id| id.is_empty() || !super::safe_text(id,180)) ||
        a.expected.as_deref().is_some_and(|s|!valid_anchor(s)){
        return Ok(invalid());
    }
    let old=read_budget_link(c)?;
    if old.as_ref().map(link_anchor)!=a.expected {return Ok(super::rejected("budget_link_outdated"));}
    if old.as_ref().is_some_and(|s|s.source==a.source&&s.current_id==a.current_id&&s.savings_id==a.savings_id&&s.cutoff==a.cutoff) {
        return Ok(super::rejected("budget_link_already_configured"));
    }
    if configure_budget_link(c,a.source.trim().to_owned(),a.current_id,a.savings_id,a.cutoff).is_err(){
        return Ok(invalid());
    }
    Ok(super::applied(id))
}

pub fn apply(c:&Transaction<'_>,id:String,raw:&Value)->Result<Receipt,String>{
    let Ok(a)=serde_json::from_value::<ApplyLink>(raw.clone()) else{return Ok(super::rejected("invalid_budget_link"));};
    if !valid_anchor(&a.anchor){return Ok(super::rejected("invalid_budget_link"));}
    let Some(link)=read_budget_link(c)? else{return Ok(super::rejected("budget_link_outdated"));};
    let Ok((p,rows))=budget_pending(c,&link) else{return Ok(super::rejected("budget_link_blocked"));};
    if p.blocked.is_some(){return Ok(super::rejected("budget_link_blocked"));}
    if p.count==0 || preview_anchor(&link,&p,&rows)!=a.anchor{return Ok(super::rejected("budget_link_outdated"));}
    if apply_budget_sync(c,p.ids,p.current_delta,p.savings_delta).is_err(){return Ok(super::rejected("budget_link_outdated"));}
    Ok(super::applied(id))
}

#[cfg(test)]
mod tests{
    use super::*;
    use crate::{save_budget_to,INITIAL_SCHEMA};
    #[test]
    fn copied_link_preview_is_rechecked_before_bank_postings(){
        let mut db=Connection::open_in_memory().unwrap();
        db.execute_batch(INITIAL_SCHEMA).unwrap();
        db.execute_batch("INSERT INTO accounts(id,name,type,cash_balance) VALUES('a','Courant','current_account',1200),('b','Livret','livret_a',4500);").unwrap();
        let tx=db.transaction().unwrap();
        let config=json!({"expected":null,"source":"Fictif","currentId":"a","savingsId":"b","cutoff":"2026-10-01"});
        assert_eq!(configure(&tx,"link".into(),&config).unwrap(),Receipt::Applied{record:"link".into()});
        let state=json!({"version":1,"operations":[{"id":"test-op","date":"2026-10-02","account":"Fictif","merchant":"Livret A","amountCents":-1099}],"rules":[],"merchants":[],"categories":[],"imports":[]});
        save_budget_to(&tx,state).unwrap();
        let view=snapshot(&tx).unwrap();
        assert_eq!(view["preview"]["count"],1);
        assert_eq!(view["preview"]["currentDelta"],-1099);
        assert_eq!(view["preview"]["savingsDelta"],1099);
        let wrong=json!({"anchor":"0111111111111111"});
        assert_eq!(apply(&tx,"s".into(),&wrong).unwrap(),Receipt::Rejected{code:"budget_link_outdated".into()});
        let ready=json!({"anchor":view["preview"]["anchor"]});
        assert_eq!(apply(&tx,"s".into(),&ready).unwrap(),Receipt::Applied{record:"s".into()});
        assert_eq!(apply(&tx,"s2".into(),&ready).unwrap(),Receipt::Rejected{code:"budget_link_outdated".into()});
        assert_eq!(snapshot(&tx).unwrap()["preview"]["count"],0);
        let amount:f64=tx.query_row("SELECT cash_balance FROM accounts WHERE id='a'",[],|r|r.get(0)).unwrap();
        assert!((amount-1189.01).abs()<0.00001);
    }
}

