import assert from "node:assert/strict";
import { test } from "node:test";
import { priceHistory } from "../src/lib/prices.ts";

test("a refused price lookup in the browser is tried again, not remembered", async () => {
  const realFetch = globalThis.fetch;
  let refusing = true;
  globalThis.fetch = async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("cheapshark") && refusing) return new Response("", { status: 429 });
    if (url.includes("steamAppID=")) return Response.json([{ gameID: "7" }]);
    if (url.includes("games?id=7")) return Response.json({ cheapestPriceEver: { price: "7.49", date: 1700000000 } });
    return Response.json({ rows: [{ appId: 367520, priced: true, price: 7.49 }] });
  };
  try {
    await assert.rejects(priceHistory(367520));
    refusing = false;
    const history = await priceHistory(367520);
    assert.deepEqual([history.lowestUsd, history.steamUsd, history.atLowest], [7.49, 7.49, true]);
  } finally {
    globalThis.fetch = realFetch;
  }
});
