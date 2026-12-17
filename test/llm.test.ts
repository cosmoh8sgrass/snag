import assert from "node:assert/strict";
import { test } from "node:test";
import type { Env } from "../worker/env.ts";
import { completeText, LlmError } from "../worker/llm.ts";

const ENV = { LLM_BASE_URL: "https://llm.test/v1", LLM_MODEL: "thinker", LLM_API_KEY: "k" } as Env;

test("a reply the model ran out of room to write is a failure, not an empty answer", async () => {
  const real = globalThis.fetch;
  // What the gateway sent for a seven-comment thread: all 700 tokens went on thinking.
  globalThis.fetch = async () =>
    Response.json({
      choices: [{ finish_reason: "length", message: { content: "" } }],
      usage: { completion_tokens: 700, completion_tokens_details: { reasoning_tokens: 700 } },
    });
  try {
    await assert.rejects(completeText(ENV, [{ role: "user", content: "Sum this up." }], AbortSignal.timeout(1000), 700), LlmError);
  } finally {
    globalThis.fetch = real;
  }
});
