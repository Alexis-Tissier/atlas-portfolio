from contextlib import closing
import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from export_atlas import snapshot_from, encrypt
from mobile_export import twr, day, classify, xirr, recovered_histories
ROOT = Path(__file__).resolve().parents[3]
SCHEMA = ROOT / "packages/db/migrations/001_initial_schema.sql"

def fixture(db):
    db.executescript(SCHEMA.read_text(encoding="utf-8"))
    db.executescript("""
    CREATE TABLE IF NOT EXISTS account_snapshots(account_id TEXT,date TEXT,total_value REAL,invested_capital REAL DEFAULT 0,performance_amount REAL DEFAULT 0,performance_percent REAL DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(account_id,date));
    INSERT INTO accounts(id,name,type,cash_balance,include_in_net_worth) VALUES
        ('a','Compte courant','current_account',1200,1),('b','PEA','pea',338.5,1),('c','Livret A','livret_a',4500,1),('d','CTO','cto',300,0);
    INSERT INTO securities(id,name,ticker,asset_class) VALUES ('w','ETF Monde exemple','DEMO.PA','etf'),('x','Action exemple','EX.PA','stock'),('u','Fonds exemple','FUND.PA','etf');
    INSERT INTO positions(id,account_id,security_id,quantity,average_price,current_price) VALUES ('p','b','w',12,50.125,57),('q','d','u',8,20,19),('closed','b','x',0,50,62);
    INSERT INTO transactions(id,date,type,to_account_id,account_id,security_id,quantity,price,fees,amount) VALUES
        ('t1','2026-09-10','deposit','b',NULL,NULL,NULL,NULL,0,1000),
        ('t2','2026-09-11','buy',NULL,'b','w',12,50,1.5,601.5),
        ('t3','2026-09-14','buy',NULL,'b','x',4,50,2,202),
        ('t4','2026-11-16','sell',NULL,'b','x',4,60,2,238),
        ('t5','2026-11-17','dividend',NULL,'b','w',NULL,NULL,0,4);
    INSERT INTO transactions(id,date,type,account_id,security_id,quantity,price,fees,amount) VALUES
        ('t6','2026-09-10','opening_cash','a',NULL,NULL,NULL,0,1100),
        ('t7','2026-09-10','opening_cash','c',NULL,NULL,NULL,0,4500),
        ('t8','2026-09-10','opening_cash','d',NULL,NULL,NULL,0,300),
        ('t9','2026-09-10','opening_position','d','u',8,20,0,160);
    INSERT INTO portfolio_snapshots(date,total_value) VALUES
        ('2026-09-12',5558),('2026-09-13',5608),('2026-10-12',6500),('2026-11-16',6580),('2026-12-10',6722.5);
    INSERT INTO account_snapshots(account_id,date,total_value) VALUES
        ('b','2026-09-12',998),('b','2026-09-13',1008),('b','2026-10-12',1010),('b','2026-11-16',1020),('b','2026-12-10',1022.5);
    INSERT INTO account_snapshots(account_id,date,total_value)
        SELECT 'a',date,total_value-4500-(SELECT total_value FROM account_snapshots WHERE account_id='b' AND date=h.date) FROM portfolio_snapshots h
        UNION ALL SELECT 'c',date,4500 FROM portfolio_snapshots
        UNION ALL SELECT 'd',date,452 FROM portfolio_snapshots;
    CREATE TABLE personal_vehicles(id INTEGER,name TEXT,purchase_cents INTEGER,estimated_cents INTEGER,valued_on TEXT);
    CREATE TABLE personal_vehicle_exclusions(vehicle_id INTEGER);
    INSERT INTO personal_vehicles VALUES(1,'Voiture exemple',420000,290000,'2026-12-10'),(2,'Ancien véhicule exemple',70000,50000,'2026-12-10');
    INSERT INTO personal_vehicle_exclusions VALUES(2);
    CREATE TABLE personal_properties(id INTEGER,name TEXT,estimated_cents INTEGER,mortgage_cents INTEGER,valued_on TEXT,include_in_net_worth INTEGER);
    INSERT INTO personal_properties VALUES(1,'Appartement exemple',19000000,15000000,'2026-12-10',0);
    CREATE TABLE budget_state(id INTEGER,payload TEXT);
    """)
    operations=[]
    for i, dt, merchant, amount, cat, n in [
        ("o1","2026-12-01","Salaire exemple",165000,"Salaire","Revenu"),
        ("o2","2026-12-02","Loyer exemple",-55000,"Logement","Fixe"),
        ("o3","2026-12-03","Supermarché exemple",-7300,"Courses","Variable"),
        ("o4","2026-12-04","Livret A",-12000,"Épargne","Épargne"),
        ("o5","2026-12-05","Virement vers PEA",-16000,"Épargne","Épargne"),
        ("o6","2026-12-06","Libellé inconnu",-1000,"À vérifier","À vérifier"),
        ("o7","2026-11-15","Boulangerie exemple",-1400,"Courses","Variable"),
    ]:
        operations.append(dict(id=i,date=dt,merchant=merchant,amountCents=amount,initialCategory=cat,initialNature=n,account="Compte courant"))
    db.execute("INSERT INTO budget_state VALUES(1,?)",[json.dumps(dict(operations=operations))])
    db.commit()

class ExportTests(unittest.TestCase):
    def test_snapshot(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"atlas.sqlite"
            with closing(sqlite3.connect(path)) as db:
                fixture(db)
            before=path.read_bytes()
            p=snapshot_from(path)
            self.assertEqual(before,path.read_bytes())
            self.assertEqual(p["version"],2)
            self.assertEqual([x["name"] for x in p["extras"]["assets"]],["Ancien véhicule exemple","Voiture exemple","Appartement exemple"])
            self.assertEqual([x["included"] for x in p["extras"]["assets"]],[False,True,False])
            self.assertEqual(len(p["positions"]),2)
            self.assertEqual(p["movements"][3]["nature"],"Transfert")
            self.assertTrue(p["movements"][5]["review"])
            self.assertEqual(p["extras"]["closed"][0]["proceeds"],238)
            self.assertEqual(p["extras"]["closed"][0]["cost"],202)
            self.assertEqual(p["extras"]["performance"]["b"]["realized"],36)
            self.assertEqual(p["extras"]["performance"][""]["value"],7174.5)
            self.assertAlmostEqual(p["extras"]["accountHistory"][""][-1]["value"],7174.5)
            self.assertEqual(p["extras"]["performance"]["b"]["value"],1022.5)
            self.assertEqual(p["extras"]["quoteSymbols"]["w"],"DEMO.PA")
            self.assertTrue(encrypt(p,"test-only-passphrase").startswith(b"ATLAS01"))
    def test_history_recovery_mirrors_desktop(self):
        with closing(sqlite3.connect(":memory:")) as db:
            db.executescript(SCHEMA.read_text(encoding="utf-8"))
            db.executescript("""
            INSERT INTO accounts (id,name,type,cash_balance,include_in_net_worth) VALUES
              ('a','PEA fictif','pea',900,1),('b','Livret fictif','livret_a',400,0);
            INSERT INTO securities (id,name,ticker,asset_class) VALUES ('sec','Titre fictif','EX.PA','stock');
            INSERT INTO positions (id,account_id,security_id,quantity,average_price,current_price)
              VALUES ('p','a','sec',2,50,59);
            INSERT INTO transactions (id,date,type,to_account_id,account_id,security_id,quantity,price,fees,amount) VALUES
              ('deposit','2026-07-14','deposit','a',NULL,NULL,NULL,NULL,0,1000),
              ('buy','2026-07-15','buy',NULL,'a','sec',2,50,0,100),
              ('depositB','2026-07-14','deposit','b',NULL,NULL,NULL,NULL,0,400);
            INSERT INTO prices(security_id,date,close_price,currency,source) VALUES
              ('sec','2026-07-15',99,'USD','legacy'),('sec','2026-07-16',51,'EUR','yahoo'),
              ('sec','2026-07-17',53,'EUR','yahoo');
            """)
            accounts = [dict(id="a",included=True),dict(id="b",included=False)]
            # Keep authoritative measurements; replace potentially USD-mislabeled days only from safe inputs.
            home, scoped = recovered_histories(db, accounts, [
                dict(date="2026-07-15",value=1098),dict(date="2026-07-17",value=1010)
            ], {"a":[dict(date="2026-07-17",value=1010)],"b":[dict(date="2026-07-17",value=400)]}, "2026-07-24")
            by_date = {p["date"]: p for p in home}
            self.assertNotIn("2026-07-15", by_date)
            self.assertNotIn("2026-07-23", by_date)  # too late to reuse a locally recorded quote
            self.assertEqual(by_date["2026-07-16"],dict(date="2026-07-16",value=1002,reconstructed=True))
            self.assertEqual(by_date["2026-07-17"],dict(date="2026-07-17",value=1010))
            all_days = {p["date"]: p for p in scoped[""]}
            self.assertEqual(all_days["2026-07-16"]["value"],1402)
            self.assertEqual(all_days["2026-07-17"]["value"],1410)
            db.execute("UPDATE accounts SET cash_balance=920 WHERE id='a'")
            _, scoped2 = recovered_histories(db, accounts, [], {}, "2026-07-24")
            self.assertEqual(scoped2["a"],[])
            self.assertEqual(scoped2[""],[])

    def test_twr(self):
        points=[dict(date="2026-10-01",value=100),dict(date="2026-10-02",value=220)]
        result,_=twr(points,[(day("2026-10-02"),100)])
        self.assertAlmostEqual(result,10.)
    def test_xirr(self):
        result=xirr([(day("2025-01-01"),-100),(day("2026-01-01"),110)])
        self.assertAlmostEqual(result,10.)
    def test_livret_is_not_investment(self):
        self.assertEqual(classify(dict(merchant="Virement Livret A",amountCents=-12000,initialCategory="Épargne"),{}),("Virements internes","Transfert",False))

if __name__=="__main__":
    if len(sys.argv)>2 and sys.argv[1] in ("--preview", "--encrypted-fixture"):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"atlas.sqlite"
            with closing(sqlite3.connect(path)) as db: fixture(db)
            p=snapshot_from(path)
            p["created"]="Démonstration fictive"
            if sys.argv[1] == "--preview":
                Path(sys.argv[2]).write_text(json.dumps(p,ensure_ascii=False,indent=2))
            else:
                Path(sys.argv[2]).write_bytes(encrypt(p,"atlas-test-fixture"))
    else:
        unittest.main()
