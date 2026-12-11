"""Generate and validate the cross-runtime fixture used by the draft Windows runner."""
import argparse
import hashlib
import json
from pathlib import Path
import sqlite3

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from envelope_crypto import seal
from inbox_files import INCOMING, SUFFIX
from test_export import fixture

DATASET = "11111111-1111-4111-8111-111111111111"
DEVICE = "22222222-2222-4222-8222-222222222222"
OP = "33333333-3333-4333-8333-000000000221"
PHRASE = "atlas synthetic round-trip passphrase"


def setup(root: Path):
    root.mkdir(exist_ok=True, parents=True)
    cloud = root / "iCloudDrive" / "Perso"
    (cloud / INCOMING).mkdir(exist_ok=False, parents=True)
    conn = sqlite3.connect(root / "atlas.sqlite")
    try:
        conn.execute("PRAGMA journal_mode=WAL")
        fixture(conn)
        # The export-only sample predates the full desktop budget envelope.
        raw = json.loads(conn.execute("SELECT payload FROM budget_state WHERE id=1").fetchone()[0])
        budget = {"version":1,"operations":[],"rules":[],"merchants":[],"categories":["Courses"],"imports":[]}
        budget.update(raw)
        conn.execute("DROP TABLE budget_state")
        conn.execute("""CREATE TABLE budget_state (
            id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )""")
        conn.execute("INSERT INTO budget_state(id,payload) VALUES(1,?)",(json.dumps(budget),))
        conn.commit()
    finally:
        conn.close()
    packet = {
        "version":1,"datasetId":DATASET,"deviceId":DEVICE,"operationId":OP,
        "mutation":{"type":"create_budget_operation",
                    "payload":{"account":"Compte courant","date":"2026-12-11","merchant":"Courses E2E fictives",
                               "amountCents":-175,"category":"Courses","nature":"Variable"}}
    }
    (cloud / INCOMING / (OP + SUFFIX)).write_bytes(seal(packet,PHRASE))


def verify(root: Path):
    cloud=root/"iCloudDrive"/"Perso"
    data=(cloud/"Atlas-Perso.atlasenc").read_bytes()
    assert data.startswith(b"ATLAS01")
    k=hashlib.pbkdf2_hmac("sha256",PHRASE.encode(),data[7:23],600_000,dklen=32)
    snap=json.loads(AESGCM(k).decrypt(data[23:35],data[35:],b"ATLAS01"))
    moves=[m for m in snap["movements"] if m["merchant"]=="Courses E2E fictives"]
    assert len(moves)==1 and moves[0]["amountCents"]==-175 and moves[0]["id"]=="mobile-"+OP
    m=snap["extras"]["mobileSync"]
    assert m["datasetId"]==DATASET and m["protocolVersion"]==1
    assert len(m["receipts"])==1
    receipt=m["receipts"][0]
    assert receipt["operationId"]==OP and receipt["deviceId"]==DEVICE
    assert receipt["receipt"]=={"state":"applied","record":"mobile-"+OP}
    assert (cloud/INCOMING/(OP+SUFFIX)).is_file()
    print("Round trip verified: one applied receipt, one budget entry, inbox untouched.")


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("action", choices=("setup","verify"))
    p.add_argument("root", type=Path)
    a=p.parse_args()
    (setup if a.action=="setup" else verify)(a.root.resolve())
