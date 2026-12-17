import assert from "node:assert/strict";
import { test } from "node:test";
import type { Game, Voice } from "../shared/types.ts";
import { kindOf, overlaps } from "../shared/haul.ts";
import { readTake } from "../worker/take.ts";
import { shelves } from "../worker/tools.ts";

const voice = (n: number): Voice => ({
  text: "comment " + n,
  author: "u/player" + n,
  score: n,
  url: "https://www.reddit.com/r/x/comments/1/t/c" + n + "/",
  source: "r/x",
  title: "Is it worth it?",
});
const VOICES = [voice(1), voice(2), voice(3)];

test("each point of a summary links to the comment it was drawn from", () => {
  const take = readTake('{"buy":[{"point":"The combat stays fresh for a long time.","from":2}],"wait":[{"point":"It still crashes on older cards.","from":3}]}', VOICES);
  assert.deepEqual(take, {
    buy: [{ text: "The combat stays fresh for a long time.", url: VOICES[1].url, author: "u/player2" }],
    wait: [{ text: "It still crashes on older cards.", url: VOICES[2].url, author: "u/player3" }],
  });
});

test("a point with no real comment behind it is dropped", () => {
  const take = readTake('{"buy":[{"point":"Made up.","from":9},{"point":"Real.","from":1}],"wait":[{"point":"No source."}]}', VOICES);
  assert.deepEqual(take, { buy: [{ text: "Real.", url: VOICES[0].url, author: "u/player1" }], wait: [] });
});

test("a summary wrapped in a code fence is still read, and anything else is no summary", () => {
  assert.equal(readTake('```json\n{"buy":[{"point":"Good.","from":1}],"wait":[]}\n```', VOICES)?.buy.length, 1);
  assert.equal(readTake("Sorry, I cannot help with that.", VOICES), null);
  assert.equal(readTake('{"buy":[],"wait":[]}', VOICES), null);
  assert.equal(readTake('{"buy":[{"point":"Cut off', VOICES), null);
});

const tagged = (name: string, tags: string[]) => ({ name, tags });

test("games that share a leading tag are flagged as the same kind", () => {
  const haul = [
    tagged("A", ["Action Roguelike", "Roguelite", "Indie"]),
    tagged("B", ["Adventure", "Roguelike", "Action Roguelike", "2D"]),
    tagged("C", ["Farming Sim", "Pixel Graphics", "RPG"]),
  ];
  const groups = overlaps(haul);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].kind, "Action Roguelike");
  assert.deepEqual(groups[0].games.map((game) => game.name), ["A", "B"]);
});

test("sharing one minor tag does not make two games the same kind", () => {
  const haul = [
    tagged("Knight", ["Metroidvania", "Souls-like", "Platformer"]),
    tagged("Portal", ["Singleplayer", "Puzzle", "First-Person", "Sci-fi", "Platformer"]),
  ];
  assert.deepEqual(overlaps(haul), []);
});

test("tags nearly every game carries do not make two games alike", () => {
  assert.deepEqual(overlaps([tagged("A", ["Indie", "Singleplayer", "Co-op"]), tagged("B", ["Indie", "Singleplayer", "Co-op"])]), []);
  assert.equal(kindOf(tagged("A", ["Indie", "Adventure", "Metroidvania"])), "Metroidvania");
});

test("a friend's game is filed under every chip it belongs to", () => {
  const game = { discount: 50, tags: ["Puzzle", "Online Co-Op"] } as Game;
  assert.deepEqual(shelves(game, true), ["Everything", "On sale", "We both want", "Co-op for two"]);
  assert.deepEqual(shelves({ discount: 0, tags: ["RPG"] } as Game, false), ["Everything"]);
});
