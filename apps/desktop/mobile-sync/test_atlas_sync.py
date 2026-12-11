import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from cryptography.exceptions import InvalidTag
from atlas_sync import FILENAME, atomic_write, dpapi, perform, publish, require_same_phrase
from export_atlas import sample


class SyncTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name).resolve()
        self.config = root / "settings.json"
        self.folder = root / "iCloudDrive" / "Perso"
        self.folder.mkdir(parents=True)
        self.db = root / "data.sqlite"
        self.copy = self.folder / FILENAME
        self.secret = "une phrase privée 123456"
        self.request = {"folder": str(self.folder), "phrase": self.secret}

    @staticmethod
    def publish_demo(db, folder, secret):
        return publish(db, folder, secret, snapshot=lambda _: sample())

    @staticmethod
    def fake_protector(value, decrypt=False):
        return value[5:][::-1] if decrypt else b"fake:" + value[::-1]

    def act(self, name, request=None):
        protector = dpapi if os.name == "nt" else self.fake_protector
        return perform(name, self.db, self.config, request or {}, protector, self.publish_demo)

    def test_setup_repeat_and_disable(self):
        self.assertTrue(self.act("configure", self.request)["enabled"])
        self.assertTrue(self.copy.read_bytes().startswith(b"ATLAS01"))
        require_same_phrase(self.folder, self.secret)
        self.assertNotIn(self.secret.encode("utf-8"), self.config.read_bytes())
        first = self.copy.read_bytes()
        self.assertTrue(self.act("publish")["enabled"])
        self.assertNotEqual(first, self.copy.read_bytes())
        require_same_phrase(self.folder, self.secret)
        self.assertFalse(self.act("disable")["enabled"])
        self.assertFalse(self.config.exists())
        self.assertTrue(self.copy.exists())
        self.assertFalse(self.act("publish")["enabled"])

    def test_wrong_phrase_and_atomic_failure_preserve_previous_copy(self):
        self.act("configure", self.request)
        old_file, old_config = self.copy.read_bytes(), self.config.read_bytes()
        with self.assertRaises(InvalidTag):
            self.act("configure", {**self.request, "phrase": "incorrect password!!!"})
        with patch("atlas_sync.os.replace", side_effect=PermissionError()):
            with self.assertRaises(PermissionError):
                self.act("publish")
        self.assertEqual(self.copy.read_bytes(), old_file)
        self.assertEqual(self.config.read_bytes(), old_config)
        self.assertEqual(list(self.folder.iterdir()), [self.copy])

    def test_no_fake_icloud_folder_after_failure(self):
        nonexistent = self.folder / "nonexistent"
        with self.assertRaises(FileNotFoundError):
            self.act("configure", {**self.request, "folder": str(nonexistent)})
        self.assertFalse(nonexistent.exists())
        self.assertFalse(self.config.exists())

    @unittest.skipUnless(os.name == "nt", "Windows DPAPI")
    def test_dpapi_uses_real_windows_key(self):
        raw = self.secret.encode("utf-8")
        protected = dpapi(raw)
        self.assertNotIn(raw, protected)
        self.assertEqual(dpapi(protected, True), raw)
        with self.assertRaises(OSError):
            dpapi(bytes(len(protected)), True)


if __name__ == "__main__":
    unittest.main()

class PackagedIntegrationTests(unittest.TestCase):
    @unittest.skipUnless(os.name == "nt" and os.environ.get("ATLAS_SYNC_EXE"), "Packaged Windows export")
    def test_published_snapshot_uses_committed_data_and_same_key(self):
        import json
        import sqlite3
        import subprocess
        from test_export import fixture

        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp).resolve()
            db = folder / "test.sqlite"
            config = folder / "prefs.json"
            with sqlite3.connect(db) as writer:
                writer.execute("PRAGMA journal_mode=WAL")
                fixture(writer)
            writer.close()
            observer = sqlite3.connect(db)
            v1 = observer.execute("PRAGMA data_version").fetchone()[0]
            invoke = lambda action, request=None: json.loads(subprocess.run(
                [os.environ["ATLAS_SYNC_EXE"], action, "--db", str(db), "--config", str(config)],
                input=json.dumps(request or {}) + "\n", text=True, capture_output=True,
                timeout=60, check=True).stdout)
            key = "phrase de test CI unique"
            self.assertTrue(invoke("configure", {"folder": str(folder), "phrase": key})["enabled"])
            output = folder / FILENAME
            first = output.read_bytes()
            # A committed write is visible across connections even when main DB uses WAL.
            with sqlite3.connect(db) as writer:
                writer.execute("UPDATE accounts SET cash_balance=321 WHERE id='b'")
            self.assertNotEqual(v1, observer.execute("PRAGMA data_version").fetchone()[0])
            self.assertTrue(invoke("publish")["enabled"])
            self.assertNotEqual(first, output.read_bytes())
            require_same_phrase(folder, key)
            import hashlib
            from cryptography.hazmat.primitives.ciphers.aead import AESGCM
            data = output.read_bytes()
            k = hashlib.pbkdf2_hmac("sha256", key.encode(), data[7:23], 600_000, dklen=32)
            snapshot = json.loads(AESGCM(k).decrypt(data[23:35], data[35:], b"ATLAS01"))
            self.assertEqual(next(a["cash"] for a in snapshot["accounts"] if a["id"] == "b"), 321)
            self.assertFalse(invoke("disable")["enabled"])
            self.assertFalse(config.exists())
            observer.close()
            writer.close()
