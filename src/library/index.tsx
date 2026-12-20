import {
  action,
  createLibrary,
  defineAction,
  defineComponent,
  reactive,
  tagSchemaId,
  useIsQueryLoading,
  useIsStreaming,
  useStateField,
  useTriggerAction,
} from "@openuidev/react-lang";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { z } from "zod/v4";
import { fit, fitItems } from "../../shared/fit";
import { kindOf, overlaps } from "../../shared/haul";
import type { Friend, Game, Moment, PriceHistory, Take, Thread, Video, Voice } from "../../shared/types";
import { compactCount, formatMoney, formatValue, shortDate } from "../lib/format";
import { dealCall } from "../../shared/history";
import { PlayersContext, useGame, useHaul } from "./context";
import { CardSkeleton, GameCard, Icon, PlanButton, PriceTag, ReviewChip } from "./parts";
import { findWhere, TAPPABLE, WhereCard, whereNote, type WhereTarget } from "./where";

const FormatSchema = z.enum(["money", "percent", "count", "text"]);
tagSchemaId(FormatSchema, "Format");

// Rows come from a Query at runtime, so their shape is checked where they are rendered.
const Rows = z.array(z.any());
tagSchemaId(Rows, "Rows");

function isGame(row: unknown): row is Game {
  return !!row && typeof row === "object" && typeof (row as Game).appId === "number" && typeof (row as Game).name === "string";
}

/* ---------- Text and numbers ---------- */

const Text = defineComponent({
  name: "Text",
  description: "One short paragraph of plain prose. Keep it under 40 words.",
  props: z.object({ text: z.string() }),
  component: ({ props }) => <p className="prose">{props.text}</p>,
});

const Note = defineComponent({
  name: "Note",
  description: "A one-line callout. tone: good for a win, warn for a caveat, info otherwise.",
  props: z.object({ text: z.string(), tone: z.enum(["info", "good", "warn"]).optional() }),
  component: ({ props }) => <p className={"note " + (props.tone ?? "info")}>{props.text}</p>,
});

const Stat = defineComponent({
  name: "Stat",
  description:
    'One number with a label. value may be an expression such as @Sum(list.rows.saving). format "money" prints it in the shopper\'s currency.',
  props: z.object({
    label: z.string(),
    value: z.union([z.number(), z.string()]),
    format: FormatSchema.optional(),
    hint: z.string().optional(),
  }),
  component: function Stat({ props, bindSource }) {
    const { money } = useHaul();
    return (
      <div className="stat">
        <span className="statLabel">{props.label}</span>
        <strong {...bindSource?.("value")} {...TAPPABLE}>
          {formatValue(props.value, props.format, money)}
        </strong>
        {props.hint && <small>{props.hint}</small>}
      </div>
    );
  },
});

const Stats = defineComponent({
  name: "Stats",
  description: "A row of two to four Stat tiles.",
  props: z.object({ items: z.array(Stat.ref) }),
  component: ({ props, renderNode }) => <div className="stats">{renderNode(props.items)}</div>,
});

const BarChart = defineComponent({
  name: "BarChart",
  description:
    "Horizontal bars comparing up to 10 things. labels and values are parallel lists, for example list.rows.name and list.rows.saving.",
  props: z.object({
    title: z.string(),
    labels: z.array(z.string()),
    values: z.array(z.number()),
    format: FormatSchema.optional(),
  }),
  component: function BarChart({ props, bindSource }) {
    const { money } = useHaul();
    const bars = props.labels.slice(0, 10).map((label, i) => ({ label, value: Number(props.values[i]) || 0 }));
    const top = Math.max(...bars.map((bar) => bar.value), 0);
    return (
      <figure className="bars">
        <figcaption>{props.title}</figcaption>
        {bars.map((bar, i) => (
          <div className="bar" key={i + bar.label}>
            <span className="barLabel">{bar.label}</span>
            <span className="barTrack">
              <span className="barFill" style={{ width: (top > 0 ? (bar.value / top) * 100 : 0) + "%" }} />
            </span>
            <span className="barValue" {...bindSource?.("values")} {...TAPPABLE}>
              {formatValue(bar.value, props.format, money)}
            </span>
          </div>
        ))}
      </figure>
    );
  },
});

/* ---------- Games ---------- */

const Pick = defineComponent({
  name: "Pick",
  description:
    "One game you recommend, by Steam app id. Price, art and reviews are filled in for you. reason: one sentence, under 20 words, about why this shopper should care. badge: two words at most, such as \"Best value\".",
  props: z.object({ appId: z.number(), reason: z.string(), badge: z.string().optional() }),
  component: function Pick({ props }) {
    const { game, unknown } = useGame(props.appId);
    if (unknown) return null;
    if (!game) return <CardSkeleton />;
    return (
      <GameCard game={game} badge={props.badge}>
        <p className="reason">{props.reason}</p>
      </GameCard>
    );
  },
});

const Shelf = defineComponent({
  name: "Shelf",
  description: "A titled group of two to six Pick cards.",
  props: z.object({ title: z.string(), picks: z.array(Pick.ref) }),
  component: ({ props, renderNode }) => (
    <section className="shelf">
      <h2>{props.title}</h2>
      <div className="grid">{renderNode(props.picks)}</div>
    </section>
  ),
});

const DealGrid = defineComponent({
  name: "DealGrid",
  description:
    "Game cards for rows returned by a Query (wishlist.rows, deals.rows) or by @Filter / @Sort of them. Use it for any list that should react to a filter. empty: what to say when nothing matches.",
  props: z.object({ rows: Rows, empty: z.string().optional(), limit: z.number().optional() }),
  component: function DealGrid({ props }) {
    const { store } = useHaul();
    const loading = useIsQueryLoading();
    const streaming = useIsStreaming();
    const games = useMemo(
      () => (Array.isArray(props.rows) ? props.rows.filter(isGame).slice(0, props.limit ?? 12) : []),
      [props.rows, props.limit],
    );
    // Rows fetched here become available to Pick, Compare and the haul rail by id.
    useEffect(() => store.remember(games), [games, store]);
    if (!games.length) {
      if (loading || streaming)
        return (
          <div className="grid">
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </div>
        );
      return <p className="empty">{props.empty ?? "Nothing matches."}</p>;
    }
    return (
      <section>
        {/* Each card names its game in an h3, so a screen reader needs a level-two heading above them. */}
        <h2 className="visuallyHidden">Games</h2>
        <div className={"grid" + (loading ? " refreshing" : "")}>
          {games.map((game) => (
            <GameCard game={game} key={game.appId}>
              {game.blurb && <p className="reason clamp">{game.blurb}</p>}
            </GameCard>
          ))}
        </div>
      </section>
    );
  },
});

/**
 * What the shopper's last pin, tick or budget drag did to the plan. A refit can drop four games to make
 * room for one, and without this the shopper has to scan every row to find out which.
 * A burst of changes (a slider drag) is compared against the plan from before the burst began.
 */
function usePlanChange(chosen: number[]) {
  const before = useRef<number[] | null>(null);
  const quiet = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [change, setChange] = useState<{ added: number[]; removed: number[] } | null>(null);
  const [burst, setBurst] = useState(0);
  const key = chosen.join(",");
  useEffect(() => {
    const start = before.current;
    if (!start) return;
    const added = chosen.filter((id) => !start.includes(id));
    const removed = start.filter((id) => !chosen.includes(id));
    setChange(added.length || removed.length ? { added, removed } : null);
  }, [key, burst]);
  useEffect(() => () => clearTimeout(quiet.current), []);
  const touch = () => {
    if (!before.current) {
      before.current = chosen;
      setBurst((n) => n + 1);
    }
    clearTimeout(quiet.current);
    quiet.current = setTimeout(() => (before.current = null), 1500);
  };
  return { change, touch };
}

const ids = (value: unknown): number[] => (Array.isArray(value) ? value.filter(Number.isInteger) : []);

const BudgetPlanner = defineComponent({
  name: "BudgetPlanner",
  description:
    "The answer to any \"what should I buy with X\" question. Pass a $budget variable and Pick items in the order you would buy them, best first. The shopper drags the budget and pins the games they must have, and the plan refits around the pins for the best value, so list more picks than the budget covers (8 to 12).",
  props: z.object({ budget: reactive(z.number()), picks: z.array(Pick.ref) }),
  component: function BudgetPlanner({ props }) {
    const { money, store, addToPlan, replacePlan, plan } = useHaul();
    useSyncExternalStore(store.subscribe, store.snapshot);
    const budget = useStateField("budget", props.budget);
    // Kept in the screen's state rather than React state, so a saved screen reopens with its pins and skips.
    const skipField = useStateField("planner skips");
    const pinField = useStateField("planner pins");
    const skipped = ids(skipField.value);
    const pinned = ids(pinField.value);
    const setSkipped = (next: (list: number[]) => number[]) => skipField.setValue(next(skipped));
    const setPinned = (next: (list: number[]) => number[]) => pinField.setValue(next(pinned));
    const picks = (props.picks ?? [])
      .filter((pick) => pick?.props && Number.isInteger(pick.props.appId))
      .filter((pick, i, list) => list.findIndex((other) => other.props.appId === pick.props.appId) === i);
    useEffect(() => {
      for (const pick of picks) store.want(pick.props.appId);
    });

    const limit = Math.max(Number(budget.value) || 0, 0);
    const rows = picks.map((pick) => ({
      pick,
      game: store.get(pick.props.appId),
      off: skipped.includes(pick.props.appId),
      pin: pinned.includes(pick.props.appId),
    }));
    const bought = fit(
      fitItems(rows.map((row) => ({ id: row.pick.props.appId, game: row.game, pinned: row.pin, skipped: row.off }))),
      limit,
    );
    const lines = rows.map((row) => ({ ...row, fits: bought.has(row.pick.props.appId) }));
    const taken = lines.filter((line) => line.fits && line.game).map((line) => line.game!);
    const spent = taken.reduce((sum, game) => sum + game.price, 0);
    const saved = taken.reduce((sum, game) => sum + game.saving, 0);
    const chosen = taken.map((game) => game.appId);
    const everything = lines.reduce((sum, line) => sum + (line.game?.priced ? line.game.price : 0), 0);
    const ceiling = Math.max(Math.ceil(Math.max(everything, limit) / 100) * 100, 100);
    const allAdded = chosen.length > 0 && chosen.every((id) => plan.includes(id));
    // Games already in the haul that this plan leaves out. Adding on top of them would overshoot the budget.
    const others = plan.filter((id) => !chosen.includes(id)).length;
    // Only pins can push the plan past the budget: a pin means "I am buying this either way".
    const over = spent > limit;
    const without = (id: number) => (list: number[]) => list.filter((other) => other !== id);
    const { change, touch } = usePlanChange(chosen);
    const names = (ids: number[]) => {
      const list = ids.map((id) => store.get(id)?.name).filter((name): name is string => !!name);
      return list.length > 4 ? list.slice(0, 3).join(", ") + " and " + (list.length - 3) + " more" : list.join(", ");
    };
    const countWord = chosen.length === 1 ? "game" : "games";
    const spentNote =
      "Sum of today's live Steam prices for the " +
      chosen.length +
      " " +
      countWord +
      " ticked below, refit in your browser around your pins and budget. No model wrote this total.";
    const savedNote =
      "Sum of today's live Steam discounts (full price minus sale price) across the " + chosen.length + " ticked " + countWord + ".";
    const leftNote = over
      ? "How far your pinned games go past your " + formatMoney(limit, money) + " budget, from today's live Steam prices."
      : "Your " + formatMoney(limit, money) + " budget minus the " + formatMoney(spent, money) + " total of the ticked games, worked out in your browser.";

    return (
      <section className="planner">
        <div className="plannerHead">
          <label htmlFor="planner-budget">Budget</label>
          <strong {...whereNote("Your budget ($budget), synced with the receipt on the right. Drag the slider to refit the plan with no model call.")}>
            {formatMoney(limit, money)}
          </strong>
          <input
            id="planner-budget"
            type="range"
            min={0}
            max={ceiling}
            step={ceiling > 2000 ? 50 : 5}
            value={Math.min(limit, ceiling)}
            onChange={(event) => {
              touch();
              budget.setValue(Number(event.target.value));
            }}
          />
        </div>
        <div
          className={"meter" + (over ? " over" : "")}
          role="img"
          aria-label={formatMoney(spent, money) + " of " + formatMoney(limit, money) + " used"}
        >
          <span style={{ width: (limit > 0 ? Math.min(spent / limit, 1) * 100 : over ? 100 : 0) + "%" }} />
        </div>
        <p className={"meterNote" + (over ? " over" : "")}>
          <span>
            <b {...whereNote(spentNote)}>{formatMoney(spent, money)}</b> on {chosen.length} {countWord}
          </span>
          <span {...whereNote(leftNote)}>
            {over ? formatMoney(spent - limit, money) + " over budget" : formatMoney(limit - spent, money) + " left"}
          </span>
        </p>
        <p className="changeNote" role="status">
          {change && change.added.length > 0 && (
            <span className="gained">
              <b>+ Added</b> {names(change.added)}
            </span>
          )}
          {change && change.removed.length > 0 && (
            <span className="lost">
              <b>− Dropped</b> {names(change.removed)}
            </span>
          )}
        </p>
        <ul className="plannerLines">
          {lines.map(({ pick, game, off, pin, fits }) =>
            game ? (
              <li
                key={pick.props.appId}
                className={
                  (fits ? "in" : off ? "skipped" : "out") +
                  (pin ? " pinned" : "") +
                  (change?.added.includes(game.appId) ? " gained" : change?.removed.includes(game.appId) ? " lost" : "")
                }
              >
                <label>
                  <input
                    type="checkbox"
                    // A ticked box on a game the budget cannot reach would read as "you are buying this".
                    checked={fits}
                    disabled={!fits && !off}
                    onChange={() => {
                      touch();
                      setPinned(without(game.appId));
                      setSkipped((list) => (off ? without(game.appId)(list) : [...list, game.appId]));
                    }}
                  />
                  {game.capsule && <img src={game.capsule} alt="" loading="lazy" />}
                  <span className="lineText">
                    <b>
                      {game.name}
                      {plan.includes(game.appId) && <em className="inHaul">In haul</em>}
                    </b>
                    <small>
                      {fits || off
                        ? pick.props.reason
                        : game.priced
                          ? "Does not fit this budget. Pin it to buy it anyway."
                          : "Not for sale yet, so it is left out of the plan."}
                    </small>
                  </span>
                </label>
                <PriceTag game={game} />
                {game.priced && (
                  <button
                    type="button"
                    className="pin"
                    aria-pressed={pin}
                    title={pin ? "Unpin " + game.name : "Always buy " + game.name + ", and fit the rest around it"}
                    aria-label={(pin ? "Unpin " : "Pin ") + game.name}
                    onClick={() => {
                      touch();
                      setSkipped(without(game.appId));
                      setPinned((list) => (pin ? without(game.appId)(list) : [...list, game.appId]));
                    }}
                  >
                    <Icon name="pin" size={14} />
                    <span>{pin ? "Pinned" : "Pin"}</span>
                  </button>
                )}
              </li>
            ) : store.unknown(pick.props.appId) ? null : (
              <li key={pick.props.appId} className="out bone" />
            ),
          )}
        </ul>
        <div className="plannerFoot">
          <div>
            <span>
              {chosen.length} {countWord} · <b {...whereNote(spentNote)}>{formatMoney(spent, money)}</b>
            </span>
            <small>
              <span {...whereNote(savedNote)}>{formatMoney(saved, money)}</span> saved against full price
            </small>
          </div>
          {others > 0 && chosen.length > 0 ? (
            <div className="plannerActions">
              <button type="button" className="ghost" disabled={allAdded} onClick={() => addToPlan(chosen)}>
                {allAdded ? "All in your haul" : "Add to my haul"}
              </button>
              <button
                type="button"
                className="primary"
                title={"Replaces the " + others + (others === 1 ? " other game" : " other games") + " in your haul. You can undo it."}
                onClick={() => replacePlan(chosen)}
              >
                <Icon name="swap" size={14} />
                Make this my haul
              </button>
            </div>
          ) : (
            <button type="button" className="primary" disabled={!chosen.length || allAdded} onClick={() => addToPlan(chosen)}>
              <Icon name={allAdded ? "check" : "plus"} size={14} />
              {allAdded ? "This is your haul" : "Add these to my haul"}
            </button>
          )}
        </div>
      </section>
    );
  },
});

const CompareRow = defineComponent({
  name: "CompareRow",
  description:
    "One extra comparison row you write yourself, such as \"Play style\" or \"Time to finish\". values: one short phrase per game, in the same order as Compare's appIds. winner: zero-based index of the better game, if one clearly is.",
  props: z.object({ label: z.string(), values: z.array(z.string()), winner: z.number().optional() }),
  component: () => null,
});

const Compare = defineComponent({
  name: "Compare",
  description:
    "Side-by-side table for two to four games. Price, discount, reviews, release year and Steam Deck status are filled in for you. Add CompareRow items only for what the store cannot know.",
  props: z.object({ appIds: z.array(z.number()), rows: z.array(CompareRow.ref).optional() }),
  component: function Compare({ props }) {
    const { store } = useHaul();
    useSyncExternalStore(store.subscribe, store.snapshot);
    const ids = (props.appIds ?? []).filter((id) => Number.isInteger(id)).slice(0, 4);
    useEffect(() => {
      const timer = setTimeout(() => ids.forEach((id) => store.want(id)), 350);
      return () => clearTimeout(timer);
    });
    const games = ids.map((id) => store.get(id)).filter((g): g is Game => !!g);
    if (!games.length) return <div className="compare bone tall" />;
    const cheapest = Math.min(...games.filter((g) => g.priced).map((g) => g.price));
    const bestReviewed = Math.max(...games.map((g) => g.reviewPct ?? 0));
    const deck = { verified: "Verified", playable: "Playable", unsupported: "Unsupported", unknown: "Unknown" };
    return (
      <div className="compare" style={{ ["--cols" as string]: games.length }}>
        <div className="compareRow head">
          <span />
          {games.map((game) => (
            <div key={game.appId}>
              {game.image && <img src={game.image} alt="" loading="lazy" />}
              <a href={game.url} target="_blank" rel="noreferrer">
                {game.name}
              </a>
            </div>
          ))}
        </div>
        <div className="compareRow">
          <span>Price now</span>
          {games.map((game) => (
            <div key={game.appId} className={game.priced && game.price === cheapest ? "win" : ""}>
              <PriceTag game={game} />
            </div>
          ))}
        </div>
        <div className="compareRow">
          <span>Reviews</span>
          {games.map((game) => (
            <div key={game.appId} className={game.reviewPct !== null && game.reviewPct === bestReviewed ? "win" : ""}>
              <ReviewChip game={game} />
            </div>
          ))}
        </div>
        <div className="compareRow">
          <span>Released</span>
          {games.map((game) => (
            <div key={game.appId}>{game.year ?? "–"}</div>
          ))}
        </div>
        <div className="compareRow">
          <span>Steam Deck</span>
          {games.map((game) => (
            <div key={game.appId}>{deck[game.deck]}</div>
          ))}
        </div>
        {(props.rows ?? []).map((row, i) =>
          row?.props?.label ? (
            <div className="compareRow" key={i + row.props.label}>
              <span>{row.props.label}</span>
              {games.map((game, column) => (
                <div key={game.appId} className={row.props.winner === column ? "win" : ""}>
                  {row.props.values?.[column] ?? "–"}
                </div>
              ))}
            </div>
          ) : null,
        )}
        <div className="compareRow foot">
          <span />
          {games.map((game) => (
            <div key={game.appId}>
              <PlanButton appId={game.appId} />
            </div>
          ))}
        </div>
      </div>
    );
  },
});

const Verdict = defineComponent({
  name: "Verdict",
  description:
    "A clear call on one game. call: buy, wait (likely cheaper later, or needs patches) or skip. headline: under 8 words. reasons: two or three short facts, each under 14 words.",
  props: z.object({
    appId: z.number(),
    call: z.enum(["buy", "wait", "skip"]),
    headline: z.string(),
    reasons: z.array(z.string()),
  }),
  component: function Verdict({ props }) {
    const { game, unknown } = useGame(props.appId);
    if (unknown) return null;
    if (!game) return <div className="verdict bone tall" />;
    return (
      <section className={"verdict " + props.call}>
        {game.image && (
          // Store art is wide and the card is tall, so the art sits whole on a blurred copy of itself.
          <div className="verdictArt" style={{ ["--art" as string]: 'url("' + game.image + '")' }}>
            <img src={game.image} alt="" loading="lazy" />
          </div>
        )}
        <div className="verdictBody">
          <span className="call">{props.call}</span>
          <h2>{props.headline}</h2>
          <ul>
            {(props.reasons ?? []).map((reason, i) => (
              <li key={i}>{reason}</li>
            ))}
          </ul>
          <div className="cardFoot">
            <span>
              <b>{game.name}</b> <PriceTag game={game} />
            </span>
            <PlanButton appId={game.appId} />
          </div>
        </div>
      </section>
    );
  },
});

const PriceCheck = defineComponent({
  name: "PriceCheck",
  description:
    "Checks one game against its lowest recorded price. Use it whenever the shopper asks if a deal is real, or whether to wait.",
  props: z.object({ appId: z.number() }),
  component: function PriceCheck({ props }) {
    const { tool } = useHaul();
    const streaming = useIsStreaming();
    const { game } = useGame(props.appId);
    const [history, setHistory] = useState<PriceHistory | "failed" | null>(null);
    useEffect(() => {
      // Waiting for the stream to end keeps a half-typed id from costing a lookup.
      if (streaming || !Number.isInteger(props.appId)) return;
      let live = true;
      setHistory(null);
      tool<PriceHistory>("price_history", { appId: props.appId }).then(
        (result) => live && setHistory(result),
        () => live && setHistory("failed"),
      );
      return () => {
        live = false;
      };
    }, [props.appId, streaming, tool]);

    if (history === "failed")
      return <p className="note info">Price history could not be loaded right now.</p>;
    if (history && history.lowestUsd === null)
      return <p className="note info">No price history on record for {game?.name ?? "this game"}.</p>;
    if (!history || history.steamUsd === null || history.lowestUsd === null)
      return <div className="priceCheck bone" />;
    const usd = (value: number) => "$" + value.toFixed(2);
    // A new record low is below the old one, so neither price can be assumed to be the longer bar.
    const top = Math.max(history.steamUsd, history.lowestUsd, 0.01);
    const share = (value: number) => (value / top) * 100 + "%";
    const name = game?.name ?? "This game";
    const when = history.lowestDate ? shortDate(history.lowestDate) : "";
    const deal = dealCall(history, Date.now() / 1000);
    // The verdict above judges the game; this line judges today's price, so a "buy" and a recent,
    // lower price are not left for the shopper to square.
    const [headline, line] =
      deal?.kind === "low"
        ? [name + " has never been cheaper", "On price alone, this is the time to buy."]
        : deal?.kind === "near"
          ? [name + " is close to its lowest price", "It sold for " + usd(history.lowestUsd) + (when ? " in " + when : "") + ", only " + usd(deal.savingUsd) + " less. On price alone, now is a fine time to buy."]
          : deal?.kind === "recent"
            ? [name + " was cheaper in " + when, "It sold for " + usd(history.lowestUsd) + " then, " + usd(deal.savingUsd) + " less than today. On price alone, waiting for the next sale could pay off."]
            : deal?.kind === "old"
              ? [name + " has been cheaper before", "Its record low of " + usd(history.lowestUsd) + " is from " + when + ", too long ago to say much about the next sale."]
              : [name + " has been cheaper before", "It has sold for " + usd(history.lowestUsd) + ", " + usd(deal?.savingUsd ?? 0) + " less than today."];
    return (
      <section className={"priceCheck " + (deal?.kind === "low" || deal?.kind === "near" ? "low" : "high")}>
        <h3>{headline}</h3>
        <p className="dealLine">{line}</p>
        <div className="checkBars">
          <div>
            <span>Steam today (US)</span>
            <span className="barTrack">
              <span className="barFill" style={{ width: share(history.steamUsd) }} />
            </span>
            <b {...whereNote("Today's Steam price in US dollars, as CheapShark lists it, so it compares with the record low. Your browser reads it from CheapShark directly.")}>
              {usd(history.steamUsd)}
            </b>
          </div>
          <div>
            <span>Lowest on record{history.lowestDate ? ", " + shortDate(history.lowestDate) : ""}</span>
            <span className="barTrack">
              <span className="barFill alt" style={{ width: share(history.lowestUsd) }} />
            </span>
            <b {...whereNote("The lowest price CheapShark has recorded for this game across the stores it tracks. Your browser reads it from CheapShark directly, because CheapShark turns away Cloudflare's servers. No screen writes it.")}>
              {usd(history.lowestUsd)}
            </b>
          </div>
        </div>
        <small>History is tracked in US dollars across stores by CheapShark, so both prices are shown in USD.</small>
      </section>
    );
  },
});

const isThread = (row: unknown): row is Thread =>
  !!row && typeof row === "object" && typeof (row as Thread).title === "string" && typeof (row as Thread).url === "string";


function TakeColumn({ side, points, read }: { side: "buy" | "wait"; points: Take["buy"]; read: number }) {
  return (
    <div className={"takeCol " + side}>
      <h3>
        {side === "buy" ? "Reasons to buy" : "Reasons to wait"} <span>{points.length}</span>
      </h3>
      {points.length ? (
        <ul>
          {points.map((point, i) => (
            <li key={i + point.url}>
              {point.text}{" "}
              <a href={point.url} target="_blank" rel="noreferrer" title="Open the comment this comes from">
                {point.author} <Icon name="out" size={11} />
              </a>
            </li>
          ))}
        </ul>
      ) : (
        // Only some answers are read, so an empty side speaks for those, not the whole thread.
        <p>
          {"None of the " + read + " answers read " + (side === "buy" ? "made the case for buying." : "said to hold off.")}
        </p>
      )}
    </div>
  );
}

/**
 * Reddit threads about a game: the top one is opened, its answers summed up as reasons to buy and
 * to wait, with the comments behind them. Quotes shows it in a screen, and any game card in a panel.
 */
function ThreadView(props: {
  title: string;
  threads: Thread[];
  empty?: string;
  /** The search for threads is still running. */
  searching: boolean;
  /** Hold off opening the top thread, while a half-written screen may still change it. */
  waiting: boolean;
  refreshing: boolean;
}) {
  const { tool } = useHaul();
  const threads = props.threads;
  const top = threads[0];
  const [answers, setAnswers] = useState<Voice[] | "failed" | null>(null);
  const [take, setTake] = useState<Take | "pending" | null>(null);
  const topUrl = top?.url;
  const game = top?.game ?? "";
  const topic = top?.topic ?? "";
  useEffect(() => {
    if (props.waiting || !topUrl) return;
    let live = true;
    setAnswers(null);
    setTake(null);
    tool<{ rows: Voice[] }>("thread_answers", { url: topUrl }).then(
      (result) => {
        if (!live) return;
        const rows = result.rows ?? [];
        setAnswers(rows);
        // Two comments are not a pattern worth summing up.
        if (!game || rows.length < 3) return;
        setTake("pending");
        tool<{ take: Take | null }>("thread_take", { url: topUrl, game, topic }).then(
          (summed) => live && setTake(summed.take ?? null),
          () => live && setTake(null),
        );
      },
      () => live && setAnswers("failed"),
    );
    return () => {
      live = false;
    };
  }, [topUrl, game, topic, props.waiting, tool]);

  if (!top)
    return (
      <section className="quotes">
        <h2>{props.title}</h2>
        {props.searching ? (
          <>
            <p className="quoteStatus">Searching Reddit through Monid…</p>
            <div className="quoteWall">
              <div className="bone tall" />
              <div className="bone tall" />
            </div>
          </>
        ) : (
          <p className="empty">{props.empty ?? "No player threads found for this."}</p>
        )}
      </section>
    );

  // When the thread cannot be read, the opening posts of the threads are still players talking.
  const fallback = threads.filter((thread) => thread.text.length >= 80);
  const quotes = Array.isArray(answers) && answers.length ? answers : answers === null ? [] : fallback;
  const others = threads.slice(1, 4);
  return (
    <section className="quotes">
      <h2>{props.title}</h2>
      <p className="quoteStatus">
        <a href={top.url} target="_blank" rel="noreferrer">
          “{top.title}”
        </a>{" "}
        · {top.source} · {compactCount(top.replies)} replies
      </p>
      {answers === null ? (
        <div className="quoteWall">
          <div className="bone tall" />
          <div className="bone tall" />
        </div>
      ) : (
        <>
          {take === "pending" && (
            <div className="take" role="status" aria-label="Summing up the answers">
              <div className="bone tall" />
              <div className="bone tall" />
              <small>Summing up what these players said…</small>
            </div>
          )}
          {take && take !== "pending" && (
            <div className="take">
              <TakeColumn side="buy" points={take.buy} read={quotes.length} />
              <TakeColumn side="wait" points={take.wait} read={quotes.length} />
              <small>
                Summed up from {quotes.length} of the thread's answers. Each point links to the comment it comes from.
              </small>
            </div>
          )}
          {take && quotes.length > 0 && <h3 className="quoteSub">In their words</h3>}
          <div className={"quoteWall" + (props.refreshing ? " refreshing" : "")}>
            {quotes.slice(0, take && take !== "pending" ? 4 : 6).map((voice, i) => (
              <blockquote key={i + voice.url}>
                <p>{voice.text}</p>
                <footer>
                  <a href={voice.url} target="_blank" rel="noreferrer">
                    {voice.author} · {voice.source} <Icon name="out" size={12} />
                  </a>
                </footer>
              </blockquote>
            ))}
          </div>
        </>
      )}
      {others.length > 0 && (
        <ul className="threads">
          {others.map((thread) => (
            <li key={thread.url}>
              <a href={thread.url} target="_blank" rel="noreferrer">
                {thread.title}
              </a>
              <span>
                {thread.source} · {compactCount(thread.replies)} replies
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What players say about any game on a card, with no model call: one Monid search, then its top thread. */
function PlayersPanel({ game, onClose }: { game: Game; onClose: () => void }) {
  const { tool } = useHaul();
  const panel = useRef<HTMLDivElement>(null);
  const [threads, setThreads] = useState<Thread[] | "failed" | null>(null);
  useEffect(() => {
    let live = true;
    setThreads(null);
    tool<{ rows: Thread[] }>("player_voices", { game: game.name, topic: "worth it" }).then(
      (result) => live && setThreads((result.rows ?? []).filter(isThread)),
      () => live && setThreads("failed"),
    );
    return () => {
      live = false;
    };
  }, [game.name, tool]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const away = (event: PointerEvent) => {
      const target = event.target as Element;
      // Another card's button opens its own game; the receipt can be read while this stays open.
      if (!panel.current?.contains(target) && !target.closest?.(".playersButton, .rail")) onClose();
    };
    window.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", away, true);
    panel.current?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", away, true);
    };
  }, [onClose]);
  return createPortal(
    <div ref={panel} className="playersPanel" role="dialog" aria-label={"What players say about " + game.name} tabIndex={-1}>
      <div className="panelHead">
        {game.capsule && <img src={game.capsule} alt="" />}
        <div>
          <small>What players say</small>
          <h2>{game.name}</h2>
        </div>
        <button type="button" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      {threads === "failed" ? (
        <p className="note info">Reddit could not be searched right now. Try again in a moment.</p>
      ) : (
        <ThreadView
          title="On Reddit"
          threads={threads ?? []}
          empty={"No recent Reddit threads about " + game.name + "."}
          searching={threads === null}
          waiting={false}
          refreshing={false}
        />
      )}
      <p className="panelNote">Found and read through Monid. Each lookup shows on the Data receipt as it runs.</p>
    </div>,
    document.body,
  );
}

const Quotes = defineComponent({
  name: "Quotes",
  description:
    "What real players wrote on Reddit. rows come from the player_voices Query; the component opens the top thread, sums the answers up as reasons to buy and reasons to wait, and shows the comments behind them. Never write quotes or a summary yourself.",
  props: z.object({ title: z.string(), rows: Rows, empty: z.string().optional() }),
  component: function Quotes({ props }) {
    const loading = useIsQueryLoading();
    const streaming = useIsStreaming();
    const threads = (Array.isArray(props.rows) ? props.rows : []).filter(isThread);
    return (
      <ThreadView
        title={props.title}
        threads={threads}
        empty={props.empty}
        searching={loading || streaming}
        waiting={streaming}
        refreshing={loading}
      />
    );
  },
});

/* ---------- What reviewers say ---------- */

const isVideo = (row: unknown): row is Video =>
  !!row &&
  typeof row === "object" &&
  typeof (row as Video).id === "string" &&
  typeof (row as Video).title === "string" &&
  typeof (row as Video).seconds === "number";

const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h ? h + ":" + String(m).padStart(2, "0") + ":" + rest : m + ":" + rest;
};

const SIDE_LABEL: Record<Moment["side"], string> = { buy: "For buying", wait: "For waiting", info: "Worth knowing" };

/** The parts of YouTube's IFrame Player API that the review player uses. */
type YouTubePlayer = { seekTo(seconds: number, allowSeekAhead: boolean): void; playVideo(): void; destroy(): void };
type YouTubeApi = {
  Player: new (
    element: HTMLElement,
    options: {
      host: string;
      videoId: string;
      width: string;
      height: string;
      playerVars: Record<string, number>;
      events: { onReady: (event: { target: YouTubePlayer }) => void };
    },
  ) => YouTubePlayer;
};

let youTube: Promise<YouTubeApi> | null = null;

/** YouTube's player script, loaded the first time a shopper plays a review. */
function loadYouTube(): Promise<YouTubeApi> {
  const page = window as unknown as { YT?: YouTubeApi; onYouTubeIframeAPIReady?: () => void };
  youTube ??= new Promise((resolve, reject) => {
    if (page.YT?.Player) return resolve(page.YT);
    page.onYouTubeIframeAPIReady = () => resolve(page.YT!);
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.onerror = () => {
      youTube = null;
      script.remove();
      reject(new Error("YouTube's player did not load."));
    };
    document.head.append(script);
  });
  return youTube;
}

/**
 * The player starts as a still frame, so nothing from YouTube loads until the shopper asks for it.
 * Once it plays, a moment seeks inside the running player instead of reloading it.
 */
function ReviewPlayer({ video, seek }: { video: Video; seek: { at: number; nonce: number } | null }) {
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<YouTubePlayer | null>(null);
  // Where the shopper last asked to play from, for a tap that lands while the player is still loading.
  const wanted = useRef(0);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setStarted(false);
    setFailed(false);
    wanted.current = 0;
  }, [video.id]);

  useEffect(() => {
    if (!seek) return;
    wanted.current = seek.at;
    if (player.current) {
      player.current.seekTo(seek.at, true);
      player.current.playVideo();
    } else setStarted(true);
  }, [seek]);

  useEffect(() => {
    const box = host.current;
    if (!started || !box) return;
    let live = true;
    let made: YouTubePlayer | null = null;
    // YouTube swaps this element for its iframe, so it is not one React renders.
    const mount = document.createElement("div");
    box.append(mount);
    loadYouTube().then(
      (api) => {
        if (!live) return;
        made = new api.Player(mount, {
          host: "https://www.youtube-nocookie.com",
          videoId: video.id,
          width: "100%",
          height: "100%",
          playerVars: { autoplay: 1, start: Math.floor(wanted.current), rel: 0, playsinline: 1 },
          events: {
            onReady: ({ target }) => {
              if (!live) return;
              player.current = target;
              target.seekTo(wanted.current, true);
              target.playVideo();
            },
          },
        });
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
      made?.destroy();
      player.current = null;
      box.replaceChildren();
    };
  }, [started, video.id]);

  if (failed)
    return (
      <p className="reviewNone">
        The player could not load here.{" "}
        <a href={"https://www.youtube.com/watch?v=" + video.id + "&t=" + Math.floor(wanted.current)} target="_blank" rel="noreferrer">
          Watch it on YouTube <Icon name="out" size={12} />
        </a>
      </p>
    );
  if (!started)
    return (
      <button type="button" className="reviewFrame still" onClick={() => setStarted(true)} aria-label={"Play " + video.title}>
        <img src={"https://i.ytimg.com/vi/" + video.id + "/hqdefault.jpg"} alt="" loading="lazy" />
        <span className="playMark">
          <Icon name="play" size={26} />
        </span>
        <span className="runTime">{clock(video.seconds)}</span>
      </button>
    );
  return <div className="reviewFrame" ref={host} />;
}

const Reviews = defineComponent({
  name: "Reviews",
  description:
    "YouTube reviews of one game. rows come from the review_videos Query; the component plays the best review and lists the moments in it that answer the shopper's question, each a button that jumps the video there. Never write moments or a summary yourself.",
  props: z.object({ title: z.string(), rows: Rows, empty: z.string().optional() }),
  component: function Reviews({ props }) {
    const { tool } = useHaul();
    const loading = useIsQueryLoading();
    const streaming = useIsStreaming();
    const videos = (Array.isArray(props.rows) ? props.rows : []).filter(isVideo);
    const [chosen, setChosen] = useState(0);
    const video = videos[Math.min(chosen, videos.length - 1)];
    const [moments, setMoments] = useState<Moment[] | "failed" | null>(null);
    const [seek, setSeek] = useState<{ at: number; nonce: number } | null>(null);
    const id = video?.id;
    const game = video?.game ?? "";
    const topic = video?.topic ?? "";
    useEffect(() => {
      if (streaming || !id) return;
      let live = true;
      setMoments(null);
      setSeek(null);
      tool<{ moments: Moment[] }>("video_moments", { id, game, topic }).then(
        (result) => live && setMoments(result.moments ?? []),
        () => live && setMoments("failed"),
      );
      return () => {
        live = false;
      };
    }, [id, game, topic, streaming, tool]);

    if (!video)
      return (
        <section className="reviews">
          <h2>{props.title}</h2>
          {loading || streaming ? (
            <>
              <p className="quoteStatus">Searching YouTube through Monid…</p>
              <div className="reviewBody">
                <div className="bone reviewBone" />
                <div className="reviewMoments">
                  <div className="bone" />
                  <div className="bone short" />
                  <div className="bone" />
                </div>
              </div>
            </>
          ) : (
            <p className="empty">{props.empty ?? "No video reviews found for this."}</p>
          )}
        </section>
      );

    return (
      <section className="reviews">
        <h2>{props.title}</h2>
        <p className="quoteStatus">
          <a href={"https://www.youtube.com/watch?v=" + video.id} target="_blank" rel="noreferrer">
            “{video.title}”
          </a>{" "}
          · {video.channel ? video.channel + " · " : ""}
          {compactCount(video.views)} views{video.posted ? " · " + video.posted : ""}
        </p>
        <div className={"reviewBody" + (loading ? " refreshing" : "")}>
          <ReviewPlayer video={video} seek={seek} />
          <div className="reviewMoments">
            {moments === null ? (
              <div role="status" aria-label="Reading the review">
                <div className="bone" />
                <div className="bone short" />
                <div className="bone" />
                <small>Reading the review's transcript through Monid…</small>
              </div>
            ) : moments === "failed" || moments.length === 0 ? (
              <p className="reviewNone">
                {moments === "failed"
                  ? "The transcript could not be read right now. The review still plays here."
                  : "This review has no transcript to skim. It still plays here."}
              </p>
            ) : (
              <>
                <h3 className="quoteSub">Jump to what matters</h3>
                <ol>
                  {moments.map((moment) => (
                    <li key={moment.at}>
                      <button
                        type="button"
                        className={"moment " + moment.side + (seek?.at === moment.at ? " on" : "")}
                        onClick={() => setSeek({ at: moment.at, nonce: Date.now() })}
                        title={SIDE_LABEL[moment.side] + ". Play from " + clock(moment.at)}
                      >
                        <span className="momentAt">
                          <Icon name="play" size={11} />
                          {clock(moment.at)}
                        </span>
                        <span className="momentText">{moment.text}</span>
                      </button>
                    </li>
                  ))}
                </ol>
                <small>Picked from what the reviewer says. Tap one to play from there.</small>
              </>
            )}
          </div>
        </div>
        {videos.length > 1 && (
          <div className="reviewPicks" role="group" aria-label="Other reviews">
            {videos.map((other, i) => (
              <button
                key={other.id}
                type="button"
                className={other.id === video.id ? "on" : ""}
                aria-pressed={other.id === video.id}
                onClick={() => setChosen(i)}
              >
                <img src={"https://i.ytimg.com/vi/" + other.id + "/mqdefault.jpg"} alt="" loading="lazy" />
                <span>
                  <strong>{other.title}</strong>
                  <small>
                    {other.channel} · {clock(other.seconds)}
                  </small>
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    );
  },
});

/* ---------- The haul, checked ---------- */

const HaulItem = defineComponent({
  name: "HaulItem",
  description:
    "One game in the shopper's haul, inside a HaulCheck. role: what this game adds to the haul, under 8 words. hours: your rough estimate of the hours it takes to finish, when you know the game.",
  props: z.object({ appId: z.number(), role: z.string(), hours: z.number().optional() }),
  component: () => null,
});

const Swap = defineComponent({
  name: "Swap",
  description:
    "One change to the haul, inside a HaulCheck: drop one game the haul holds and add zero to two games in its place. why: one sentence, under 24 words, with no prices in it. The shopper applies it with one tap.",
  props: z.object({ dropAppId: z.number(), addAppIds: z.array(z.number()), why: z.string() }),
  component: () => null,
});

const HaulCheck = defineComponent({
  name: "HaulCheck",
  description:
    "The answer to \"check my haul\". Lists the haul with live prices, adds the money up against the budget and your hours up into playtime, flags games of the same kind, and offers your swaps. items: one HaulItem per game in the haul. swaps: zero to three Swap items.",
  props: z.object({ items: z.array(HaulItem.ref), swaps: z.array(Swap.ref).optional() }),
  component: function HaulCheck({ props }) {
    const { money, store, plan, budget, taste, togglePlan, swap } = useHaul();
    useSyncExternalStore(store.subscribe, store.snapshot);
    const streaming = useIsStreaming();
    const items = (props.items ?? []).filter((item) => item?.props && Number.isInteger(item.props.appId));
    const swaps = (props.swaps ?? []).filter(
      (item) => item?.props && Number.isInteger(item.props.dropAppId) && Array.isArray(item.props.addAppIds),
    );
    useEffect(() => {
      // Waiting for the stream to end keeps a half-typed id from costing a lookup.
      if (streaming) return;
      for (const item of swaps)
        for (const id of [item.props.dropAppId, ...item.props.addAppIds]) if (Number.isInteger(id)) store.want(id);
    });

    // The haul itself is the list: it stays right while the shopper swaps and removes games.
    const rows = plan
      .map((id) => ({ game: store.get(id), item: items.find((entry) => entry.props.appId === id) }))
      .filter((row): row is { game: Game; item: (typeof items)[number] | undefined } => !!row.game);
    if (!rows.length)
      return <p className="empty">Your haul is empty. Tap Add on any game, then check it again.</p>;

    const total = rows.reduce((sum, row) => sum + (row.game.priced ? row.game.price : 0), 0);
    const saved = rows.reduce((sum, row) => sum + row.game.saving, 0);
    const timed = rows.filter((row) => (row.item?.props.hours ?? 0) > 0);
    const hours = timed.reduce((sum, row) => sum + (row.item?.props.hours ?? 0), 0);
    const left = budget - total;
    const groups = overlaps(rows.map((row) => row.game));
    const long = taste?.length === "short" ? timed.filter((row) => (row.item?.props.hours ?? 0) >= 40) : [];
    const noDeck = taste?.deck ? rows.filter((row) => row.game.deck === "unsupported") : [];
    const names = (list: { game: Game }[]) => list.map((row) => row.game.name).join(", ");
    const open = swaps
      .map((item) => {
        const drop = store.get(item.props.dropAppId);
        const adds = item.props.addAppIds.map((id) => store.get(id)).filter((game): game is Game => !!game);
        const done = !plan.includes(item.props.dropAppId) && adds.length > 0 && adds.every((game) => plan.includes(game.appId));
        return { item, drop, adds, done };
      })
      // A swap for a game that has since left the haul some other way has nothing left to offer.
      .filter((entry) => entry.drop && (entry.done || plan.includes(entry.drop.appId)));

    return (
      <section className="haulCheck">
        <div className="stats">
          <div className="stat">
            <span className="statLabel">In your haul</span>
            <strong {...whereNote("Count of the games currently in your haul. Updates live as you add, swap or remove games.")}>
              {rows.length}
            </strong>
            <small>{rows.length === 1 ? "game" : "games"}</small>
          </div>
          <div className={"stat" + (left < 0 ? " warn" : "")}>
            <span className="statLabel">Total</span>
            <strong
              {...whereNote(
                "Sum of today's live Steam prices for the " +
                  rows.length +
                  " " +
                  (rows.length === 1 ? "game" : "games") +
                  " in your haul. No model wrote this total; it updates as your haul changes.",
              )}
            >
              {formatMoney(total, money)}
            </strong>
            <small>
              {left < 0
                ? formatMoney(-left, money) + " over your budget"
                : formatMoney(left, money) + " left of " + formatMoney(budget, money)}
            </small>
          </div>
          <div className="stat">
            <span className="statLabel">You save</span>
            <strong {...whereNote("Sum of today's live Steam discounts (full price minus sale price) across the games in your haul.")}>
              {formatMoney(saved, money)}
            </strong>
            <small>against full price</small>
          </div>
          {hours > 0 && (
            <div className="stat">
              <span className="statLabel">Playtime</span>
              <strong
                {...whereNote(
                  "Sum of the model's rough playtime estimates for " +
                    timed.length +
                    " of your " +
                    rows.length +
                    " games. This is an estimate, not store data.",
                )}
              >
                ~{Math.round(hours)} h
              </strong>
              <small>
                A rough estimate{timed.length < rows.length ? " for " + timed.length + " of the " + rows.length + " games" : ""},
                not store data. About {Math.max(Math.round(hours / 10), 1)} weeks at 10 hours a week.
              </small>
            </div>
          )}
        </div>

        {groups.map((group) => (
          <p className="note warn" key={group.kind}>
            <b>
              {group.games.length} of these are {group.kind} games:
            </b>{" "}
            {group.games.map((game) => game.name).join(", ")}.
          </p>
        ))}
        {!groups.length && rows.length >= 2 && (
          <p className="note good">No two games here are the same kind, so nothing doubles up.</p>
        )}
        {long.length > 0 && (
          <p className="note warn">
            You said you like short games. {names(long)} {long.length === 1 ? "is a long one" : "are long ones"}.
          </p>
        )}
        {noDeck.length > 0 && (
          <p className="note warn">
            {names(noDeck)} {noDeck.length === 1 ? "does" : "do"} not run on Steam Deck, which you play on.
          </p>
        )}

        <ul className="haulLines">
          {rows.map(({ game, item }) => (
            <li key={game.appId}>
              {game.capsule && <img src={game.capsule} alt="" loading="lazy" />}
              <span className="lineText">
                <b>{game.name}</b>
                <small>{item?.props.role || kindOf(game) || game.tags[0] || "Added after this check"}</small>
              </span>
              {(item?.props.hours ?? 0) > 0 && (
                <span
                  className="hours"
                  {...whereNote("Rough playtime estimate written by the model for " + game.name + ", not read from Steam.")}
                >
                  ~{Math.round(item!.props.hours!)} h
                </span>
              )}
              <PriceTag game={game} />
              <a className="ghost" href={game.url} target="_blank" rel="noreferrer">
                Open on Steam <Icon name="out" size={12} />
              </a>
              <button type="button" className="remove" aria-label={"Remove " + game.name} onClick={() => togglePlan(game.appId)}>
                ×
              </button>
            </li>
          ))}
        </ul>

        {open.length > 0 && (
          <div className="swaps">
            <h2>Swaps worth a look</h2>
            <div className="swapGrid">
              {open.map(({ item, drop, adds, done }) => {
                const change = adds.reduce((sum, game) => sum + (game.priced ? game.price : 0), 0) - (drop!.priced ? drop!.price : 0);
                return (
                  <article className={"swap" + (done ? " done" : "")} key={item.props.dropAppId}>
                    <div className="swapSides">
                      <div className="swapOut">
                        <span>Drop</span>
                        <b>{drop!.name}</b>
                        <PriceTag game={drop!} />
                      </div>
                      <Icon name="swap" size={18} />
                      <div className="swapIn">
                        <span>{adds.length ? "Add" : "Add nothing"}</span>
                        {adds.map((game) => (
                          <a key={game.appId} href={game.url} target="_blank" rel="noreferrer">
                            <b>{game.name}</b>
                            <PriceTag game={game} />
                          </a>
                        ))}
                      </div>
                    </div>
                    <p>{item.props.why}</p>
                    <div className="swapFoot">
                      <span
                        {...(change !== 0
                          ? whereNote("Difference between today's live Steam prices for the games added and the game dropped in this swap.")
                          : {})}
                      >
                        {change === 0
                          ? "Same money"
                          : change < 0
                            ? "Frees " + formatMoney(-change, money)
                            : "Costs " + formatMoney(change, money) + " more"}
                      </span>
                      <button
                        type="button"
                        className="primary"
                        disabled={done || streaming}
                        onClick={() => swap(drop!.appId, adds.map((game) => game.appId))}
                      >
                        <Icon name={done ? "check" : "swap"} size={14} />
                        {done ? "Swapped" : "Make this swap"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}
      </section>
    );
  },
});

/* ---------- A friend's wishlist ---------- */

const isFriend = (value: unknown): value is Friend =>
  !!value && typeof value === "object" && typeof (value as Friend).name === "string";

const FriendPicker = defineComponent({
  name: "FriendPicker",
  description:
    "A box where the shopper pastes a friend's Steam profile. It writes the $variable that a friend_wishlist Query reads, and shows who was found. friend and problem come straight from that Query: theirs.friend and theirs.problem.",
  props: z.object({
    label: z.string(),
    value: reactive(z.string()),
    friend: z.any().optional(),
    problem: z.string().optional(),
  }),
  component: function FriendPicker({ props }) {
    const field = useStateField(props.label, props.value);
    const loading = useIsQueryLoading();
    const current = typeof field.value === "string" ? field.value : "";
    const [draft, setDraft] = useState(current === "sample" ? "" : current);
    const [changing, setChanging] = useState(false);
    const friend = isFriend(props.friend) ? props.friend : null;
    // Once a friend is found the box steps aside, so their games start higher on the page.
    if (friend && !changing)
      return (
        <section className="friend">
          <p className="friendFound">
            {friend.avatar && <img src={friend.avatar} alt="" />}
            <span>
              <b>{friend.name}</b> wants {friend.total} {friend.total === 1 ? "game" : "games"}, and {friend.onSale}{" "}
              {friend.onSale === 1 ? "is" : "are"} on sale now.
            </span>
            <button type="button" className="ghost" onClick={() => setChanging(true)}>
              Change friend
            </button>
          </p>
        </section>
      );
    return (
      <section className="friend">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!draft.trim()) return;
            field.setValue(draft.trim());
            setChanging(false);
          }}
        >
          <label htmlFor="friend-profile">{props.label}</label>
          <div className="field">
            <input
              id="friend-profile"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="steamcommunity.com/id/theirname"
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
            />
            <button type="submit" className="primary" disabled={!draft.trim() || loading}>
              {loading ? "Looking…" : "Look up"}
            </button>
          </div>
        </form>
        {friend ? (
          <button type="button" className="ghost" onClick={() => setChanging(false)}>
            Keep {friend.name}
          </button>
        ) : props.problem ? (
          <p className="failure" role="alert">
            {props.problem}
          </p>
        ) : (
          !loading && (
            <button
              type="button"
              className="ghost"
              onClick={() => {
                setDraft("");
                field.setValue("sample");
                setChanging(false);
              }}
            >
              No link handy? Try a sample friend <Icon name="arrow" size={14} />
            </button>
          )
        )}
      </section>
    );
  },
});

/* ---------- Controls bound to $variables ---------- */

const Slider = defineComponent({
  name: "Slider",
  description:
    "A range slider bound to a $variable, usually a price cap that a Query reads. format \"money\" shows the value as a price.",
  props: z.object({
    label: z.string(),
    value: reactive(z.number()),
    min: z.number(),
    max: z.number(),
    step: z.number().optional(),
    format: FormatSchema.optional(),
  }),
  component: function Slider({ props }) {
    const { money } = useHaul();
    const field = useStateField(props.label, props.value);
    const value = Number(field.value) || 0;
    return (
      <label className="control slider">
        <span>
          {props.label} <b>{formatValue(value, props.format, money)}</b>
        </span>
        <input
          type="range"
          min={props.min}
          max={props.max}
          step={props.step ?? 1}
          value={value}
          onChange={(event) => field.setValue(Number(event.target.value))}
        />
        <span className="scale" aria-hidden="true">
          <i>{formatValue(props.min, props.format, money)}</i>
          <i>{formatValue(props.max, props.format, money)}</i>
        </span>
      </label>
    );
  },
});

const Chips = defineComponent({
  name: "Chips",
  description:
    "Single-choice chips bound to a $variable, such as a tag or a topic that a Query reads. Give three to six options.",
  props: z.object({ label: z.string(), options: z.array(z.string()), value: reactive(z.string()) }),
  component: function Chips({ props }) {
    const field = useStateField(props.label, props.value);
    return (
      <div className="control chips" role="group" aria-label={props.label}>
        <span>{props.label}</span>
        <div>
          {(props.options ?? []).map((option) => (
            <button
              type="button"
              key={option}
              aria-pressed={field.value === option}
              onClick={() => field.setValue(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </div>
    );
  },
});

const Controls = defineComponent({
  name: "Controls",
  description: "A row holding Slider and Chips controls. Place it above the list they filter.",
  props: z.object({ items: z.array(z.union([Slider.ref, Chips.ref])) }),
  component: ({ props, renderNode }) => <div className="controls">{renderNode(props.items)}</div>,
});

/* ---------- Actions ---------- */

const addToPlan = defineAction({
  name: "AddToPlan",
  description: "Adds one game to the shopper's haul (their shopping list) by Steam app id.",
  params: z.object({ appId: z.number() }),
});

const Button = defineComponent({
  name: "Button",
  description:
    "A button that runs an action: @AddToPlan(appId), @Set($var, value), @OpenUrl(url), or several in Action([...]).",
  props: z.object({ label: z.string(), action: action() }),
  component: function Button({ props }) {
    const trigger = useTriggerAction();
    return (
      <button type="button" className="primary" onClick={() => trigger(props.label, undefined, props.action)}>
        {props.label}
      </button>
    );
  },
});

const Lead = defineComponent({
  name: "Lead",
  description:
    "A follow-up the shopper can tap to get a new screen. label: under 6 words. ask: the full question to answer next, written as the shopper would ask it.",
  props: z.object({ label: z.string(), ask: z.string() }),
  component: function Lead({ props }) {
    const trigger = useTriggerAction();
    const streaming = useIsStreaming();
    return (
      <button
        type="button"
        className="lead"
        disabled={streaming}
        onClick={() => trigger(props.ask)}
      >
        {props.label}
        <Icon name="arrow" size={14} />
      </button>
    );
  },
});

const Leads = defineComponent({
  name: "Leads",
  description: "Two or three Lead follow-ups. Always the last block of a Screen.",
  props: z.object({ items: z.array(Lead.ref) }),
  component: ({ props, renderNode }) => <nav className="leads">{renderNode(props.items)}</nav>,
});

/* ---------- Root ---------- */

const Screen = defineComponent({
  name: "Screen",
  description:
    "The whole answer. title: under 9 words, states the answer. subtitle: one sentence of context. blocks: the working parts, most important first.",
  props: z.object({
    title: z.string(),
    subtitle: z.string(),
    blocks: z.array(
      z.union([
        Stats.ref,
        BudgetPlanner.ref,
        Shelf.ref,
        DealGrid.ref,
        Compare.ref,
        Verdict.ref,
        PriceCheck.ref,
        Quotes.ref,
        Reviews.ref,
        HaulCheck.ref,
        FriendPicker.ref,
        Controls.ref,
        BarChart.ref,
        Note.ref,
        Text.ref,
        Button.ref,
        Leads.ref,
      ]),
    ),
  }),
  component: function Screen({ props, renderNode }) {
    const root = useRef<HTMLElement>(null);
    const [where, setWhere] = useState<WhereTarget | null>(null);
    const close = useCallback(() => setWhere(null), []);
    const [players, setPlayers] = useState<Game | null>(null);
    const closePlayers = useCallback(() => setPlayers(null), []);
    // Any number on the screen opens where it came from: the model's formula, or the store it was read from.
    const open = (target: EventTarget | null) => {
      const found = root.current ? findWhere(target, root.current) : null;
      if (found) setWhere(found);
      return !!found;
    };
    return (
      <article
        className="screen"
        ref={root}
        onClick={(event) => open(event.target)}
        onKeyDown={(event) => {
          if ((event.key === "Enter" || event.key === " ") && open(event.target)) event.preventDefault();
        }}
      >
        <header>
          <h1>{props.title}</h1>
          {props.subtitle && <p>{props.subtitle}</p>}
        </header>
        <PlayersContext.Provider value={setPlayers}>{renderNode(props.blocks)}</PlayersContext.Provider>
        {where && <WhereCard target={where} onClose={close} />}
        {players && <PlayersPanel key={players.appId} game={players} onClose={closePlayers} />}
      </article>
    );
  },
});

export const library = createLibrary({
  root: "Screen",
  components: [
    Screen,
    Stats,
    Stat,
    BudgetPlanner,
    Pick,
    Shelf,
    DealGrid,
    Compare,
    CompareRow,
    Verdict,
    PriceCheck,
    Quotes,
    Reviews,
    HaulCheck,
    HaulItem,
    Swap,
    FriendPicker,
    Controls,
    Slider,
    Chips,
    BarChart,
    Note,
    Text,
    Button,
    Leads,
    Lead,
  ],
  actions: [addToPlan],
  componentGroups: [
    { name: "Page", components: ["Screen", "Stats", "Stat", "Note", "Text", "BarChart"] },
    {
      name: "Games",
      components: [
        "BudgetPlanner",
        "Pick",
        "Shelf",
        "DealGrid",
        "Compare",
        "CompareRow",
        "Verdict",
        "PriceCheck",
        "Quotes",
        "Reviews",
        "HaulCheck",
        "HaulItem",
        "Swap",
      ],
      notes: [
        "- Pick, Compare, Verdict and PriceCheck take Steam app ids. Use only ids listed in the shopper's data. For any other game, run a Query and show its rows in a DealGrid.",
        "- Never type a price, discount or review score into text. The components show the real ones.",
      ],
    },
    {
      name: "Controls and actions",
      components: ["Controls", "Slider", "Chips", "FriendPicker", "Button", "Leads", "Lead"],
      notes: [
        "- A Slider or Chips control must be bound to a $variable that a Query argument reads, so moving it refreshes the list without asking you again.",
      ],
    },
  ],
});

export default library;
