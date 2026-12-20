/** One row of a budget plan, in the order the picks were ranked: best first. */
export type FitItem = { id: number; price: number; pinned: boolean; skipped: boolean };

type PlanRow = { id: number; game?: { priced: boolean; free: boolean; price: number }; pinned: boolean; skipped: boolean };

/** The rows a plan can buy. A free game costs nothing, so it is always in; a game with no price yet cannot be bought. */
export function fitItems(rows: PlanRow[]): FitItem[] {
  return rows
    .filter((row) => row.game && (row.game.priced || row.game.free))
    .map((row) => ({ id: row.id, price: row.game!.priced ? row.game!.price : 0, pinned: row.pinned, skipped: row.skipped }));
}

// Beyond this many open picks the exact search is skipped for speed; a plan lists 8 to 12.
const EXACT_LIMIT = 14;

/**
 * Which picks to buy. Pinned picks are always in, even past the budget: a pin means "I am buying
 * this". What is left of the budget then goes to the set of other picks that ranks highest in
 * total, so two good games can beat one pricier game that would leave money unspent. Equal sets
 * go to the one that holds the higher-ranked picks.
 */
export function fit(items: FitItem[], budget: number): Set<number> {
  const chosen = new Set<number>();
  let left = Math.round(Math.max(budget, 0) * 100);
  for (const item of items)
    if (item.pinned && !item.skipped) {
      chosen.add(item.id);
      left -= Math.round(item.price * 100);
    }
  const open = items
    .map((item, index) => ({ id: item.id, cents: Math.round(item.price * 100), worth: items.length - index, item }))
    .filter((entry) => !entry.item.pinned && !entry.item.skipped && entry.cents <= left);
  if (!open.length) return chosen;

  const exact = open.slice(0, EXACT_LIMIT);
  let best = 0;
  let bestWorth = -1;
  for (let mask = 0; mask < 1 << exact.length; mask++) {
    let cents = 0;
    let worth = 0;
    for (let bit = 0; bit < exact.length && cents <= left; bit++)
      if (mask & (1 << bit)) {
        cents += exact[bit].cents;
        worth += exact[bit].worth;
      }
    if (cents > left) continue;
    // On a tie the lower mask wins only if it holds the earlier picks, which is what reversing bits compares.
    if (worth > bestWorth || (worth === bestWorth && earlier(mask, best, exact.length))) {
      best = mask;
      bestWorth = worth;
    }
  }
  for (let bit = 0; bit < exact.length; bit++)
    if (best & (1 << bit)) {
      chosen.add(exact[bit].id);
      left -= exact[bit].cents;
    }
  // Anything past the exact window is filled in order, as long as it still fits.
  for (const entry of open.slice(EXACT_LIMIT))
    if (entry.cents <= left) {
      chosen.add(entry.id);
      left -= entry.cents;
    }
  return chosen;
}

/** True when set `a` holds a higher-ranked pick than `b` at the first place they differ. */
function earlier(a: number, b: number, size: number): boolean {
  for (let bit = 0; bit < size; bit++) {
    const inA = !!(a & (1 << bit));
    const inB = !!(b & (1 << bit));
    if (inA !== inB) return inA;
  }
  return false;
}
