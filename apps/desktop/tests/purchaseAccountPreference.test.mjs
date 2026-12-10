import test from "node:test";
import assert from "node:assert/strict";
import { resolvePurchaseAccount } from "../src/core/purchaseAccountPreference.ts";

const courant = { id: "courant", account_type: "current_account" };
const livret = { id: "livret", account_type: "livret_a" };
const crypto = { id: "crypto", account_type: "crypto_wallet" };
const pea = { id: "mon-pea", account_type: "pea" };
const cto = { id: "cto", account_type: "cto" };
const accounts = [courant, livret, crypto, cto, pea];

test("PEA comes first even if the account list starts with cash or crypto", () => {
  assert.equal(resolvePurchaseAccount(accounts, null, null), pea.id);
  assert.equal(resolvePurchaseAccount([livret, crypto, cto], null, null), cto.id);
  assert.equal(resolvePurchaseAccount([courant, livret], null, null), "");
});

test("last valid saved purchase is preferred; a choice in the form overrides it", () => {
  assert.equal(resolvePurchaseAccount(accounts, null, cto.id), cto.id);
  assert.equal(resolvePurchaseAccount(accounts, crypto.id, cto.id), crypto.id);
  assert.equal(resolvePurchaseAccount(accounts, "", cto.id), "");
});

test("a removed or out-of-scope account does not stay selected", () => {
  assert.equal(resolvePurchaseAccount(accounts, "deleted", "outside"), pea.id);
  assert.equal(resolvePurchaseAccount([courant, livret], null, pea.id), "");
});
