"""CI interoperability with the pinned Python implementation; test values only."""
import sys
from pathlib import Path

sys.path.insert(0, sys.argv[1])
from envelope_crypto import open_envelope, seal

PHRASE = "phrase de test interop Atlas"
PAYLOAD = {
    "version": 1,
    "datasetId": "e16a36d1-457a-4f20-8c4c-f7a17bcb9cdb",
    "deviceId": "5e8e8095-d779-4870-9621-8739340cc154",
    "operationId": "cf6b288f-2118-41bd-b563-414a4a232128",
    "mutation": {
        "type": "create_budget_operation",
        "payload": {
            "account": "Fictif", "date": "2026-12-11", "merchant": "Dépense confidentielle",
            "amountCents": -2199, "category": "Courses", "nature": "Variable"
        }
    }
}

target = Path(sys.argv[3])
if sys.argv[2] == "create":
    target.write_bytes(seal(PAYLOAD, PHRASE))
else:
    result = open_envelope(target.read_bytes(), PHRASE)
    assert result.pop("deviceId") and all(result[k] == PAYLOAD[k] for k in result)
    assert set(result) == set(PAYLOAD) - {"deviceId"}
    print("Swift→Python envelope verified")
