from pathlib import Path
import sqlite3
import tempfile
import unittest

from envelope_crypto import seal
from inbox_files import advertise, incoming, INCOMING, SUFFIX

DATASET = "11111111-1111-4111-8111-111111111111"
DEVICE = "22222222-2222-4222-8222-222222222222"
SECRET = "phrase pour les essais non privée"


class FilesTests(unittest.TestCase):
    def fixture(self, path, number, *, wrong=False):
        op = f"33333333-3333-4333-8333-{number:012}"
        packet = {"version":1,"datasetId": DEVICE if wrong else DATASET,
                  "deviceId":DEVICE,"operationId":op,"mutation":{"type":"create_account","payload":{}}}
        (path / (op + SUFFIX)).write_bytes(seal(packet,SECRET))
        return op

    def test_bad_packet_does_not_starve_valid_and_seen_is_skipped(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            inner = folder / INCOMING
            inner.mkdir()
            wrong = self.fixture(inner, 1, wrong=True)
            seen = self.fixture(inner, 2)
            fresh = self.fixture(inner, 3)
            (inner / "unrelated.txt").write_text("unrelated")
            packets, cursor, unknown = incoming(folder, SECRET, DATASET, lambda op: op == seen, limit=2)
            self.assertEqual(packets, [])
            self.assertEqual(cursor, seen)
            self.assertEqual(unknown, 1)
            packets, cursor, unknown = incoming(folder, SECRET, DATASET, lambda op: op == seen, cursor=cursor, limit=2)
            self.assertEqual([x["operationId"] for x in packets], [fresh])
            self.assertIsNone(cursor)
            self.assertEqual(unknown, 0)

    def test_read_only_snapshot_without_enrollment_omits_writing(self):
        conn = sqlite3.connect(":memory:")
        try:
            x = {}
            advertise(conn,x)
            self.assertNotIn("mobileSync",x)
            conn.executescript("""
              CREATE TABLE mobile_sync_identity(singleton,dataset_id);
              CREATE TABLE mobile_inbox(revision,device_id,operation_id,receipt);
            """)
            conn.execute("INSERT INTO mobile_sync_identity VALUES (1,?)",[DATASET])
            conn.execute("INSERT INTO mobile_inbox VALUES (?,?,?,?)",
                         [12,DEVICE,DATASET,'{"state":"applied","record":"budget-test"}'])
            advertise(conn,x)
            self.assertEqual(x["mobileSync"]["datasetId"],DATASET)
            self.assertEqual(x["mobileSync"]["receipts"][0]["revision"],12)
            self.assertEqual(x["mobileSync"]["receipts"][0]["receipt"],{"state":"applied","record":"budget-test"})
        finally:
            conn.close()
