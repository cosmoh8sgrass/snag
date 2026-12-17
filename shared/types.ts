/** How Steam prints money in one region, read off a formatted price. */
export type Money = { prefix: string; suffix: string; decimals: number };

export type Deck = "verified" | "playable" | "unsupported" | "unknown";

/** One store item. Prices are in major units (275 means ₹275) so OpenUI expressions can compare them. */
export type Game = {
  appId: number;
  name: string;
  url: string;
  image: string;
  capsule: string;
  blurb: string;
  free: boolean;
  /** False when the store shows no price (unreleased, delisted). */
  priced: boolean;
  price: number;
  basePrice: number;
  discount: number;
  saving: number;
  priceText: string;
  baseText: string;
  /** Unix seconds when the current discount ends. */
  saleEnds: number | null;
  reviewPct: number | null;
  reviewCount: number;
  reviewLabel: string;
  tags: string[];
  year: number | null;
  deck: Deck;
  developer: string;
};

export type Profile = {
  steamId: string;
  name: string;
  avatar: string;
  /** Sample profiles are not real Steam accounts. */
  sample: boolean;
};

export type Session = {
  profile: Profile;
  cc: string;
  money: Money;
  games: Game[];
  /** Wishlist size on Steam, which can exceed the games we loaded. */
  total: number;
  saleEnds: number | null;
};

/** One thing a player wrote, with a link back to where they wrote it. */
export type Voice = {
  text: string;
  author: string;
  score: number;
  url: string;
  /** The subreddit, as "r/name". */
  source: string;
  /** Title of the thread it was written in. */
  title: string;
};

/** A Reddit thread about a game. `text` is the opening post, which may be empty. */
export type Thread = Voice & { replies: number };

/** What one paid data call cost. Shown to the user on every screen. */
export type Receipt = {
  label: string;
  provider: string;
  endpoint: string;
  usd: number;
  cached: boolean;
};

export type ToolResult<T> = T & { receipts?: Receipt[] };

export type PriceHistory = {
  appId: number;
  /** Lowest price CheapShark has recorded across the stores it tracks, in USD. */
  lowestUsd: number | null;
  lowestDate: number | null;
  /** Today's Steam price in USD, so the two numbers compare. */
  steamUsd: number | null;
  atLowest: boolean;
};

export type Health = { llm: boolean; monid: boolean; model: string };

export type ScreenRequest = {
  question: string;
  steamId: string;
  sample: boolean;
  cc: string;
  budget: number;
  plan: number[];
  /** The screen the user is looking at, so follow-ups can build on it. */
  current?: { question: string; program: string; state: Record<string, unknown> };
};
