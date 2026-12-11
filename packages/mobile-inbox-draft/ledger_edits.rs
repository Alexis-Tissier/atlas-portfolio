use rusqlite::{params, OptionalExtension, Transaction};
use serde_json::{json, Map, Value};
use super::super::mobile_inbox::{merge, Collection, DeleteRecord, FieldConflict, Patch, ReplaceRecord, Receipt};
use crate::{normalized_account_fields,ensure_unique_account_name,
    read_stored_transaction,stored_transaction_from_update_input,
    apply_stored_transaction_effect,update_account_cash,StoredTransaction,UpdateTransactionInput};

const TRADE_FIELDS:&[&str]=&["date","type","accountId","fromAccountId","toAccountId","securityId","quantity","price","amount","fees","note"];
const ACCOUNT_FIELDS:&[&str]=&["name","accountType","currency","included"];
const EPS:f64=1e-8;

fn sql(e:rusqlite::Error)->String {e.to_string()}
fn rejected(message:&str)->Receipt {Receipt::Rejected{code:message.into()}}
fn applied(id:&str)->Receipt {Receipt::Applied{record:id.into()}}
fn is_trade(v:&str)->bool {matches!(v,"buy"|"sell")}
fn allowed(v:&str)->bool {matches!(v,"buy"|"sell"|"deposit"|"withdrawal"|"transfer"|"dividend"|"fee")}
fn linked(id:&str)->bool {id.starts_with("tx-budget-")}
fn finite(n:f64)->bool {n.is_finite() && n.abs()<=1_000_000_000.0}
fn trade_fields(t:&StoredTransaction)->Map<String,Value>{
    json!({"date":t.date,"type":t.transaction_type,"accountId":t.account_id,"fromAccountId":t.from_account_id,
        "toAccountId":t.to_account_id,"securityId":t.security_id,"quantity":t.quantity,
        "price":t.price,"amount":t.amount,"fees":t.fees,"note":t.note}).as_object().unwrap().clone()
}
fn same(a:&Value,b:&Value)->bool{
    a==b || matches!((a.as_f64(),b.as_f64()), (Some(a),Some(b)) if a==b)
}
fn full_precondition(t:&StoredTransaction,exp:&Map<String,Value>, proposed:Option<&Map<String,Value>>)->Option<Receipt>{
    if exp.len()!=TRADE_FIELDS.len() || !TRADE_FIELDS.iter().all(|k|exp.contains_key(*k)){
        return Some(rejected("invalid_precondition"));
    }
    let old=trade_fields(t);
    let fields=old.iter().filter(|(k,v)|!same(v,&exp[*k])).map(|(k,v)|FieldConflict{
      field:k.clone(),current:v.clone(),proposed:proposed.and_then(|m|m.get(k)).cloned().unwrap_or(Value::Null)
    }).collect::<Vec<_>>();
    if fields.is_empty(){None}else{Some(Receipt::Conflict{fields})}
}

pub fn patch_account(c:&Transaction<'_>,p:&Patch)->Result<Receipt,String>{
    let state:Option<(String,String,String,bool)>=c.query_row(
        "SELECT name,type,currency,include_in_net_worth FROM accounts WHERE id=?1",[&p.id],
        |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional().map_err(sql)?;
    let Some((name,ty,currency,included))=state else {return Ok(rejected("record_missing"));};
    let current=json!({"name":name,"accountType":ty,"currency":currency,"included":included});
    let next=match merge(current.as_object().unwrap(),&p.expected,&p.changes,ACCOUNT_FIELDS){
        Ok(Ok(v))=>v,Ok(Err(fields))=>return Ok(Receipt::Conflict{fields}),Err(_)=>return Ok(rejected("invalid_patch")),
    };
    let (Some(n),Some(k),Some(cur),Some(included))=(next["name"].as_str(),next["accountType"].as_str(),
        next["currency"].as_str(),next["included"].as_bool()) else {return Ok(rejected("invalid_account"));};
    if cur!="EUR" || !super::safe_text(n,100) {return Ok(rejected("invalid_account"));}
    let Ok((name,ty,currency))=normalized_account_fields(n,k,cur) else {return Ok(rejected("invalid_account"));};
    if ensure_unique_account_name(c,&name,Some(&p.id)).is_err(){return Ok(rejected("duplicate_account_name"));}
    c.execute("UPDATE accounts SET name=?1,type=?2,currency=?3,include_in_net_worth=?4,updated_at=CURRENT_TIMESTAMP WHERE id=?5",
              params![name,ty,currency,included,p.id]).map_err(sql)?;
    Ok(applied(&p.id))
}

fn proposed(c:&Transaction<'_>,p:&ReplaceRecord)->Option<StoredTransaction>{
    let v=&p.values;
    if v.len()!=TRADE_FIELDS.len() || !TRADE_FIELDS.iter().all(|k|v.contains_key(*k)){return None;}
    if !super::date_valid(c,v["date"].as_str()?) || v["note"].as_str().is_some_and(|s|!super::safe_text(s,500)){return None;}
    for f in ["quantity","price","amount","fees"] {
        if !v[f].is_null() && !v[f].as_f64().is_some_and(finite){return None;}
    }
    let raw=json!({"id":p.id,"transaction_type":v["type"],"date":v["date"],"account_id":v["accountId"],
                   "from_account_id":v["fromAccountId"],"to_account_id":v["toAccountId"],"security_id":v["securityId"],
                   "amount":v["amount"],"quantity":v["quantity"],"price":v["price"],"fees":v["fees"],"note":v["note"]});
    let u=serde_json::from_value::<UpdateTransactionInput>(raw).ok()?;
    let t=stored_transaction_from_update_input(u).ok()?;
    if !finite(t.amount){return None;}
    Some(t)
}

pub(super) type Pair=(String,String);

pub(super) fn initial_trade_positions(c:&Transaction<'_>,pairs:&[Pair])->Result<Option<Vec<f64>>,String>{
    let mut keep_quotes=Vec::new();
    for p in pairs{
        let Ok(rebuilt)=replay(c,p) else {return Ok(None);};
        let stored:Option<(f64,f64,f64)>=c.query_row("SELECT quantity,average_price,current_price FROM positions WHERE account_id=?1 AND security_id=?2",
            params![p.0,p.1],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(sql)?;
        let actual=stored.unwrap_or((0.0,0.0,0.0));
        if (rebuilt.qty-actual.0).abs()>1e-6 || (rebuilt.qty>EPS && (rebuilt.average()-actual.1).abs()>0.015){
            return Ok(None);
        }
        keep_quotes.push(actual.2);
    }
    Ok(Some(keep_quotes))
}

pub(super) fn rebuild_trade_positions(c:&Transaction<'_>,pairs:&[Pair],keep_quotes:&[f64])->Result<bool,String>{
    for (p,quote) in pairs.iter().zip(keep_quotes.iter().copied()){
        let Ok(value)=replay(c,p) else {return Ok(false);};
        if value.qty<=EPS{
            c.execute("DELETE FROM positions WHERE account_id=?1 AND security_id=?2",params![p.0,p.1]).map_err(sql)?;
        }else{
            let last_quote=if quote>0.0{quote}else{crate::latest_price_for_security(c,&p.1,value.average())?};
            let affected=c.execute("UPDATE positions SET quantity=?1,average_price=?2,current_price=?3,
                    updated_at=CURRENT_TIMESTAMP WHERE account_id=?4 AND security_id=?5",
                    params![value.qty,value.average(),last_quote,p.0,p.1]).map_err(sql)?;
            if affected==0{
                c.execute("INSERT INTO positions(id,account_id,security_id,quantity,average_price,current_price)
                   VALUES (?1,?2,?3,?4,?5,?6)",
                   params![format!("pos-{}-{}",p.0,p.1),p.0,p.1,value.qty,value.average(),last_quote]).map_err(sql)?;
            } else if affected!=1 { return Ok(false); }
        }
    }
    Ok(true)
}

pub(super) fn pair(t:&StoredTransaction)->Option<Pair>{
    if is_trade(&t.transaction_type) {Some((t.account_id.clone()?,t.security_id.clone()?))}else{None}
}

#[derive(Default,Debug)]
struct OpenPosition{qty:f64,cost:f64}
impl OpenPosition{
    fn average(&self)->f64{if self.qty>EPS{self.cost/self.qty}else{0.0}}
}
fn replay(c:&Transaction<'_>,p:&Pair)->Result<OpenPosition,String>{
    let mut stmt=c.prepare("
       SELECT type,quantity,price,fees FROM transactions
       WHERE account_id=?1 AND security_id=?2 AND type IN ('buy','sell','opening_position')
       ORDER BY date,created_at,id").map_err(sql)?;
    let mut rows=stmt.query(params![p.0,p.1]).map_err(sql)?;
    let mut value=OpenPosition::default();
    while let Some(row)=rows.next().map_err(sql)? {
        let kind:String=row.get(0).map_err(sql)?;
        let q:Option<f64>=row.get(1).map_err(sql)?;
        let price:Option<f64>=row.get(2).map_err(sql)?;
        let fees:f64=row.get(3).map_err(sql)?;
        let (Some(q),Some(price))=(q,price) else {return Err("position_requires_reconciliation".into());};
        if !finite(q)||!finite(price)||!finite(fees)||price<0.0||fees<0.0{return Err("position_requires_reconciliation".into());}
        match kind.as_str(){
            "buy"|"opening_position" if q>0.0 => {value.qty+=q;value.cost+=q*price+fees;},
            "sell" if q>0.0 && q<=value.qty+EPS => {
                let average=value.average();value.qty=(value.qty-q).max(0.0);value.cost=value.qty*average;
            },
            _=>return Err("position_requires_reconciliation".into()),
        }
        if !finite(value.qty)||!finite(value.cost){return Err("position_requires_reconciliation".into());}
    }
    Ok(value)
}
pub(super) fn cash_effect(c:&Transaction<'_>,t:&StoredTransaction,sign:f64)->Result<(),String>{
    match t.transaction_type.as_str(){
        "buy"|"sell"=>{
            let account=t.account_id.as_deref().ok_or("missing_account")?;
            // Older desktop trades persist gross in amount, whereas edited and
            // mobile trades may persist net. Recompute the cash effect from the
            // trade terms exactly like the desktop applies it.
            let quantity=t.quantity.ok_or("missing_quantity")?;
            let price=t.price.ok_or("missing_price")?;
            let gross=quantity*price;
            if !finite(gross)||!finite(t.fees)||quantity<=0.0||price<=0.0||t.fees<0.0 {
                return Err("invalid_trade_cash_effect".into());
            }
            let delta=if t.transaction_type=="buy"{-(gross+t.fees)}else{gross-t.fees};
            if !finite(delta) {return Err("invalid_trade_cash_effect".into());}
            update_account_cash(c,account,sign*delta)
        }
        _=>apply_stored_transaction_effect(c,t,sign),
    }
}
fn apply_change(c:&Transaction<'_>,old:&StoredTransaction,next:Option<&StoredTransaction>)->Result<Receipt,String>{
    if !allowed(&old.transaction_type)||linked(&old.id){return Ok(rejected("technical_or_linked_transaction"));}
    if is_trade(&old.transaction_type) && pair(old).is_none(){return Ok(rejected("position_requires_reconciliation"));}
    let mut pairs=pair(old).into_iter().chain(next.and_then(pair)).collect::<Vec<_>>();
    pairs.sort();pairs.dedup();
    let Some(keep_quotes)=initial_trade_positions(c,&pairs)? else{return Ok(rejected("position_requires_reconciliation"));};
    // The inbox wraps this whole operation in a savepoint. Rejections revert both
    // transactions and balances before they become a durable receipt.
    if cash_effect(c,old,-1.0).is_err(){return Ok(rejected("transaction_not_applicable"));}
    if let Some(t)=next{
        if cash_effect(c,t,1.0).is_err(){return Ok(rejected("transaction_not_applicable"));}
        c.execute("UPDATE transactions SET date=?1,type=?2,from_account_id=?3,to_account_id=?4,account_id=?5,
                    security_id=?6,quantity=?7,price=?8,fees=?9,amount=?10,note=?11,updated_at=CURRENT_TIMESTAMP WHERE id=?12",
                    params![t.date,t.transaction_type,t.from_account_id,t.to_account_id,t.account_id,t.security_id,
                        t.quantity,t.price,t.fees,t.amount,t.note,t.id]).map_err(sql)?;
    }else{
        c.execute("DELETE FROM transactions WHERE id=?1",[&old.id]).map_err(sql)?;
    }
    if !rebuild_trade_positions(c,&pairs,&keep_quotes)?{return Ok(rejected("trade_sequence_not_applicable"));}
    Ok(applied(&old.id))
}

pub fn replace_transaction(c:&Transaction<'_>,p:&ReplaceRecord)->Result<Receipt,String>{
    if !matches!(p.collection,Collection::Transactions){return Ok(rejected("unsupported_replace"));}
    let Ok(old)=read_stored_transaction(c,&p.id) else{return Ok(rejected("record_missing"));};
    if let Some(problem)=full_precondition(&old,&p.expected,Some(&p.values)){return Ok(problem);}
    let Some(next)=proposed(c,p) else{return Ok(rejected("invalid_transaction"));};
    apply_change(c,&old,Some(&next))
}
pub fn delete_transaction(c:&Transaction<'_>,p:&DeleteRecord)->Result<Receipt,String>{
    let Ok(old)=read_stored_transaction(c,&p.id) else{return Ok(rejected("record_missing"));};
    if let Some(problem)=full_precondition(&old,&p.expected,None){return Ok(problem);}
    apply_change(c,&old,None)
}

#[cfg(test)]
mod tests{
    use super::*;
    use crate::INITIAL_SCHEMA;
    use crate::mobile_inbox::{ingest,register_dataset,Envelope,Ingest,Mutation};
    use rusqlite::Connection;
    const DATA:&str="11111111-1111-4111-8111-111111111111";
    fn request(n:u32,mutation:Mutation)->Envelope{
        Envelope{version:1,dataset_id:DATA.into(),device_id:"22222222-2222-4222-8222-222222222222".into(),
          operation_id:format!("33333333-3333-4333-8333-{n:012}"),after:None,mutation}
    }
    fn fixture()->Connection{
        let db=Connection::open_in_memory().unwrap();
        db.execute_batch(INITIAL_SCHEMA).unwrap();
        register_dataset(&db,DATA).unwrap();
        db.execute_batch("
            INSERT INTO accounts(id,name,type,cash_balance) VALUES ('a','Compte exemple','pea',1055);
            INSERT INTO securities(id,name,ticker,asset_class) VALUES ('s','Titre exemple','DEMO.PA','stock');
            INSERT INTO transactions(id,date,type,account_id,security_id,quantity,price,fees,amount) VALUES
              ('buy-old','2026-12-01','buy','a','s',10,5,2,50),
              ('sell-old','2026-12-02','sell','a','s',10,11,3,110);").unwrap();
        db
    }
    fn state(db:&mut Connection,id:&str)->Map<String,Value>{
        let tx=db.transaction().unwrap();
        trade_fields(&read_stored_transaction(&tx,id).unwrap())
    }
    #[test]
    fn editing_a_legacy_gross_sale_preserves_fees_cash_and_prior_cost(){
        let mut db=fixture();
        let base=state(&mut db,"sell-old");
        let mut edit=base.clone();
        edit.insert("quantity".into(),json!(5));
        let p=ReplaceRecord{collection:Collection::Transactions,id:"sell-old".into(),expected:base.clone(),values:edit};
        let e=request(100,Mutation::ReplaceRecord(p.clone()));
        assert!(matches!(ingest(&mut db,&e,crate::mobile_inbox_bridge::apply).unwrap(),
           Ingest::Complete{receipt:Receipt::Applied{..},..}));
        let cash:f64=db.query_row("SELECT cash_balance FROM accounts WHERE id='a'",[],|r|r.get(0)).unwrap();
        let value:(f64,f64)=db.query_row("SELECT quantity,average_price FROM positions WHERE account_id='a' AND security_id='s'",[],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();
        assert_eq!((cash,value),(1000.0,(5.0,5.2)));
        assert!(matches!(ingest(&mut db,&request(101,Mutation::ReplaceRecord(p)),crate::mobile_inbox_bridge::apply).unwrap(),
           Ingest::Complete{receipt:Receipt::Conflict{..},..}));
        let purchase=state(&mut db,"buy-old");
        let d=DeleteRecord{collection:Collection::Transactions,id:"buy-old".into(),expected:purchase};
        assert!(matches!(ingest(&mut db,&request(102,Mutation::DeleteRecord(d)),crate::mobile_inbox_bridge::apply).unwrap(),
           Ingest::Complete{receipt:Receipt::Rejected{code},..} if code=="trade_sequence_not_applicable"));
        let still:f64=db.query_row("SELECT cash_balance FROM accounts WHERE id='a'",[],|r|r.get(0)).unwrap();
        assert_eq!(still,1000.0);
    }
    #[test]
    fn account_edits_are_conflict_aware_and_do_not_change_cash(){
        let mut db=fixture();
        let p=Patch{collection:Collection::Accounts,id:"a".into(),
            expected:json!({"included":true}).as_object().unwrap().clone(),
            changes:json!({"included":false}).as_object().unwrap().clone()};
        assert!(matches!(ingest(&mut db,&request(103,Mutation::PatchRecord(p)),crate::mobile_inbox_bridge::apply).unwrap(),
           Ingest::Complete{receipt:Receipt::Applied{..},..}));
        let current:(f64,bool)=db.query_row("SELECT cash_balance,include_in_net_worth FROM accounts WHERE id='a'",[],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();
        assert_eq!(current,(1055.0,false));
    }
}
