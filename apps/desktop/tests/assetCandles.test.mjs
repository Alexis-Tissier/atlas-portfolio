import test from "node:test";
import assert from "node:assert/strict";
import { completeCandles, exchangeDay } from "../src/core/assetCandles.ts";

test("only complete coherent market OHLC data are drawn, sorted in time", () => {
  const point = (timestamp, open, high, low, close) => ({ timestamp, open, high, low, close });
  assert.deepEqual(completeCandles([
    point(4, 12, 14, 11, 13), point(2, 10, 12, 11, 11), point(3, null, 14, 9, 12),
    point(1, 11, 12, 8, 10), point(5, 11, 10, 8, 12),
  ]), [point(1, 11, 12, 8, 10), point(4, 12, 14, 11, 13)]);
});

test("operation day is matched in the market's time zone", () => {
  assert.equal(exchangeDay(Date.parse("2026-12-10T00:10:00Z") / 1000, "America/New_York"), "2026-12-09");
  assert.equal(exchangeDay(Date.parse("2026-12-10T00:10:00Z") / 1000, "Invalid"), "2026-12-10");
});
