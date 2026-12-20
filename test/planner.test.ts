import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createParser } from "@openuidev/lang-core";
import type { Game, PriceHistory, ScreenRequest } from "../shared/types.ts";
import { findGames } from "../worker/names.ts";
import { overviewScreen, planScreen } from "../worker/planner.ts";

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
    const program = question ? planScreen(ask(question), WISHLIST) : overviewScreen(WISHLIST, WISHLIST.length);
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
  planScreen(ask("Is Hades II worth it?"), WISHLIST, { records: history }).match(/Verdict\(1, "(\w+)"/)?.[1];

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

const valid = (program: string) => {
  const result = createParser(spec.schema, spec.root).parse(program);
  assert.ok(result.root, "no root component");
  assert.deepEqual(result.meta.errors, []);
  assert.deepEqual(result.meta.unresolved, []);
  assert.deepEqual(result.meta.orphaned, []);
};

test("a game that is not on the wishlist still gets a verdict", () => {
  const program = planScreen(ask("Is Elden Ring worth it?"), WISHLIST, { others: [game(99, "Elden Ring")] });
  valid(program);
  assert.match(program, /Verdict\(99, "buy"/);
  assert.match(program, /PriceCheck\(99\)/);
});

test("a wishlist game can be compared with one that is not on it", () => {
  const program = planScreen(ask("Compare Hades vs Elden Ring"), WISHLIST, { others: [game(99, "Elden Ring")] });
  valid(program);
  assert.match(program, /Compare\(\[2, 99\]\)/);
});

const SHELF = [
  game(1, "Roguelike One"),
  game(2, "Roguelike Two"),
  game(3, "Puzzle Box", { tags: ["Puzzle", "Indie"], reviewPct: 93, reviewCount: 40_000, discount: 70 }),
  game(4, "Farm Days", { tags: ["Farming Sim", "Casual"], reviewPct: 90, reviewCount: 9000, discount: 30 }),
];
const picks = (program: string) => [...program.matchAll(/= Pick\((\d+),/g)].map((m) => Number(m[1]));

test("a taste moves the games that suit it to the front of the plan", () => {
  const plain = planScreen(ask("What should I buy with 500?"), SHELF);
  const suited = planScreen({ ...ask("What should I buy with 500?"), taste: { tags: ["Puzzle"], play: "any", length: "any", deck: false } }, SHELF);
  assert.notEqual(picks(plain)[0], 3);
  assert.equal(picks(suited)[0], 3);
  assert.match(suited, /p0 = Pick\(3, "Puzzle\. [^"]*In your taste\."/);
});

test("a game that cannot run on the shopper's Steam Deck is a skip", () => {
  const request = { ...ask("Is Hades II worth it?"), taste: { tags: [], play: "any" as const, length: "any" as const, deck: true } };
  const unsupported = [game(1, "Hades II", { deck: "unsupported" })];
  assert.match(planScreen(request, unsupported), /Verdict\(1, "skip", "It will not run on your Steam Deck"/);
  assert.match(planScreen(ask("Is Hades II worth it?"), unsupported), /Verdict\(1, "buy"/);
});

test("with a taste, the home screen opens on the games that suit it", () => {
  const taste = { tags: ["Action Roguelike"], play: "any" as const, length: "any" as const, deck: false };
  const program = overviewScreen(SHELF, SHELF.length, taste);
  valid(program);
  assert.match(program, /foryou = Shelf\("Picked for your taste", \[t0, t1\]\)/);
  assert.match(program, /\[foryou, stats, chart, grid, leads\]/);
  const plain = overviewScreen(SHELF, SHELF.length);
  assert.ok(!plain.includes("Picked for your taste"));
  assert.match(plain, /\[stats, grid, chart, leads\]/);
});

test("the home screen of a long wishlist says only its top was counted", () => {
  // A 5,673-game wishlist read "111 of 159 on your wishlist", as if Snag had miscounted it.
  const program = overviewScreen(SHELF, 5673);
  valid(program);
  assert.match(program, new RegExp('Screen\\("\\d+ of your top ' + SHELF.length + ' wishlist games are on sale"'));
  assert.match(program, /"of your top " \+ @Count\(list\.rows\) \+ ", 5,673 in all"/);
  assert.match(overviewScreen(SHELF, SHELF.length), /"of " \+ @Count\(list\.rows\) \+ " on your wishlist"/);
});

test("a haul check lists the haul and swaps a doubled-up game for a new kind", () => {
  const haul = [SHELF[0], SHELF[1], SHELF[3]];
  const program = planScreen({ ...ask("Check my haul", 100), plan: [1, 2, 4] }, SHELF, { haul });
  valid(program);
  assert.match(program, /HaulCheck\(\[h0, h1, h2\], \[s0\]\)/);
  assert.match(program, /h2 = HaulItem\(4, /);
  // Game 3 is the only wishlist game of a kind the haul does not hold yet.
  assert.match(program, /s0 = Swap\((1|2), \[3\], /);
  assert.match(program, /doubles up on Action Roguelike/);
});

test("a haul over budget is told what to let go, with nothing added", () => {
  const haul = [SHELF[0], SHELF[1], SHELF[3]];
  const program = planScreen({ ...ask("Check my haul", 15), plan: [1, 2, 4] }, SHELF, { haul });
  valid(program);
  assert.match(program, /"Your haul is over budget"/);
  assert.match(program, /s0 = Swap\(\d+, \[\], /);
});

test("an empty haul still gets a valid screen", () => {
  const program = planScreen(ask("Check my haul"), SHELF, { haul: [] });
  valid(program);
  assert.match(program, /HaulCheck\(\[\], \[\]\)/);
});

test("a gift question opens the friend picker on the right chip", () => {
  const gift = planScreen(ask("Pick a gift for a friend under 20"), SHELF);
  valid(gift);
  assert.match(gift, /^\$friend = ""$/m);
  assert.match(gift, /^\$cap = 20$/m);
  assert.match(gift, /^\$show = "Everything"$/m);
  assert.match(gift, /FriendPicker\("Their Steam profile link or name", \$friend, theirs\.friend, theirs\.problem\)/);

  const both = planScreen(ask("What co-op games do we both want? steamcommunity.com/id/somebody"), SHELF);
  valid(both);
  assert.match(both, /^\$friend = "steamcommunity\.com\/id\/somebody"$/m);
  assert.match(both, /^\$show = "Co-op for two"$/m);
});
