/** How Steam prints money in one region, read off a formatted price. */
/** How a region writes prices. `comma` is true where Steam writes cents after a comma, as in "17,39€". */
export type Money = { prefix: string; suffix: string; decimals: number; comma: boolean };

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
export type Thread = Voice & {
  replies: number;
  /** The game and the angle the search was for, so the answers can be summed up for that question. */
  game: string;
  topic: string;
};

/** One thing the answers in a thread agree on, with the comment it was drawn from. */
export type Point = { text: string; url: string; author: string };

/** The answers in a thread, sorted into reasons to buy and reasons to hold off. */
export type Take = { buy: Point[]; wait: Point[] };

/** A YouTube review of a game, found for the shopper's question. */
export type Video = {
  id: string;
  title: string;
  channel: string;
  views: number;
  /** Length in seconds. */
  seconds: number;
  /** How long ago it was posted, as YouTube says it: "1y ago". */
  posted: string;
  game: string;
  topic: string;
};

/** A moment in a review that bears on the shopper's question, with where it starts in the video. */
export type Moment = { at: number; text: string; side: "buy" | "wait" | "info" };

/** What the shopper told us they like. Every field is optional in spirit: "any" and [] mean no preference. */
export type Taste = {
  /** Steam tags they enjoy, such as "Roguelike". */
  tags: string[];
  play: "solo" | "co-op" | "any";
  length: "short" | "long" | "any";
  /** True when they play on a Steam Deck. */
  deck: boolean;
};

/** A friend's wishlist row: a game plus which chips of the gift screen it belongs under. */
export type GiftRow = Game & { shelf: string[] };

export type Friend = { name: string; avatar: string; total: number; onSale: number };

/** What one paid data call cost. Shown to the user on every screen. */
export type Receipt = {
  label: string;
  provider: string;
  endpoint: string;
  usd: number;
  cached: boolean;
  /** True when the call was made and paid for through Monid. */
  monid: boolean;
  /** How long the lookup took on the server, in milliseconds. */
  ms?: number;
  /** For a cached lookup, what it cost when it was first made. */
  savedUsd?: number;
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
  taste?: Taste;
  /** The screen the user is looking at, so follow-ups can build on it. */
  current?: { question: string; program: string; state: Record<string, unknown> };
};
