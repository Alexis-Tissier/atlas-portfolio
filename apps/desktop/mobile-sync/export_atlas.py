#!/usr/bin/env python3
"""Local-only read-only Atlas export. Python 3 + cryptography; no network calls."""
import argparse, datetime, getpass, json, os, sqlite3, tempfile
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import hashlib
from mobile_export import classify, extras

MAGIC=b"ATLAS01"
MAX=64*1024*1024
def encrypt(snapshot,password):
    if not password or len(password.encode())>1024: raise ValueError("Invalid passphrase")
    salt=os.urandom(16); nonce=os.urandom(12)
    key=hashlib.pbkdf2_hmac("sha256",password.encode(),salt,600_000,dklen=32)
    data=MAGIC+salt+nonce+AESGCM(key).encrypt(nonce,json.dumps(snapshot,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode(),MAGIC)
    if len(data)>MAX: raise ValueError("Export exceeds 64 MiB")
    return data

def sample():
    return dict(version=1,created="2026-01-10T12:00:00Z",accounts=[
        dict(id="demo-account",name="Compte exemple",kind="current_account",cash=500.0,included=True),
        dict(id="demo-pea",name="PEA exemple",kind="pea",cash=200.0,included=True)],
        positions=[dict(id="demo-position",account="demo-pea",name="ETF fictif",ticker="DEMO",quantity=10.0,price=50.0,average=45.0)],
        history=[dict(date="2026-01-01",value=1100.0),dict(date="2026-01-10",value=1200.0)],
        movements=[dict(id="demo-movement",date="2026-01-10",merchant="Courses fictives",amountCents=-2500,category="Courses",nature="Variable")])

def snapshot_from(path, extend_extras=None):
    if not path.is_file(): raise FileNotFoundError(path)
    # SQLite's backup API reads a coherent snapshot including committed WAL data.
    src=sqlite3.connect(path.resolve().as_uri()+"?mode=ro",uri=True,timeout=10)
    db=sqlite3.connect(":memory:")
    try:
        src.backup(db)
        if db.execute("PRAGMA quick_check").fetchone()[0]!="ok": raise ValueError("SQLite integrity check failed")
        if db.execute("SELECT COUNT(*) FROM accounts WHERE currency<>'EUR'").fetchone()[0]:
            raise ValueError("Prototype supports EUR account balances only")
        accounts=[dict(id=i,name=n,kind=t,cash=c,included=bool(w)) for i,n,t,c,w in db.execute("SELECT id,name,type,cash_balance,include_in_net_worth FROM accounts ORDER BY name,id")]
        if not accounts: raise ValueError("No accounts")
        positions=[dict(id=i,account=a,name=n,ticker=t,quantity=q,price=p,average=avg,security=sec,currency=currency,assetClass=asset_class) for i,a,n,t,q,p,avg,sec,currency,asset_class in db.execute("""
            SELECT p.id,p.account_id,s.name,s.ticker,p.quantity,
                p.current_price,
                p.average_price,s.id,s.currency,s.asset_class FROM positions p JOIN securities s ON s.id=p.security_id
            WHERE p.quantity>0 ORDER BY p.quantity*p.current_price DESC,p.id
        """)]
        history=[dict(date=d,value=v) for d,v in db.execute("SELECT date,total_value FROM portfolio_snapshots ORDER BY date")]
        movements=[]
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='budget_state'").fetchone():
            raw=db.execute("SELECT payload FROM budget_state WHERE id=1").fetchone()
            if raw:
                b=json.loads(raw[0])
                for o in b.get("operations",[]):
                    category,nature,review=classify(o,b)
                    movements.append(dict(id=o["id"],date=o["date"],merchant=o["merchant"],amountCents=o["amountCents"],category=category,nature=nature,account=o.get("account",""),review=review))
        now=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00","Z")
        extra = extras(db,accounts,positions,history,now)
        if extend_extras:
            extend_extras(db, extra)
        return dict(version=2,created=now,accounts=accounts,positions=positions,history=history,movements=movements,extras=extra)
    finally:
        src.close();db.close()

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db",type=Path,default=Path(os.environ.get("APPDATA",str(Path.home()/".local/share")))/("Atlas Portfolio" if os.name=="nt" else "atlas-portfolio")/"atlas.sqlite")
    parser.add_argument("--output",type=Path,required=True)
    parser.add_argument("--demo",action="store_true",help="Fictitious data only; public password: atlas-demo-2026")
    args=parser.parse_args()
    output=args.output.resolve()
    if output.suffix.lower()!=".atlasenc": parser.error("Output must end in .atlasenc")
    if args.demo:
        snapshot=sample();password="atlas-demo-2026"
    else:
        password=getpass.getpass("Phrase secrète (16 caractères minimum) : ")
        if len(password)<16 or password!=getpass.getpass("Confirmer : "): parser.error("Phrase secrète trop courte ou différente")
        snapshot=snapshot_from(args.db)
    data=encrypt(snapshot,password)
    output.parent.mkdir(parents=True,exist_ok=True)
    fd,tmp=tempfile.mkstemp(prefix=".atlas-",dir=output.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(tmp,output)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)
    print("Copie chiffrée enregistrée :",output)

if __name__=="__main__": main()
