use rusqlite::{params, Transaction};
use serde::Deserialize;
use serde_json::Value;
use super::super::mobile_inbox::Receipt;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all="camelCase")]
struct SecurityDraft {
    name: String,
    ticker: String,
    isin: Option<String>,
    asset_class: String,
    currency: String,
    initial_price_eur: Option<f64>,
}

pub fn create(c:&Transaction<'_>,id:String,raw:&Value)->Result<Receipt,String> {
    let invalid=||super::rejected("invalid_security");
    let Ok(s)=serde_json::from_value::<SecurityDraft>(raw.clone()) else {return Ok(invalid());};
    let name=s.name.trim();
    let ticker=s.ticker.trim().to_ascii_uppercase();
    let isin=s.isin.map(|i|i.trim().to_ascii_uppercase()).filter(|i|!i.is_empty());
    let currency=s.currency.trim().to_ascii_uppercase();
    let class=s.asset_class.trim();
    let amount=s.initial_price_eur.unwrap_or(0.0);
    if name.is_empty() || !super::safe_text(name,120) || name.chars().any(|c|c.is_control())
        || ticker.is_empty() || ticker.len()>40
        || !ticker.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'.'|b'-'|b'='|b'^'|b'_'))
        || isin.as_ref().is_some_and(|s|s.len()!=12||!s.bytes().all(|b|b.is_ascii_alphanumeric()))
        || currency.len()!=3 || !currency.bytes().all(|b|b.is_ascii_uppercase())
        || !matches!(class,"ETF"|"Actions"|"Fonds"|"Obligations"|"Monétaire"|"Immobilier"|"Matières premières"|"Crypto"|"Cash"|"Autre")
        || !super::allowed_money(amount)||amount<0.0 {
        return Ok(invalid());
    }
    let duplicate:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM securities WHERE lower(ticker)=lower(?1) OR lower(name)=lower(?2) OR (?3 IS NOT NULL AND lower(isin)=lower(?3)))",
        params![ticker,name,isin],|r|r.get(0)).map_err(super::sql)?;
    if duplicate {return Ok(super::rejected("duplicate_security"));}
    c.execute("INSERT INTO securities(id,name,ticker,isin,asset_class,currency) VALUES(?1,?2,?3,?4,?5,?6)",
        params![id,name,ticker,isin,class,currency]).map_err(super::sql)?;
    if amount>0.0{
        c.execute("INSERT INTO prices(security_id,date,close_price,currency,source) VALUES(?1,date('now'),?2,'EUR','manual')",
            params![id,amount]).map_err(super::sql)?;
    }
    Ok(super::applied(id))
}

#[cfg(test)]
mod tests{
    use super::*;
    use rusqlite::Connection;
    use serde_json::json;
    #[test]
    fn mobile_security_uses_eur_initial_price_and_updates_neither_cash_nor_holdings(){
        let mut db=Connection::open_in_memory().unwrap();
        db.execute_batch(crate::INITIAL_SCHEMA).unwrap();
        let tx=db.transaction().unwrap();
        let input=json!({"name":"Example","ticker":"demo.pa","assetClass":"ETF","currency":"USD","initialPriceEur":12.5});
        assert_eq!(create(&tx,"s".into(),&input).unwrap(),Receipt::Applied{record:"s".into()});
        let same_ticker=json!({"name":"Different","ticker":"DEMO.PA","assetClass":"ETF","currency":"USD"});
        assert_eq!(create(&tx,"second".into(),&same_ticker).unwrap(),Receipt::Rejected{code:"duplicate_security".into()});
        let invalid=json!({"name":"Invalid","ticker":"../BAD/","assetClass":"ETF","currency":"USD"});
        assert_eq!(create(&tx,"third".into(),&invalid).unwrap(),Receipt::Rejected{code:"invalid_security".into()});
        let row:(String,String,f64,i64)=tx.query_row("SELECT s.currency,p.currency,p.close_price,(SELECT COUNT(*) FROM positions) FROM securities s JOIN prices p ON p.security_id=s.id WHERE s.id='s'",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).unwrap();
        assert_eq!(row,("USD".into(),"EUR".into(),12.5,0));
    }
}
