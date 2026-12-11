"""Draft Windows transport: input is untrusted until authenticated. No writes in this module."""
from pathlib import Path
import re
import sqlite3

from cryptography.exceptions import InvalidTag
from envelope_crypto import LIMIT, open_envelope

UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\Z")
INCOMING = "Atlas-Entrantes"
SUFFIX = ".atlasop"
MAX_PACKET = LIMIT + 52
MAX_PAGE = 32


def incoming(folder: Path, phrase: str, dataset_id: str, processed,
             cursor=None, limit: int = MAX_PAGE):
    """Return one bounded range and cursor. Invalid packets don't block further pages."""
    if not UUID.fullmatch(dataset_id) or not 1 <= limit <= MAX_PAGE:
        raise ValueError("invalid_scan")
    if cursor is not None and not UUID.fullmatch(cursor):
        raise ValueError("invalid_cursor")
    directory = folder / INCOMING
    if not directory.is_dir() or directory.is_symlink() or directory.resolve().parent != folder.resolve():
        return [], None, 0
    paths = []
    for path in directory.iterdir():
        if path.suffix != SUFFIX or not UUID.fullmatch(path.stem) or (cursor and path.stem <= cursor):
            continue
        if not path.is_symlink() and path.is_file():
            paths.append(path)
    paths.sort(key=lambda p: p.stem)
    packets = []
    unknown = 0
    for path in paths[:limit]:
        if processed(path.stem):
            continue
        try:
            with path.open("rb") as stream:
                raw = stream.read(MAX_PACKET + 1)
            packet = open_envelope(raw, phrase)
            if packet.get("operationId") != path.stem or packet.get("datasetId") != dataset_id:
                raise ValueError("wrong_link")
            packets.append(packet)
        except (OSError, InvalidTag, ValueError):
            unknown += 1
    return packets, paths[limit - 1].stem if len(paths) > limit else None, unknown


def advertise(conn: sqlite3.Connection, extras: dict):
    """Attach the opt-in dataset and recent receipts from one consistent SQLite snapshot."""
    import json
    if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mobile_sync_identity'").fetchone():
        return
    row = conn.execute("SELECT dataset_id FROM mobile_sync_identity WHERE singleton=1").fetchone()
    if not row:
        return
    receipts = [
        {"revision": revision, "deviceId": device, "operationId": op, "receipt": json.loads(receipt)}
        for revision, device, op, receipt in conn.execute(
            "SELECT revision,device_id,operation_id,receipt FROM mobile_inbox ORDER BY revision DESC LIMIT 500"
        )
    ]
    extras["mobileSync"] = {"datasetId": row[0], "protocolVersion": 1, "receipts": receipts}
