#[path="desktop_guards.rs"]
pub mod desktop_guards;
// Draft protocol engine. Nothing invokes this module in Atlas 0.1.20.
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

const SCHEMA: &str = "
  CREATE TABLE IF NOT EXISTS mobile_inbox (
    revision INTEGER PRIMARY KEY AUTOINCREMENT,
    operation_id TEXT NOT NULL UNIQUE,
    device_id TEXT NOT NULL,
    request TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('applied','conflict','rejected')),
    receipt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mobile_sync_identity (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    dataset_id TEXT NOT NULL UNIQUE
  );
";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Envelope {
    pub version: u8,
    pub dataset_id: String,
    pub device_id: String,
    pub operation_id: String,
    pub after: Option<String>,
    pub mutation: Mutation,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields, tag = "type", content = "payload", rename_all = "snake_case")]
pub enum Mutation {
    CreateAccount(Value),
    CreateCashTransaction(Value),
    CreateTradeTransaction(Value),
    CreateBudgetOperation(Value),
    CreateAsset(Value),
    CreateSecurity(Value),
    ImportTransactions(Value),
    ImportBudget(Value),
    ConfigureBudgetLink(Value),
    ApplyBudgetLink(Value),
    RequestMarketUpdate(Value),
    StageImportPart(Value),
    CommitImport(Value),
    PatchRecord(Patch),
    DeleteRecord(DeleteRecord),
    ReplaceRecord(ReplaceRecord),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Patch {
    pub collection: Collection,
    pub id: String,
    pub expected: Map<String, Value>,
    pub changes: Map<String, Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct DeleteRecord {
    pub collection: Collection,
    pub id: String,
    pub expected: Map<String, Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ReplaceRecord {
    pub collection: Collection,
    pub id: String,
    pub expected: Map<String, Value>,
    pub values: Map<String, Value>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Collection {
    Accounts,
    Transactions,
    Budget,
    Assets,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum Receipt {
    Applied { record: String },
    Conflict { fields: Vec<FieldConflict> },
    Rejected { code: String },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldConflict {
    pub field: String,
    pub current: Value,
    pub proposed: Value,
}

#[derive(Debug, PartialEq)]
pub enum Ingest {
    Complete { revision: i64, receipt: Receipt, duplicate: bool },
    Deferred,
}

pub(crate) fn valid_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().enumerate().all(|(i, b)| {
        if matches!(i, 8 | 13 | 18 | 23) { b == b'-' }
        else { b.is_ascii_digit() || (b'a'..=b'f').contains(&b) }
    })
}

pub fn register_dataset(db: &Connection, dataset: &str) -> Result<(), String> {
    if !valid_id(dataset) { return Err("invalid_dataset".into()); }
    db.execute_batch(SCHEMA).map_err(sql)?;
    db.execute("INSERT OR IGNORE INTO mobile_sync_identity VALUES (1,?1)", [dataset]).map_err(sql)?;
    let actual: String = db.query_row("SELECT dataset_id FROM mobile_sync_identity WHERE singleton=1", [], |row| row.get(0)).map_err(sql)?;
    if dataset != actual { return Err("wrong_dataset".into()); }
    Ok(())
}

pub fn ingest(
    db: &mut Connection,
    envelope: &Envelope,
    apply: impl FnOnce(&Transaction<'_>, &Envelope) -> Result<Receipt, String>,
) -> Result<Ingest, String> {
    if envelope.version != 1
        || !valid_id(&envelope.dataset_id)
        || !valid_id(&envelope.device_id)
        || !valid_id(&envelope.operation_id)
        || envelope.after.as_ref().is_some_and(|p| !valid_id(p) || p == &envelope.operation_id)
    { return Err("invalid_envelope".into()); }
    let raw = serde_json::to_string(envelope).map_err(|_| "invalid_json")?;
    if raw.len() > 64 * 1024 { return Err("oversized_operation".into()); }
    // Never register a dataset ID from a file or accept one if local setup has not registered it.
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(sql)?;
    let local: Option<String> = tx.query_row("SELECT dataset_id FROM mobile_sync_identity WHERE singleton=1", [], |row| row.get(0)).optional().map_err(sql)?;
    if local.as_deref() != Some(envelope.dataset_id.as_str()) { return Err("wrong_dataset".into()); }
    let previous: Option<(i64, String, String)> = tx.query_row(
        "SELECT revision,request,receipt FROM mobile_inbox WHERE operation_id=?1",
        [&envelope.operation_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))
    ).optional().map_err(sql)?;
    if let Some((revision, request, receipt)) = previous {
        if request != raw { return Err("operation_id_collision".into()); }
        let receipt = serde_json::from_str(&receipt).map_err(|_| "bad_receipt")?;
        return Ok(Ingest::Complete { revision, receipt, duplicate: true });
    }
    if let Some(after) = &envelope.after {
        let prerequisite: Option<(String, String)> = tx.query_row(
            "SELECT device_id,state FROM mobile_inbox WHERE operation_id=?1", [after],
            |r| Ok((r.get(0)?, r.get(1)?))
        ).optional().map_err(sql)?;
        match prerequisite {
            None => return Ok(Ingest::Deferred),
            Some((device, _)) if device != envelope.device_id => return Err("invalid_dependency".into()),
            Some((_, state)) if state != "applied" => return Ok(Ingest::Deferred),
            _ => {}
        }
    }
    tx.execute_batch("SAVEPOINT mobile_apply").map_err(sql)?;
    let receipt = apply(&tx, envelope)?;
    let state = match &receipt {
        Receipt::Applied { .. } => "applied",
        Receipt::Conflict { .. } => "conflict",
        Receipt::Rejected { .. } => "rejected",
    };
    if state != "applied" {
        tx.execute_batch("ROLLBACK TO mobile_apply").map_err(sql)?;
    }
    tx.execute_batch("RELEASE mobile_apply").map_err(sql)?;
    let response = serde_json::to_string(&receipt).map_err(|_| "bad_receipt")?;
    tx.execute(
        "INSERT INTO mobile_inbox(operation_id,device_id,request,state,receipt) VALUES (?1,?2,?3,?4,?5)",
        params![envelope.operation_id, envelope.device_id, raw, state, response]
    ).map_err(sql)?;
    let revision = tx.last_insert_rowid();
    tx.commit().map_err(sql)?;
    Ok(Ingest::Complete { revision, receipt, duplicate: false })
}

fn sql(e: rusqlite::Error) -> String { e.to_string() }

pub fn merge(
    current: &Map<String, Value>,
    expected: &Map<String, Value>,
    changes: &Map<String, Value>,
    allowed: &[&str],
) -> Result<Result<Map<String, Value>, Vec<FieldConflict>>, String> {
    if changes.is_empty() || changes.len() != expected.len()
        || changes.keys().any(|key| !expected.contains_key(key) || !allowed.contains(&key.as_str()))
    { return Err("invalid_patch_fields".into()); }
    let mut result = current.clone();
    let mut conflicts = Vec::new();
    for (field, proposed) in changes {
        let previous = &expected[field];
        let now = current.get(field).unwrap_or(&Value::Null);
        if now == previous || now == proposed { result.insert(field.clone(), proposed.clone()); }
        else { conflicts.push(FieldConflict {
            field: field.clone(), current: now.clone(), proposed: proposed.clone(),
        }); }
    }
    if conflicts.is_empty() { Ok(Ok(result)) } else { Ok(Err(conflicts)) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const DATA: &str = "11111111-1111-4111-8111-111111111111";
    const DEVICE: &str = "22222222-2222-4222-8222-222222222222";
    fn env(n: u64) -> Envelope {
        Envelope { version: 1, dataset_id: DATA.into(), device_id: DEVICE.into(),
            operation_id: format!("33333333-3333-4333-8333-{n:012}"), after: None,
            mutation: Mutation::CreateBudgetOperation(json!({"amountCents": -480})) }
    }
    fn db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        register_dataset(&c, DATA).unwrap();
        c.execute_batch("CREATE TABLE business (value INTEGER NOT NULL)").unwrap();
        c
    }
    fn count(c: &Connection) -> i64 {
        c.query_row("SELECT COUNT(*) FROM business", [], |r| r.get(0)).unwrap()
    }
    fn write(t: &Transaction<'_>, e: &Envelope) -> Result<Receipt, String> {
        t.execute("INSERT INTO business VALUES (1)", []).map_err(sql)?;
        Ok(Receipt::Applied {record: e.operation_id.clone()})
    }

    #[test]
    fn exact_retries_do_not_apply_twice_and_receipt_is_the_same() {
        let mut c = db();
        let e = env(1);
        let Ingest::Complete{revision, receipt, duplicate:false} = ingest(&mut c, &e, write).unwrap()
        else {panic!("expected complete");};
        assert_eq!(ingest(&mut c, &e, |_,_| panic!("must not reapply")).unwrap(),
            Ingest::Complete {revision,receipt,duplicate:true});
        assert_eq!(count(&c),1);
    }
    #[test]
    fn atomic_receipt_and_ledger_on_conflict_or_sql_error() {
        let mut c = db();
        let e = env(1);
        assert!(ingest(&mut c,&e,|t,_| {
            t.execute("INSERT INTO business VALUES (2)", []).map_err(sql)?;
            Err("retry".into())
        }).is_err());
        assert_eq!(count(&c),0);
        ingest(&mut c,&e,|t,_| {
            t.execute("INSERT INTO business VALUES (2)", []).map_err(sql)?;
            Ok(Receipt::Conflict {fields:vec![]})
        }).unwrap();
        assert_eq!(count(&c),0);
        assert!(matches!(ingest(&mut c,&e,write).unwrap(),
            Ingest::Complete{receipt:Receipt::Conflict{..},duplicate:true,..}));
    }
    #[test]
    fn out_of_order_wrong_dataset_and_id_collision() {
        let mut c = db();
        let e1 = env(1);
        let mut e2 = env(2);
        e2.after = Some(e1.operation_id.clone());
        assert_eq!(ingest(&mut c,&e2,write).unwrap(),Ingest::Deferred);
        ingest(&mut c,&e1,write).unwrap();
        ingest(&mut c,&e2,write).unwrap();
        assert_eq!(count(&c),2);
        let mut alter = e2.clone();
        alter.after = None;
        assert_eq!(ingest(&mut c,&alter,write).unwrap_err(),"operation_id_collision");
        alter.dataset_id = DEVICE.into();
        assert_eq!(ingest(&mut c,&alter,write).unwrap_err(),"wrong_dataset");
        assert_eq!(count(&c),2);
    }
    #[test]
    fn distant_fields_merge_but_concurrent_amount_conflicts() {
        let current = json!({"note":"PC note","amount":42});
        let expected = json!({"amount":42});
        let proposal = json!({"amount":43});
        let allowed = ["amount","note"];
        let result=merge(current.as_object().unwrap(),expected.as_object().unwrap(),proposal.as_object().unwrap(),&allowed)
            .unwrap().unwrap();
        assert_eq!(result["note"],"PC note");
        assert_eq!(result["amount"],43);
        let current2=json!({"note":"PC note","amount":44});
        let result=merge(current2.as_object().unwrap(),expected.as_object().unwrap(),proposal.as_object().unwrap(),&allowed)
            .unwrap().unwrap_err();
        assert_eq!(result[0].current,44);
        assert_eq!(result[0].proposed,43);
    }
}
