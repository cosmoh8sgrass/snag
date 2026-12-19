import assert from "node:assert/strict";
import { test } from "node:test";
import type { Env } from "../worker/env.ts";
import { run } from "../worker/monid.ts";

const env = { MONID_API_KEY: "test" } as Env;
const call = { provider: "mrscraper", endpoint: "/youtube/transcript", input: {}, maxCost: 0.002 };

/** Monid's answers in order, one per request. */
function monidAnswers(...bodies: unknown[]) {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify(bodies.shift()), { status: 200 })) as typeof fetch;
  return () => (globalThis.fetch = real);
}

test("a scraper failure is tried once more, and the second answer is used", async () => {
  const restore = monidAnswers(
    { status: "FAILED", providerResponse: { httpStatus: 502 } },
    { status: "COMPLETED", output: { segments: [{ start: 0, text: "hi" }] }, billing: { reportedCost: { value: 500, unit: "MICRO_DOLLAR" } } },
  );
  try {
    const result = await run(env, call);
    assert.deepEqual(result, { output: { segments: [{ start: 0, text: "hi" }] }, usd: 0.0005 });
  } finally {
    restore();
  }
});
