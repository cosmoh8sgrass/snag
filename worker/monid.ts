import type { Receipt, Thread, Voice } from "../shared/types.ts";
import { cached } from "./cache.ts";
import type { Env } from "./env.ts";

export class MonidError extends Error {}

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

/**
 * One paid call through Monid. `maxCost` is a hard ceiling in USD: Monid refuses the call rather
 * than charge more, which is what lets a public demo run on a small prepaid balance.
 */
async function run(
  env: Env,
  call: { provider: string; endpoint: string; input: Record<string, unknown>; maxCost: number },
): Promise<{ output: unknown; usd: number }> {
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
    throw new MonidError("Monid could not complete this lookup.");
  return { output: result.output, usd: chargedUsd(result) };
}

const SEARCH = { provider: "scrapecreators", endpoint: "/reddit/search" };
const POST = { provider: "litescrape", endpoint: "/reddit/post" };
const NO_KEY = "Player comments need a Monid API key on the server.";

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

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
  const names: string[] = [];
  // A series name stands for this game only when it carries a number or is one distinctive word.
  if (/\d/.test(series) || (!series.includes(" ") && series.length >= 5)) names.push(series);
  if (subtitle.length >= 6) names.push(subtitle);
  names.push(full);
  return names;
}

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text);

type RedditPost = {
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

function toThread(post: RedditPost, names: string[]): Thread | undefined {
  const title = post.title?.trim();
  // Site-wide search drifts off topic, so a thread counts only when its title names the game.
  if (!title || post.over_18 || !names.some((name) => (" " + plain(title) + " ").includes(" " + plain(name) + " "))) return;
  const path = post.permalink ?? post.url?.replace(/^https?:\/\/[^/]+/, "") ?? "";
  if (!/^\/r\/[A-Za-z0-9_]{2,21}\/comments\/[a-z0-9]+\//.test(path)) return;
  return {
    title,
    url: "https://www.reddit.com" + path,
    source: "r/" + (post.subreddit ?? path.split("/")[2]),
    author: "u/" + (post.author ?? "[deleted]"),
    score: post.score ?? 0,
    replies: post.num_comments ?? 0,
    text: clip((post.selftext ?? "").replace(/\s+/g, " ").trim(), 420),
  };
}

/**
 * The thread to open first is one that asks the shopper's own question and drew many answers.
 * Search relevance alone often puts a long personal review with few replies on top.
 */
export function bestFirst(threads: Thread[], topic: string): Thread[] {
  const wanted = plain(topic).split(" ").filter((word) => word.length >= 4);
  const score = (thread: Thread) => {
    const title = plain(thread.title);
    return (
      (wanted.some((word) => title.includes(word)) ? 2 : 0) +
      (thread.title.includes("?") ? 1 : 0) +
      Math.min(Math.log10(thread.replies + 1), 2.5)
    );
  };
  return threads
    .map((thread, index) => ({ thread, index, score: score(thread) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.thread);
}

/** Reddit threads about a game, found through Monid's ScrapeCreators search. */
export async function playerVoices(
  env: Env,
  game: string,
  topic: string,
): Promise<{ rows: Thread[]; receipts: Receipt[]; notice?: string }> {
  if (!env.MONID_API_KEY) return { rows: [], receipts: [], notice: NO_KEY };
  const names = spokenNames(game.slice(0, 120));
  const name = names[0];
  const query = ('"' + name + '" ' + topic).trim().slice(0, 160);
  const { value, hit } = await cached("threads-v2-" + query.toLowerCase(), 21600, async () => {
    const { output, usd } = await run(env, {
      ...SEARCH,
      input: { queryParams: { query, filter: "posts", sort: "relevance", timeframe: "year" } },
      maxCost: 0.004,
    });
    const posts = (output as { posts?: RedditPost[] } | null)?.posts ?? [];
    const threads = posts.map((post) => toThread(post, names)).filter((thread) => !!thread);
    // A thread nobody answered has nothing to quote.
    const answered = threads.filter((thread) => thread.replies >= 5);
    return { rows: bestFirst(answered.length ? answered : threads, topic).slice(0, 4), usd };
  });
  return {
    rows: value.rows,
    // A cached answer was paid for once; showing it again costs nothing.
    receipts: [{ label: "Reddit threads: " + name + (topic ? " · " + topic : ""), ...SEARCH, usd: hit ? 0 : value.usd, cached: hit }],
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

type PostComment = {
  author?: string | null;
  link?: string | null;
  content_html?: string | null;
  depth?: number | null;
  score?: number | null;
};

const THREAD_URL = /^https:\/\/www\.reddit\.com\/r\/[A-Za-z0-9_]{2,21}\/comments\/[a-z0-9]{1,20}\/[A-Za-z0-9_-]*\/?$/;

/** What people answered in one thread, read through Monid's Litescrape endpoint. */
export async function threadAnswers(
  env: Env,
  url: string,
): Promise<{ rows: Voice[]; receipts: Receipt[]; notice?: string }> {
  if (!env.MONID_API_KEY) return { rows: [], receipts: [], notice: NO_KEY };
  if (!THREAD_URL.test(url)) throw new MonidError("That is not a Reddit thread link.");
  const { value, hit } = await cached("answers-v2-" + url.toLowerCase(), 21600, async () => {
    const { output, usd } = await run(env, {
      ...POST,
      input: { queryParams: { url, limit: 30 } },
      maxCost: 0.001,
    });
    const page = output as { post?: { title?: string; subreddit?: string }; comments?: PostComment[] } | null;
    const source = "r/" + (page?.post?.subreddit ?? url.split("/")[4]);
    const rows = (page?.comments ?? [])
      .filter((comment) => (comment.depth ?? 0) === 0 && comment.link && comment.content_html)
      .map((comment) => ({ comment, text: htmlToText(comment.content_html!) }))
      // A one-word reply is not an opinion anyone can weigh.
      .filter(({ text }) => text.length >= 45 && !/^\[(deleted|removed)\]$/i.test(text))
      .slice(0, 8)
      .map(
        ({ comment, text }): Voice => ({
          text: clip(text, 420),
          author: (comment.author ?? "u/[deleted]").replace(/^\/?u\//, "u/"),
          score: comment.score ?? 0,
          url: comment.link!,
          source,
          title: page?.post?.title ?? "",
        }),
      );
    return { rows, usd };
  });
  return {
    rows: value.rows,
    receipts: [{ label: "Answers in the top thread", ...POST, usd: hit ? 0 : value.usd, cached: hit }],
  };
}
