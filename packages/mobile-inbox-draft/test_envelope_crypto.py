import unittest
from cryptography.exceptions import InvalidTag
from envelope_crypto import MAGIC, seal, open_envelope


class CryptoTests(unittest.TestCase):
    def setUp(self):
        self.payload = {
            "version": 1,
            "datasetId": "11111111-1111-4111-8111-111111111111",
            "deviceId": "22222222-2222-4222-8222-222222222222",
            "operationId": "33333333-3333-4333-8333-000000000001",
            "mutation": {"type": "create_budget_operation",
                         "payload": {"merchant": "Courses test uniquement", "amountCents": -480}},
        }
        self.key = "phrase d’essai, pas privée"

    def test_roundtrip_and_randomization(self):
        a = seal(self.payload, self.key)
        b = seal(self.payload, self.key)
        self.assertNotEqual(a,b)
        self.assertTrue(a.startswith(MAGIC))
        self.assertNotIn(b"Courses test uniquement",a)
        self.assertEqual(open_envelope(a, self.key), self.payload)

    def test_reject_new_phrases_and_tampering(self):
        a = seal(self.payload, self.key)
        with self.assertRaises(InvalidTag):
            open_envelope(a, "another phrase for tests")
        with self.assertRaises(InvalidTag):
            open_envelope(a[:-1] + bytes([a[-1] ^ 64]), self.key)
        with self.assertRaises(ValueError):
            open_envelope(b"ATLAS01" + a[7:], self.key)

    def test_bound_and_numbers(self):
        with self.assertRaises(ValueError):
            seal({"invalid": float("nan")}, self.key)
        with self.assertRaises(ValueError):
            seal({"large": "a" * 70_000}, self.key)
