import assert from "node:assert/strict";
import { test } from "node:test";
import { fit, fitItems, type FitItem } from "../shared/fit.ts";

const item = (id: number, price: number, extra: Partial<FitItem> = {}): FitItem => ({ id, price, pinned: false, skipped: false, ...extra });
const ids = (set: Set<number>) => [...set].sort((a, b) => a - b);

test("two good picks beat one pricier pick that leaves money unspent", () => {
  // In rank order pick 1 is bought and 20 is left over; picks 2 and 3 together rank higher than 1 alone.
  assert.deepEqual(ids(fit([item(1, 40), item(2, 35), item(3, 25), item(4, 70), item(5, 70)], 60)), [2, 3]);
});

test("a pinned pick stays in and the rest is fitted around it", () => {
  assert.deepEqual(ids(fit([item(1, 40, { pinned: true }), item(2, 35), item(3, 15)], 60)), [1, 3]);
});

test("a pinned pick stays in even past the budget, and nothing else is added", () => {
  assert.deepEqual(ids(fit([item(1, 80, { pinned: true }), item(2, 5)], 60)), [1]);
});

test("a skipped pick is never bought, pinned or not", () => {
  assert.deepEqual(ids(fit([item(1, 10, { skipped: true }), item(2, 10, { pinned: true, skipped: true }), item(3, 10)], 60)), [3]);
});

test("equal sets go to the one with the higher-ranked pick", () => {
  // {1, 4} and {2, 3} are both worth 5 and both cost 50.
  assert.deepEqual(ids(fit([item(1, 30), item(2, 25), item(3, 25), item(4, 20)], 50)), [1, 4]);
});

test("everything is bought when everything fits", () => {
  assert.deepEqual(ids(fit([item(1, 10), item(2, 10), item(3, 10)], 60)), [1, 2, 3]);
});

test("a free game is always in the plan, even on no budget, and a game with no price yet never is", () => {
  // Seen on a real wishlist: a free game was faded out as "Does not fit this budget".
  const game = (priced: boolean, free: boolean, price: number) => ({ priced, free, price });
  const rows = [
    { id: 1, game: game(false, true, 0), pinned: false, skipped: false },
    { id: 2, game: game(false, false, 0), pinned: false, skipped: false },
    { id: 3, game: game(true, false, 40), pinned: false, skipped: false },
  ];
  assert.deepEqual(ids(fit(fitItems(rows), 60)), [1, 3]);
  assert.deepEqual(ids(fit(fitItems(rows), 0)), [1]);
});
