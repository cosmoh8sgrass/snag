import type { Game } from "../shared/types.ts";
import { getGames, searchStore } from "./steam.ts";

/** Lower case, letters and digits only. Apostrophes vanish so "Baldur's" and "baldurs" are one word. */
export const plain = (text: string) =>
  text.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

const EDITION = /\b(edition|cut|remastered|goty|game of the year|anniversary)\b/i;

/**
 * The names players use for a game, the likeliest first. "The Witcher 3: Wild Hunt - Complete
 * Edition" is "The Witcher 3" on Reddit, and "Hollow Knight: Silksong" is "Silksong", but never
 * "Hollow Knight", which is a different game.
 */
export function spokenNames(game: string): string[] {
  const full = game.replace(/[™®©]/g, "").split(/\s+[-–—]\s+/)[0].trim();
  const colon = full.indexOf(": ");
  if (colon < 0) return [full];
  const series = full.slice(0, colon).trim();
  const subtitle = full.slice(colon + 2).trim();
  // "Sea of Stars: Sunset Edition" is still "Sea of Stars": the label names a version, not another game.
  if (EDITION.test(subtitle)) return [series, full];
  const names: string[] = [];
  // A series name stands for this game only when it carries a number or is one distinctive word.
  if (/\d/.test(series) || (!series.includes(" ") && series.length >= 5)) names.push(series);
  if (subtitle.length >= 6) names.push(subtitle);
  names.push(full);
  return names;
}

/** Known games named in the question, in the order they are mentioned, and the question with them blanked out. */
function mentions(question: string, games: Game[]): { found: Game[]; rest: string } {
  let rest = " " + plain(question) + " ";
  const found: { game: Game; at: number }[] = [];
  // Longest names first, and each match is blanked out, so "Hades II" does not also count as "Hades".
  for (const game of [...games].sort((a, b) => b.name.length - a.name.length)) {
    const name = plain(game.name);
    const at = name.length > 2 ? rest.indexOf(" " + name + " ") : -1;
    if (at < 0) continue;
    found.push({ game, at });
    rest = rest.slice(0, at + 1) + "#".repeat(name.length) + rest.slice(at + 1 + name.length);
  }
  return { found: found.sort((a, b) => a.at - b.at).map((f) => f.game), rest };
}

/** Wishlist games named in the question, in the order they are mentioned. */
export const findGames = (question: string, games: Game[]): Game[] => mentions(question, games).found;

// Only a question about particular games is worth a store search: "find co-op games" names none.
const ABOUT_A_GAME =
  /worth|should i (buy|get|grab|wait)|wait (on|for)|lowest|good deal|cheaper|price|any good|what do (players|people)|reviews?|\bvs\b|versus|compare|\bor\b|tell me about|what about|how about|thoughts on|how (is|does|long)|steam deck/;

// Words that frame a question. They are trimmed from the ends of a phrase, never from its middle,
// so "It Takes Two" still searches as "takes two" and "Sea of Thieves" keeps its "of".
const FILLER = new Set(
  (
    "a an the is are was it its this that these those i me my we you your do does did can could should would will " +
    "buy buying get getting grab pick up wait waiting hold off on for at in of to or and vs versus with than from about " +
    "worth good great deal cheap cheaper cheapest low lowest ever price priced prices now today still yet really actually " +
    "compare comparing between which one better best what whats how tell say think thoughts players people reviews review " +
    "game games sale discount deeper bigger next summer winter steam deck run runs well any some please check history " +
    "has have been before again wishlist haul budget if so then just only also too not no yes more most much many " +
    "anything something everything all under below over above less max around first instead long there here"
  ).split(" "),
);

const SOFT_BREAK = /\s(?:vs|versus|or|and|with|to|against)\s/;

function trimFiller(phrase: string): string {
  const words = phrase.split(" ").filter(Boolean);
  while (words.length && FILLER.has(words[0])) words.shift();
  while (words.length && FILLER.has(words[words.length - 1])) words.pop();
  // "60" on its own is a budget, not a game; "Portal 2" keeps its number.
  return words.some((word) => /[a-z]/.test(word)) && words.length <= 7 ? words.join(" ") : "";
}

/**
 * Phrases in the question that may name a game the wishlist does not hold. Each entry is one
 * phrase to try whole, followed by its parts to try when the whole phrase is not a game:
 * "ori and the blind forest" is one game, "elden ring and lies of p" is two.
 */
export function candidates(question: string, games: Game[]): { whole: string; parts: string[] }[] {
  if (!ABOUT_A_GAME.test(plain(question))) return [];
  // Sentence punctuation is lost by plain(), so the split happens on the raw text, name by name.
  const sentences = question.split(/[?!;]+|\.\s|,\s/);
  const found: { whole: string; parts: string[] }[] = [];
  for (const sentence of sentences) {
    const pieces = mentions(sentence, games).rest.split(/#+/);
    for (const piece of pieces) {
      const spaced = " " + piece.trim() + " ";
      const whole = trimFiller(spaced);
      const parts = SOFT_BREAK.test(spaced) ? spaced.split(SOFT_BREAK).map(trimFiller).filter(Boolean) : [];
      if (whole || parts.length) found.push({ whole, parts: parts.filter((part) => part !== whole) });
    }
  }
  return found;
}

const words = (text: string) => {
  const list = plain(text).split(" ").filter(Boolean);
  return list[0] === "the" ? list.slice(1) : list;
};

const EXTRAS = /\b(soundtrack|ost|artbook|art book|dlc|demo|playtest|season pass|upgrade|pack|bundle)\b/;

/**
 * True when a store result is the game the shopper meant. Store search matches loosely, so a
 * stray word such as "summer" must not turn into a verdict on "Summer in Mara": the phrase has
 * to be a name players use for the game, or make up at least half of its title.
 */
export function nameMatches(phrase: string, storeName: string, exactly = false): boolean {
  const asked = words(phrase);
  if (!asked.length) return false;
  if (EXTRAS.test(plain(storeName)) && !EXTRAS.test(plain(phrase))) return false;
  if (spokenNames(storeName).some((name) => words(name).join(" ") === asked.join(" "))) return true;
  if (exactly) return false;
  const title = words(storeName.replace(/[™®©]/g, ""));
  return asked.every((word) => title.includes(word)) && asked.length / title.length >= 0.5;
}

const MAX_SEARCHES = 4;
const MAX_FOUND = 2;

/**
 * Games the question names that are not on the wishlist, looked up in the store. Without this
 * "is Elden Ring worth it?" can only be answered for a shopper who already wishlisted it.
 */
export async function lookUp(question: string, games: Game[], cc: string): Promise<Game[]> {
  let searches = 0;
  const ids: number[] = [];
  const search = async (phrase: string): Promise<boolean> => {
    if (!phrase || searches >= MAX_SEARCHES || ids.length >= MAX_FOUND) return false;
    searches++;
    const results = await searchStore(phrase, cc).catch(() => []);
    // "Elden Ring" should land on the game itself even when a spin-off that contains its name is listed first.
    const hit =
      results.find((item) => nameMatches(phrase, item.name, true)) ?? results.find((item) => nameMatches(phrase, item.name));
    if (!hit) return false;
    if (!ids.includes(hit.appId)) ids.push(hit.appId);
    return true;
  };
  for (const { whole, parts } of candidates(question, games)) {
    if (await search(whole)) continue;
    for (const part of parts) await search(part);
  }
  if (!ids.length) return [];
  const known = new Map(games.map((game) => [game.appId, game]));
  const fetched = await getGames(ids.filter((id) => !known.has(id)), cc);
  const byId = new Map(fetched.map((game) => [game.appId, game]));
  return ids.map((id) => known.get(id) ?? byId.get(id)).filter((game): game is Game => !!game);
}
