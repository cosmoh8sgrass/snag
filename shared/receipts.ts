import type { Receipt } from "./types.ts";

/**
 * What a lookup costs this time. A cached answer was paid for once and costs nothing now, but the
 * receipt still says what it cost then, so a shopper opening a stored answer sees what Monid charges.
 */
export function lookupCost(usd: number, cached: boolean): Pick<Receipt, "usd" | "cached" | "savedUsd"> {
  return cached ? { usd: 0, cached: true, savedUsd: usd } : { usd, cached: false };
}

export function receiptTotals(receipts: Receipt[]) {
  return {
    paid: receipts.reduce((sum, r) => sum + r.usd, 0),
    saved: receipts.reduce((sum, r) => sum + (r.cached ? (r.savedUsd ?? 0) : 0), 0),
    monid: receipts.filter((r) => r.monid).length,
    monidCached: receipts.filter((r) => r.monid && r.cached).length,
  };
}
