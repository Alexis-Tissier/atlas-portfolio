"""Experimental, not invoked by any released Atlas app. Standard AEAD wrapper."""
import hashlib
import json
import os
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

MAGIC = b"ATLASE01"
KDF_DOMAIN = b"atlas/mobile-inbox/v1\0"
LIMIT = 64 * 1024
ITERATIONS = 600_000


def derive_key(phrase: str, salt: bytes) -> bytes:
    secret = phrase.encode("utf-8")
    if len(phrase) < 16 or len(secret) > 1024 or len(salt) != 16:
        raise ValueError("invalid_key_material")
    return hashlib.pbkdf2_hmac("sha256", secret, KDF_DOMAIN + salt, ITERATIONS, dklen=32)


def seal(payload: dict, phrase: str) -> bytes:
    raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")
    if len(raw) > LIMIT:
        raise ValueError("oversized_operation")
    salt = os.urandom(16)
    nonce = os.urandom(12)
    return MAGIC + salt + nonce + AESGCM(derive_key(phrase, salt)).encrypt(nonce, raw, MAGIC)


def _unique_pairs(pairs):
    values = {}
    for key, value in pairs:
        if key in values:
            raise ValueError("duplicate_key")
        values[key] = value
    return values


def _reject_constant(_):
    raise ValueError("nonfinite_number")


def open_envelope(data: bytes, phrase: str) -> dict:
    header = len(MAGIC)
    if not (header + 16 + 12 + 16 <= len(data) <= header + 16 + 12 + 16 + LIMIT) or not data.startswith(MAGIC):
        raise ValueError("invalid_envelope")
    salt, nonce = data[header:header+16], data[header+16:header+28]
    raw = AESGCM(derive_key(phrase, salt)).decrypt(nonce, data[header+28:], MAGIC)
    payload = json.loads(raw, object_pairs_hook=_unique_pairs, parse_constant=_reject_constant)
    if not isinstance(payload, dict):
        raise ValueError("invalid_payload")
    return payload
