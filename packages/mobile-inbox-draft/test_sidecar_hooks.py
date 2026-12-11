import base64
import json
from pathlib import Path
import tempfile
import sqlite3
import unittest

from envelope_crypto import seal
from inbox_files import INCOMING, SUFFIX
from sidecar_hooks import prepare_changes

DATASET = "11111111-1111-4111-8111-111111111111"
DEVICE = "22222222-2222-4222-8222-222222222222"
OP = "33333333-3333-4333-8333-000000000001"
SECRET = "phrase pour les essais non privée"


class SidecarTests(unittest.TestCase):
    def test_only_paired_authenticated_packets_and_read_only_database(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cloud = root / "iCloud"
            (cloud / INCOMING).mkdir(parents=True)
            db = root / "atlas.sqlite"
            config = root / "mobile-sync.json"
            config.write_text(json.dumps({"folder":str(cloud),"secret":base64.b64encode(SECRET.encode()).decode()}))
            protector = lambda protected, _: protected  # Test double; actual DPAPI tested on Windows phase 1.
            conn = sqlite3.connect(db)
            try:
                payload = {"version":1,"datasetId":DATASET,"deviceId":DEVICE,"operationId":OP,
                           "mutation":{"type":"create_budget_operation","payload":{"amountCents":-175}}}
                (cloud / INCOMING / (OP + SUFFIX)).write_bytes(seal(payload, SECRET))
                self.assertEqual(prepare_changes(db,config,protector),{"paired":False})
                conn.executescript("""
                    CREATE TABLE mobile_sync_identity(singleton,dataset_id);
                    CREATE TABLE mobile_inbox(operation_id);
                """)
                conn.execute("INSERT INTO mobile_sync_identity VALUES (1,?)",[DATASET])
                conn.commit()
                first = prepare_changes(db,config,protector)
                self.assertEqual(first["packets"],[payload])
                self.assertEqual(conn.execute("SELECT COUNT(*) FROM mobile_inbox").fetchone()[0],0)
                conn.execute("INSERT INTO mobile_inbox VALUES (?)",[OP])
                conn.commit()
                self.assertEqual(prepare_changes(db,config,protector)["packets"],[])
            finally:
                conn.close()
