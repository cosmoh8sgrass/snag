import type { ToolSpec } from "@openuidev/lang-core";
import type { Game, Session } from "../shared/types.ts";
import { priceHistory } from "./cheapshark.ts";
import type { Env } from "./env.ts";
import { playerVoices, threadAnswers } from "./monid.ts";
import { findDeals, getGames, getWishlist, moneyFrom, resolveProfile, SteamError, type DealQuery } from "./steam.ts";

/** A wishlist anyone can try. Real store data, no Steam account needed. */
const SAMPLE_WISHLIST = [
  1145350, 1030300, 1086940, 1245620, 2379780, 1903340, 1091500, 632470, 1426210, 2001120, 548430,
  1174180, 753640, 526870, 1868140, 814380, 1687950, 1771300, 1145360, 367520, 504230, 646570,
  413150, 292030, 427520, 1966720, 553850, 1794680, 105600, 620,
];
const MAX_WISHLIST = 160;

const gameRow = {
  type: "object",
  properties: {
    appId: { type: "number" },
    name: { type: "string" },
    price: { type: "number", description: "Price now, in the shopper's currency" },
    basePrice: { type: "number" },
    discount: { type: "number", description: "Percent off, 0 when not on sale" },
    saving: { type: "number", description: "basePrice minus price" },
    reviewPct: { type: "number", description: "Percent of positive Steam reviews" },
    reviewCount: { type: "number" },
    tags: { type: "array", items: { type: "string" } },
    year: { type: "number" },
    deck: { type: "string", enum: ["verified", "playable", "unsupported", "unknown"], description: "Steam Deck status" },
  },
};

/** Printed into the system prompt so the model knows what a Query can fetch. */
export const TOOL_SPECS: ToolSpec[] = [
  {
    name: "wishlist",
    description:
      "Every game on the shopper's Steam wishlist with live prices. Takes no arguments. Use it with @Filter and @Sort for anything about the whole wishlist.",
    inputSchema: { type: "object", properties: {} },
    outputSchema: { type: "object", properties: { rows: { type: "array", items: gameRow } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "find_deals",
    description:
      "Searches the whole Steam store for games on sale right now. Use it for games that are not on the wishlist.",
    inputSchema: {
      type: "object",
      properties: {
        term: { type: "string", description: "Words to search for. Leave out to browse top sellers." },
        maxPrice: { type: "number", description: "Price cap in the shopper's currency" },
        tag: {
          type: "string",
          description: 'One Steam tag such as "Co-op", "Roguelike", "Cozy", "Open World", or two joined by a comma to require both: "Cozy, Co-op"',
        },
        minDiscount: { type: "number", description: "Minimum percent off" },
        minReview: { type: "number", description: "Minimum percent of positive reviews" },
        sort: { type: "string", enum: ["popular", "reviews", "discount", "price"] },
        limit: { type: "number", description: "How many rows, 12 by default, 30 at most" },
      },
    },
    outputSchema: { type: "object", properties: { rows: { type: "array", items: gameRow } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "player_voices",
    description:
      "Reddit threads where players discuss one game. Pass the rows to Quotes, which opens the top thread and shows what people answered. Each uncached call costs a fraction of a cent, so use at most one per screen.",
    inputSchema: {
      type: "object",
      properties: {
        game: { type: "string", description: "The game's name" },
        topic: { type: "string", description: 'What to look for, such as "worth it", "performance", "co-op"' },
      },
      required: ["game"],
    },
    outputSchema: {
      type: "object",
      properties: {
        rows: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              source: { type: "string", description: "The subreddit" },
              replies: { type: "number" },
              url: { type: "string" },
            },
          },
        },
      },
    },
    annotations: { readOnlyHint: true },
  },
];

export class ToolError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export type Shopper = { steamId: string; sample: boolean; cc: string };

export async function loadWishlist(shopper: Shopper): Promise<{ games: Game[]; total: number }> {
  const ids = shopper.sample ? SAMPLE_WISHLIST : await getWishlist(shopper.steamId);
  const games = await getGames(ids.slice(0, MAX_WISHLIST), shopper.cc);
  return { games, total: ids.length };
}

export async function openSession(input: string | null, cc: string): Promise<Session> {
  const sample = !input;
  const profile = sample
    ? { steamId: "sample", name: "Sample wishlist", avatar: "", sample: true }
    : await resolveProfile(input);
  const { games, total } = await loadWishlist({ steamId: profile.steamId, sample, cc });
  if (!games.length)
    throw new SteamError(
      "That wishlist is empty or private. In Steam, set Profile > Edit Profile > Privacy > Game details to Public.",
    );
  const ends = games.map((g) => g.saleEnds).filter((t): t is number => !!t);
  return {
    profile,
    cc,
    money: moneyFrom(games),
    games,
    total,
    // Most discounts end with the sale itself, so the commonest end time is the sale's.
    saleEnds: ends.length ? mode(ends) : null,
  };
}

function mode(values: number[]): number {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

export async function runTool(
  env: Env,
  name: string,
  args: Record<string, unknown>,
  shopper: Shopper,
): Promise<unknown> {
  switch (name) {
    case "wishlist": {
      const { games, total } = await loadWishlist(shopper);
      return { rows: games, total };
    }
    case "find_deals": {
      const sort = text(args.sort);
      const query: DealQuery = {
        term: text(args.term),
        maxPrice: number(args.maxPrice),
        tag: text(args.tag),
        minDiscount: number(args.minDiscount),
        minReview: number(args.minReview),
        sort: sort === "reviews" || sort === "discount" || sort === "price" ? sort : "popular",
        limit: number(args.limit),
      };
      return { rows: await findDeals(query, shopper.cc) };
    }
    case "player_voices": {
      const game = text(args.game);
      if (!game) throw new ToolError("player_voices needs a game name.");
      return playerVoices(env, game, text(args.topic) ?? "worth it");
    }
    case "thread_answers": {
      const url = text(args.url);
      if (!url) throw new ToolError("thread_answers needs a thread link.");
      return threadAnswers(env, url);
    }
    case "price_history": {
      const appId = number(args.appId);
      if (!appId || !Number.isInteger(appId)) throw new ToolError("price_history needs an app id.");
      return priceHistory(appId);
    }
    default:
      throw new ToolError("Unknown tool: " + name, 404);
  }
}
