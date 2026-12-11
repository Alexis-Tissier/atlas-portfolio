#[path="ledger_edits.rs"]
mod ledger_edits;
#[path="asset_edits.rs"]
mod asset_edits;
#[path="budget_settings.rs"]
mod budget_settings;
#[path="security_edits.rs"]
mod security_edits;
#[path="transaction_import.rs"]
mod transaction_import;
#[path="budget_import.rs"]
mod budget_import;
#[path="mobile_budget_link.rs"]
pub mod mobile_budget_link;
#[path="mobile_market.rs"]
pub mod mobile_market;
#[path="large_import.rs"]
mod large_import;

// Compiled in tests only while the real file reader and mobile forms are being wired.
use crate::{
    apply_stored_transaction_effect, ensure_unique_account_name, insert_stored_transaction,
    load_budget_from, normalized_account_fields, read_budget_link, read_stored_transaction, save_budget_to,
    stored_transaction_from_batch_input, BatchTransactionInput, NewAccountInput,
};
use rusqlite::{params, Transaction};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use super::mobile_inbox::{merge, Collection, DeleteRecord, Envelope, FieldConflict, Mutation, Patch, Receipt};

fn rejected(code: &str) -> Receipt { Receipt::Rejected { code: code.into() } }
fn applied(record: String) -> Receipt { Receipt::Applied { record } }
fn sql(e: rusqlite::Error) -> String { e.to_string() }

fn date_valid(c: &Transaction<'_>, value: &str) -> bool {
    if value.len() != 10 || !value.bytes().enumerate().all(|(i, b)| {
        if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() }
    }) { return false; }
    c.query_row("SELECT strftime('%Y-%m-%d', julianday(?1))= ?1", [value], |row| row.get::<_, Option<bool>>(0))
      .ok().flatten().unwrap_or(false)
}

fn allowed_money(eur: f64) -> bool { eur.is_finite() && eur.abs() <= 1e9 }
fn safe_text(value: &str, max_chars: usize) -> bool {
    value.chars().count() <= max_chars && !value.chars().any(|c| c.is_control() && c != '\n')
}

pub fn apply(c: &Transaction<'_>, packet: &Envelope) -> Result<Receipt, String> {
    let id = format!("mobile-{}", packet.operation_id);
    match &packet.mutation {
        Mutation::CreateAccount(input) => {
            let Ok(a) = serde_json::from_value::<NewAccountInput>(input.clone()) else { return Ok(rejected("invalid_account")); };
            let Ok((name, kind, currency)) = normalized_account_fields(&a.name,&a.account_type,&a.currency) else {
                return Ok(rejected("invalid_account"));
            };
            if currency != "EUR" || !safe_text(&name,100) || !date_valid(c,&a.opening_date)
                || !allowed_money(a.initial_cash) || a.initial_cash < 0.0 {
                return Ok(rejected("invalid_account"));
            }
            if ensure_unique_account_name(c,&name,None).is_err() { return Ok(rejected("duplicate_account_name")); }
            c.execute("INSERT INTO accounts(id,name,type,currency,cash_balance,include_in_net_worth) VALUES (?1,?2,?3,'EUR',?4,?5)",
                params![id,name,kind,a.initial_cash,a.include_in_net_worth]).map_err(sql)?;
            if a.initial_cash > 0.0 {
                c.execute("INSERT INTO transactions(id,date,type,account_id,fees,amount) VALUES (?1,?2,'opening_cash',?3,0,?4)",
                    params![format!("{id}-opening"),a.opening_date,id,a.initial_cash]).map_err(sql)?;
            }
            Ok(applied(id))
        }
        Mutation::CreateCashTransaction(input) | Mutation::CreateTradeTransaction(input) => {
            let Ok(t) = serde_json::from_value::<BatchTransactionInput>(input.clone()) else {
                return Ok(rejected("invalid_transaction"));
            };
            let trade = matches!(&packet.mutation, Mutation::CreateTradeTransaction(_));
            if trade != matches!(t.transaction_type.as_str(),"buy"|"sell") || !date_valid(c,&t.date)
              || t.note.as_ref().is_some_and(|s| !safe_text(s,500))
              || [t.amount,t.quantity,t.price,t.fees].into_iter().flatten().any(|n| !allowed_money(n)) {
                return Ok(rejected("invalid_transaction"));
            }
            let Ok(t) = stored_transaction_from_batch_input(t,id.clone()) else {
                return Ok(rejected("invalid_transaction"));
            };
            if !allowed_money(t.amount) { return Ok(rejected("invalid_transaction")); }
            if apply_stored_transaction_effect(c,&t,1.0).is_err() {
                return Ok(rejected("transaction_not_applicable"));
            }
            insert_stored_transaction(c,&t)?;
            Ok(applied(id))
        }
        Mutation::CreateAsset(input) => asset_edits::create(c,input),
        Mutation::CreateSecurity(input) => security_edits::create(c,id,input),
        Mutation::ImportTransactions(input) => transaction_import::import(c,id,input),
        Mutation::ImportBudget(input) => budget_import::apply(c,id,input),
        Mutation::ConfigureBudgetLink(input) => mobile_budget_link::configure(c,id,input),
        Mutation::ApplyBudgetLink(input) => mobile_budget_link::apply(c,id,input),
        Mutation::RequestMarketUpdate(input) => mobile_market::request(c,id,input),
        Mutation::StageImportPart(input) => large_import::stage(c,id,&packet.device_id,input),
        Mutation::CommitImport(input) => large_import::finish(c,id,&packet.device_id,input),
        Mutation::CreateBudgetOperation(input) => {
            let Ok(b) = serde_json::from_value::<BudgetOperation>(input.clone()) else {
                return Ok(rejected("invalid_budget_entry"));
            };
            let merchant = b.merchant.trim();
            let account = b.account.trim();
            let category = b.category.trim();
            if merchant.is_empty() || account.is_empty() || !date_valid(c,&b.date)
                || b.amount_cents == 0 || !(-100_000_000_000..=100_000_000_000).contains(&b.amount_cents)
                || !safe_text(merchant,160) || !safe_text(account,100) || category.is_empty() || !safe_text(category,80)
                || b.note.as_ref().is_some_and(|s| !safe_text(s,500))
                || !matches!(b.nature.as_str(),"Fixe"|"Variable"|"Épargne"|"Transfert"|"Revenu"|"Remboursement"|"Hors budget"|"À vérifier") {
                return Ok(rejected("invalid_budget_entry"));
            }
            let mut budget = load_budget_from(c)?.unwrap_or_else(|| json!({
                "version":1,"operations":[],"rules":[],"merchants":[],"categories":[],"imports":[]
            }));
            let categories = budget.get_mut("categories").and_then(Value::as_array_mut)
              .ok_or("invalid_budget_categories")?;
            if !categories.iter().any(|x| x.as_str() == Some(category)) { categories.push(json!(category)); }
            let entries = budget.get_mut("operations").and_then(Value::as_array_mut)
              .ok_or("invalid_budget_entries")?;
            entries.push(json!({
                "id":id,"account":account,"date":b.date,"merchant":merchant,"detail":"","reference":"",
                "bankCategory":"","bankSubcategory":"","bankType":"Manuel","amountCents":b.amount_cents,
                "initialCategory":category,"initialNature":b.nature,"categoryOverride":category,"natureOverride":b.nature,
                "note":b.note.unwrap_or_default()
            }));
            save_budget_to(c,budget)?;
            Ok(applied(id))
        }
        Mutation::PatchRecord(p) if matches!(p.collection, Collection::Budget) && p.id=="budget-settings-v1" => budget_settings::patch(c, p),
        Mutation::PatchRecord(p) if matches!(p.collection, Collection::Budget) => patch_budget(c, p),
        Mutation::PatchRecord(p) if matches!(p.collection, Collection::Accounts) => ledger_edits::patch_account(c,p),
        Mutation::PatchRecord(p) if matches!(p.collection,Collection::Assets) => asset_edits::patch(c,p),
        Mutation::PatchRecord(p) => patch(c,p),
        Mutation::ReplaceRecord(p) => ledger_edits::replace_transaction(c,p),
        Mutation::DeleteRecord(d) if matches!(d.collection, Collection::Budget) => delete_budget(c, d),
        Mutation::DeleteRecord(d) if matches!(d.collection, Collection::Transactions) => ledger_edits::delete_transaction(c,d),
        Mutation::DeleteRecord(d) if matches!(d.collection,Collection::Assets) => asset_edits::delete(c,d),
        Mutation::DeleteRecord(_) => Ok(rejected("unsupported_delete")),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all="camelCase")]
struct BudgetOperation {
    account: String,
    date: String,
    merchant: String,
    amount_cents: i64,
    category: String,
    nature: String,
    note: Option<String>,
}

const BUDGET_EDIT_KEYS: &[&str] = &["note", "categoryOverride", "natureOverride"];
const BUDGET_NATURES: &[&str] = &["Fixe", "Variable", "Épargne", "Transfert", "Revenu",
    "Remboursement", "Hors budget", "À vérifier"];

fn budget_fields(row: &Value) -> Map<String, Value> {
    BUDGET_EDIT_KEYS.iter().map(|&key| {
        (key.to_string(), Value::String(row.get(key).and_then(Value::as_str).unwrap_or_default().into()))
    }).collect()
}

fn budget_delete_expected(row: &Value) -> Option<Map<String, Value>> {
    let mut fields = budget_fields(row);
    for key in ["date", "merchant", "account"] {
        fields.insert(key.into(), Value::String(row.get(key)?.as_str()?.into()));
    }
    fields.insert("amountCents".into(), Value::from(row.get("amountCents")?.as_i64()?));
    Some(fields)
}

fn budget_row_index(b: &Value, id: &str) -> Result<Option<usize>, String> {
    let mut hits = b.get("operations").and_then(Value::as_array).ok_or("invalid_budget_entries")?
        .iter().enumerate().filter(|(_, row)| row.get("id").and_then(Value::as_str) == Some(id));
    let found = hits.next().map(|(index, _)| index);
    if hits.next().is_some() { return Err("duplicate_budget_id".into()); }
    Ok(found)
}

fn patch_budget(c: &Transaction<'_>, p: &Patch) -> Result<Receipt, String> {
    let Some(mut budget) = load_budget_from(c)? else {return Ok(rejected("record_missing"));};
    let Some(i) = budget_row_index(&budget, &p.id)? else {return Ok(rejected("record_missing"));};
    let current = budget_fields(&budget["operations"][i]);
    for (field, value) in &p.changes {
        let Some(value) = value.as_str() else { return Ok(rejected("invalid_budget_field")); };
        let valid = match field.as_str() {
            "note" => safe_text(value, 500),
            "categoryOverride" => value.is_empty() || (
                safe_text(value, 80) && budget["categories"].as_array().is_some_and(|cats| cats.iter().any(|cat| cat.as_str() == Some(value)))),
            "natureOverride" => value.is_empty() || BUDGET_NATURES.contains(&value),
            _ => false,
        };
        if !valid { return Ok(rejected("invalid_budget_field")); }
    }
    let next = match merge(&current, &p.expected, &p.changes, BUDGET_EDIT_KEYS) {
        Ok(Ok(next)) => next,
        Ok(Err(fields)) => return Ok(Receipt::Conflict {fields}),
        Err(_) => return Ok(rejected("invalid_patch")),
    };
    let row = budget["operations"][i].as_object_mut().ok_or("invalid_budget_entry")?;
    for (key, value) in next { row.insert(key, value); }
    save_budget_to(c, budget)?;
    Ok(applied(p.id.clone()))
}

fn delete_budget(c: &Transaction<'_>, d: &DeleteRecord) -> Result<Receipt, String> {
    if !d.id.strip_prefix("mobile-").is_some_and(super::mobile_inbox::valid_id) {
        return Ok(rejected("bank_entry_protected"));
    }
    // A linked PC account may already contain the operation. Do not silently undo
    // the budget line without addressing its ledger entry.
    if read_budget_link(c)?.is_some_and(|l| l.applied.contains(&d.id)) {
        return Ok(rejected("linked_entry_protected"));
    }
    let Some(mut budget) = load_budget_from(c)? else {return Ok(rejected("record_missing"));};
    let Some(i) = budget_row_index(&budget, &d.id)? else {return Ok(rejected("record_missing"));};
    let Some(current) = budget_delete_expected(&budget["operations"][i]) else {return Ok(rejected("invalid_budget_entry"));};
    if current.len() != d.expected.len() || !current.keys().all(|key| d.expected.contains_key(key)) {
        return Ok(rejected("invalid_delete_precondition"));
    }
    let fields = current.iter().filter(|(k, v)| d.expected.get(*k) != Some(*v)).map(|(k, v)| FieldConflict {
        field:k.clone(), current:v.clone(), proposed:Value::Null,
    }).collect::<Vec<_>>();
    if !fields.is_empty() { return Ok(Receipt::Conflict {fields}); }
    budget["operations"].as_array_mut().ok_or("invalid_budget_entries")?.remove(i);
    save_budget_to(c, budget)?;
    Ok(applied(d.id.clone()))
}

fn patch(c: &Transaction<'_>, p: &Patch) -> Result<Receipt, String> {
    if !matches!(p.collection,Collection::Transactions) || p.id.trim().is_empty() {
        return Ok(rejected("unsupported_patch"));
    }
    let Ok(mut t) = read_stored_transaction(c,&p.id) else {
        return Ok(rejected("record_missing"));
    };
    let allowed: &[&str] = if matches!(t.transaction_type.as_str(),"deposit"|"withdrawal"|"transfer"|"dividend"|"fee"){
        &["note","amountCents"]
    } else { &["note"] };
    let current = json!({"note":t.note,"amountCents":(t.amount * 100.0).round() as i64});
    let next = match merge(current.as_object().unwrap(),&p.expected,&p.changes,allowed) {
        Ok(Ok(next)) => next,
        Ok(Err(fields)) => return Ok(Receipt::Conflict {fields}),
        Err(_) => return Ok(rejected("invalid_patch")),
    };
    let note = match next.get("note") {
        Some(Value::String(s)) if safe_text(s,500) => Some(s.clone()),
        Some(Value::Null) => None,
        _ => return Ok(rejected("invalid_note")),
    };
    if p.changes.contains_key("amountCents") {
        let Some(amount) = next.get("amountCents").and_then(Value::as_i64)
            .filter(|n|(1..=100_000_000_000).contains(n)) else { return Ok(rejected("invalid_amount")); };
        // Apply the same effects used by manual edits, under the receipt transaction.
        if apply_stored_transaction_effect(c,&t,-1.0).is_err() { return Ok(rejected("transaction_not_applicable")); }
        t.amount = amount as f64 / 100.0;
        if apply_stored_transaction_effect(c,&t,1.0).is_err() { return Ok(rejected("transaction_not_applicable")); }
    }
    c.execute("UPDATE transactions SET note=?1, amount=?2, updated_at=CURRENT_TIMESTAMP WHERE id=?3",
        params![note,t.amount,p.id]).map_err(sql)?;
    Ok(applied(p.id.clone()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::INITIAL_SCHEMA;
    use crate::mobile_inbox::{register_dataset,ingest,Ingest};
    use rusqlite::Connection;
    const DATA: &str = "11111111-1111-4111-8111-111111111111";
    fn request(id: u32, mutation: Mutation) -> Envelope {
        Envelope {version:1,dataset_id: DATA.into(),device_id:"22222222-2222-4222-8222-222222222222".into(),
            operation_id:format!("33333333-3333-4333-8333-{id:012}"),after:None,mutation}
    }
    fn fixture() -> Connection {
        let c=Connection::open_in_memory().unwrap();
        c.execute_batch(INITIAL_SCHEMA).unwrap();
        register_dataset(&c,DATA).unwrap();
        c
    }
    fn target(c: &Connection, id: &str) -> Value {
        let b=load_budget_from(c).unwrap().unwrap();
        b["operations"].as_array().unwrap().iter().find(|row|row["id"]==id).unwrap().clone()
    }
    fn budget_patch(id:&str, expected:Value, changes:Value) -> Mutation {
        Mutation::PatchRecord(Patch {collection:Collection::Budget,id:id.into(),
            expected:expected.as_object().unwrap().clone(),changes:changes.as_object().unwrap().clone()})
    }
    fn budget_delete(id:&str,row:&Value) -> Mutation {
        Mutation::DeleteRecord(DeleteRecord {collection:Collection::Budget,id:id.into(),
            expected:budget_delete_expected(row).unwrap()})
    }
    #[test]
    fn mobile_budget_edits_preserve_unrelated_changes_and_protect_deletion() {
        let mut c=fixture();
        save_budget_to(&c,json!({"version":1,"operations":[{"id":"bank-import","note":"initial","categoryOverride":"",
            "natureOverride":"","date":"2026-12-11","merchant":"Banque","account":"Compte courant","amountCents":-175}],
            "rules":[],"merchants":[],"categories":["Courses"],"imports":[]})).unwrap();
        let create=request(10,Mutation::CreateBudgetOperation(json!({"account":"Compte courant","date":"2026-12-11",
            "merchant":"Courses test","amountCents":-175,"category":"Courses","nature":"Variable"})));
        let record=format!("mobile-{}",create.operation_id);
        assert!(matches!(ingest(&mut c,&create,apply).unwrap(),Ingest::Complete{receipt:Receipt::Applied{..},..}));
        let stale=target(&c,&record);
        let note=request(11,budget_patch(&record,json!({"note":""}),json!({"note":"saisie sur iPhone"})));
        let nature=request(12,budget_patch(&record,json!({"natureOverride":"Variable"}),json!({"natureOverride":"Fixe"})));
        for e in [&note,&nature] {
            assert!(matches!(ingest(&mut c,e,apply).unwrap(),Ingest::Complete{receipt:Receipt::Applied{..},..}));
        }
        let current=target(&c,&record);
        assert_eq!(current["note"],"saisie sur iPhone");
        assert_eq!(current["natureOverride"],"Fixe");
        assert_eq!(current["amountCents"],-175);
        let conflicting=request(13,budget_patch(&record,json!({"note":""}),json!({"note":"écrasement à refuser"})));
        let delete_stale=request(14,budget_delete(&record,&stale));
        for e in [&conflicting,&delete_stale] {
            assert!(matches!(ingest(&mut c,e,apply).unwrap(),Ingest::Complete{receipt:Receipt::Conflict{..},..}));
        }
        assert_eq!(target(&c,&record),current);
        let bank=request(15,budget_delete("bank-import",&target(&c,"bank-import")));
        assert!(matches!(ingest(&mut c,&bank,apply).unwrap(),Ingest::Complete{receipt:Receipt::Rejected{code},..} if code=="bank_entry_protected"));
        crate::budget_link_table(&c).unwrap();
        c.execute("INSERT INTO budget_balance_link(id,payload) VALUES(1,?1)", [json!({"source":"test",
            "current_id":"x","savings_id":"y","cutoff":"2026-12-01","current_cents":0,
            "savings_cents":0,"ledger_stamp":"x","applied":[record.clone()]}).to_string()]).unwrap();
        let linked=request(16,budget_delete(&record,&current));
        assert!(matches!(ingest(&mut c,&linked,apply).unwrap(),Ingest::Complete{receipt:Receipt::Rejected{code},..} if code=="linked_entry_protected"));
        c.execute("DELETE FROM budget_balance_link",[]).unwrap();
        let confirmed=request(17,budget_delete(&record,&current));
        assert!(matches!(ingest(&mut c,&confirmed,apply).unwrap(),Ingest::Complete{receipt:Receipt::Applied{..},..}));
        let budget=load_budget_from(&c).unwrap().unwrap();
        assert_eq!(budget["operations"].as_array().unwrap().len(),1);
        assert_eq!(budget["operations"][0]["id"],"bank-import");
    }

    #[test]
    fn mobile_inbox_budget_and_accounts_are_independent() {
        let mut c = fixture();
        let a=request(1,Mutation::CreateAccount(json!({"name":"Épargne test","account_type":"savings_account",
            "currency":"EUR","initial_cash":12.5,"opening_date":"2026-12-11","include_in_net_worth":true})));
        let record=match ingest(&mut c,&a,apply).unwrap() {
            Ingest::Complete{receipt:Receipt::Applied{record},..}=>record, other=>panic!("{other:?}"),
        };
        let b=request(2,Mutation::CreateBudgetOperation(json!({"account":"Épargne test","date":"2026-12-11",
            "merchant":"Courses test","amountCents":-175,"category":"Courses","nature":"Variable"})));
        assert!(matches!(ingest(&mut c,&b,apply).unwrap(),Ingest::Complete{receipt:Receipt::Applied{..},..}));
        let cash:f64=c.query_row("SELECT cash_balance FROM accounts WHERE id=?1",[&record],|r|r.get(0)).unwrap();
        assert_eq!(cash,12.5);
        assert_eq!(load_budget_from(&c).unwrap().unwrap()["operations"][0]["amountCents"],-175);
        let invalid=request(3,Mutation::CreateBudgetOperation(json!({"account":"compte","date":"2026-02-31",
            "merchant":"test","amountCents":-175,"category":"Courses","nature":"Variable"})));
        assert!(matches!(ingest(&mut c,&invalid,apply).unwrap(),Ingest::Complete{receipt:Receipt::Rejected{..},..}));
    }
}
