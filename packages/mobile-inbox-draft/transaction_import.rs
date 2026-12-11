use rusqlite::{params, Transaction};
use serde::Deserialize;
use serde_json::Value;
use super::super::mobile_inbox::Receipt;
use crate::{BatchTransactionInput,StoredTransaction,insert_stored_transaction,stored_transaction_from_batch_input};
use super::ledger_edits::{cash_effect,initial_trade_positions,pair,rebuild_trade_positions};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Batch{ rows:Vec<BatchTransactionInput> }

fn same(a:&StoredTransaction,b:&StoredTransaction)->bool{
    a.date==b.date && a.transaction_type==b.transaction_type && a.account_id==b.account_id &&
    a.from_account_id==b.from_account_id && a.to_account_id==b.to_account_id &&
    a.security_id==b.security_id && a.quantity==b.quantity && a.price==b.price && a.fees==b.fees &&
    (matches!(a.transaction_type.as_str(),"buy"|"sell")||a.amount==b.amount)
}

fn existing(c:&Transaction<'_>,t:&StoredTransaction)->Result<usize,String>{
    c.query_row("SELECT COUNT(*) FROM transactions WHERE date=?1 AND type=?2 AND account_id IS ?3 AND from_account_id IS ?4
      AND to_account_id IS ?5 AND security_id IS ?6 AND quantity IS ?7 AND price IS ?8 AND fees=?9
      AND (type IN ('buy','sell') OR amount=?10)",
      params![t.date,t.transaction_type,t.account_id,t.from_account_id,t.to_account_id,t.security_id,t.quantity,
          t.price,t.fees,t.amount],|r|r.get(0)).map_err(super::sql)
}

pub fn import(c:&Transaction<'_>,id:String,raw:&Value)->Result<Receipt,String>{
    let bad=||super::rejected("invalid_transaction_import");
    let Ok(batch)=serde_json::from_value::<Batch>(raw.clone()) else {return Ok(bad());};
    if batch.rows.is_empty() || batch.rows.len()>2500 {return Ok(bad());}
    let mut rows=Vec::new();
    for (i,t) in batch.rows.into_iter().enumerate(){
        if !super::date_valid(c,&t.date) || t.note.as_ref().is_some_and(|s|!super::safe_text(s,500))
            || [t.amount,t.quantity,t.price,t.fees].into_iter().flatten().any(|n|!super::allowed_money(n)){
            return Ok(bad());
        }
        let Ok(tx)=stored_transaction_from_batch_input(t,format!("{id}-{i:03}")) else{return Ok(bad());};
        if !super::allowed_money(tx.amount){return Ok(bad());}
        rows.push(tx);
    }
    // Sort by date (stable, preserves the file's order within a day).
    rows.sort_by(|a,b|a.date.cmp(&b.date));
    let mut apply=Vec::new();
    for (i,t) in rows.iter().enumerate(){
        let multiplicity=rows[..i].iter().filter(|prev|same(t,prev)).count();
        if multiplicity>=existing(c,t)? {apply.push(t);}
    }
    if apply.is_empty(){return Ok(super::rejected("transaction_import_already_present"));}
    let mut pairs=apply.iter().filter_map(|t|pair(t)).collect::<Vec<_>>();
    pairs.sort();pairs.dedup();
    let Some(quotes)=initial_trade_positions(c,&pairs)? else{
        return Ok(super::rejected("position_requires_reconciliation"));
    };
    for t in apply {
        if cash_effect(c,t,1.0).is_err(){return Ok(super::rejected("transaction_not_applicable"));}
        if insert_stored_transaction(c,t).is_err(){return Ok(super::rejected("invalid_transaction_import"));}
    }
    if !rebuild_trade_positions(c,&pairs,&quotes)?{
        return Ok(super::rejected("trade_sequence_not_applicable"));
    }
    Ok(super::applied(id))
}

#[cfg(test)]
mod tests{
    use super::*;
    use rusqlite::Connection;
    use serde_json::json;
    use crate::mobile_inbox::{ingest,register_dataset,Envelope,Ingest,Mutation};
    const DATA:&str="11111111-1111-4111-8111-111111111111";
    fn request(n:u32,rows:Value)->Envelope{
        Envelope{version:1,dataset_id:DATA.into(),device_id:"22222222-2222-4222-8222-222222222222".into(),
            operation_id:format!("33333333-3333-4333-8333-{n:012}"),after:None,
            mutation:Mutation::ImportTransactions(json!({"rows":rows}))}
    }
    #[test]
    fn import_replays_historical_trades_deduplicates_and_is_atomic(){
        let mut db=Connection::open_in_memory().unwrap();
        db.execute_batch(crate::INITIAL_SCHEMA).unwrap();
        register_dataset(&db,DATA).unwrap();
        db.execute_batch("
           INSERT INTO accounts(id,name,type,cash_balance) VALUES('a','PEA banc fictif','pea',996);
           INSERT INTO securities(id,name,ticker,asset_class) VALUES('s','Titre exemple','DEMO.PA','Actions');
           INSERT INTO transactions(id,date,type,account_id,security_id,quantity,price,fees,amount) VALUES
               ('prior','2026-10-10','buy','a','s',2,2,0,4);
           INSERT INTO positions(id,account_id,security_id,quantity,average_price,current_price)
               VALUES('p','a','s',2,2,5);
        ").unwrap();
        let rows=json!([
            {"transaction_type":"buy","date":"2026-10-05","account_id":"a","security_id":"s","quantity":2,"price":4,"fees":0},
            {"transaction_type":"sell","date":"2026-10-15","account_id":"a","security_id":"s","quantity":1,"price":5,"fees":0}
        ]);
        assert!(matches!(ingest(&mut db,&request(1,rows.clone()),crate::mobile_inbox_bridge::apply).unwrap(),
            Ingest::Complete{receipt:Receipt::Applied{..},..}));
        assert!(matches!(ingest(&mut db,&request(2,rows),crate::mobile_inbox_bridge::apply).unwrap(),
            Ingest::Complete{receipt:Receipt::Rejected{code},..} if code=="transaction_import_already_present"));
        let query=|db:&Connection|db.query_row("SELECT a.cash_balance,p.quantity,p.average_price,(SELECT COUNT(*) FROM transactions)
            FROM accounts a JOIN positions p ON p.account_id=a.id WHERE a.id='a'",[],|r|Ok((r.get::<_,f64>(0)?,r.get::<_,f64>(1)?,r.get::<_,f64>(2)?,r.get::<_,i64>(3)?))).unwrap();
        assert_eq!(query(&db),(993.0,3.0,3.0,3));
        let bad=json!([
            {"transaction_type":"deposit","date":"2026-10-01","to_account_id":"a","amount":7},
            {"transaction_type":"sell","date":"2026-10-02","account_id":"a","security_id":"s","quantity":1,"price":5,"fees":0}
        ]);
        assert!(matches!(ingest(&mut db,&request(3,bad),crate::mobile_inbox_bridge::apply).unwrap(),
            Ingest::Complete{receipt:Receipt::Rejected{code},..} if code=="trade_sequence_not_applicable"));
        assert_eq!(query(&db),(993.0,3.0,3.0,3));
    }
}
