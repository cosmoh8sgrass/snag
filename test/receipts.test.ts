import assert from "node:assert/strict";
import { test } from "node:test";
import { lookupCost, receiptTotals } from "../shared/receipts.ts";
import type { Receipt } from "../shared/types.ts";

const line = (label: string, usd: number, cached: boolean, monid = true): Receipt => ({
  label,
  provider: "p",
  endpoint: "/e",
  monid,
  ...lookupCost(usd, cached),
});

test("a cached lookup is free now and still says what it cost the first time", () => {
  assert.deepEqual(lookupCost(0.00188, true), { usd: 0, cached: true, savedUsd: 0.00188 });
  assert.deepEqual(lookupCost(0.00188, false), { usd: 0.00188, cached: false });
});

test("a screen of cached lookups totals free, with what the cache saved", () => {
  const totals = receiptTotals([line("threads", 0.00188, true), line("answers", 0.0005, true), line("videos", 0.0003, false), line("summary", 0, false, false)]);
  assert.equal(totals.paid, 0.0003);
  assert.equal(Number(totals.saved.toFixed(5)), 0.00238);
  assert.equal(totals.monid, 3);
  assert.equal(totals.monidCached, 2);
});
