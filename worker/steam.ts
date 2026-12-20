import type { Deck, Game, Money, Profile } from "../shared/types.ts";
import { cached } from "./cache.ts";

const HEADERS = { "User-Agent": "Mozilla/5.0 (compatible; snag/0.1)" };
const ASSETS = "https://shared.akamai.steamstatic.com/store_item_assets/";
const CHUNK = 40;

export class SteamError extends Error {}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: HEADERS });
  if (!response.ok) throw new SteamError("Steam answered " + response.status);
  return (await response.json()) as T;
}

type RawItem = {
  appid?: number;
  success?: number;
  visible?: boolean;
  name?: string;
  type?: number;
  is_free?: boolean;
  store_url_path?: string;
  tagids?: number[];
  reviews?: {
    summary_filtered?: { review_count?: number; percent_positive?: number; review_score_label?: string };
  };
  basic_info?: { short_description?: string; developers?: { name: string }[] };
  assets?: { asset_url_format?: string; header?: string; small_capsule?: string };
  release?: { steam_release_date?: number; original_steam_release_date?: number };
  platforms?: { steam_deck_compat_category?: number };
  best_purchase_option?: {
    final_price_in_cents?: string;
    original_price_in_cents?: string;
    formatted_final_price?: string;
    formatted_original_price?: string;
    discount_pct?: number;
    active_discounts?: { discount_end_date?: number }[];
  };
};

const DECK: Record<number, Deck> = { 3: "verified", 2: "playable", 1: "unsupported" };

async function tagNames(): Promise<Record<number, string>> {
  const { value } = await cached("tags-v1", 86400, async () => {
    const data = await getJson<{ response: { tags: { tagid: number; name: string }[] } }>(
      "https://api.steampowered.com/IStoreService/GetTagList/v1?language=english",
    );
    return Object.fromEntries(data.response.tags.map((t) => [t.tagid, t.name]));
  });
  return value;
}

/** Tag id for a tag name, so the model can ask for "Co-op" and Steam gets 1685. */
export async function tagId(name: string): Promise<number | undefined> {
  const wanted = name.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!wanted) return;
  for (const [id, label] of Object.entries(await tagNames()))
    if (label.toLowerCase().replace(/[^a-z0-9]/g, "") === wanted) return Number(id);
}

function toGame(raw: RawItem, tags: Record<number, string>): Game | undefined {
  if (!raw.appid || raw.success !== 1 || !raw.visible || !raw.name) return;
  const option = raw.best_purchase_option;
  const price = option?.final_price_in_cents ? Number(option.final_price_in_cents) / 100 : 0;
  const basePrice = option?.original_price_in_cents
    ? Number(option.original_price_in_cents) / 100
    : price;
  const asset = (file?: string) =>
    file && raw.assets?.asset_url_format
      ? ASSETS + raw.assets.asset_url_format.replace("${FILENAME}", file)
      : "";
  const reviews = raw.reviews?.summary_filtered;
  const released = raw.release?.original_steam_release_date ?? raw.release?.steam_release_date;
  return {
    appId: raw.appid,
    name: raw.name,
    url: "https://store.steampowered.com/" + (raw.store_url_path ?? "app/" + raw.appid),
    image: asset(raw.assets?.header),
    capsule: asset(raw.assets?.small_capsule),
    blurb: raw.basic_info?.short_description ?? "",
    free: !!raw.is_free,
    priced: !!option?.final_price_in_cents,
    price,
    basePrice,
    discount: option?.discount_pct ?? 0,
    saving: Math.round((basePrice - price) * 100) / 100,
    priceText: raw.is_free ? "Free" : (option?.formatted_final_price ?? ""),
    baseText: option?.formatted_original_price ?? option?.formatted_final_price ?? "",
    saleEnds: option?.active_discounts?.[0]?.discount_end_date ?? null,
    reviewPct: reviews?.review_count ? (reviews.percent_positive ?? null) : null,
    reviewCount: reviews?.review_count ?? 0,
    reviewLabel: reviews?.review_score_label ?? "",
    tags: (raw.tagids ?? []).map((id) => tags[id]).filter(Boolean).slice(0, 6),
    year: released ? new Date(released * 1000).getUTCFullYear() : null,
    deck: DECK[raw.platforms?.steam_deck_compat_category ?? 0] ?? "unknown",
    developer: raw.basic_info?.developers?.[0]?.name ?? "",
  };
}

/** Store data for many apps in one region. Order follows `ids`; unknown ids are dropped. */
export async function getGames(ids: number[], cc: string): Promise<Game[]> {
  const unique = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
  if (!unique.length) return [];
  const tags = await tagNames();
  const chunks: number[][] = [];
  for (let i = 0; i < unique.length; i += CHUNK) chunks.push(unique.slice(i, i + CHUNK));
  const loaded = await Promise.all(
    chunks.map(async (chunk) => {
      const { value } = await cached("items-v1-" + cc + "-" + chunk.join("."), 600, async () => {
        const input = {
          ids: chunk.map((appid) => ({ appid })),
          context: { language: "english", country_code: cc, steam_realm: 1 },
          data_request: {
            include_reviews: true,
            include_basic_info: true,
            include_tag_count: 6,
            include_assets: true,
            include_release: true,
            include_platforms: true,
          },
        };
        const data = await getJson<{ response: { store_items?: RawItem[] } }>(
          "https://api.steampowered.com/IStoreBrowseService/GetItems/v1?input_json=" +
            encodeURIComponent(JSON.stringify(input)),
        );
        return data.response.store_items ?? [];
      });
      return value;
    }),
  );
  const byId = new Map<number, Game>();
  for (const raw of loaded.flat()) {
    const game = toGame(raw, tags);
    if (game) byId.set(game.appId, game);
  }
  return unique.map((id) => byId.get(id)).filter((g): g is Game => !!g);
}

/** Reads the currency format off a price Steam already formatted, so any region works. */
export function moneyFrom(games: Game[]): Money {
  const sample = games.find((g) => g.priced && /\d/.test(g.priceText))?.priceText;
  const match = sample?.match(/^([^\d]*)([\d.,\s]+?)([^\d]*)$/);
  if (!match) return { prefix: "$", suffix: "", decimals: 2, comma: false };
  const fraction = match[2].match(/([.,])(\d{1,2})$/);
  return { prefix: match[1], suffix: match[3], decimals: fraction ? fraction[2].length : 0, comma: fraction?.[1] === "," };
}

function xmlField(xml: string, tag: string): string {
  const match = xml.match(new RegExp("<" + tag + ">(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</" + tag + ">"));
  return match ? match[1].trim() : "";
}

/** Accepts a profile URL, a vanity name or a 17-digit SteamID. Needs no API key. */
export async function resolveProfile(input: string): Promise<Profile> {
  const text = input.trim();
  const fromUrl = text.match(/steamcommunity\.com\/(id|profiles)\/([^/?#\s]+)/i);
  const kind = fromUrl ? fromUrl[1].toLowerCase() : /^\d{17}$/.test(text) ? "profiles" : "id";
  const handle = fromUrl ? fromUrl[2] : text;
  if (!/^[\w.-]{2,64}$/.test(handle)) throw new SteamError("That does not look like a Steam profile.");
  const { value } = await cached("profile-v1-" + kind + "-" + handle.toLowerCase(), 3600, async () => {
    const response = await fetch(
      "https://steamcommunity.com/" + kind + "/" + encodeURIComponent(handle) + "/?xml=1",
      { headers: HEADERS },
    );
    const xml = await response.text();
    const steamId = xmlField(xml, "steamID64");
    if (!/^\d{17}$/.test(steamId)) throw new SteamError("Steam has no profile with that name.");
    return {
      steamId,
      name: xmlField(xml, "steamID") || handle,
      avatar: xmlField(xml, "avatarMedium"),
      sample: false,
    } satisfies Profile;
  });
  return value;
}

/** App ids on a public wishlist, the owner's top priority first. */
export async function getWishlist(steamId: string): Promise<number[]> {
  const { value } = await cached("wishlist-v1-" + steamId, 300, async () => {
    const data = await getJson<{
      response: { items?: { appid: number; priority: number; date_added: number }[] };
    }>("https://api.steampowered.com/IWishlistService/GetWishlist/v1?steamid=" + steamId);
    const items = data.response.items ?? [];
    // Steam uses priority 0 for "not ranked", which should sort after every ranked game.
    const rank = (p: number) => (p > 0 ? p : Number.MAX_SAFE_INTEGER);
    return items
      .sort((a, b) => rank(a.priority) - rank(b.priority) || b.date_added - a.date_added)
      .map((item) => item.appid);
  });
  return value;
}

/** What the store lists for a name, best match first. Soundtracks and add-ons come back too. */
export async function searchStore(term: string, cc: string): Promise<{ appId: number; name: string }[]> {
  const words = term.trim().slice(0, 80);
  if (!words) return [];
  const { value } = await cached("storesearch-v1-" + cc + "-" + words.toLowerCase(), 21600, async () => {
    const data = await getJson<{ items?: { type?: string; id?: number; name?: string }[] }>(
      "https://store.steampowered.com/api/storesearch/?" + new URLSearchParams({ term: words, cc, l: "english" }),
    );
    return (data.items ?? [])
      .filter((item) => item.type === "app" && Number.isInteger(item.id) && !!item.name)
      .map((item) => ({ appId: item.id!, name: item.name! }));
  });
  return value;
}

export type DealQuery = {
  term?: string;
  maxPrice?: number;
  tag?: string;
  minDiscount?: number;
  minReview?: number;
  sort?: "popular" | "reviews" | "discount" | "price";
  limit?: number;
};

// Steam's own review sort puts a game with twelve perfect reviews first, so "reviews" is ranked here.
const SORTS: Record<NonNullable<DealQuery["sort"]>, string> = {
  popular: "",
  reviews: "",
  discount: "",
  price: "Price_ASC",
};

/** Share of positive reviews, weighted by how many players stand behind it. 0 to 1. */
export function reviewScore(game: Pick<Game, "reviewPct" | "reviewCount">): number {
  if (game.reviewPct === null) return 0;
  return (game.reviewPct / 100) * Math.min(Math.log10(game.reviewCount + 1) / 4, 1);
}

/** Games on sale right now. Steam's search page is the only keyless source that filters by price. */
export async function findDeals(query: DealQuery, cc: string): Promise<Game[]> {
  const limit = Math.min(Math.max(Math.round(query.limit ?? 12), 1), 30);
  const params = new URLSearchParams({
    specials: "1",
    infinite: "1",
    category1: "998",
    ignore_preferences: "1",
    cc,
    l: "english",
    start: "0",
    count: query.sort === "reviews" ? "100" : "60",
  });
  if (query.term?.trim()) params.set("term", query.term.trim().slice(0, 80));
  if (query.maxPrice && query.maxPrice > 0) params.set("maxprice", String(Math.ceil(query.maxPrice)));
  if (query.tag) {
    const names = query.tag.split(",").map((name) => name.trim()).filter(Boolean).slice(0, 3);
    const ids = await Promise.all(names.map(tagId));
    const known = ids.filter((id) => id !== undefined);
    if (known.length) params.set("tags", known.join(","));
    // A tag Steam does not have still means something as a search word, which beats ignoring it.
    const unknown = names.filter((_, i) => ids[i] === undefined);
    if (unknown.length && !params.has("term")) params.set("term", unknown.join(" ").slice(0, 80));
  }
  const sort = SORTS[query.sort ?? "popular"];
  if (sort) params.set("sort_by", sort);
  else if (!params.has("term")) params.set("filter", "topsellers");
  const { value: ids } = await cached("search-v1-" + params.toString(), 600, async () => {
    const data = await getJson<{ results_html?: string }>(
      "https://store.steampowered.com/search/results/?" + params.toString(),
    );
    // Bundles and packs list several ids in one attribute; a single id is a single game.
    return [...(data.results_html ?? "").matchAll(/data-ds-appid="(\d+)"/g)].map((m) => Number(m[1]));
  });
  let games = (await getGames(ids, cc)).filter((g) => g.priced && g.discount > 0);
  if (query.maxPrice && query.maxPrice > 0) games = games.filter((g) => g.price <= query.maxPrice!);
  if (query.minDiscount) games = games.filter((g) => g.discount >= query.minDiscount!);
  if (query.minReview) games = games.filter((g) => (g.reviewPct ?? 0) >= query.minReview!);
  if (query.sort === "discount") games.sort((a, b) => b.discount - a.discount);
  if (query.sort === "reviews") games.sort((a, b) => reviewScore(b) - reviewScore(a));
  return games.slice(0, limit);
}
