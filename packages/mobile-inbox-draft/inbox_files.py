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


def _valid_budget_link_ids(conn):
    """None means unreadable: do not advertise deletion until the guard is known."""
    import json
    if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='budget_balance_link'").fetchone():
        return set()
    try:
        row = conn.execute("SELECT payload FROM budget_balance_link WHERE id=1").fetchone()
        if not row:
            return set()
        payload = json.loads(row[0])
        applied = payload["applied"]
        if not isinstance(applied, list) or not all(isinstance(value, str) for value in applied):
            return None
        return set(applied)
    except (sqlite3.Error, TypeError, ValueError, KeyError):
        return None


def _budget_edit_records(conn):
    import json
    if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='budget_state'").fetchone():
        return {}
    budget = conn.execute("SELECT payload FROM budget_state WHERE id=1").fetchone()
    if not budget:
        return {}
    applied = _valid_budget_link_ids(conn)
    rows = json.loads(budget[0]).get("operations", [])
    out, duplicates = {}, set()
    for r in rows:
        if not isinstance(r, dict):
            continue
        key = r.get("id")
        if not isinstance(key, str) or not 1 <= len(key) <= 180:
            continue
        if key in out:
            duplicates.add(key)
            continue
        f = {name: r.get(name, "") if isinstance(r.get(name), str) else ""
             for name in ("note", "categoryOverride", "natureOverride")}
        # Send only the fields needed for optimistic reads, not extra imported bank data.
        if any(len(v) > 500 for v in f.values()):
            continue
        can_delete = (
            applied is not None and key not in applied and key.startswith("mobile-")
            and UUID.fullmatch(key[7:]) is not None
            and all(isinstance(r.get(k), str) for k in ("date","merchant","account"))
            and type(r.get("amountCents")) is int
        )
        entry = {"fields": f, "canDelete": can_delete}
        if can_delete:
            entry["deleteExpected"] = {**f, **{k:r[k] for k in ("date","merchant","account","amountCents")}}
        out[key] = entry
    for key in duplicates:
        out.pop(key, None)
    return out


def _portfolio_edit_records(conn):
    # Field names are the same in these authenticated records and operation JSON.
    accounts = {
        row[0]: {"fields": {"name":row[1],"accountType":row[2],"currency":row[3],"included":bool(row[4])}}
        for row in conn.execute("SELECT id,name,type,currency,include_in_net_worth FROM accounts ORDER BY id")
        if row[3]=="EUR"
    }
    tx = {}
    supported = {"buy","sell","deposit","withdrawal","transfer","dividend","fee"}
    keys = ("date","type","accountId","fromAccountId","toAccountId","securityId",
            "quantity","price","amount","fees","note")
    for row in conn.execute("""SELECT id,date,type,account_id,from_account_id,to_account_id,security_id,
                               quantity,price,amount,fees,note FROM transactions ORDER BY id"""):
        if row[2] not in supported:
            continue
        key = row[0]
        finance = not key.startswith("tx-budget-")
        tx[key] = {"fields":dict(zip(keys,row[1:])),"canEditFinancial":finance,"canDelete":finance}
    catalogue = [{"id":x[0],"name":x[1],"ticker":x[2]} for x in conn.execute(
        "SELECT id,name,ticker FROM securities ORDER BY name,id"
    )]
    return {"accountEditRecords":accounts,"transactionEditRecords":tx,"securityCatalogue":catalogue}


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
    extras["mobileSync"] = {"datasetId": row[0], "protocolVersion": 1, "receipts": receipts,
                            "features": ["budget_edit_v1"],
                            "budgetEditRecords": _budget_edit_records(conn)}
    # Older fixture-only snapshots may omit ledger tables and remain budget-only.
    tables = set(x[0] for x in conn.execute("SELECT name FROM sqlite_master WHERE type='table'"))
    if {"accounts","transactions","securities"} <= tables:
        extras["mobileSync"].update(_portfolio_edit_records(conn))
        extras["mobileSync"]["features"] += ["account_edit_v1","transaction_edit_v1"]
