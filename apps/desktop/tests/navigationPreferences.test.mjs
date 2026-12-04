import test from "node:test";
import assert from "node:assert/strict";
import {sanitizeFavorites,moveFavorite,toggleFavorite} from "../src/core/navigationPreferences.ts";
const pages=["Portefeuille","Budget","Positions","Paramètres","Transactions","Performance","Journal"];
test("default favorites, empty explicit selection and invalid stored values",()=>{
 assert.deepEqual(sanitizeFavorites(null,pages),["Portefeuille","Positions","Transactions","Performance","Budget"]);
 assert.deepEqual(sanitizeFavorites([],pages),[]);
 assert.deepEqual(sanitizeFavorites(["Budget","Budget","Unknown",7,"Paramètres"],pages),["Budget","Paramètres"]);
});
test("favorites can be reordered without losing or duplicating entries",()=>{
 assert.deepEqual(moveFavorite(["Budget","Positions","Journal"],"Positions",-1),["Positions","Budget","Journal"]);
 assert.deepEqual(moveFavorite(["Budget","Positions"],"Budget",-1),["Budget","Positions"]);
 assert.deepEqual(moveFavorite(["Budget","Positions"],"Positions",1),["Budget","Positions"]);
});
test("pinning appends, unpinning leaves remaining order unchanged",()=>{
 assert.deepEqual(toggleFavorite(["Budget","Positions"],"Journal"),["Budget","Positions","Journal"]);
 assert.deepEqual(toggleFavorite(["Budget","Positions"],"Budget"),["Positions"]);
});
