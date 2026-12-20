import assert from "node:assert/strict";
import { test } from "node:test";
import type { Game } from "../shared/types.ts";
import { candidates, nameMatches, spokenNames } from "../worker/names.ts";

const WISHLIST = [{ appId: 1, name: "Hades II" } as Game, { appId: 2, name: "Hades" } as Game];
const phrases = (question: string) => candidates(question, WISHLIST).flatMap((c) => [c.whole, ...c.parts]).filter(Boolean);

test("a game the wishlist does not hold is picked out of the question", () => {
  assert.deepEqual(phrases("Is Elden Ring worth it, or should I wait?"), ["elden ring"]);
  assert.deepEqual(phrases("should i buy Baldur's Gate 3"), ["baldurs gate 3"]);
  assert.deepEqual(phrases("Is Portal 2 any good?"), ["portal 2"]);
});

test("two games in one question are tried together, then apart", () => {
  const [found] = candidates("Compare Elden Ring and Lies of P", WISHLIST);
  assert.equal(found.whole, "elden ring and lies of p");
  assert.deepEqual(found.parts, ["elden ring", "lies of p"]);
});

test("a wishlist game in the question is not searched for again", () => {
  assert.deepEqual(phrases("Is Hades II worth it, or should I wait?"), []);
  assert.deepEqual(phrases("Compare Hades vs Elden Ring"), ["elden ring"]);
});

test("a question that names no game costs no store search", () => {
  assert.deepEqual(phrases("Find co-op games under 15"), []);
  assert.deepEqual(phrases("What should I buy with 60?"), []);
  assert.deepEqual(phrases("Check my haul"), []);
});

test("a store result counts only when it is the game that was asked for", () => {
  assert.ok(nameMatches("elden ring", "ELDEN RING"));
  assert.ok(nameMatches("witcher 3", "The Witcher® 3: Wild Hunt"));
  assert.ok(nameMatches("baldurs gate 3", "Baldur's Gate 3"));
  assert.ok(!nameMatches("summer", "Summer in Mara"), "one stray word is not a game");
  assert.ok(!nameMatches("elden ring", "ELDEN RING Original Soundtrack"), "a soundtrack is not the game");
  assert.ok(!nameMatches("hades", "Hades II", true), "a sequel is not an exact match for the first game");
});

test("an edition after a colon does not hide the game's own name", () => {
  // Steam lists Sea of Stars as "Sea of Stars: Sunset Edition", next to "Infinite Space III: Sea of Stars".
  assert.ok(nameMatches("sea of stars", "Sea of Stars: Sunset Edition", true));
  assert.equal(spokenNames("Sea of Stars: Sunset Edition")[0], "Sea of Stars", "Reddit and YouTube are searched by this name");
});
