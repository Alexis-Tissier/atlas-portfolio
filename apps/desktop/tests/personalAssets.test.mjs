import test from "node:test";
import assert from "node:assert/strict";
import { parseEuroCents, vehicleTotal, propertyEquityCents, personalAssetsTotal } from "../src/core/personalAssets.ts";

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

test("property adds net equity, including negative equity, only when included", () => {
  const car = { id: 1, estimated_cents: 340_000, purchase_cents: 500_000, include_in_net_worth: true };
  const condo = { id: 1, estimated_cents: 21_500_001, mortgage_cents: 14_000_000, include_in_net_worth: true };
  const underwater = { id: 2, estimated_cents: 4_000_000, mortgage_cents: 4_300_000, include_in_net_worth: true };
  const excluded = { ...condo, id: 3, include_in_net_worth: false };
  assert.equal(propertyEquityCents(underwater), -300_000);
  assert.equal(personalAssetsTotal([car], [condo, underwater, excluded]), 75_400.01);
  assert.equal(personalAssetsTotal([car], [excluded]), 3_400);
});
