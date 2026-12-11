use rusqlite::{params,Connection,OptionalExtension,Transaction,TransactionBehavior};
use serde::Deserialize;
use serde_json::{json,Value};
use super::super::mobile_inbox::Receipt;

const SCHEMA:&str="CREATE TABLE IF NOT EXISTS mobile_market_task (
    kind TEXT PRIMARY KEY CHECK(kind IN ('quotes','history')),
    id TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('waiting','running','done','failed')),
    changed_at INTEGER NOT NULL,
    updated INTEGER,
    warning_count INTEGER
);";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Task {kind:String}

fn now(c:&Connection)->Result<i64,String>{
    c.query_row("SELECT CAST(strftime('%s','now') AS INTEGER)",[],|r|r.get(0)).map_err(super::sql)
}

pub fn request(c:&Transaction<'_>,id:String,raw:&Value)->Result<Receipt,String>{
    let Ok(a)=serde_json::from_value::<Task>(raw.clone()) else{return Ok(super::rejected("invalid_market_request"));};
    if !matches!(a.kind.as_str(),"quotes"|"history"){return Ok(super::rejected("invalid_market_request"));}
    c.execute_batch(SCHEMA).map_err(super::sql)?;
    let timestamp=now(c)?;
    let recent:Option<(String,i64)>=c.query_row("SELECT state,changed_at FROM mobile_market_task WHERE kind=?1",
        [&a.kind],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(super::sql)?;
    if recent.is_some_and(|(state,at)| matches!(state.as_str(),"waiting"|"running") || timestamp.saturating_sub(at)<300){
        return Ok(super::rejected("market_request_pending_or_recent"));
    }
    c.execute("INSERT INTO mobile_market_task(kind,id,state,changed_at) VALUES(?1,?2,'waiting',?3)
      ON CONFLICT(kind) DO UPDATE SET id=excluded.id,state='waiting',changed_at=excluded.changed_at,updated=NULL,warning_count=NULL",
        params![a.kind,id,timestamp]).map_err(super::sql)?;
    Ok(super::applied(id))
}

pub fn projection(c:&Connection)->Result<Value,String>{
    let present:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='mobile_market_task')",[],|r|r.get(0)).map_err(super::sql)?;
    if !present{return Ok(json!({}));}
    let mut statement=c.prepare("SELECT kind,state,changed_at,updated,warning_count FROM mobile_market_task ORDER BY kind").map_err(super::sql)?;
    let mut rows=statement.query([]).map_err(super::sql)?;
    let mut map=serde_json::Map::new();
    while let Some(row)=rows.next().map_err(super::sql)? {
        let kind:String=row.get(0).map_err(super::sql)?;
        let state:String=row.get(1).map_err(super::sql)?;
        let at:i64=row.get(2).map_err(super::sql)?;
        let updated:Option<i64>=row.get(3).map_err(super::sql)?;
        let warnings:Option<i64>=row.get(4).map_err(super::sql)?;
        map.insert(kind,json!({"state":state,"updatedAt":at,"updated":updated,"warnings":warnings}));
    }
    Ok(Value::Object(map))
}

// SQLite only holds the job lease while claiming or closing. Fetching uses
// the existing desktop handlers outside that lease, never inside inbox ingest.
pub fn run_next(c:&mut Connection,dispatch:impl FnOnce(&str)->Result<(usize,usize),String>)->Result<bool,String>{
    let exists:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='mobile_market_task')",[],|r|r.get(0)).map_err(super::sql)?;
    if !exists{return Ok(false);}
    let guard=c.transaction_with_behavior(TransactionBehavior::Immediate).map_err(super::sql)?;
    let at=now(&guard)?;
    // Interrupted work is not replayed automatically: the user can request
    // it again after a harmless expiry. This avoids looping against providers.
    guard.execute("UPDATE mobile_market_task SET state='failed',changed_at=?1 WHERE state='running' AND changed_at<?2",
        params![at,at.saturating_sub(1800)]).map_err(super::sql)?;
    let plan:Option<(String,String)>=guard.query_row(
        "SELECT kind,id FROM mobile_market_task WHERE state='waiting' ORDER BY changed_at,kind LIMIT 1",[],
        |r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(super::sql)?;
    let Some((kind,id))=plan else {guard.commit().map_err(super::sql)?;return Ok(false);};
    guard.execute("UPDATE mobile_market_task SET state='running',changed_at=?1 WHERE kind=?2 AND id=?3",
        params![at,kind,id]).map_err(super::sql)?;
    guard.commit().map_err(super::sql)?;
    let (state,count,warnings)= match dispatch(&kind) {
        Ok((n,w))=>("done",Some(n),Some(w)),Err(_)=>("failed",None,None),
    };
    c.execute("UPDATE mobile_market_task SET state=?1,changed_at=?2,updated=?3,warning_count=?4 WHERE kind=?5 AND id=?6 AND state='running'",
        params![state,now(c)?,count,warnings,kind,id]).map_err(super::sql)?;
    Ok(true)
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn only_explicit_supported_work_is_queued_then_run_once(){
        let mut c=Connection::open_in_memory().unwrap();
        assert!(!run_next(&mut c,|_|panic!("no work")).unwrap());
        let t=c.transaction().unwrap();
        assert_eq!(request(&t,"x".into(),&json!({"kind":"arbitrary","ticker":"something"})).unwrap(),
            Receipt::Rejected{code:"invalid_market_request".into()});
        assert_eq!(request(&t,"q".into(),&json!({"kind":"quotes"})).unwrap(),Receipt::Applied{record:"q".into()});
        assert_eq!(request(&t,"r".into(),&json!({"kind":"quotes"})).unwrap(),
            Receipt::Rejected{code:"market_request_pending_or_recent".into()});
        assert_eq!(projection(&t).unwrap()["quotes"]["state"],"waiting");
        t.commit().unwrap();
        assert!(run_next(&mut c,|kind|{assert_eq!(kind,"quotes");Ok((2,1))}).unwrap());
        assert_eq!(projection(&c).unwrap()["quotes"]["state"],"done");
        assert_eq!(projection(&c).unwrap()["quotes"]["updated"],2);
        assert!(!run_next(&mut c,|_|panic!("replayed")).unwrap());
    }
}

