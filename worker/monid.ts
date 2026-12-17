import type { Receipt, Voice } from "../shared/types";
import { cached } from "./cache";
import type { Env } from "./env";

export class MonidError extends Error {}

type RunResult = {
  status?: string;
  output?: unknown;
  errorCode?: string;
  providerResponse?: { httpStatus?: number };
  price?: { amount?: number | { value?: number } };
  billing?: { actualCost?: { value?: number; unit?: string } };
};

function chargedUsd(result: RunResult): number {
  const actual = result.billing?.actualCost;
  if (typeof actual?.value === "number")
    return actual.unit === "MICRO_DOLLAR" ? actual.value / 1_000_000 : actual.value;
  const listed = result.price?.amount;
  return typeof listed === "number" ? listed : (listed?.value ?? 0);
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

type RedditComment = {
  author?: string | null;
  body?: string | null;
  url?: string | null;
  score?: number | null;
  ups?: number | null;
  subreddit?: string | null;
  post?: { title?: string | null; subreddit?: string | null } | null;
};

function toVoice(comment: RedditComment): Voice | undefined {
  const text = comment.body?.replace(/\s+/g, " ").trim();
  if (!text || /^\[(deleted|removed)\]$/i.test(text) || !comment.url) return;
  // Very short replies carry no opinion, and walls of text do not fit a card.
  if (text.length < 60) return;
  const subreddit = comment.subreddit ?? comment.post?.subreddit ?? comment.url.match(/\/r\/([^/]+)/)?.[1];
  return {
    text: text.length > 420 ? text.slice(0, 417).trimEnd() + "…" : text,
    author: "u/" + (comment.author ?? "[deleted]"),
    score: comment.score ?? comment.ups ?? 0,
    url: comment.url,
    source: subreddit ? "r/" + subreddit : "Reddit",
    title: comment.post?.title ?? "",
  };
}

/** Reddit comments about a game, searched through Monid's ScrapeCreators endpoint. */
export async function playerVoices(
  env: Env,
  game: string,
  topic: string,
): Promise<{ rows: Voice[]; receipts: Receipt[]; notice?: string }> {
  const label = "Reddit comments: " + game + (topic ? " · " + topic : "");
  if (!env.MONID_API_KEY)
    return { rows: [], receipts: [], notice: "Player comments need a Monid API key on the server." };
  const query = (game + " " + topic).trim().slice(0, 120);
  const receipt = { label, provider: "scrapecreators", endpoint: "/reddit/search" };
  const { value, hit } = await cached("voices-v1-" + query.toLowerCase(), 21600, async () => {
    const { output, usd } = await run(env, {
      provider: receipt.provider,
      endpoint: receipt.endpoint,
      input: { queryParams: { query, filter: "comments", sort: "relevance" } },
      maxCost: 0.005,
    });
    const comments = (output as { comments?: RedditComment[] } | null)?.comments ?? [];
    const rows = comments.map(toVoice).filter((voice): voice is Voice => !!voice).slice(0, 8);
    return { rows, usd };
  });
  // A cached answer was paid for once; showing it again costs nothing.
  return { rows: value.rows, receipts: [{ ...receipt, usd: hit ? 0 : value.usd, cached: hit }] };
}
