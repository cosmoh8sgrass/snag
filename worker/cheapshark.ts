import type { PriceHistory } from "../shared/types.ts";
import { CHEAPSHARK, noHistory, toHistory, type CheapSharkGame } from "../shared/history.ts";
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
 * Lowest recorded price for a Steam app, for the model to weigh. CheapShark refuses requests from
 * Cloudflare, so this only answers when the Worker runs elsewhere, such as in local development;
 * the price check on screen reads it from the shopper's browser instead.
 */
export async function priceHistory(appId: number): Promise<PriceHistory> {
  const { value } = await cached("history-v2-" + appId, 3600, async () => {
    const matches = await getJson<{ gameID?: string }[]>(CHEAPSHARK + "games?steamAppID=" + appId);
    const gameId = matches[0]?.gameID;
    if (!gameId) return noHistory(appId);
    const [detail, us] = await Promise.all([getJson<CheapSharkGame>(CHEAPSHARK + "games?id=" + gameId), getGames([appId], "US")]);
    return toHistory(appId, detail, us[0]?.priced ? us[0].price : null);
  });
  return value;
}
