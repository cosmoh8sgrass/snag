import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Read as text: the module imports the generated spec as JSON, which plain Node will not load without an attribute.
const source = readFileSync(new URL("../worker/prompt.ts", import.meta.url), "utf8");

test("no example title writes a money amount without its currency sign", () => {
  // The model copies the examples' style: one titled "A 3,000 haul" taught it to write "A 60 haul" for a $60 budget.
  const titles = [...source.matchAll(/Screen\("([^"]*)"/g)].map((match) => match[1]);
  assert.ok(titles.length >= 5);
  for (const title of titles) assert.doesNotMatch(title, /(^|[^\p{Sc}\d,.])\d[\d,.]*/u, title);
});
