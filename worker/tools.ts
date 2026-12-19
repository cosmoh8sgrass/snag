import type { ToolSpec } from "@openuidev/lang-core";
import type { Friend, Game, GiftRow, Session } from "../shared/types.ts";
import type { Env } from "./env.ts";
import { playerVoices, threadAnswers } from "./monid.ts";
import { findDeals, getGames, getWishlist, moneyFrom, resolveProfile, SteamError, type DealQuery } from "./steam.ts";
import { playerTake } from "./take.ts";
import { reviewVideos, videoMoments } from "./videos.ts";

/** A wishlist anyone can try. Real store data, no Steam account needed. */
const SAMPLE_WISHLIST = [
  1145350, 1030300, 1086940, 1245620, 2379780, 1903340, 1091500, 632470, 1426210, 2001120, 548430,
  1174180, 753640, 526870, 1868140, 814380, 1687950, 1771300, 1145360, 367520, 504230, 646570,
  413150, 292030, 427520, 1966720, 553850, 1794680, 105600, 620,
];
// A friend anyone can try the gift screen with. It shares a few games with the sample wishlist.
const SAMPLE_FRIEND = [
  1426210, 892970, 548430, 648800, 728880, 632360, 413150, 322330, 1313140, 588650, 1092790, 268910, 739630,
  1172620, 553850, 477160, 1145360,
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
    name: "friend_wishlist",
    description:
      "A friend's public Steam wishlist, their most wanted game first, priced in the shopper's region. For gifts and for games both people want. profile is the $variable a FriendPicker writes. Each row also has shelf, the list of groups it belongs to: \"Everything\", \"On sale\", \"We both want\" (also on the shopper's wishlist), \"Co-op for two\".",
    inputSchema: {
      type: "object",
      properties: { profile: { type: "string", description: "The friend's Steam profile link or name. Empty until the shopper types one." } },
    },
    outputSchema: {
      type: "object",
      properties: {
        rows: { type: "array", items: { ...gameRow, properties: { ...gameRow.properties, shelf: { type: "array", items: { type: "string" } } } } },
        friend: { type: "object", description: "Who was found, or null. Pass it to FriendPicker as it is." },
        problem: { type: "string", description: "Why the wishlist could not be read, or empty. Pass it to FriendPicker." },
      },
    },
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
  {
    name: "review_videos",
    description:
      "YouTube reviews of one game. Pass the rows to Reviews, which plays the best one and jumps to the moments that answer the question. Each uncached call costs a fraction of a cent, so use at most one per screen.",
    inputSchema: {
      type: "object",
      properties: {
        game: { type: "string", description: "The game's name" },
        topic: { type: "string", description: 'What to look for, such as "worth it", "steam deck", "co-op"' },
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
              channel: { type: "string" },
              views: { type: "number" },
              seconds: { type: "number", description: "Length of the video" },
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

/** The chips of the gift screen a friend's game shows under. */
export function shelves(game: Game, alsoMine: boolean): string[] {
  return [
    "Everything",
    ...(game.discount > 0 ? ["On sale"] : []),
    ...(alsoMine ? ["We both want"] : []),
    ...(game.tags.some((tag) => /co-?op/i.test(tag)) ? ["Co-op for two"] : []),
  ];
}

type FriendResult = { rows: GiftRow[]; friend: Friend | null; problem: string };

/** A friend's wishlist at the shopper's prices. A profile that cannot be read is an answer, not an error: the screen says why. */
async function friendWishlist(profile: string, shopper: Shopper): Promise<FriendResult> {
  try {
    const sample = profile.toLowerCase() === "sample";
    const friend = sample ? { steamId: "", name: "Sample friend", avatar: "" } : await resolveProfile(profile);
    const ids = sample ? SAMPLE_FRIEND : await getWishlist(friend.steamId);
    const [theirs, mine] = await Promise.all([getGames(ids.slice(0, MAX_WISHLIST), shopper.cc), loadWishlist(shopper)]);
    const wanted = new Set(mine.games.map((game) => game.appId));
    const rows = theirs.filter((game) => game.priced).map((game) => ({ ...game, shelf: shelves(game, wanted.has(game.appId)) }));
    if (!rows.length)
      return { rows: [], friend: null, problem: friend.name + "'s wishlist is empty or private. They can open it in Steam under Profile > Edit Profile > Privacy > Game details." };
    return {
      rows,
      friend: { name: friend.name, avatar: friend.avatar, total: ids.length, onSale: rows.filter((game) => game.discount > 0).length },
      problem: "",
    };
  } catch (error) {
    if (error instanceof SteamError) return { rows: [], friend: null, problem: error.message };
    throw error;
  }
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
    // Its own call, so the comments show as soon as they are read and never wait on the summary.
    case "thread_take": {
      const url = text(args.url);
      if (!url) throw new ToolError("thread_take needs a thread link.");
      const answers = await threadAnswers(env, url);
      return playerTake(env, { url, game: text(args.game) ?? "", topic: text(args.topic) ?? "" }, answers.rows);
    }
    case "review_videos": {
      const game = text(args.game);
      if (!game) throw new ToolError("review_videos needs a game name.");
      return reviewVideos(env, game, text(args.topic) ?? "worth it");
    }
    // Asked for by the Reviews component once a video is chosen, so the search shows first.
    case "video_moments": {
      const id = text(args.id);
      if (!id || !/^[\w-]{11}$/.test(id)) throw new ToolError("video_moments needs a YouTube video id.");
      return videoMoments(env, { id, game: (text(args.game) ?? "").slice(0, 120), topic: (text(args.topic) ?? "").slice(0, 60) });
    }
    case "friend_wishlist": {
      const profile = text(args.profile);
      if (!profile) return { rows: [], friend: null, problem: "" } satisfies FriendResult;
      return friendWishlist(profile.slice(0, 200), shopper);
    }
    default:
      throw new ToolError("Unknown tool: " + name, 404);
  }
}
