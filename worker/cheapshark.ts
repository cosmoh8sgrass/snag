import type { PriceHistory } from "../shared/types.ts";
import { cached } from "./cache.ts";
import { getGames } from "./steam.ts";

// CheapShark refuses generic clients and asks for a descriptive User-Agent.
const HEADERS = { "User-Agent": "snag-sale-copilot/0.1 (+https://github.com/cosmoh8sgrass/snag)" };

export class CheapSharkError extends Error {}

// A refusal throws rather than reading as "no record", so it is not cached for an hour.
async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: HEADERS });
  if (!response.ok) throw new CheapSharkError("CheapShark answered " + response.status);
  return (await response.json()) as T;
}

/**
 * Lowest recorded price for a Steam app. CheapShark tracks USD only, so the comparison is made
 * against today's US Steam price, never against the visitor's regional price.
 */
export async function priceHistory(appId: number): Promise<PriceHistory> {
  const { value } = await cached("history-v2-" + appId, 3600, async () => {
    const empty: PriceHistory = { appId, lowestUsd: null, lowestDate: null, steamUsd: null, atLowest: false };
    const matches = await getJson<{ gameID?: string }[]>(
      "https://www.cheapshark.com/api/1.0/games?steamAppID=" + appId,
    );
    const gameId = matches[0]?.gameID;
    if (!gameId) return empty;
    const [detail, us] = await Promise.all([
      getJson<{ cheapestPriceEver?: { price?: string; date?: number } }>(
        "https://www.cheapshark.com/api/1.0/games?id=" + gameId,
      ),
      getGames([appId], "US"),
    ]);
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
