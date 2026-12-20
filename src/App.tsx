import { Renderer, type ActionEvent } from "@openuidev/react-lang";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isBroad } from "../shared/haul";
import { receiptTotals } from "../shared/receipts";
import type { Health, Receipt, Session, Taste } from "../shared/types";
import { callTool, getGames, getHealth, openSession, streamScreen } from "./lib/api";
import { formatMoney, timeLeft } from "./lib/format";
import { priceHistory } from "./lib/prices";
import { GameStore, HaulContext, type Haul } from "./library/context";
import { library } from "./library";
import { Icon } from "./library/parts";

type Screen = {
  id: number;
  question: string;
  program: string;
  streaming: boolean;
  source: "model" | "planner" | "saved" | null;
  notice: string;
  error: string;
  receipts: Receipt[];
  /** Lookups still on their way. The receipt shows them as they run. */
  running: Running[];
  /** $variables the shopper changed, so a follow-up knows what they are looking at. */
  state: Record<string, unknown>;
  /** Set once the shopper saves the screen, or when it was reopened from their saved screens. */
  savedKey?: string;
  savedAt?: number;
};

type Running = { id: number; label: string; via: string; started: number };

/** What the receipt says while a lookup runs, before its own line with the cost arrives. */
const RUNNING: Record<string, { label: string; via: string }> = {
  player_voices: { label: "Searching Reddit", via: "Monid · scrapecreators /reddit/search" },
  thread_answers: { label: "Reading the top thread", via: "Monid · litescrape /reddit/post" },
  thread_take: { label: "Summing up the answers", via: "the model" },
  review_videos: { label: "Searching YouTube reviews", via: "Monid · litescrape /youtube/search" },
  video_moments: { label: "Reading the review", via: "Monid · mrscraper /youtube/transcript" },
  find_deals: { label: "Searching the sale", via: "Steam" },
  friend_wishlist: { label: "Opening the friend's wishlist", via: "Steam" },
  price_history: { label: "Lowest recorded price", via: "CheapShark" },
};

const took = (ms: number) => (ms < 1000 ? ms + " ms" : (ms / 1000).toFixed(1) + " s");

/** Seconds since a lookup started, counting up while it runs. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, []);
  return <>{((now - since) / 1000).toFixed(1)} s</>;
}

/** A screen the shopper kept. Its program is replayed against live data, so the model does not write it again. */
type SavedScreen = {
  key: string;
  question: string;
  title: string;
  program: string;
  state: Record<string, unknown>;
  savedAt: number;
};
const MAX_SAVED = 8;

const titleOf = (program: string) => {
  const match = program.match(/^root = Screen\("((?:[^"\\]|\\.)*)"/m);
  return match ? match[1].replace(/\\(.)/g, "$1") : "";
};

const ago = (when: number) => {
  const minutes = Math.round((Date.now() - when) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes + " min ago";
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + " h ago";
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : days + " days ago";
};

const REGIONS: [string, string][] = [
  ["US", "United States"],
  ["IN", "India"],
  ["GB", "United Kingdom"],
  ["DE", "Eurozone"],
  ["CA", "Canada"],
  ["AU", "Australia"],
  ["BR", "Brazil"],
  ["JP", "Japan"],
  ["KR", "South Korea"],
  ["PL", "Poland"],
  ["TR", "Türkiye"],
  ["MX", "Mexico"],
];

/** Tools that cost nothing still get a receipt line, so the shopper sees where every number came from. */
const FREE_SOURCES: Record<string, { label: string; provider: string }> = {
  find_deals: { label: "Sale search", provider: "Steam" },
  friend_wishlist: { label: "Friend's wishlist", provider: "Steam" },
  price_history: { label: "Lowest recorded price", provider: "CheapShark" },
};

// Lookups the shopper's browser makes itself: CheapShark refuses requests from Cloudflare's servers.
const BROWSER_TOOLS: Record<string, (args: Record<string, unknown>) => Promise<unknown>> = {
  price_history: (args) => priceHistory(Number(args.appId)),
};

/** Every screen is built on this fetch, whether or not the screen itself asks for it again. */
const BASE_RECEIPT: Receipt = {
  label: "Wishlist and live prices",
  provider: "Steam",
  endpoint: "wishlist",
  usd: 0,
  cached: false,
  monid: false,
};

// Real Steam tags, offered when the wishlist itself does not suggest enough of them.
const COMMON_TASTES = [
  "Roguelike", "RPG", "Strategy", "Puzzle", "Open World", "Platformer", "Simulation", "Horror",
  "Metroidvania", "Souls-like", "Survival", "Deckbuilding", "City Builder",
];
const MAX_TASTE_TAGS = 5;

/** Kinds of game to offer on the taste panel: what this wishlist is made of first, then common ones. */
function tasteOptions(session: Session, chosen: string[]): string[] {
  const counts = new Map<string, number>();
  for (const game of session.games)
    for (const tag of game.tags) if (!isBroad(tag)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  const common = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([tag]) => tag);
  const all = [...new Set([...chosen, ...common.slice(0, 12), ...COMMON_TASTES])];
  // "Roguelike" already covers "Action Roguelike" and "Roguelite", so the narrower chip is left out.
  const covered = (tag: string) =>
    !chosen.includes(tag) &&
    all.some((other) => other !== tag && tag.toLowerCase().replace("roguelite", "roguelike").includes(other.toLowerCase()));
  return all.filter((tag) => !covered(tag)).slice(0, 16);
}

const tasteSummary = (taste: Taste) =>
  [
    ...taste.tags.slice(0, 2),
    taste.tags.length > 2 ? "+" + (taste.tags.length - 2) : "",
    taste.tags.length ? "" : taste.play === "any" ? "" : taste.play === "solo" ? "Solo" : "Co-op",
    taste.deck ? "Deck" : "",
  ]
    .filter(Boolean)
    .join(" · ");

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

// Lookups cost fractions of a cent, so the receipt needs five decimals to show them at all.
const usd = (amount: number) => "$" + amount.toFixed(5);

/** The budget a finished screen declares, e.g. when the shopper asked "what can I get for 500". */
const declaredBudget = (program: string) => {
  const match = program.match(/^\$budget\s*=\s*(\d+(?:\.\d+)?)\s*$/m);
  return match ? Number(match[1]) : null;
};

const saved = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem("haul." + key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
};
const save = (key: string, value: unknown) => {
  try {
    localStorage.setItem("haul." + key, JSON.stringify(value));
  } catch {
    // Private windows refuse storage; the session still works, it just is not remembered.
  }
};

/** A sensible starting budget in any currency: about the price of one big new game. */
function defaultBudget(session: Session): number {
  const prices = session.games.filter((g) => g.priced).map((g) => g.basePrice).sort((a, b) => b - a);
  const big = prices[Math.floor(prices.length * 0.1)] ?? 60;
  const magnitude = 10 ** Math.max(Math.floor(Math.log10(big)), 0);
  return Math.max(Math.round(big / magnitude) * magnitude, 1);
}

export function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState("");
  const [budget, setBudget] = useState(0);
  const [plan, setPlan] = useState<number[]>([]);
  const [screens, setScreens] = useState<Screen[]>([]);
  const [kept, setKept] = useState<SavedScreen[]>([]);
  const [activeId, setActiveId] = useState(0);
  const [showSource, setShowSource] = useState(false);
  const [taste, setTaste] = useState<Taste | null>(() => saved<Taste | null>("taste", null));
  const [tasteOpen, setTasteOpen] = useState(false);
  const [tasteAsked, setTasteAsked] = useState(() => saved("tasteAsked", false));
  const tasteRef = useRef(taste);
  tasteRef.current = taste;
  const nextId = useRef(1);
  const nextRun = useRef(1);
  const stream = useRef<AbortController | null>(null);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;
  const budgetRef = useRef(budget);
  budgetRef.current = budget;
  const planRef = useRef(plan);
  planRef.current = plan;
  const [undo, setUndo] = useState<{ plan: number[]; text: string } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stageRef = useRef<HTMLElement>(null);
  const trailRef = useRef<HTMLElement>(null);

  // Anything that takes games out of the haul can be taken back for a few seconds.
  const changePlan = useCallback((next: number[], text: string) => {
    setUndo({ plan: planRef.current, text });
    setPlan(next);
    clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setUndo(null), 8000);
  }, []);

  const store = useMemo(
    () => new GameStore((ids) => getGames(ids, sessionRef.current?.cc ?? "US")),
    [],
  );
  useSyncExternalStore(store.subscribe, store.snapshot);

  useEffect(() => {
    getHealth().then(setHealth, () => setHealth(null));
  }, []);

  const shopper = useMemo(
    () =>
      session
        ? { steamId: session.profile.steamId, sample: session.profile.sample, cc: session.cc }
        : null,
    [session],
  );

  const patch = useCallback((id: number, change: Partial<Screen> | ((s: Screen) => Partial<Screen>)) => {
    setScreens((list) =>
      list.map((s) => (s.id === id ? { ...s, ...(typeof change === "function" ? change(s) : change) } : s)),
    );
  }, []);

  const ask = useCallback(
    // `replace` rewrites an open screen in place, which is how the home screen follows a new taste.
    async (question: string, from?: Screen, replace?: number) => {
      const current = sessionRef.current;
      if (!current) return;
      stream.current?.abort();
      const controller = new AbortController();
      stream.current = controller;
      const id = replace ?? nextId.current++;
      let written = "";
      const screen: Screen = {
        id,
        question,
        program: "",
        streaming: true,
        source: null,
        notice: "",
        error: "",
        receipts: [],
        running: [],
        state: {},
      };
      setScreens((list) => {
        const settled = list.map((s) => (s.streaming ? { ...s, streaming: false } : s));
        return replace === undefined ? [...settled, screen] : settled.map((s) => (s.id === replace ? screen : s));
      });
      if (replace === undefined) setActiveId(id);
      try {
        const meta = await streamScreen(
          {
            question,
            steamId: current.profile.steamId,
            sample: current.profile.sample,
            cc: current.cc,
            budget: budgetRef.current,
            plan: planRef.current,
            taste: tasteRef.current ?? undefined,
            current:
              from && from.program && from.question
                ? { question: from.question, program: from.program, state: from.state }
                : undefined,
          },
          (program) => {
            written = program;
            patch(id, { program });
          },
          controller.signal,
        );
        patch(id, { streaming: false, ...meta });
        const asked = declaredBudget(written);
        if (asked !== null && asked > 0) setBudget(asked);
      } catch (error) {
        if (controller.signal.aborted) return patch(id, { streaming: false });
        patch(id, { streaming: false, error: error instanceof Error ? error.message : "Try again." });
      }
    },
    [patch],
  );

  const open = useCallback(
    async (profile: string | null, cc: string | null, first?: StarterKind) => {
      setOpening(true);
      setOpenError("");
      try {
        const next = await openSession(profile, cc);
        sessionRef.current = next;
        store.reset();
        store.remember(next.games);
        setSession(next);
        save("profile", profile);
        save("cc", next.cc);
        save("open", true);
        const key = next.profile.steamId + "." + next.cc;
        const startBudget = saved<number>("budget." + key, 0) || defaultBudget(next);
        setBudget(startBudget);
        budgetRef.current = startBudget;
        setPlan(saved<number[]>("plan." + next.profile.steamId, []));
        setKept(saved<SavedScreen[]>("saved." + key, []));
        setUndo(null);
        setScreens([]);
        const home = ask("");
        const question = first && starterQuestions(next, startBudget)[first];
        // The home screen is laid out first, so it stays the first tab behind the answer.
        if (question) void home.then(() => ask(question));
      } catch (error) {
        setOpenError(error instanceof Error ? error.message : "Could not open that wishlist.");
      } finally {
        setOpening(false);
      }
    },
    [ask, store],
  );

  // A reload lands back on the wishlist that was open, not on the welcome screen.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !saved("open", false)) return;
    restored.current = true;
    void open(saved<string | null>("profile", null), saved<string | null>("cc", null));
  }, [open]);

  // A saved haul can hold games found by sale search, which the wishlist fetch does not bring back.
  useEffect(() => {
    if (session) for (const id of plan) store.want(id);
  }, [plan, session, store]);

  useEffect(() => {
    if (!session) return;
    save("plan." + session.profile.steamId, plan);
  }, [plan, session]);
  useEffect(() => {
    if (session && budget > 0) save("budget." + session.profile.steamId + "." + session.cc, budget);
  }, [budget, session]);
  // A budget in one currency means nothing in another, so saved screens belong to one wishlist in one region.
  useEffect(() => {
    if (session) save("saved." + session.profile.steamId + "." + session.cc, kept);
  }, [kept, session]);

  const keep = useCallback((screen: Screen) => {
    const key = String(Date.now());
    const entry: SavedScreen = {
      key,
      question: screen.question,
      title: titleOf(screen.program) || screen.question,
      program: screen.program,
      state: screen.state,
      savedAt: Date.now(),
    };
    setKept((list) => [entry, ...list].slice(0, MAX_SAVED));
    patch(screen.id, { savedKey: key });
  }, [patch]);

  const unkeep = useCallback((key: string) => {
    setKept((list) => list.filter((entry) => entry.key !== key));
    setScreens((list) => list.map((s) => (s.savedKey === key ? { ...s, savedKey: undefined, savedAt: undefined } : s)));
  }, []);

  const reopen = useCallback((entry: SavedScreen) => {
    const open = screensRef.current.find((s) => s.savedKey === entry.key);
    if (open) return setActiveId(open.id);
    const id = nextId.current++;
    setScreens((list) => [
      ...list,
      {
        id,
        question: entry.question,
        program: entry.program,
        streaming: false,
        source: "saved",
        notice: "",
        error: "",
        receipts: [],
        running: [],
        state: entry.state,
        savedKey: entry.key,
        savedAt: entry.savedAt,
      },
    ]);
    setActiveId(id);
  }, []);

  const screen = screens.find((s) => s.id === activeId);
  const screensRef = useRef(screens);
  screensRef.current = screens;
  const screenRef = useRef<Screen | undefined>(screen);
  screenRef.current = screen;

  const tool = useCallback(
    async <T,>(name: string, args: Record<string, unknown>) => {
      if (!shopper) throw new Error("Open a wishlist first.");
      const target = screenRef.current?.id;
      const step = RUNNING[name];
      const run = { id: nextRun.current++, ...step, started: Date.now() };
      if (step && target !== undefined) patch(target, (s) => ({ running: [...s.running, run] }));
      const done = () => {
        if (step && target !== undefined) patch(target, (s) => ({ running: s.running.filter((r) => r.id !== run.id) }));
      };
      let result: T & { receipts?: Receipt[]; notice?: string };
      try {
        result = (
          BROWSER_TOOLS[name] ? await BROWSER_TOOLS[name](args) : await callTool<T>(name, args, shopper)
        ) as T & { receipts?: Receipt[]; notice?: string };
      } catch (error) {
        done();
        throw error;
      }
      const free = FREE_SOURCES[name];
      const lines: Receipt[] =
        result.receipts ??
        (free ? [{ ...free, endpoint: name, usd: 0, cached: false, monid: false, ms: Date.now() - run.started }] : []);
      if (target !== undefined && lines.length)
        patch(target, (s) => ({
          // The same lookup re-run by a filter is one line on the receipt, not twenty. If the screen
          // paid for it once, a later cached repeat does not turn that line into "cached".
          receipts: [
            ...s.receipts.filter((r) => !lines.some((l) => l.label === r.label)),
            ...lines.map((l) => s.receipts.find((r) => r.label === l.label && r.usd > 0 && l.usd === 0) ?? l),
          ],
        }));
      done();
      if (result.notice && target !== undefined) patch(target, { notice: result.notice });
      return result;
    },
    [patch, shopper],
  );

  const toolProvider = useMemo(
    () => ({
      wishlist: (args: Record<string, unknown>) => tool("wishlist", args),
      find_deals: (args: Record<string, unknown>) => tool("find_deals", args),
      friend_wishlist: (args: Record<string, unknown>) => tool("friend_wishlist", args),
      player_voices: (args: Record<string, unknown>) => tool("player_voices", args),
      review_videos: (args: Record<string, unknown>) => tool("review_videos", args),
    }),
    [tool],
  );

  const haul = useMemo<Haul | null>(
    () =>
      session
        ? {
            money: session.money,
            cc: session.cc,
            writer: screen?.source ?? null,
            store,
            plan,
            budget,
            taste,
            togglePlan: (appId) => {
              const list = planRef.current;
              if (!list.includes(appId)) return setPlan([...list, appId]);
              changePlan(list.filter((id) => id !== appId), "Removed " + (store.get(appId)?.name ?? "the game") + ".");
            },
            addToPlan: (ids) => setPlan((list) => [...list, ...ids.filter((id) => !list.includes(id))]),
            replacePlan: (ids) =>
              changePlan(ids, "Your haul is now " + (ids.length === 1 ? "this game." : "these " + ids.length + " games.")),
            swap: (drop, add) => {
              const list = planRef.current;
              const fresh = add.filter((id) => !list.includes(id));
              changePlan(
                list.includes(drop) ? list.flatMap((id) => (id === drop ? fresh : [id])) : [...list, ...fresh],
                "Swapped out " + (store.get(drop)?.name ?? "the game") + ".",
              );
            },
            tool,
            saleEnds: session.saleEnds,
          }
        : null,
    [budget, changePlan, plan, screen?.source, session, store, taste, tool],
  );

  // A new screen opens at its top, and its tab is brought into view in a long trail.
  useEffect(() => {
    stageRef.current?.scrollTo(0, 0);
    window.scrollTo(0, 0);
    const trail = trailRef.current;
    const tab = trail?.querySelector<HTMLElement>('[aria-current="true"]');
    if (trail && tab) trail.scrollTo({ left: tab.offsetLeft - trail.offsetLeft - 28, behavior: "smooth" });
  }, [activeId]);

  const saveTaste = (next: Taste | null) => {
    const changed = JSON.stringify(next) !== JSON.stringify(taste);
    setTaste(next);
    tasteRef.current = next;
    save("taste", next);
    save("tasteAsked", true);
    setTasteAsked(true);
    setTasteOpen(false);
    // The home screen leads with picks for this taste, so it is laid out again where it stands.
    const home = screens.find((s) => s.question === "");
    if (changed && home) void ask("", undefined, home.id);
  };

  const onAction = useCallback(
    (event: ActionEvent) => {
      if (event.type === "continue_conversation") void ask(event.humanFriendlyMessage, screenRef.current);
      else if (event.type === "open_url" && /^https?:\/\//.test(String(event.params?.url)))
        window.open(String(event.params.url), "_blank", "noopener");
      else if (event.type === "AddToPlan" && Number.isInteger(event.params?.appId))
        haul?.addToPlan([Number(event.params.appId)]);
    },
    [ask, haul],
  );

  if ((!session || !haul) && opening && restored.current)
    return (
      <div className="onboard">
        <div className="thinking" role="status">
          <span />
          Opening your wishlist…
        </div>
      </div>
    );
  if (!session || !haul)
    return (
      <Onboarding
        opening={opening}
        error={openError}
        onOpen={(profile, first) => open(profile, saved<string | null>("cc", null), first)}
      />
    );

  const planGames = plan.map((id) => store.get(id)).filter((g) => !!g);
  const spent = planGames.reduce((sum, g) => sum + (g.priced ? g.price : 0), 0);
  const savedAmount = planGames.reduce((sum, g) => sum + g.saving, 0);
  const starters = Object.values(starterQuestions(session, budget)).filter(Boolean);
  const { paid, saved: savedByCache, monid: monidCalls, monidCached } = receiptTotals(screen?.receipts ?? []);

  return (
    <HaulContext.Provider value={haul}>
      <div className="app">
        <header className="top">
          <button type="button" className="brand" onClick={() => screens[0] && setActiveId(screens[0].id)}>
            <span className="mark">S</span> Snag
          </button>
          {session.saleEnds && timeLeft(session.saleEnds) && (
            <span className="saleClock">
              Sale ends in <b>{timeLeft(session.saleEnds)}</b>
            </span>
          )}
          <span className="spacer" />
          <button type="button" className={"tasteButton" + (taste ? " set" : "")} onClick={() => setTasteOpen(true)}>
            {taste ? "Your taste: " + tasteSummary(taste) : "Set your taste"}
          </button>
          <label className="region">
            <span className="visuallyHidden">Store region</span>
            <select value={session.cc} disabled={opening} onChange={(e) => open(saved<string | null>("profile", null), e.target.value)}>
              {!REGIONS.some(([code]) => code === session.cc) && (
                <option value={session.cc}>{regionNames.of(session.cc) ?? session.cc}</option>
              )}
              {REGIONS.map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="who"
            onClick={() => {
              stream.current?.abort();
              save("open", false);
              setSession(null);
            }}
            title="Switch wishlist"
          >
            {session.profile.avatar && <img src={session.profile.avatar} alt="" />}
            <span>{session.profile.name}</span>
          </button>
        </header>

        <main className="stage" ref={stageRef}>
          <nav className="trail" aria-label="Screens" ref={trailRef}>
            {screens.map((s) => (
              <button type="button" key={s.id} aria-current={s.id === activeId} onClick={() => setActiveId(s.id)}>
                {s.question || "Your sale"}
              </button>
            ))}
          </nav>

          {screen && screen.question === "" && !taste && !tasteAsked && (
            <div className="tasteNudge">
              <span>
                <b>Make it yours.</b> Tell Snag what you like to play and every answer is ranked for you. It takes 20
                seconds.
              </span>
              <button type="button" className="primary" onClick={() => setTasteOpen(true)}>
                Set my taste
              </button>
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  save("tasteAsked", true);
                  setTasteAsked(true);
                }}
              >
                Not now
              </button>
            </div>
          )}

          {screen && screen.question === "" && kept.length > 0 && (
            <section className="keptStrip" aria-label="Your saved screens">
              <h2>
                Your saved screens <small>They open as you left them, with today's prices.</small>
              </h2>
              <ul>
                {kept.map((entry) => (
                  <li key={entry.key}>
                    <button type="button" className="keptOpen" onClick={() => reopen(entry)}>
                      <strong>{entry.title}</strong>
                      <span>
                        Saved {ago(entry.savedAt)} · {entry.question}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="keptDrop"
                      onClick={() => unkeep(entry.key)}
                      aria-label={"Remove " + entry.title + " from your saved screens"}
                      title="Remove"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {screen && (
            <section className={"canvas" + (showSource ? " withSource" : "")} key={screen.id}>
              <div className="rendered">
                {screen.error ? (
                  <div className="failure" role="alert">
                    <p>{screen.error}</p>
                    <button type="button" className="primary" onClick={() => ask(screen.question)}>
                      Try again
                    </button>
                  </div>
                ) : !screen.program ? (
                  <div className="drafting" role="status" aria-label="Building your screen">
                    <div className="bone title" />
                    <div className="bone wide" />
                    <div className="draftRow">
                      <div className="bone tall" />
                      <div className="bone tall" />
                      <div className="bone tall" />
                    </div>
                    <p>
                      <span />
                      Building your screen…
                    </p>
                  </div>
                ) : (
                  <Renderer
                    library={library}
                    response={screen.program}
                    isStreaming={screen.streaming}
                    toolProvider={toolProvider}
                    onAction={onAction}
                    queryLoader={<div className="loadBar" role="status" aria-label="Loading data" />}
                    // One budget everywhere: the rail's number is what every screen's $budget starts from.
                    initialState={screen.streaming ? screen.state : { ...screen.state, $budget: budget }}
                    onStateUpdate={(state) => {
                      patch(screen.id, { state });
                      if (screen.savedKey)
                        setKept((list) => list.map((entry) => (entry.key === screen.savedKey ? { ...entry, state } : entry)));
                      if (typeof state.$budget === "number" && state.$budget !== budgetRef.current)
                        setBudget(state.$budget);
                    }}
                  />
                )}
                <footer className="screenFoot">
                  <span className={"source " + (screen.source ?? "")}>
                    {screen.streaming
                      ? "Writing…"
                      : screen.source === "saved"
                        ? "Saved " + ago(screen.savedAt ?? Date.now()) + ". The same screen, not written again, with today's prices."
                        : screen.source === "model"
                          ? "Written by " + (health?.model ?? "the model") + " in OpenUI Lang"
                          : "Built-in planner, in OpenUI Lang"}
                  </span>
                  {screen.notice && <span className="notice">{screen.notice}</span>}
                  {screen.program && !screen.streaming && !screen.error && (
                    <span className="hint">Tap any number to see where it came from, or a card's speech bubble for what players say.</span>
                  )}
                  <span className="screenFootActions">
                    {screen.question !== "" && screen.program && !screen.streaming && !screen.error && (
                      <button
                        type="button"
                        className={"ghost keep" + (screen.savedKey ? " on" : "")}
                        aria-pressed={!!screen.savedKey}
                        onClick={() => (screen.savedKey ? unkeep(screen.savedKey) : keep(screen))}
                        title={screen.savedKey ? "Remove from your saved screens" : "Keep this screen. It opens with today's prices next time."}
                      >
                        <Icon name={screen.savedKey ? "check" : "pin"} size={14} />
                        {screen.savedKey ? "Saved" : "Save screen"}
                      </button>
                    )}
                    <button type="button" className="ghost" aria-pressed={showSource} onClick={() => setShowSource((v) => !v)}>
                      {showSource ? "Hide source" : "View source"}
                    </button>
                  </span>
                </footer>
              </div>
              {showSource && (
                <pre className="sourcePane" aria-label="OpenUI Lang source of this screen" tabIndex={0}>
                  <code>{screen.program}</code>
                </pre>
              )}
            </section>
          )}

          <AskBar
            busy={!!screen?.streaming}
            starters={starters}
            // A starter stands on its own, so it is asked fresh and can be answered from the shared store.
            onAsk={(question, starter) => ask(question, starter ? undefined : screenRef.current)}
            onStop={() => stream.current?.abort()}
            haulChip={
              <button
                type="button"
                className="haulChip"
                onClick={() => document.getElementById("haul")?.scrollIntoView({ behavior: "smooth" })}
              >
                <Icon name="receipt" size={14} />
                {planGames.length ? planGames.length + " · " + formatMoney(spent, session.money) : "Your haul"}
              </button>
            }
          />
        </main>

        <aside className="rail" aria-label="Your haul" id="haul">
          <div className="paper">
            <h2>Your haul</h2>
            <label className="budgetLine">
              <span>Budget</span>
              <span className="budgetInput">
                {session.money.prefix}
                <input
                  type="number"
                  min={0}
                  inputMode="decimal"
                  value={budget || ""}
                  onChange={(e) => setBudget(Math.max(Number(e.target.value) || 0, 0))}
                  aria-label="Budget"
                />
                {session.money.suffix}
              </span>
            </label>
            <div className={"paperMeter" + (budget - spent < 0 ? " over" : "")} aria-hidden="true">
              <span style={{ width: (budget > 0 ? Math.min(spent / budget, 1) * 100 : spent > 0 ? 100 : 0) + "%" }} />
            </div>
            {planGames.length === 0 ? (
              <p className="paperEmpty">Nothing yet. Tap Add on any game.</p>
            ) : (
              <ul className="lines">
                {planGames.map((game) => (
                  <li key={game.appId}>
                    <a href={game.url} target="_blank" rel="noreferrer">
                      {game.name}
                    </a>
                    <span>{game.priceText}</span>
                    <button type="button" aria-label={"Remove " + game.name} onClick={() => haul.togglePlan(game.appId)}>
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <dl className="totals">
              <div>
                <dt>Total</dt>
                {/* The key restarts the flash, so a changed total catches the eye. */}
                <dd className="bump" key={spent}>
                  {formatMoney(spent, session.money)}
                </dd>
              </div>
              <div>
                <dt>Saved</dt>
                <dd>{formatMoney(savedAmount, session.money)}</dd>
              </div>
              <div className={budget - spent < 0 ? "over" : ""}>
                <dt>{budget - spent < 0 ? "Over budget" : "Left"}</dt>
                <dd>{formatMoney(Math.abs(budget - spent), session.money)}</dd>
              </div>
            </dl>
            {planGames.length > 0 && (
              <div className="railActions">
                <button type="button" className="check" disabled={!!screen?.streaming} onClick={() => ask("Check my haul")}>
                  Check my haul <Icon name="arrow" size={13} />
                </button>
                <button type="button" className="clear" onClick={() => changePlan([], "Haul cleared.")}>
                  Clear haul
                </button>
              </div>
            )}

            <h2 className="second">Data receipt</h2>
            <p className="paperNote">Every lookup behind this screen as it runs: where the numbers came from, how long each took, what it cost.</p>
            {screen && (
              <ul className="lines trace">
                {[BASE_RECEIPT, ...screen.receipts].map((r) => (
                  <li key={r.label}>
                    <span>
                      {r.label}
                      <small>
                        {r.monid ? "Monid · " + r.provider + " " + r.endpoint : r.provider}
                        {r.ms !== undefined && (
                          <>
                            {" · "}
                            <span className="took">{took(r.ms)}</span>
                          </>
                        )}
                        {r.cached && !!r.savedUsd && " · " + usd(r.savedUsd) + " the first time"}
                      </small>
                    </span>
                    <span>{r.usd > 0 ? usd(r.usd) : r.cached ? "cached" : "free"}</span>
                  </li>
                ))}
                {screen.running.map((r) => (
                  <li key={"run" + r.id} className="running">
                    <span>
                      {r.label}…
                      <small>
                        {r.via} ·{" "}
                        <span className="took">
                          <Elapsed since={r.started} />
                        </span>
                      </small>
                    </span>
                    <span className="pulse" role="img" aria-label="Running" />
                  </li>
                ))}
              </ul>
            )}
            <dl className="totals">
              <div>
                <dt>This screen</dt>
                <dd>{paid > 0 ? usd(paid) : "free"}</dd>
              </div>
              {savedByCache > 0 && (
                <div>
                  <dt>Saved by the cache</dt>
                  <dd>{usd(savedByCache)}</dd>
                </div>
              )}
              {monidCalls > 0 && (
                <div>
                  <dt>Monid lookups</dt>
                  <dd>
                    {monidCalls}
                    {monidCached > 0 && " · " + monidCached + " cached"}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </aside>
        {tasteOpen && (
          <TastePanel
            taste={taste}
            options={tasteOptions(session, taste?.tags ?? [])}
            onSave={saveTaste}
            onClose={() => setTasteOpen(false)}
          />
        )}
        {undo && (
          <div className="toast" role="status">
            <span>{undo.text}</span>
            <button
              type="button"
              onClick={() => {
                setPlan(undo.plan);
                setUndo(null);
              }}
            >
              Undo
            </button>
          </div>
        )}
      </div>
    </HaulContext.Provider>
  );
}

type StarterKind = "budget" | "verdict" | "compare" | "deals" | "gift";

/** Questions that fit this wishlist. One is empty when the wishlist has no game to ask it about. */
function starterQuestions(session: Session, budget: number): Record<StarterKind, string> {
  const onSale = session.games.filter((g) => g.discount > 0 && g.priced);
  const [first, second] = [...onSale].sort((a, b) => b.reviewCount - a.reviewCount);
  return {
    budget: "What should I buy with " + formatMoney(budget, session.money) + "?",
    verdict: first ? "Is " + first.name + " worth it?" : "",
    compare: first && second ? "Compare " + first.name + " vs " + second.name : "",
    deals: "Find co-op games under " + formatMoney(Math.max(Math.round(budget / 4), 1), session.money),
    gift: "Pick a gift for a friend",
  };
}

function Choice<T extends string>(props: { legend: string; options: [T, string][]; value: T; onPick: (value: T) => void }) {
  return (
    <fieldset>
      <legend>{props.legend}</legend>
      <div className="choices">
        {props.options.map(([value, label]) => (
          <button type="button" key={value} aria-pressed={props.value === value} onClick={() => props.onPick(value)}>
            {label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function TastePanel(props: {
  taste: Taste | null;
  options: string[];
  onSave: (taste: Taste | null) => void;
  onClose: () => void;
}) {
  const [tags, setTags] = useState<string[]>(props.taste?.tags ?? []);
  const [play, setPlay] = useState<Taste["play"]>(props.taste?.play ?? "any");
  const [length, setLength] = useState<Taste["length"]>(props.taste?.length ?? "any");
  const [deck, setDeck] = useState(props.taste?.deck ?? false);
  const { onClose } = props;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const empty = !tags.length && play === "any" && length === "any" && !deck;
  return (
    <div className="scrim" onClick={props.onClose}>
      <div
        className="tastePanel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="taste-title"
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className="close" aria-label="Close" onClick={props.onClose}>
          ×
        </button>
        <h2 id="taste-title">What do you like to play?</h2>
        <p>Every answer is ranked with this. It is kept in this browser, nowhere else.</p>
        <fieldset>
          <legend>
            Kinds of games <small>up to {MAX_TASTE_TAGS}</small>
          </legend>
          <div className="choices">
            {props.options.map((tag) => {
              const on = tags.includes(tag);
              return (
                <button
                  type="button"
                  key={tag}
                  aria-pressed={on}
                  disabled={!on && tags.length >= MAX_TASTE_TAGS}
                  onClick={() => setTags((list) => (on ? list.filter((other) => other !== tag) : [...list, tag]))}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </fieldset>
        <Choice
          legend="Who you play with"
          options={[["solo", "Alone"], ["co-op", "With others"], ["any", "Either"]]}
          value={play}
          onPick={setPlay}
        />
        <Choice
          legend="How long a game should be"
          options={[["short", "Short"], ["long", "Long"], ["any", "Either"]]}
          value={length}
          onPick={setLength}
        />
        <Choice
          legend="Where you play"
          options={[["pc", "PC"], ["deck", "Steam Deck"]]}
          value={deck ? "deck" : "pc"}
          onPick={(value) => setDeck(value === "deck")}
        />
        <div className="tasteFoot">
          <button type="button" className="ghost" onClick={() => props.onSave(null)}>
            Clear my taste
          </button>
          <button type="button" className="primary" onClick={() => props.onSave(empty ? null : { tags, play, length, deck })}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

function AskBar(props: {
  busy: boolean;
  starters: string[];
  onAsk: (q: string, starter: boolean) => void;
  onStop: () => void;
  haulChip: ReactNode;
}) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((event.target as HTMLElement | null)?.tagName ?? "");
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || typing) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const submit = (question: string, starter = false) => {
    const trimmed = question.trim();
    if (!trimmed || props.busy) return;
    props.onAsk(trimmed, starter);
    setText("");
  };
  return (
    <div className="ask">
      <div className="startersRow">
        {props.haulChip}
        <div className="starters">
          {props.starters.map((starter) => (
            <button type="button" key={starter} disabled={props.busy} onClick={() => submit(starter, true)}>
              {starter}
            </button>
          ))}
        </div>
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit(text);
        }}
      >
        <input
          ref={input}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Ask about any game, your wishlist or the sale"
          aria-label="Ask about any game, your wishlist or the sale"
          aria-keyshortcuts="/"
          maxLength={400}
        />
        {!text && (
          <kbd className="slash" aria-hidden="true">
            /
          </kbd>
        )}
        {props.busy ? (
          <button type="button" className="primary" onClick={props.onStop}>
            Stop
          </button>
        ) : (
          <button type="submit" className="primary" disabled={!text.trim()}>
            Ask <Icon name="arrow" size={14} />
          </button>
        )}
      </form>
    </div>
  );
}

const PEEKS: { kind: StarterKind; ask: string }[] = [
  { kind: "budget", ask: "What should I buy with $60?" },
  { kind: "verdict", ask: "Is Terraria worth it?" },
  { kind: "compare", ask: "Compare Terraria vs Cyberpunk 2077" },
];

/** A small picture of the product on the welcome page: a question is typed, and a screen answers it. */
function Peek(props: { disabled: boolean; onTry: (kind: StarterKind) => void }) {
  const still = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  const [at, setAt] = useState(0);
  const [typed, setTyped] = useState(still ? 999 : 0);
  const [held, setHeld] = useState(false);
  const peek = PEEKS[at];
  const ready = typed >= peek.ask.length;
  useEffect(() => {
    if (still || (ready && held)) return;
    const timer = setTimeout(
      () => {
        if (!ready) return setTyped((n) => n + 1);
        setAt((at + 1) % PEEKS.length);
        setTyped(0);
      },
      ready ? 4600 : 30,
    );
    return () => clearTimeout(timer);
  }, [at, held, ready, still, typed]);
  return (
    <aside
      className="peek"
      aria-label="Example answers"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <p className="peekAsk" aria-hidden="true">
        <span>
          {peek.ask.slice(0, typed)}
          {!ready && <i />}
        </span>
        <b>
          Ask <Icon name="arrow" size={12} />
        </b>
      </p>
      <div className="peekScreen" key={at + (ready ? "r" : "w")} aria-hidden="true">
        {!ready ? (
          <>
            <div className="bone title" />
            <div className="bone" />
            <div className="bone tall" />
          </>
        ) : peek.kind === "budget" ? (
          <>
            <h3>Your $60 plan</h3>
            <div className="peekSlider">
              <span>
                Budget <b>$60</b>
              </span>
              <i />
            </div>
            <ul className="peekLines">
              {[["Sekiro: Shadows Die Twice", "$29.99"], ["Outer Wilds", "$12.49"], ["Hades", "$6.24"], ["Celeste", "$4.99"]].map(
                ([name, price]) => (
                  <li key={name}>
                    <i />
                    <span>{name}</span>
                    <b>{price}</b>
                  </li>
                ),
              )}
            </ul>
            <p className="peekTotal">
              <span>
                <b>$53.71</b> on 4 games · $6.29 left
              </span>
              <em>Add to my haul</em>
            </p>
          </>
        ) : peek.kind === "verdict" ? (
          <>
            <h3>Buy Terraria now</h3>
            <p className="peekCall">
              <em>Buy</em> As cheap as it gets today
            </p>
            <div className="peekBars">
              <span>Steam today</span>
              <i style={{ width: "100%" }} />
              <b>$4.99</b>
              <span>Lowest on record</span>
              <i className="low" style={{ width: "40%" }} />
              <b>$1.99</b>
            </div>
            <div className="peekTake">
              <p>
                <b>Reasons to buy</b> Cheap, and thousands of hours of play.
              </p>
              <p className="wait">
                <b>Reasons to wait</b> The early game explains little.
              </p>
            </div>
          </>
        ) : (
          <>
            <h3>Terraria vs Cyberpunk 2077</h3>
            <div className="peekTable">
              <span />
              <b>Terraria</b>
              <b>Cyberpunk 2077</b>
              <span>Price now</span>
              <i className="win">$4.99</i>
              <i>$17.99</i>
              <span>Reviews</span>
              <i className="win">97%</i>
              <i>87%</i>
              <span>Steam Deck</span>
              <i>Verified</i>
              <i>Verified</i>
              <span>Length</span>
              <i>Endless sandbox</i>
              <i>Long story</i>
            </div>
          </>
        )}
      </div>
      <div className="peekFoot">
        <div className="peekDots">
          {PEEKS.map((other, i) => (
            <button
              type="button"
              key={other.kind}
              aria-label={"Show the example: " + other.ask}
              aria-current={i === at}
              onClick={() => {
                setAt(i);
                setTyped(still ? 999 : 0);
              }}
            />
          ))}
        </div>
        <button type="button" className="ghost" disabled={props.disabled} onClick={() => props.onTry(peek.kind)}>
          Ask this on a sample wishlist <Icon name="arrow" size={14} />
        </button>
      </div>
      <small>An example. Your screens are built from live Steam prices.</small>
    </aside>
  );
}

function Onboarding(props: {
  opening: boolean;
  error: string;
  onOpen: (profile: string | null, first?: StarterKind) => void;
}) {
  const [profile, setProfile] = useState(() => saved<string | null>("profile", null) ?? "");
  return (
    <main className="onboard">
      <div className="hero">
        <span className="brand">
          <span className="mark">S</span> Snag
        </span>
        <h1>Ask your Steam wishlist. Get a screen, not a chat.</h1>
        <p>
          Every answer is an interface you can use: drag a budget, flip a filter, compare two games, check if a
          deal is real. Prices are live from Steam.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (profile.trim()) props.onOpen(profile.trim());
          }}
        >
          <label htmlFor="profile">Your Steam profile link or name</label>
          <div className="field">
            <input
              id="profile"
              value={profile}
              onChange={(event) => setProfile(event.target.value)}
              placeholder="steamcommunity.com/id/yourname"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" className="primary" disabled={props.opening || !profile.trim()}>
              {props.opening ? "Opening…" : "Open my wishlist"}
            </button>
          </div>
          <small>
            Your wishlist must be public, and there is no sign-in. Your haul and saved screens stay in this browser.
            The server keeps public Steam data and answers for a few hours, so a repeat question is quick.
          </small>
        </form>
        {props.error && (
          <p className="failure" role="alert">
            {props.error}
          </p>
        )}
        <button type="button" className="ghost" disabled={props.opening} onClick={() => props.onOpen(null)}>
          No Steam account handy? Try a sample wishlist <Icon name="arrow" size={14} />
        </button>
      </div>
      <Peek disabled={props.opening} onTry={(kind) => props.onOpen(null, kind)} />
    </main>
  );
}
