import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import type { Game, Money, Receipt, Taste } from "../../shared/types";

/**
 * Every game the session has seen, keyed by app id. Components the model writes carry only an
 * app id; prices, reviews and art are looked up here, so a model can never invent a price.
 */
export class GameStore {
  private games = new Map<number, Game>();
  private missing = new Set<number>();
  private queue = new Set<number>();
  private listeners = new Set<() => void>();
  private version = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private load: (ids: number[]) => Promise<Game[]>) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  snapshot = () => this.version;

  get(appId: number): Game | undefined {
    return this.games.get(appId);
  }

  /** True once Steam has said it does not know this id, so cards stop showing a skeleton. */
  unknown(appId: number): boolean {
    return this.missing.has(appId);
  }

  /** Prices belong to one store region, so a new session starts from nothing. */
  reset() {
    this.games.clear();
    this.missing.clear();
    this.queue.clear();
    this.emit();
  }

  remember(games: Game[]) {
    let changed = false;
    for (const game of games) {
      if (!game || typeof game.appId !== "number") continue;
      this.games.set(game.appId, game);
      changed = true;
    }
    if (changed) this.emit();
  }

  /** Batches lookups: a screen with eight cards makes one request, not eight. */
  want(appId: number) {
    if (this.games.has(appId) || this.missing.has(appId) || this.queue.has(appId)) return;
    this.queue.add(appId);
    this.timer ??= setTimeout(() => void this.flush(), 30);
  }

  private async flush() {
    this.timer = undefined;
    const ids = [...this.queue];
    this.queue.clear();
    try {
      const games = await this.load(ids);
      const found = new Set(games.map((g) => g.appId));
      for (const id of ids) if (!found.has(id)) this.missing.add(id);
      this.remember(games);
    } catch {
      for (const id of ids) this.missing.add(id);
    }
    this.emit();
  }

  private emit() {
    this.version++;
    for (const listener of this.listeners) listener();
  }
}

export type Haul = {
  money: Money;
  /** The Steam store region prices are in, such as "US". */
  cc: string;
  /** Who wrote the open screen's OpenUI Lang, so a number's source names the right author. */
  writer: "model" | "planner" | "saved" | null;
  store: GameStore;
  plan: number[];
  /** The one budget every screen and the rail share. */
  budget: number;
  taste: Taste | null;
  togglePlan: (appId: number) => void;
  addToPlan: (appIds: number[]) => void;
  /** Makes these games the whole haul. The shopper can take it back. */
  replacePlan: (appIds: number[]) => void;
  /** Takes one game out of the haul and puts others in its place. */
  swap: (drop: number, add: number[]) => void;
  tool: <T>(name: string, args: Record<string, unknown>) => Promise<T & { receipts?: Receipt[] }>;
  /** Unix seconds when the sale ends, for countdowns. */
  saleEnds: number | null;
};

export const HaulContext = createContext<Haul | null>(null);

/** Opens what players say about a game, from any card on the screen. Null outside a screen. */
export const PlayersContext = createContext<((game: Game) => void) | null>(null);

export function useHaul(): Haul {
  const haul = useContext(HaulContext);
  if (!haul) throw new Error("Haul components must render inside HaulContext.");
  return haul;
}

/**
 * Looks a game up by id. The lookup waits a moment before asking the server: while a response
 * streams, a half-typed id such as 11453 is briefly visible and must not be fetched.
 */
export function useGame(appId: number): { game: Game | undefined; unknown: boolean } {
  const { store } = useHaul();
  useSyncExternalStore(store.subscribe, store.snapshot);
  const game = store.get(appId);
  useEffect(() => {
    if (game || !Number.isInteger(appId) || appId <= 0) return;
    const timer = setTimeout(() => store.want(appId), 350);
    return () => clearTimeout(timer);
  }, [appId, game, store]);
  return { game, unknown: !game && store.unknown(appId) };
}
