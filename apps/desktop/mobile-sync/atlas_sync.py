"""Private Windows exporter used by Atlas Desktop. No network or broker access."""
import argparse
import base64
import ctypes
import datetime
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.exceptions import InvalidTag
from export_atlas import MAGIC, MAX, encrypt, snapshot_from
from sidecar_hooks import extend_snapshot, prepare_changes

FILENAME = "Atlas-Perso.atlasenc"


class Blob(ctypes.Structure):
    _fields_ = [("size", ctypes.c_uint32), ("data", ctypes.POINTER(ctypes.c_ubyte))]


def dpapi(data: bytes, decrypt: bool = False) -> bytes:
    if os.name != "nt":
        raise RuntimeError("DPAPI unavailable")
    source = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
    original, result = Blob(len(data), source), Blob()
    crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    kernel32.LocalFree.restype = ctypes.c_void_p
    call = crypt32.CryptUnprotectData if decrypt else crypt32.CryptProtectData
    call.restype = ctypes.c_int
    try:
        # CRYPTPROTECT_UI_FORBIDDEN; do not set LOCAL_MACHINE. The Windows user is the scope.
        if not call(ctypes.byref(original), None, None, None, None, 1, ctypes.byref(result)):
            raise OSError("DPAPI refused")
        return ctypes.string_at(result.data, result.size)
    finally:
        ctypes.memset(source, 0, len(source))
        if result.data:
            ctypes.memset(result.data, 0, result.size)
            kernel32.LocalFree(result.data)


def atomic_write(path: Path, contents: bytes):
    # Same directory so replacement is atomic. Do not create a nonexistent iCloud directory.
    fd, pending = tempfile.mkstemp(prefix=".atlas-sync-", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(contents)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(pending, path)
    finally:
        if os.path.exists(pending):
            os.unlink(pending)


def timestamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def publish(db: Path, folder: Path, phrase: str, snapshot=snapshot_from):
    if not folder.is_absolute() or not folder.is_dir():
        raise FileNotFoundError("Choisis un dossier iCloud Drive existant.")
    dest = folder / FILENAME
    if dest.is_symlink() or (dest.exists() and not dest.is_file()):
        raise PermissionError("Le fichier de destination n’est pas un fichier ordinaire.")
    data = encrypt(snapshot(db), phrase)
    atomic_write(dest, data)
    return timestamp()


def require_same_phrase(folder, phrase):
    target = folder / FILENAME
    if not target.is_file():
        return
    with target.open("rb") as f:
        data = f.read(MAX + 1)
    if not (51 <= len(data) <= MAX) or not data.startswith(MAGIC):
        raise InvalidTag
    salt, nonce = data[7:23], data[23:35]
    derived = hashlib.pbkdf2_hmac("sha256", phrase.encode("utf-8"), salt, 600_000, dklen=32)
    AESGCM(derived).decrypt(nonce, data[35:], MAGIC)


def perform(action, db, config, request, protector=dpapi, publisher=publish, match=require_same_phrase):
    if action == "pull":
        if not config.is_file():
            return {"paired": False}
        return prepare_changes(db, config, protector, cursor=request.get("cursor"))
    if action == "publish_v2":
        def extend_with_local_preview(conn, extras):
            extend_snapshot(conn, extras)
            link = request.get("budgetLink")
            if isinstance(link, dict) and set(link) == {"settings", "preview"} and "mobileSync" in extras:
                extras["mobileSync"]["features"].append("budget_link_v1")
                extras["mobileSync"]["budgetLink"] = link
            market = request.get("marketTasks")
            if isinstance(market, dict) and set(market) <= {"quotes", "history"} and "mobileSync" in extras:
                extras["mobileSync"]["features"].append("market_maintenance_v1")
                extras["mobileSync"]["marketTasks"] = market
        publisher = lambda path, folder, phrase: publish(
            path, folder, phrase, snapshot=lambda path: snapshot_from(path, extend_with_local_preview))
    if action == "disable":
        config.unlink(missing_ok=True)
        return {"enabled": False}
    if action == "configure":
        phrase = request["phrase"]
        if not isinstance(phrase, str) or not (16 <= len(phrase) and len(phrase.encode("utf-8")) <= 1024):
            raise ValueError("invalid_phrase")
        folder = Path(request["folder"])
        if not folder.is_absolute() or not folder.is_dir():
            raise FileNotFoundError("invalid_folder")
        match(folder, phrase)
        saved = base64.b64encode(protector(phrase.encode("utf-8"))).decode("ascii")
        sent = publisher(db, folder, phrase)
        atomic_write(config, json.dumps({"folder": str(folder), "secret": saved}, ensure_ascii=False).encode("utf-8"))
        return {"enabled": True, "folder": str(folder), "lastPublished": sent}
    if not config.is_file():
        return {"enabled": False}
    prefs = json.loads(config.read_text(encoding="utf-8"))
    folder = Path(prefs["folder"])
    phrase = protector(base64.b64decode(prefs["secret"], validate=True), True).decode("utf-8")
    return {"enabled": True, "folder": str(folder), "lastPublished": publisher(db, folder, phrase)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("configure", "publish", "publish_v2", "pull", "disable"))
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--config", type=Path, required=True)
    args = parser.parse_args()
    try:
        raw = sys.stdin.buffer.readline(8192) if args.action in ("configure", "pull", "publish_v2") else b""
        request = json.loads(raw or b"{}")
        print(json.dumps(perform(args.action, args.db, args.config, request), ensure_ascii=True))
    except InvalidTag:
        print(json.dumps({"error": "Cette phrase ne déverrouille pas le fichier iCloud existant. Rien n’a été remplacé."}))
    except FileNotFoundError:
        print(json.dumps({"error": "Dossier iCloud ou base introuvable. Dernière copie conservée."}))
    except (PermissionError, OSError):
        print(json.dumps({"error": "Accès au dossier iCloud ou à la clé Windows indisponible. Réessaie depuis Atlas."}))
    except (sqlite3.Error, KeyError, TypeError, ValueError):
        print(json.dumps({"error": "Impossible de préparer la copie. Vérifie la phrase (16 caractères minimum) et le dossier."}))
    except Exception:
        print(json.dumps({"error": "L’export a échoué. Atlas conserve la dernière copie disponible."}))


if __name__ == "__main__":
    main()
