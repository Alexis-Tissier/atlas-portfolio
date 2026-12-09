import test from "node:test";
import assert from "node:assert/strict";
import { parseEuroCents, vehicleTotal } from "../src/core/personalAssets.ts";

test("vehicle values accept French money and preserve exact cents", () => {
  assert.equal(parseEuroCents("3 450,09"), 345009);
  assert.equal(parseEuroCents("5 000,5"), 500050);
  assert.equal(parseEuroCents("0"), 0);
  for (const invalid of ["", "-1", "3,500", "NaN", "1e9", "1000000001"]) {
    assert.equal(parseEuroCents(invalid), null);
  }
});

test("vehicle total uses only included estimates, not purchase prices", () => {
  assert.equal(vehicleTotal([]), 0);
  assert.equal(vehicleTotal([
    { id: 1, name: "Véhicule fictif", estimated_cents: 345009, purchase_cents: 510000, include_in_net_worth: true },
    { id: 2, name: "Deuxième véhicule", estimated_cents: 50001, purchase_cents: null, include_in_net_worth: true },
    { id: 3, name: "Véhicule exclu", estimated_cents: 101001, purchase_cents: 450000, include_in_net_worth: false },
  ]), 3950.10);
});
