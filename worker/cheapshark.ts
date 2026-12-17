import type { PriceHistory } from "../shared/types.ts";
import { cached } from "./cache.ts";
import { getGames } from "./steam.ts";

// CheapShark refuses generic clients and asks for a descriptive User-Agent.
const HEADERS = { "User-Agent": "haul-sale-copilot/0.1 (OpenUI buildathon project)" };

/**
 * Lowest recorded price for a Steam app. CheapShark tracks USD only, so the comparison is made
 * against today's US Steam price, never against the visitor's regional price.
 */
export async function priceHistory(appId: number): Promise<PriceHistory> {
  const { value } = await cached("history-v1-" + appId, 3600, async () => {
    const empty: PriceHistory = { appId, lowestUsd: null, lowestDate: null, steamUsd: null, atLowest: false };
    const lookup = await fetch("https://www.cheapshark.com/api/1.0/games?steamAppID=" + appId, {
      headers: HEADERS,
    });
    if (!lookup.ok) return empty;
    const matches = (await lookup.json()) as { gameID?: string }[];
    const gameId = matches[0]?.gameID;
    if (!gameId) return empty;
    const [detailResponse, us] = await Promise.all([
      fetch("https://www.cheapshark.com/api/1.0/games?id=" + gameId, { headers: HEADERS }),
      getGames([appId], "US"),
    ]);
    if (!detailResponse.ok) return empty;
    const detail = (await detailResponse.json()) as {
      cheapestPriceEver?: { price?: string; date?: number };
    };
    const lowestUsd = detail.cheapestPriceEver?.price ? Number(detail.cheapestPriceEver.price) : null;
    const steamUsd = us[0]?.priced ? us[0].price : null;
    return {
      appId,
      lowestUsd,
      lowestDate: detail.cheapestPriceEver?.date ?? null,
      steamUsd,
      // A cent of tolerance: stores round the same discount differently.
      atLowest: lowestUsd !== null && steamUsd !== null && steamUsd <= lowestUsd + 0.01,
    } satisfies PriceHistory;
  });
  return value;
}
