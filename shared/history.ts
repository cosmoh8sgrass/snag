import type { PriceHistory } from "./types.ts";

export const CHEAPSHARK = "https://www.cheapshark.com/api/1.0/";

/** The part of CheapShark's game record that the price check reads. */
export type CheapSharkGame = { cheapestPriceEver?: { price?: string; date?: number } };

export const noHistory = (appId: number): PriceHistory => ({
  appId,
  lowestUsd: null,
  lowestDate: null,
  steamUsd: null,
  atLowest: false,
});

/**
 * A game's lowest recorded price next to today's Steam price. CheapShark tracks USD only, so
 * `steamUsd` must be the US price, never the visitor's regional one.
 */
export function toHistory(appId: number, detail: CheapSharkGame, steamUsd: number | null): PriceHistory {
  const lowestUsd = detail.cheapestPriceEver?.price ? Number(detail.cheapestPriceEver.price) : null;
  return {
    appId,
    lowestUsd,
    lowestDate: detail.cheapestPriceEver?.date ?? null,
    steamUsd,
    // A cent of tolerance: stores round the same discount differently.
    atLowest: lowestUsd !== null && steamUsd !== null && steamUsd <= lowestUsd + 0.01,
  };
}
