import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createParser } from "@openuidev/lang-core";
import type { Game, PriceHistory, ScreenRequest } from "../shared/types.ts";
import { findGames, overviewScreen, planScreen } from "../worker/planner.ts";

const spec = JSON.parse(readFileSync(new URL("../src/generated/spec.json", import.meta.url), "utf8"));

function game(appId: number, name: string, over: Partial<Game> = {}): Game {
  return {
    appId,
    name,
    url: "https://store.steampowered.com/app/" + appId,
    image: "",
    capsule: "",
    blurb: "",
    free: false,
    priced: true,
    price: 10,
    basePrice: 40,
    discount: 75,
    saving: 30,
    priceText: "$10.00",
    baseText: "$40.00",
    saleEnds: null,
    reviewPct: 96,
    reviewCount: 120_000,
    reviewLabel: "Overwhelmingly Positive",
    tags: ["Action Roguelike", "Indie"],
    year: 2020,
    deck: "verified",
    developer: "",
    ...over,
  };
}

const WISHLIST = [
  game(1, "Hades II", { discount: 40, price: 18, basePrice: 30, saving: 12 }),
  game(2, "Hades"),
  game(3, "Hollow Knight: Silksong", { discount: 25, price: 15, basePrice: 20, saving: 5 }),
  game(4, "Hollow Knight"),
  game(5, 'Say "Cheese"', { tags: [] }),
  game(6, "Full Price Game", { discount: 0, price: 40, saving: 0 }),
];

const ask = (question: string, budget = 60): ScreenRequest => ({
  question,
  steamId: "sample",
  sample: true,
  cc: "US",
  budget,
  plan: [],
});

const names = (question: string) => findGames(question, WISHLIST).map((g) => g.name);

test("a sequel named in a question is not also read as the first game", () => {
  assert.deepEqual(names("Is Hades II worth it, or should I wait?"), ["Hades II"]);
  assert.deepEqual(names("is hollow knight silksong any good"), ["Hollow Knight: Silksong"]);
});

test("games come back in the order the question mentions them", () => {
  assert.deepEqual(names("Compare Hollow Knight vs Hades II"), ["Hollow Knight", "Hades II"]);
  assert.deepEqual(names("Hades or Hollow Knight: Silksong?"), ["Hades", "Hollow Knight: Silksong"]);
});

const SCREENS: [string, string, string][] = [
  ["home", "", "DealGrid"],
  ["budget", "What should I buy with 500?", "BudgetPlanner"],
  ["verdict", "Is Hades II worth it, or should I wait?", "Verdict"],
  ["compare", "Compare Hades II vs Hollow Knight: Silksong", "Compare"],
  ["deals", "Find co-op games under 20", "Controls"],
  ["a name with quotes in it", 'Is Say "Cheese" worth it?', "Verdict"],
];

for (const [label, question, block] of SCREENS)
  test("the planner's " + label + " screen is valid OpenUI Lang", () => {
    const program = question ? planScreen(ask(question), WISHLIST) : overviewScreen(WISHLIST);
    const result = createParser(spec.schema, spec.root).parse(program);
    assert.ok(result.root, "no root component");
    assert.deepEqual(result.meta.errors, []);
    assert.deepEqual(result.meta.unresolved, []);
    assert.deepEqual(result.meta.orphaned, []);
    assert.ok(program.includes(block + "("), "expected a " + block + " block");
  });

test("a budget named in the question becomes the plan's starting budget", () => {
  assert.match(planScreen(ask("What should I buy with 1,500?", 60), WISHLIST), /^\$budget = 1500$/m);
  assert.match(planScreen(ask("Plan my haul", 60), WISHLIST), /^\$budget = 60$/m);
});

const record = (over: Partial<PriceHistory>): PriceHistory => ({
  appId: 1,
  lowestUsd: 18,
  lowestDate: Math.floor(Date.now() / 1000) - 90 * 86400,
  steamUsd: 18,
  atLowest: true,
  ...over,
});
const call = (history: PriceHistory[]) =>
  planScreen(ask("Is Hades II worth it?"), WISHLIST, history).match(/Verdict\(1, "(\w+)"/)?.[1];

test("the verdict follows the price record", () => {
  assert.equal(call([record({})]), "buy", "at the record low");
  assert.equal(call([record({ lowestUsd: 9, atLowest: false })]), "wait", "half the price three months ago");
  assert.equal(
    call([record({ lowestUsd: 9, atLowest: false, lowestDate: Math.floor(Date.now() / 1000) - 5 * 365 * 86400 })]),
    "buy",
    "a low from five years ago is not worth waiting for",
  );
});

test("a game players dislike is a skip, whatever the discount", () => {
  const disliked = [game(1, "Hades II", { reviewPct: 41, reviewLabel: "Mostly Negative", discount: 90 })];
  assert.match(planScreen(ask("Is Hades II worth it?"), disliked), /Verdict\(1, "skip"/);
});
