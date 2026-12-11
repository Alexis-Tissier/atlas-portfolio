// Draft guardrails, not yet called from the PC UI.
use std::collections::{BTreeMap, BTreeSet};
use serde_json::{Map, Value};

pub const MOBILE_SYNC_PERIOD_SECS: u64 = 60;

/// One start-up check, then at most one check per period. Missed ticks
/// (sleep, an unavailable provider) are not replayed back-to-back.
pub struct ReadSchedule {
    next_at: u64,
}

impl ReadSchedule {
    pub fn starting(now: u64) -> Self {
        Self { next_at: now }
    }

    pub fn take_due(&mut self, now: u64) -> bool {
        if now < self.next_at { return false; }
        self.next_at = now.saturating_add(MOBILE_SYNC_PERIOD_SECS);
        true
    }
}

fn indexed(value: &Value) -> Result<BTreeMap<&str,&Value>, String> {
    let list = value.as_array().ok_or("invalid_budget_rows")?;
    let mut map = BTreeMap::new();
    for row in list {
        let id = row.get("id").and_then(Value::as_str).filter(|x| !x.is_empty()).ok_or("missing_budget_id")?;
        if map.insert(id,row).is_some() { return Err("duplicate_budget_id".into()); }
    }
    Ok(map)
}

#[derive(Clone, Debug, PartialEq)]
pub struct Conflict {
    pub path: String,
}

fn merge_object(current:&Map<String,Value>, base:&Map<String,Value>, edited:&Map<String,Value>,
                parent:&str, conflicts:&mut Vec<Conflict>) -> Map<String,Value> {
    let mut merged=current.clone();
    let keys=base.keys().chain(edited.keys()).collect::<BTreeSet<_>>();
    for key in keys {
        let (old,new,now)=(base.get(key),edited.get(key),current.get(key));
        if old==new { continue; }
        if now!=old && now!=new {
            conflicts.push(Conflict {path:format!("{parent}/{key}")});
        } else if let Some(new)=new {
            merged.insert(key.clone(),new.clone());
        } else {
            merged.remove(key);
        }
    }
    merged
}

pub fn merge_budget(current:&Value, base:&Value, edited:&Value)
    -> Result<Result<Value,Vec<Conflict>>,String> {
    let (a,b,c)=(current.as_object(),base.as_object(),edited.as_object());
    let (Some(a),Some(b),Some(c))=(a,b,c) else {return Err("invalid_budget".into());};
    let (now, before, form)=(indexed(&current["operations"])?,indexed(&base["operations"])?,indexed(&edited["operations"])?);
    let mut conflicts=vec![];
    // Merge top-level settings optimistically, excluding the operation log.
    let strip = |value:&Map<String,Value>| {
        let mut v=value.clone(); v.remove("operations"); v
    };
    let mut state=merge_object(&strip(a),&strip(b),&strip(c),"budget",&mut conflicts);
    let all=before.keys().chain(form.keys()).collect::<BTreeSet<_>>();
    let mut operations=now.iter().map(|(k,v)| (k.to_string(),(*v).clone())).collect::<BTreeMap<String,Value>>();
    for id in all {
        let (old,change,cur)=(before.get(id).copied(),form.get(id).copied(),now.get(id).copied());
        if old==change || cur==change {continue;}
        if cur==old {
            if let Some(v)=change {operations.insert(id.to_string(),v.clone());}
            else {operations.remove(*id);}
        } else if let (Some(b),Some(f),Some(n))=(old.and_then(Value::as_object),change.and_then(Value::as_object),cur.and_then(Value::as_object)) {
            let merged=merge_object(n,b,f,&format!("operations/{id}"),&mut conflicts);
            operations.insert(id.to_string(),Value::Object(merged));
        } else {
            conflicts.push(Conflict {path:format!("operations/{id}")});
        }
    }
    if !conflicts.is_empty(){return Ok(Err(conflicts));}
    // Preserve desktop order, then add delivered/created operations not visible in its stale form.
    let mut out=vec![];
    for list in [&edited["operations"],&current["operations"]] {
        if let Some(items)=list.as_array(){
            for row in items {
                if let Some(id)=row["id"].as_str(){
                    if let Some(row)=operations.remove(id) {out.push(row);}
                }
            }
        }
    }
    state.insert("operations".into(),Value::Array(out));
    Ok(Ok(Value::Object(state)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn mobile_read_at_startup_and_once_per_minute() {
        let mut schedule = ReadSchedule::starting(10);
        assert!(schedule.take_due(10));
        assert!(!schedule.take_due(10));
        assert!(!schedule.take_due(69));
        assert!(schedule.take_due(70));
        assert!(!schedule.take_due(129));
        assert!(schedule.take_due(130));
    }

    #[test]
    fn wakes_once_after_sleep_without_replaying_missed_minutes() {
        let mut schedule = ReadSchedule::starting(0);
        assert!(schedule.take_due(0));
        assert!(schedule.take_due(242));
        assert!(!schedule.take_due(242));
        assert!(!schedule.take_due(301));
        assert!(schedule.take_due(302));
    }

    #[test]
    fn budget_keyboard_save_can_preserve_phone_creation_and_disjoint_changes() {
        let base=json!({"version":1,"operations":[{"id":"a","note":"","amountCents":-100}]});
        let pc=json!({"version":1,"operations":[{"id":"a","note":"PC","amountCents":-100}]});
        let actual=json!({"version":1,"operations":[{"id":"a","note":"","amountCents":-150},{"id":"b","amountCents":-225}]});
        let result=merge_budget(&actual,&base,&pc).unwrap().unwrap();
        assert_eq!(result["operations"][0]["note"],"PC");
        assert_eq!(result["operations"][0]["amountCents"],-150);
        assert_eq!(result["operations"][1]["id"],"b");
        let pc2=json!({"version":1,"operations":[{"id":"a","note":"","amountCents":-175}]});
        assert_eq!(merge_budget(&actual,&base,&pc2).unwrap().unwrap_err()[0].path,"operations/a/amountCents");
        assert_eq!(merge_budget(&actual,&base,&json!({"version":1,"operations":[]})).unwrap().unwrap_err()[0].path,"operations/a");
    }
}
