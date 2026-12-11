// Compiled in tests only while the real file reader and mobile forms are being wired.
use crate::{
    apply_stored_transaction_effect, ensure_unique_account_name, insert_stored_transaction,
    load_budget_from, normalized_account_fields, read_stored_transaction, save_budget_to,
    stored_transaction_from_batch_input, BatchTransactionInput, NewAccountInput,
};
use rusqlite::{params, Transaction};
use serde::Deserialize;
use serde_json::{json, Value};
use super::mobile_inbox::{merge, Collection, Envelope, Mutation, Patch, Receipt};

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
        Mutation::PatchRecord(p) => patch(c,p),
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
