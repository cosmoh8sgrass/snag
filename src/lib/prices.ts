import { CHEAPSHARK, noHistory, toHistory, type CheapSharkGame } from "../../shared/history.ts";
import type { PriceHistory } from "../../shared/types.ts";
import { getGames } from "./api.ts";

const known = new Map<number, Promise<PriceHistory>>();

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("CheapShark answered " + response.status);
  return (await response.json()) as T;
}

async function load(appId: number): Promise<PriceHistory> {
  const matches = await getJson<{ gameID?: string }[]>(CHEAPSHARK + "games?steamAppID=" + appId);
  const gameId = matches[0]?.gameID;
  if (!gameId) return noHistory(appId);
  const [detail, us] = await Promise.all([
    getJson<CheapSharkGame>(CHEAPSHARK + "games?id=" + gameId),
    getGames([appId], "US"),
  ]);
  return toHistory(appId, detail, us[0]?.priced ? us[0].price : null);
}

/**
 * The lowest recorded price, read from the shopper's own browser. CheapShark refuses requests
 * from Cloudflare's servers, and its per-address rate limit then falls on each shopper separately.
 */
export function priceHistory(appId: number): Promise<PriceHistory> {
  const found = known.get(appId) ?? load(appId);
  known.set(appId, found);
  // A refusal is tried again on the next look, not remembered as the answer.
  found.catch(() => known.delete(appId));
  return found;
}
