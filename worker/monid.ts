import { lookupCost } from "../shared/receipts.ts";
import type { Receipt, Thread, Voice } from "../shared/types.ts";
import { shared, WEEK } from "./cache.ts";
import type { Env } from "./env.ts";
import { nameMatches, spokenNames } from "./names.ts";
import { searchStore } from "./steam.ts";

export class MonidError extends Error {}

/** A lookup that failed on the provider's side, as opposed to a limit or a refused cost. */
class FailedLookup extends MonidError {}

type RunResult = {
  status?: string;
  output?: unknown;
  errorCode?: string;
  providerResponse?: { httpStatus?: number };
  price?: { amount?: { value?: number } };
  billing?: { reportedCost?: { value?: number; unit?: string } };
};

function chargedUsd(result: RunResult): number {
  const reported = result.billing?.reportedCost;
  if (typeof reported?.value === "number")
    return reported.unit === "MICRO_DOLLAR" ? reported.value / 1_000_000 : reported.value;
  return result.price?.amount?.value ?? 0;
}

type Call = { provider: string; endpoint: string; input: Record<string, unknown>; maxCost: number };

/**
 * One paid call through Monid. `maxCost` is a hard ceiling in USD: Monid refuses the call rather
 * than charge more, which is what lets a public demo run on a small prepaid balance.
 */
export async function run(env: Env, call: Call): Promise<{ output: unknown; usd: number }> {
  try {
    return await runOnce(env, call);
  } catch (error) {
    // Scrapers fail now and then on a page that reads fine a moment later, and the shopper would
    // see that as missing data. Limits and refused costs are not worth a second try.
    if (error instanceof FailedLookup) return runOnce(env, call);
    throw error;
  }
}

async function runOnce(env: Env, call: Call): Promise<{ output: unknown; usd: number }> {
  const response = await fetch("https://api.monid.ai/v1/run", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.MONID_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(call),
  });
  const result = (await response.json().catch(() => null)) as RunResult | null;
  const providerStatus = result?.providerResponse?.httpStatus ?? 200;
  if (response.status === 429 || providerStatus === 429)
    throw new MonidError("Monid's rate limit was reached. Try again in a minute.");
  if (response.status === 402 || result?.status === "BLOCKED" || result?.errorCode === "MAX_COST_EXCEEDED")
    throw new MonidError("The Monid balance or per-call limit stopped this lookup.");
  if (!response.ok || providerStatus >= 400 || result?.status !== "COMPLETED")
    throw new FailedLookup("Monid could not complete this lookup.");
  return { output: result.output, usd: chargedUsd(result) };
}

const SEARCH = { provider: "scrapecreators", endpoint: "/reddit/search" };
const POST = { provider: "litescrape", endpoint: "/reddit/post" };
const NO_KEY = "Player comments need a Monid API key on the server.";

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text);

export type RedditPost = {
  title?: string | null;
  selftext?: string | null;
  author?: string | null;
  subreddit?: string | null;
  score?: number | null;
  num_comments?: number | null;
  url?: string | null;
  permalink?: string | null;
  over_18?: boolean | null;
};

const squash = (text: string) => plain(text).replace(/ /g, "");
const GAMING_SUB = /gam(e|ing|er)|steam|playstation|ps[45]|xbox|nintendo|trophies/i;
const GAMING_WORD = /\b(games?|gaming|gameplay|playthrough|dlc|steam|ps[45]|xbox|co-?op|multiplayer)\b/i;

/**
 * Stray, Control and Prey are everyday words too, so a title can name the game and be about a
 * kitten. A thread counts when it sits in the game's own subreddit or a gaming one, or talks about a game.
 */
function talksAboutGames(post: RedditPost, subreddit: string, names: string[]): boolean {
  const sub = squash(subreddit);
  return (
    (sub.length >= 4 && names.some((name) => squash(name).includes(sub))) ||
    GAMING_SUB.test(subreddit) ||
    GAMING_WORD.test((post.title ?? "") + " " + (post.selftext ?? ""))
  );
}

const SEQUEL = /^(?:[2-9]|ii|iii|iv|vi{0,3}|ix|x)$/;

/**
 * True when a title names the game itself. "Hollow Knight Silksong" and "Hades 2" contain the
 * name but are other games, so the longer titles in `others` are blanked out first and a name
 * followed by a sequel number does not count.
 */
function namesGame(title: string, names: string[], others: string[]): boolean {
  let words = " " + plain(title) + " ";
  for (const other of others.map(plain).sort((a, b) => b.length - a.length))
    words = words.split(" " + other + " ").join(" # ");
  const list = words.trim().split(" ");
  return names.some((name) => {
    const wanted = plain(name).split(" ");
    for (let at = 0; at + wanted.length <= list.length; at++)
      if (wanted.every((word, i) => list[at + i] === word) && !SEQUEL.test(list[at + wanted.length] ?? "")) return true;
    return false;
  });
}

/**
 * A test for whether a title is about the game. `others` are store titles found for its name, such
 * as its sequels, whose own titles contain the name but are about a different game.
 */
export function aboutGame(game: string, others: string[] = []): (title: string) => boolean {
  const names = spokenNames(game);
  // The store lists the game itself too, under a title that may be longer than the name asked for.
  // Only an exact name counts: loosely, "Hollow Knight" would also match "Hollow Knight: Silksong".
  const self = others.find((title) => nameMatches(game, title, true));
  const longer = others
    .filter((title) => title !== self)
    .flatMap((title) => spokenNames(title))
    .filter((other) => names.every((name) => plain(other) !== plain(name)) && names.some((name) => (" " + plain(other) + " ").includes(" " + plain(name) + " ")));
  return (title) => namesGame(title, names, longer);
}

function toThread(post: RedditPost, names: string[], about: (title: string) => boolean, topic: string): Thread | undefined {
  const title = post.title?.trim();
  // Site-wide search drifts off topic, so a thread counts only when its title names the game.
  if (!title || post.over_18 || !about(title)) return;
  const path = post.permalink ?? post.url?.replace(/^https?:\/\/[^/]+/, "") ?? "";
  if (!/^\/r\/[A-Za-z0-9_]{2,21}\/comments\/[a-z0-9]+\//.test(path)) return;
  const subreddit = post.subreddit ?? path.split("/")[2];
  if (!talksAboutGames(post, subreddit, names)) return;
  return {
    title,
    url: "https://www.reddit.com" + path,
    source: "r/" + subreddit,
    author: "u/" + (post.author ?? "[deleted]"),
    score: post.score ?? 0,
    replies: post.num_comments ?? 0,
    text: clip((post.selftext ?? "").replace(/\s+/g, " ").trim(), 420),
    game: names[0],
    topic,
  };
}

const CONSOLE = /\b(switch|ps4|ps5|playstation|xbox|nintendo|mobile|ios|android|iphone)\b/;
const CONSOLE_SUBREDDIT = /^(nintendo|switch|ps4|ps5|playstation|xbox|iosgaming|androidgaming|mobilegaming)/i;
const PC = /\b(pc|steam|deck)\b/;
const ADD_ON = /\b(dlc|expansion|season pass)\b/;
// A thread about a pricier edition weighs its extras and price, though its answers still judge the game.
const EDITION = /\b(bundle|goty|(complete|deluxe|definitive|ultimate|gold|premium|anniversary|game of the year) edition)\b/;
// Subreddits about games in general, where a thread that names a game is about that game.
const GENERAL = new Set([
  "patientgamers", "gaming", "games", "truegaming", "steam", "pcgaming", "pcmasterrace", "steamdeck",
  "shouldibuythisgame", "gamingsuggestions", "gamesuggestions", "gamerecommendations", "indiegaming",
  "roguelites", "roguelikes", "metroidvania", "jrpg", "crpg", "cozygamers", "couchcoop", "gamedeals",
]);
// "Should I get it?" is the shopper's own question, whether or not the thread says "worth".
const BUYING = /\b(should i (get|buy|play)|buy(ing)? it|worth)\b/;

/**
 * The thread to open first is one that asks the shopper's own question and drew many answers.
 * Search relevance alone often puts a long personal review with few replies on top.
 */
export function bestFirst(threads: Thread[], topic: string): Thread[] {
  const wanted = plain(topic).split(" ").filter((word) => word.length >= 4);
  const askedAboutAddOn = ADD_ON.test(plain(topic));
  const askedAboutEdition = EDITION.test(plain(topic));
  // The shopper buys the game on Steam. A thread about a console port weighs that console's frame rate
  // and price, and one about a DLC weighs the DLC.
  const withoutName = (thread: Thread) => (" " + plain(thread.title) + " ").replace(" " + plain(thread.game) + " ", " ");
  const offTopic = (thread: Thread) => {
    const title = withoutName(thread);
    const console = (CONSOLE.test(title) || CONSOLE_SUBREDDIT.test(thread.source.slice(2))) && !PC.test(title);
    return console || (ADD_ON.test(title) && !askedAboutAddOn);
  };
  // Below a thread that asks about the game itself, but above one that does not ask the question at all.
  const otherEdition = (thread: Thread) => EDITION.test(withoutName(thread)) && !askedAboutEdition;
  // Players in the game's own subreddit talk about the game: r/celestegame, the series' r/Portal for Portal 2,
  // or r/RDR2. Another game's or product's subreddit uses the name for something else, such as Deadlock's
  // hero Celeste or the AYN Portal 2 handheld, and its answers are about that.
  const atHome = (thread: Thread) => {
    const name = plain(thread.game).replace(/ /g, "");
    const sub = plain(thread.source.slice(2)).replace(/ /g, "").replace(/(the)?game$/, "");
    const initials = plain(thread.game)
      .split(" ")
      .map((word) => (/^\d+$/.test(word) ? word : word[0]))
      .join("");
    const sequel = name.startsWith(sub) && sub.length >= 4 && /^(\d+|[ivx]+)$/.test(name.slice(sub.length));
    return sub === name || (initials.length >= 3 && sub === initials) || sequel;
  };
  const elsewhere = (thread: Thread) => !atHome(thread) && !GENERAL.has(thread.source.slice(2).toLowerCase());
  const asksToBuy = /\bworth\b/.test(plain(topic));
  const score = (thread: Thread) => {
    const title = plain(thread.title);
    return (
      (wanted.some((word) => title.includes(word)) || (asksToBuy && BUYING.test(title)) ? 2 : 0) +
      (thread.title.includes("?") ? 1 : 0) +
      Math.min(Math.log10(thread.replies + 1), 2.5) +
      (atHome(thread) ? 1 : 0) -
      (elsewhere(thread) ? 3 : 0) -
      (offTopic(thread) ? 3 : 0) -
      (otherEdition(thread) ? 1.5 : 0)
    );
  };
  return threads
    .map((thread, index) => ({ thread, index, score: score(thread) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.thread);
}

/**
 * The threads worth showing out of one page of search results. `others` are store titles that
 * contain the game's name, such as its sequels, whose threads are about a different game.
 */
export function gameThreads(posts: RedditPost[], game: string, topic: string, others: string[] = []): Thread[] {
  const names = spokenNames(game);
  const about = aboutGame(game, others);
  const threads = posts.map((post) => toThread(post, names, about, topic)).filter((thread) => !!thread);
  // A thread nobody answered has nothing to quote.
  const answered = threads.filter((thread) => thread.replies >= 5);
  return bestFirst(answered.length ? answered : threads, topic).slice(0, 4);
}

/** Reddit threads about a game, found through Monid's ScrapeCreators search. */
export async function playerVoices(
  env: Env,
  game: string,
  topic: string,
): Promise<{ rows: Thread[]; receipts: Receipt[]; notice?: string }> {
  if (!env.MONID_API_KEY) return { rows: [], receipts: [], notice: NO_KEY };
  const name = spokenNames(game.slice(0, 120))[0];
  const query = ('"' + name + '" ' + topic).trim().slice(0, 160);
  const { value, hit, ms } = await shared(env, "threads-v8-" + query.toLowerCase(), WEEK, async () => {
    const [{ output, usd }, listed] = await Promise.all([
      run(env, {
        ...SEARCH,
        input: { queryParams: { query, filter: "posts", sort: "relevance", timeframe: "year" } },
        maxCost: 0.004,
      }),
      // Sequels and spin-offs share the name, and the store knows which ones exist.
      searchStore(name, "US").catch(() => []),
    ]);
    const posts = (output as { posts?: RedditPost[] } | null)?.posts ?? [];
    return { rows: gameThreads(posts, game.slice(0, 120), topic, listed.map((item) => item.name)), usd };
  });
  return {
    // Rows were ranked when they were stored; ranking them again applies today's rules without a new search.
    rows: bestFirst(value.rows, topic),
    receipts: [{ label: "Reddit threads: " + name + (topic ? " · " + topic : ""), ...SEARCH, ...lookupCost(value.usd, hit), monid: true, ms }],
  };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function htmlToText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
      const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : " ";
    })
    // A pasted address is noise inside a quote; the thread itself is one tap away.
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type PostComment = {
  author?: string | null;
  link?: string | null;
  content_html?: string | null;
  depth?: number | null;
  score?: number | null;
};

const BOT = /^\/?(u\/)?(automoderator|[\w-]*[-_]bot)$/i;

/** The top-level comments of a thread that are worth reading as answers. */
export function playerAnswers(comments: PostComment[], source: string, title: string): Voice[] {
  return comments
    .filter((comment) => (comment.depth ?? 0) === 0 && comment.link && comment.content_html)
    // A subreddit's bot pins its rules on top of every thread. That is not a player talking.
    .filter((comment) => !BOT.test(comment.author ?? ""))
    .map((comment) => ({ comment, text: htmlToText(comment.content_html!) }))
    // A one-word reply is not an opinion anyone can weigh.
    .filter(({ text }) => text.length >= 45 && !/^\[(deleted|removed)\]$/i.test(text))
    .slice(0, 12)
    .map(
      ({ comment, text }): Voice => ({
        text: clip(text, 420),
        author: (comment.author ?? "u/[deleted]").replace(/^\/?u\//, "u/"),
        score: comment.score ?? 0,
        url: comment.link!,
        source,
        title,
      }),
    );
}

const THREAD_URL = /^https:\/\/www\.reddit\.com\/r\/[A-Za-z0-9_]{2,21}\/comments\/[a-z0-9]{1,20}\/[A-Za-z0-9_-]*\/?$/;

/** What people answered in one thread, read through Monid's Litescrape endpoint. */
export async function threadAnswers(
  env: Env,
  url: string,
): Promise<{ rows: Voice[]; receipts: Receipt[]; notice?: string }> {
  if (!env.MONID_API_KEY) return { rows: [], receipts: [], notice: NO_KEY };
  if (!THREAD_URL.test(url)) throw new MonidError("That is not a Reddit thread link.");
  const { value, hit, ms } = await shared(env, "answers-v4-" + url.toLowerCase(), WEEK, async () => {
    const { output, usd } = await run(env, {
      ...POST,
      input: { queryParams: { url, limit: 30 } },
      maxCost: 0.001,
    });
    const page = output as { post?: { title?: string; subreddit?: string }; comments?: PostComment[] } | null;
    const source = "r/" + (page?.post?.subreddit ?? url.split("/")[4]);
    return { rows: playerAnswers(page?.comments ?? [], source, page?.post?.title ?? ""), usd };
  });
  return {
    rows: value.rows,
    receipts: [{ label: "Answers in the top thread", ...POST, ...lookupCost(value.usd, hit), monid: true, ms }],
  };
}
