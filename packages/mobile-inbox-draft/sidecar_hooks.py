"""Draft glue for the Windows exporter. No vendor/network calls. Not wired in 0.1.20."""
import base64
import json
from pathlib import Path
import sqlite3

from envelope_crypto import LIMIT
from inbox_files import advertise, incoming


def load_config(config: Path, protector):
    prefs = json.loads(config.read_text(encoding="utf-8"))
    folder = Path(prefs["folder"])
    phrase = protector(base64.b64decode(prefs["secret"], validate=True), True).decode("utf-8")
    return folder, phrase


def prepare_changes(db: Path, config: Path, protector, cursor=None):
    """Run on a single short-lived helper; user phrase stays in the helper process.

    Return verified JSON for a local trusted pipe only. Rust must apply domain,
    version and dependency checks and then issue receipts in the same commit.
    """
    folder, phrase = load_config(config, protector)
    conn = sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True, timeout=5)
    try:
        # Capability is enabled only by a separate local explicit Windows action.
        table = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mobile_sync_identity'").fetchone()
        row = conn.execute("SELECT dataset_id FROM mobile_sync_identity WHERE singleton=1").fetchone() if table else None
        if not row:
            return {"paired": False}
        lookup = lambda op: conn.execute("SELECT 1 FROM mobile_inbox WHERE operation_id=?", (op,)).fetchone() is not None
        packets, next_cursor, invalid = incoming(folder, phrase, row[0], lookup, cursor=cursor, limit=8)
        return {"paired":True,"packets":packets,"cursor":next_cursor,"invalid":invalid}
    finally:
        conn.close()


def extend_snapshot(conn: sqlite3.Connection, extras: dict) -> None:
    advertise(conn, extras)


def max_patch_reply():
    # Up to eight 64-KiB packets plus metadata. A small allowance covers JSON escaping;
    # caller MUST read stdout concurrently and reject replies exceeding the cap.
    return 1024 + 8 * 6 * LIMIT
