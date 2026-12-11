"""Generate and validate the cross-runtime fixture used by the draft Windows runner."""
import argparse
import base64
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
    later = root / "later"
    later.mkdir()
    target = "mobile-" + OP
    observed = {"note":"","categoryOverride":"Courses","natureOverride":"Variable","date":"2026-12-11",
                "merchant":"Courses E2E fictives","account":"Compte courant","amountCents":-175}
    changed_note = "Note approuvée depuis iPhone"
    later_mutations = [
        (222,221,{"type":"patch_record","payload":{"collection":"budget","id":target,
                  "expected":{"note":""},"changes":{"note":changed_note}}}),
        (223,222,{"type":"delete_record","payload":{"collection":"budget","id":target,
                  "expected":observed}}),
        (224,222,{"type":"delete_record","payload":{"collection":"budget","id":target,
                  "expected":{**observed,"note":changed_note}}}),
    ]
    tx_import={"type":"import_transactions","payload":{"rows":[
        {"date":"2026-12-10","transaction_type":"deposit","to_account_id":"a","amount":10,"note":"Import fictif"}
    ]}}
    bank_import={"type":"import_budget","payload":{"name":"fictif.csv","account":"Compte courant","rows":[
        {"date":"2026-12-09","merchant":"Banque exemple E2E","amountCents":-699,"reference":"fictif-e2e"}
    ]}}
    later_mutations.extend([(225,224,tx_import),(226,225,tx_import),(227,224,bank_import),(228,227,bank_import)])
    for number, dependency, mutation in later_mutations:
        op = OP[:-3] + str(number)
        body = {**packet,"operationId":op,"after":OP[:-3]+str(dependency),"mutation":mutation}
        (later / (op + SUFFIX)).write_bytes(seal(body,PHRASE))


    large=root/"large"
    large.mkdir()
    batch="44444444-4444-4444-8444-444444444444"
    raw=json.dumps({"name":"releve-fictif-volumineux.csv","account":"Compte courant","rows":[
        {"date":"2026-12-09","merchant":f"Import volumineux fictif {i:03d}","amountCents":-260,
         "detail":"Donnée fictive pour tester le débit."*6,"reference":f"fictif-long-{i}"}
        for i in range(160)
    ]},ensure_ascii=False).encode("utf-8")
    sha=hashlib.sha256(raw).hexdigest()
    blocks=[raw[i:i+32768] for i in range(0,len(raw),32768)]
    assert 2<=len(blocks)<=6
    fields={"batch":batch,"kind":"budget","digest":sha,"total":len(blocks)}
    large_ops=[{"type":"commit_import","payload":fields}]
    large_ops.extend({"type":"stage_import_part","payload":{
        **fields,"index":i,"base64":base64.b64encode(block).decode("ascii")
    }} for i,block in reversed(list(enumerate(blocks))))
    for i,mutation in enumerate(large_ops):
        op=OP[:-3]+str(230+i)
        body={**packet,"operationId":op,"mutation":mutation}
        (large/(op+SUFFIX)).write_bytes(seal(body,PHRASE))


def read_snapshot(path: Path):
    data=path.read_bytes()
    assert data.startswith(b"ATLAS01")
    k=hashlib.pbkdf2_hmac("sha256",PHRASE.encode(),data[7:23],600_000,dklen=32)
    return json.loads(AESGCM(k).decrypt(data[23:35],data[35:],b"ATLAS01"))


def verify(root: Path):
    cloud=root/"iCloudDrive"/"Perso"
    snap=read_snapshot(root/"atlas-before-edits.atlasenc")
    moves=[m for m in snap["movements"] if m["merchant"]=="Courses E2E fictives"]
    assert len(moves)==1 and moves[0]["amountCents"]==-175 and moves[0]["id"]=="mobile-"+OP
    m=snap["extras"]["mobileSync"]
    assert m["datasetId"]==DATASET and m["protocolVersion"]==1
    assert len(m["receipts"])==1
    receipt=m["receipts"][0]
    assert receipt["operationId"]==OP and receipt["deviceId"]==DEVICE
    assert receipt["receipt"]=={"state":"applied","record":"mobile-"+OP}
    assert (cloud/INCOMING/(OP+SUFFIX)).is_file()
    assert "budget_edit_v1" in m["features"]
    assert m["budgetEditRecords"]["mobile-"+OP]["canDelete"] is True
    after = read_snapshot(root/"atlas-after-edits.atlasenc")
    assert not any(row["id"]=="mobile-"+OP for row in after["movements"])
    edits=after["extras"]["mobileSync"]
    assert "mobile-"+OP not in edits["budgetEditRecords"]
    receipts={x["operationId"]:x["receipt"] for x in edits["receipts"]}
    assert len(receipts)==8
    assert receipts[OP[:-3]+"222"]["state"]=="applied"
    conflict=receipts[OP[:-3]+"223"]
    assert conflict["state"]=="conflict" and conflict["fields"]==[
        {"field":"note","current":"Note approuvée depuis iPhone","proposed":None}
    ]
    assert receipts[OP[:-3]+"224"]["state"]=="applied"
    for accepted in (225,227):
        assert receipts[OP[:-3]+str(accepted)]["state"]=="applied"
    assert receipts[OP[:-3]+"226"] == {"state":"rejected","code":"transaction_import_already_present"}
    assert receipts[OP[:-3]+"228"] == {"state":"rejected","code":"budget_import_already_present"}
    a = next(x for x in after["accounts"] if x["id"]=="a")
    assert a["cash"]==1210.0
    imported = [x for x in after["movements"] if x["merchant"]=="Banque exemple E2E"]
    assert len(imported)==1 and imported[0]["amountCents"]==-699
    assert len(list((cloud/INCOMING).glob("*.atlasop")))>=11
    final=read_snapshot(root/"atlas-after-large-import.atlasenc")
    m=[x for x in final["movements"] if x["merchant"].startswith("Import volumineux fictif")]
    assert len(m)==160 and len({x["id"] for x in m})==160
    assert sum(x["amountCents"] for x in m)==-41600
    assert next(x for x in final["accounts"] if x["id"]=="a")["cash"]==1210.0
    receipt={x["operationId"]:x["receipt"] for x in final["extras"]["mobileSync"]["receipts"]}
    assert receipt[OP[:-3]+"230"]["state"]=="applied"
    print("Round trip verified: edits, duplicate handling, and atomic reassembly of encrypted imports without balance changes.")


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("action", choices=("setup","verify"))
    p.add_argument("root", type=Path)
    a=p.parse_args()
    (setup if a.action=="setup" else verify)(a.root.resolve())
