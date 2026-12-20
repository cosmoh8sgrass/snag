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

/**
 * What the record low says about buying today, apart from whether the game is good. A low from
 * years ago says little about the next sale; one from the last year or so says one may come.
 */
export type DealCall = { kind: "low" | "near" | "recent" | "old" | "undated"; savingUsd: number };

export function dealCall(history: PriceHistory, nowSeconds: number): DealCall | null {
  const { steamUsd, lowestUsd, lowestDate } = history;
  if (steamUsd === null || lowestUsd === null) return null;
  if (history.atLowest) return { kind: "low", savingUsd: 0 };
  const savingUsd = Math.round((steamUsd - lowestUsd) * 100) / 100;
  if (steamUsd <= lowestUsd * 1.05 + 0.01) return { kind: "near", savingUsd };
  if (lowestDate === null) return { kind: "undated", savingUsd };
  return { kind: nowSeconds - lowestDate < 400 * 86_400 ? "recent" : "old", savingUsd };
}
