use base64::{engine::general_purpose::STANDARD,Engine};
use rusqlite::{params,OptionalExtension,Transaction};
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest,Sha256};
use super::super::mobile_inbox::{valid_id,Receipt};
use super::{budget_import,transaction_import};

const CHUNK:usize=32_768;
const LIMIT:usize=64;
const SCHEMA:&str="
  CREATE TABLE IF NOT EXISTS mobile_import_batches (
    device TEXT NOT NULL, batch TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('budget','transactions')),
    digest TEXT NOT NULL, total INTEGER NOT NULL, created INTEGER NOT NULL,
    finished INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(device,batch)
  );
  CREATE TABLE IF NOT EXISTS mobile_import_parts (
    device TEXT NOT NULL, batch TEXT NOT NULL, part INTEGER NOT NULL, body BLOB NOT NULL,
    PRIMARY KEY (device,batch,part)
  );
";
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all="camelCase")]
struct Part {
    batch:String,kind:String,digest:String,total:usize,index:usize,base64:String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all="camelCase")]
struct Finish {
    batch:String,kind:String,digest:String,total:usize,
}
fn valid(b:&str,k:&str,d:&str,t:usize)->bool{
    valid_id(b)&&matches!(k,"budget"|"transactions")&&(1..=LIMIT).contains(&t)&&
        d.len()==64&&d.bytes().all(|v|v.is_ascii_digit()||matches!(v,b'a'..=b'f'))
}
fn record(c:&Transaction<'_>,device:&str,batch:&str)->Result<Option<(String,String,usize,bool)>,String>{
    c.query_row("SELECT kind,digest,total,finished FROM mobile_import_batches WHERE device=?1 AND batch=?2",
        params![device,batch],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional().map_err(super::sql)
}
pub fn stage(c:&Transaction<'_>,id:String,device:&str,raw:&Value)->Result<Receipt,String>{
    let bad=||super::rejected("invalid_import_part");
    let Ok(a)=serde_json::from_value::<Part>(raw.clone()) else{return Ok(bad());};
    if !valid(&a.batch,&a.kind,&a.digest,a.total)||a.index>=a.total||a.base64.len()>44_000 {
        return Ok(bad());
    }
    let Ok(bytes)=STANDARD.decode(a.base64) else{return Ok(bad());};
    if bytes.is_empty()||bytes.len()>CHUNK||a.index+1<a.total&&bytes.len()!=CHUNK{return Ok(bad());}
    c.execute_batch(SCHEMA).map_err(super::sql)?;
    c.execute("DELETE FROM mobile_import_parts WHERE EXISTS (
        SELECT 1 FROM mobile_import_batches m WHERE m.batch=mobile_import_parts.batch AND m.device=mobile_import_parts.device
        AND m.created<CAST(strftime('%s','now') AS INTEGER)-604800)",[]).map_err(super::sql)?;
    c.execute("DELETE FROM mobile_import_batches WHERE created<CAST(strftime('%s','now') AS INTEGER)-604800",[]).map_err(super::sql)?;
    if let Some((kind,hash,total,finished))=record(c,device,&a.batch)?{
        if finished{return Ok(super::rejected("import_already_finalized"));}
        if kind!=a.kind||hash!=a.digest||total!=a.total{return Ok(bad());}
    }else{
        let pending:usize=c.query_row("SELECT COUNT(*) FROM mobile_import_batches WHERE finished=0",[],|r|r.get(0)).map_err(super::sql)?;
        if pending>=8{return Ok(super::rejected("too_many_imports_pending"));}
        c.execute("INSERT INTO mobile_import_batches(device,batch,kind,digest,total,created) VALUES(?1,?2,?3,?4,?5,CAST(strftime('%s','now') AS INTEGER))",
            params![device,a.batch,a.kind,a.digest,a.total]).map_err(super::sql)?;
    }
    let existing:Option<Vec<u8>>=c.query_row("SELECT body FROM mobile_import_parts WHERE device=?1 AND batch=?2 AND part=?3",
        params![device,a.batch,a.index],|r|r.get(0)).optional().map_err(super::sql)?;
    if let Some(old)=existing {
        if old!=bytes{return Ok(bad());}
    }else{
        c.execute("INSERT INTO mobile_import_parts(device,batch,part,body) VALUES(?1,?2,?3,?4)",
            params![device,a.batch,a.index,bytes]).map_err(super::sql)?;
    }
    Ok(super::applied(id))
}
pub fn finish(c:&Transaction<'_>,id:String,device:&str,raw:&Value)->Result<Receipt,String>{
    let bad=||super::rejected("invalid_import_part");
    let Ok(a)=serde_json::from_value::<Finish>(raw.clone()) else{return Ok(bad());};
    if !valid(&a.batch,&a.kind,&a.digest,a.total){return Ok(bad());}
    c.execute_batch(SCHEMA).map_err(super::sql)?;
    let Some((kind,digest,total,finished))=record(c,device,&a.batch)? else{
        // Upload order is not reliable. With no durable receipt the inbox
        // will retry this final request when the encrypted parts arrive.
        return Err("import_waiting_for_parts".into());
    };
    if finished{return Ok(super::rejected("import_already_finalized"));}
    if a.kind!=kind||a.digest!=digest||a.total!=total{return Ok(bad());}
    let mut stmt=c.prepare("SELECT part,body FROM mobile_import_parts WHERE device=?1 AND batch=?2 ORDER BY part").map_err(super::sql)?;
    let mut rows=stmt.query(params![device,a.batch]).map_err(super::sql)?;
    let mut combined=Vec::new();
    let mut count=0;
    while let Some(row)=rows.next().map_err(super::sql)? {
        let index:usize=row.get(0).map_err(super::sql)?;
        if index!=count{return Err("import_waiting_for_parts".into());}
        let bytes:Vec<u8>=row.get(1).map_err(super::sql)?;
        if bytes.is_empty()||bytes.len()>CHUNK||index+1<total&&bytes.len()!=CHUNK{return Ok(bad());}
        combined.extend(bytes);
        count+=1;
    }
    if count!=total{return Err("import_waiting_for_parts".into());}
    if format!("{:x}",Sha256::digest(&combined))!=digest{return Ok(bad());}
    let Ok(payload)=serde_json::from_slice::<Value>(&combined) else{return Ok(bad());};
    let outcome=match kind.as_str(){
        "budget"=>budget_import::apply(c,id.clone(),&payload),
        "transactions"=>transaction_import::import(c,id.clone(),&payload),
        _=>return Ok(bad()),
    }?;
    let unchanged=matches!(&outcome,Receipt::Rejected{code} if code=="budget_import_already_present" || code=="transaction_import_already_present");
    if matches!(outcome,Receipt::Applied{..}) || unchanged {
        c.execute("UPDATE mobile_import_batches SET finished=1 WHERE device=?1 AND batch=?2",
            params![device,a.batch]).map_err(super::sql)?;
        c.execute("DELETE FROM mobile_import_parts WHERE device=?1 AND batch=?2",
            params![device,a.batch]).map_err(super::sql)?;
    }
    if unchanged {Ok(super::applied(id))} else {Ok(outcome)}
}

#[cfg(test)]
mod tests{
    use super::*;
    use rusqlite::Connection;
    use serde_json::json;
    use crate::{INITIAL_SCHEMA,mobile_inbox::{ingest,register_dataset,Envelope,Ingest,Mutation}};
    const DATA:&str="11111111-1111-4111-8111-111111111111";
    const DEVICE:&str="22222222-2222-4222-8222-222222222222";
    fn request(n:u32,mutation:Mutation)->Envelope {
        Envelope{version:1,dataset_id:DATA.into(),device_id:DEVICE.into(),
            operation_id:format!("33333333-3333-4333-8333-{n:012}"),after:None,mutation}
    }
    #[test]
    fn reordered_chunks_never_change_budget_before_commit(){
        let mut c=Connection::open_in_memory().unwrap();
        c.execute_batch(INITIAL_SCHEMA).unwrap();
        register_dataset(&c,DATA).unwrap();
        let data=serde_json::to_vec(&json!({"name":"fictif.csv","account":"Test",
            "rows":(0..180).map(|i|json!({"date":"2026-10-10","merchant":format!("Exemple {i}"),"amountCents":-800,
              "detail":"étape".repeat(34),"reference":format!("x-{i}")})).collect::<Vec<_>>()})).unwrap();
        let hash=format!("{:x}",Sha256::digest(&data));
        let parts=data.chunks(CHUNK).collect::<Vec<_>>();
        let total=parts.len();
        assert!(total>=2);
        let batch="44444444-4444-4444-8444-444444444444";
        let commit=request(1,Mutation::CommitImport(json!({"batch":batch,"kind":"budget","digest":hash,"total":total})));
        assert!(ingest(&mut c,&commit,crate::mobile_inbox_bridge::apply).is_err());
        for index in (0..total).rev() {
            let raw=json!({"batch":batch,"kind":"budget","digest":hash,"total":total,"index":index,"base64":STANDARD.encode(parts[index])});
            assert!(matches!(ingest(&mut c,&request(2+index as u32,Mutation::StageImportPart(raw)),crate::mobile_inbox_bridge::apply).unwrap(),
                Ingest::Complete{receipt:Receipt::Applied{..},..}));
        }
        let untouched:bool=c.query_row("SELECT NOT EXISTS(SELECT 1 FROM sqlite_master WHERE name='budget_state')",[],|r|r.get(0)).unwrap();
        assert!(untouched);
        assert!(matches!(ingest(&mut c,&commit,crate::mobile_inbox_bridge::apply).unwrap(),Ingest::Complete{receipt:Receipt::Applied{..},..}));
        let v=crate::load_budget_from(&c).unwrap().unwrap();
        assert_eq!(v["operations"].as_array().unwrap().len(),180);
        assert!(matches!(ingest(&mut c,&commit,crate::mobile_inbox_bridge::apply).unwrap(),Ingest::Complete{duplicate:true,..}));
        assert_eq!(c.query_row("SELECT COUNT(*) FROM mobile_import_parts",[],|r|r.get::<_,usize>(0)).unwrap(),0);
    }
}

