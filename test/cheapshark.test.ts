import assert from "node:assert/strict";
import { test } from "node:test";
import { CheapSharkError, priceHistory } from "../worker/cheapshark.ts";

test("a refused price lookup is tried again, not kept as a game with no record", async () => {
  const kept = new Map<string, Response>();
  const realFetch = globalThis.fetch;
  const realCaches = (globalThis as { caches?: unknown }).caches;
  Object.assign(globalThis, {
    caches: {
      default: {
        match: async (request: Request) => kept.get(request.url)?.clone(),
        put: async (request: Request, response: Response) => void kept.set(request.url, response),
      },
    },
  });
  let refusing = true;
  globalThis.fetch = async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("cheapshark") && refusing) return new Response("", { status: 429 });
    if (url.includes("steamAppID=")) return Response.json([{ gameID: "7" }]);
    if (url.includes("games?id=7")) return Response.json({ cheapestPriceEver: { price: "7.49", date: 1700000000 } });
    if (url.includes("GetTagList")) return Response.json({ response: { tags: [] } });
    return Response.json({ response: { store_items: [] } });
  };
  try {
    await assert.rejects(priceHistory(367520), CheapSharkError);
    refusing = false;
    assert.equal((await priceHistory(367520)).lowestUsd, 7.49);
  } finally {
    globalThis.fetch = realFetch;
    Object.assign(globalThis, { caches: realCaches });
  }
});
