use rusqlite::{params,OptionalExtension,Transaction};
use serde::Deserialize;
use serde_json::{json,Map,Value};
use super::super::mobile_inbox::{merge,Collection,DeleteRecord,FieldConflict,Patch,Receipt};
use crate::{ensure_personal_vehicles,ensure_personal_properties,write_personal_vehicle,PersonalVehicleInput,
    write_personal_property,PersonalPropertyInput,write_personal_vehicle_inclusion,remove_personal_vehicle};

fn sql(e:rusqlite::Error)->String {e.to_string()}
fn rejected(message:&str)->Receipt {Receipt::Rejected{code:message.into()}}
fn applied(id:String)->Receipt {Receipt::Applied{record:id}}

#[derive(Clone,Copy,Debug,Deserialize)]
#[serde(rename_all="camelCase")]
enum Kind {Vehicle,Property}
impl Kind{
    fn identifier(self,id:i64)->String{
        format!("{}{id}", if matches!(self,Self::Vehicle) {"v"} else {"p"})
    }
    fn of(name:&str)->Option<(Self,i64)>{
        let kind=if name.starts_with('v'){Self::Vehicle}else if name.starts_with('p'){Self::Property}else{return None;};
        let id=name.get(1..)?.parse::<i64>().ok().filter(|v|*v>0)?;
        if kind.identifier(id)==name {Some((kind,id))}else{None}
    }
    fn label(self)->&'static str{match self{Self::Vehicle=>"vehicle",Self::Property=>"property"}}
}

#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct AssetInput{kind:Kind,name:String,value_cents:i64,purchase_cents:Option<i64>,debt_cents:Option<i64>,included:bool}
impl AssetInput{
    fn valid(&self)->bool{
        (0..=100_000_000_000).contains(&self.value_cents)
            && self.purchase_cents.is_none_or(|v|(0..=100_000_000_000).contains(&v))
            && self.debt_cents.is_none_or(|v|(0..=100_000_000_000).contains(&v))
            && !self.name.trim().is_empty() && super::safe_text(&self.name,100)
            && if matches!(self.kind,Kind::Vehicle){self.debt_cents.is_none()}else{self.purchase_cents.is_none()}
    }
}
const EDITABLE:&[&str]=&["name","valueCents","purchaseCents","debtCents","included"];

fn state(c:&Transaction<'_>,k:Kind,id:i64)->Result<Option<Map<String,Value>>,String>{
    let s=match k{
        Kind::Vehicle=>{
            ensure_personal_vehicles(c)?;
            c.query_row("SELECT v.name,v.estimated_cents,v.purchase_cents,NULL,v.valued_on,e.vehicle_id IS NULL
                 FROM personal_vehicles v LEFT JOIN personal_vehicle_exclusions e ON e.vehicle_id=v.id WHERE v.id=?1",[id],decode).optional().map_err(sql)?
        },
        Kind::Property=>{
            ensure_personal_properties(c)?;
            c.query_row("SELECT name,estimated_cents,NULL,mortgage_cents,valued_on,include_in_net_worth
                 FROM personal_properties WHERE id=?1",[id],decode).optional().map_err(sql)?
        },
    };
    Ok(s.map(|(name,value,purchase,debt,dated,included)|json!({
        "kind":k.label(),"name":name,"valueCents":value,"purchaseCents":purchase,"debtCents":debt,"included":included,"valuedOn":dated
    }).as_object().unwrap().clone()))
}
type AssetState=(String,i64,Option<i64>,Option<i64>,String,bool);
fn decode(row:&rusqlite::Row<'_>)->rusqlite::Result<AssetState>{
    Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?,row.get(4)?,row.get(5)?))
}

fn include(c:&Transaction<'_>,k:Kind,id:i64,on:bool)->Result<(),String>{
    match k {
        Kind::Vehicle=>write_personal_vehicle_inclusion(c,id,on),
        Kind::Property=>{
            c.execute("UPDATE personal_properties SET include_in_net_worth=?1 WHERE id=?2",params![on,id]).map_err(sql)?;
            Ok(())
        },
    }
}
fn write(c:&Transaction<'_>,a:&AssetInput,id:Option<i64>)->Result<i64,String>{
    match a.kind {
        Kind::Vehicle=>{
            ensure_personal_vehicles(c)?;
            write_personal_vehicle(c,id,PersonalVehicleInput{name:a.name.clone(),purchase_cents:a.purchase_cents,estimated_cents:a.value_cents})?;
        },
        Kind::Property=>{
            ensure_personal_properties(c)?;
            write_personal_property(c,id,PersonalPropertyInput{name:a.name.clone(),estimated_cents:a.value_cents,mortgage_cents:a.debt_cents.unwrap_or(0)})?;
        },
    }
    let id=id.unwrap_or_else(||c.last_insert_rowid());
    include(c,a.kind,id,a.included)?;
    Ok(id)
}

pub fn create(c:&Transaction<'_>,input:&Value)->Result<Receipt,String>{
    let Ok(a)=serde_json::from_value::<AssetInput>(input.clone()) else {return Ok(rejected("invalid_asset"));};
    if !a.valid(){return Ok(rejected("invalid_asset"));}
    let id=write(c,&a,None)?;
    Ok(applied(a.kind.identifier(id)))
}

pub fn patch(c:&Transaction<'_>,p:&Patch)->Result<Receipt,String>{
    if !matches!(p.collection,Collection::Assets){return Ok(rejected("unsupported_patch"));}
    let Some((kind,id))=Kind::of(&p.id) else{return Ok(rejected("invalid_asset_id"));};
    let Some(raw)=state(c,kind,id)? else{return Ok(rejected("record_missing"));};
    let mut next=match merge(&raw,&p.expected,&p.changes,EDITABLE){
        Ok(Ok(next))=>next,
        Ok(Err(fields))=>return Ok(Receipt::Conflict{fields}),
        Err(_)=>return Ok(rejected("invalid_patch")),
    };
    next.remove("valuedOn");
    let Ok(a)=serde_json::from_value::<AssetInput>(Value::Object(next)) else{return Ok(rejected("invalid_asset"));};
    if !a.valid(){return Ok(rejected("invalid_asset"));}
    if p.changes.len()==1 && p.changes.contains_key("included"){
        include(c,kind,id,a.included)?;
    }else{
        write(c,&a,Some(id))?;
    }
    Ok(applied(kind.identifier(id)))
}
pub fn delete(c:&Transaction<'_>,p:&DeleteRecord)->Result<Receipt,String>{
    let Some((kind,id))=Kind::of(&p.id) else{return Ok(rejected("invalid_asset_id"));};
    let Some(current)=state(c,kind,id)? else{return Ok(rejected("record_missing"));};
    if current.len()!=p.expected.len() || !current.keys().all(|k|p.expected.contains_key(k)){
        return Ok(rejected("invalid_delete_precondition"));
    }
    let fields=current.iter().filter(|(k,v)|p.expected.get(*k)!=Some(*v)).map(|(k,v)|FieldConflict{
        field:k.clone(),current:v.clone(),proposed:Value::Null,
    }).collect::<Vec<_>>();
    if !fields.is_empty(){return Ok(Receipt::Conflict{fields});}
    match kind{
        Kind::Vehicle=>remove_personal_vehicle(c,id)?,
        Kind::Property=>{c.execute("DELETE FROM personal_properties WHERE id=?1",[id]).map_err(sql)?;}
    }
    Ok(applied(kind.identifier(id)))
}

#[cfg(test)]
mod tests{
    use super::*;
    use rusqlite::Connection;
    use crate::{INITIAL_SCHEMA,mobile_inbox::{ingest,register_dataset,Envelope,Ingest,Mutation}};
    const DATA:&str="11111111-1111-4111-8111-111111111111";
    fn request(n:u32,mutation:Mutation)->Envelope {
        Envelope{version:1,dataset_id:DATA.into(),device_id:"22222222-2222-4222-8222-222222222222".into(),
          operation_id:format!("33333333-3333-4333-8333-{n:012}"),after:None,mutation}
    }
    fn fields(db:&mut Connection,k:Kind,id:i64)->Map<String,Value>{
        let tx=db.transaction().unwrap();
        state(&tx,k,id).unwrap().unwrap()
    }
    #[test]
    fn mobile_assets_do_not_writes_to_cash_and_conflicts_preserve_asset(){
        let mut db=Connection::open_in_memory().unwrap();
        db.execute_batch(INITIAL_SCHEMA).unwrap();
        register_dataset(&db,DATA).unwrap();
        db.execute("INSERT INTO accounts(id,name,type,cash_balance) VALUES ('a','Compte exemple','pea',1234)",[]).unwrap();
        let create=request(80,Mutation::CreateAsset(json!({
            "kind":"property","name":"Logement test","valueCents":20000000,"debtCents":22000000,"included":true
        })));
        assert!(matches!(ingest(&mut db,&create,crate::mobile_inbox_bridge::apply).unwrap(),
          Ingest::Complete{receipt:Receipt::Applied{record},..} if record=="p1"));
        let previous=fields(&mut db,Kind::Property,1);
        let patch=Patch{collection:Collection::Assets,id:"p1".into(),expected:json!({"included":true}).as_object().unwrap().clone(),
            changes:json!({"included":false}).as_object().unwrap().clone()};
        assert!(matches!(ingest(&mut db,&request(81,Mutation::PatchRecord(patch)),crate::mobile_inbox_bridge::apply).unwrap(),
          Ingest::Complete{receipt:Receipt::Applied{..},..}));
        let delete=DeleteRecord{collection:Collection::Assets,id:"p1".into(),expected:previous};
        assert!(matches!(ingest(&mut db,&request(82,Mutation::DeleteRecord(delete)),crate::mobile_inbox_bridge::apply).unwrap(),
          Ingest::Complete{receipt:Receipt::Conflict{..},..}));
        let current=fields(&mut db,Kind::Property,1);
        assert_eq!(current["debtCents"],22000000);
        assert_eq!(current["included"],false);
        let cash:f64=db.query_row("SELECT cash_balance FROM accounts WHERE id='a'",[],|row|row.get(0)).unwrap();
        assert_eq!(cash,1234.0);
    }
}
