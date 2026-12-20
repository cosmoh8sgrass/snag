import assert from "node:assert/strict";
import { test } from "node:test";
import { dealCall } from "../shared/history.ts";
import type { PriceHistory } from "../shared/types.ts";

const now = Date.UTC(2026, 11, 21) / 1000;
const history = (steamUsd: number, lowestUsd: number, lowestDate: number | null): PriceHistory => ({
  appId: 1,
  steamUsd,
  lowestUsd,
  lowestDate,
  atLowest: steamUsd <= lowestUsd + 0.01,
});

test("a low from last month means waiting could pay off, and says by how much", () => {
  assert.deepEqual(dealCall(history(9.99, 8.16, Date.UTC(2026, 10, 25) / 1000), now), { kind: "recent", savingUsd: 1.83 });
});

test("a low from years ago says little about the next sale", () => {
  assert.equal(dealCall(history(4.99, 1.99, Date.UTC(2014, 5, 1) / 1000), now)?.kind, "old");
});

test("today's price at or within a few percent of the low is a buy on price", () => {
  assert.equal(dealCall(history(6.24, 6.24, Date.UTC(2026, 10, 25) / 1000), now)?.kind, "low");
  assert.equal(dealCall(history(6.49, 6.24, Date.UTC(2026, 10, 25) / 1000), now)?.kind, "near");
});

test("no prices, no call", () => {
  assert.equal(dealCall({ appId: 1, steamUsd: null, lowestUsd: null, lowestDate: null, atLowest: false }, now), null);
});
