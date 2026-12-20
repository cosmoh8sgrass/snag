import { readSourceTarget, useDataSources } from "@openuidev/react-lang";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatMoney } from "../lib/format";
import { chain } from "../lib/sources";
import { useHaul } from "./context";

/** What a tap on a number found: a prop the model wrote in OpenUI Lang, or a store value looked up by app id. */
export type WhereTarget = { value: string; anchor: DOMRect } & (
  | { kind: "prop"; id: string; prop: string }
  | { kind: "price" | "reviews"; appId: number }
  | { kind: "note"; text: string }
);

/** Lets a number be reached and opened from the keyboard as well as by a tap. */
export const TAPPABLE = { tabIndex: 0, role: "button", "aria-haspopup": "dialog" } as const;

/** Marks a price or review score, which components read from the store by app id, never from the model. */
export const whereStore = (kind: "price" | "reviews", appId: number) => ({ "data-where": kind, "data-app": appId, ...TAPPABLE });

/** Marks a number whose source a component knows best, with the sentence that explains it. */
export const whereNote = (text: string) => ({ "data-where": "note", "data-note": text, ...TAPPABLE });

/** The number under a tap inside `boundary`, or null. A number inside a link leaves the link to work. */
export function findWhere(target: EventTarget | null, boundary: Element): WhereTarget | null {
  const start = target instanceof Element ? target : null;
  const el = start?.closest<HTMLElement>("[data-where], [data-openui-prop]");
  if (!start || !el || !boundary.contains(el)) return null;
  const control = start.closest("a, button, input, select, textarea, label");
  if (control && control.contains(el)) return null;
  const base = { value: el.textContent?.trim() ?? "", anchor: el.getBoundingClientRect() };
  const kind = el.dataset.where;
  if (kind === "price" || kind === "reviews") return { ...base, kind, appId: Number(el.dataset.app) };
  if (kind === "note") return { ...base, kind, text: el.dataset.note ?? "" };
  const found = readSourceTarget(el, boundary);
  return found?.prop ? { ...base, kind: "prop", id: found.id, prop: found.prop } : null;
}

const QUERY_SOURCE: Record<string, string> = {
  wishlist: "Your Steam wishlist with live store prices, read by Snag's server.",
  find_deals: "Steam's store search for games on sale now, read by Snag's server.",
  friend_wishlist: "Your friend's public Steam wishlist, read by Snag's server.",
  player_voices: "Reddit threads found through Monid (scrapecreators /reddit/search).",
  review_videos: "YouTube reviews found through Monid (litescrape /youtube/search).",
};

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

const shortArgs = (args: unknown) => {
  const text = JSON.stringify(args ?? {});
  return text.length > 70 ? text.slice(0, 69) + "…" : text;
};

/** How the model's formula for one prop reaches live data, step by step. */
/** Who wrote the formula, and what that means for the number it shows. */
function verdict(writer: "model" | "planner" | "saved" | null, live: boolean): string {
  if (writer === "saved")
    return live
      ? "This saved screen keeps the formula, not the number. Your browser works it out again from today's data."
      : "This value was written into the screen when it was made. It is not read from live data.";
  const author = writer === "planner" ? "Snag's built-in planner" : "The model";
  return live
    ? author + " wrote this formula in OpenUI Lang. Your browser works the number out from live data, so it follows the data and your settings."
    : author + " wrote this value straight into the screen. It is not read from live data.";
}

function PropSource({ target }: { target: Extract<WhereTarget, { kind: "prop" }> }) {
  const sources = useDataSources();
  const { writer } = useHaul();
  const prop = sources?.components[target.id]?.props[target.prop];
  if (!sources || !prop) return <p>This screen is still being written. Tap the number again in a moment.</p>;
  const live = prop.queries.length > 0 || prop.state.length > 0;
  return (
    <>
      <p className="whereValue">{target.value}</p>
      <ol className="whereChain">
        <li>
          <code>
            {target.prop} = {prop.expr}
          </code>
        </li>
        {chain(prop.expr, prop.via, sources.formulas).map((name) => (
          <li key={name}>
            <code>
              {name} = {sources.formulas[name] ?? "…"}
            </code>
          </li>
        ))}
        {prop.queries.map((name) => {
          const query = sources.queries[name];
          return (
            <li key={name}>
              <code>
                {name} = Query("{query?.toolName ?? "?"}", {shortArgs(query?.args)})
              </code>
              <small>{QUERY_SOURCE[query?.toolName ?? ""] ?? "A lookup Snag runs for this screen."}</small>
            </li>
          );
        })}
        {prop.state.map((name) => (
          <li key={name}>
            <code>
              {name} = {JSON.stringify(sources.state[name])}
            </code>
            <small>A setting on this screen. Change it and the number follows.</small>
          </li>
        ))}
      </ol>
      <p className="whereVerdict">{verdict(writer, live)}</p>
    </>
  );
}

/** A price or review score, which no model writes: components look it up by the game's id. */
function StoreSource({ target }: { target: Extract<WhereTarget, { kind: "price" | "reviews" }> }) {
  const { store, money, cc } = useHaul();
  const game = store.get(target.appId);
  if (!game) return <p>Steam has not answered for this game yet.</p>;
  const region = regionNames.of(cc) ?? cc;
  if (target.kind === "reviews")
    return (
      <>
        <p className="whereValue">{game.reviewPct === null ? "No reviews yet" : game.reviewPct + "% positive"}</p>
        {game.reviewPct !== null && (
          <p>
            {game.reviewLabel}: {game.reviewPct}% of {game.reviewCount.toLocaleString("en-US")} Steam reviews of {game.name} are
            positive.
          </p>
        )}
        <p className="whereVerdict">
          Read live from Steam's own review summary. The screen names the game only by its id ({game.appId}); it never writes a
          score.
        </p>
        <a href={game.url + "#app_reviews_hash"} target="_blank" rel="noreferrer">
          See the reviews on Steam ↗
        </a>
      </>
    );
  const ends = game.saleEnds
    ? new Date(game.saleEnds * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : "";
  return (
    <>
      <p className="whereValue">{game.free ? "Free" : game.priced ? game.priceText : "No price"}</p>
      {game.priced && game.discount > 0 && (
        <p>
          {game.discount}% off the usual {game.baseText}, so you save {formatMoney(game.saving, money)}.
          {ends && " The sale price ends " + ends + "."}
        </p>
      )}
      <p className="whereVerdict">
        Steam's price in {region}, read live from the Steam store by Snag's server. The screen names the game only by its id (
        {game.appId}); it never writes a price.
      </p>
      <a href={game.url} target="_blank" rel="noreferrer">
        Check it on Steam ↗
      </a>
    </>
  );
}

/** The card a tapped number opens, placed next to it. */
export function WhereCard({ target, onClose }: { target: WhereTarget; onClose: () => void }) {
  const card = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const box = card.current?.getBoundingClientRect();
    if (!box) return;
    const { anchor } = target;
    const left = Math.min(Math.max(anchor.left, 12), window.innerWidth - box.width - 12);
    const below = anchor.bottom + 8;
    const top = below + box.height > window.innerHeight - 12 ? Math.max(anchor.top - box.height - 8, 12) : below;
    setPlace({ top, left });
  }, [target]);

  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (!card.current?.contains(event.target as Node)) onClose();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    // The card is placed against where the number was; once the page moves, that place is wrong.
    const moved = (event: Event) => {
      if (!card.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", away, true);
    // Capture on window: other Escape handlers on the page must not swallow the one that closes this.
    window.addEventListener("keydown", key, true);
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", onClose);
    card.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  // On the page body: the screen's column clips anything that reaches past it.
  return createPortal(
    <div
      ref={card}
      className="whereCard"
      role="dialog"
      aria-label="Where this number comes from"
      tabIndex={-1}
      style={place ?? { top: 0, left: 0, visibility: "hidden" }}
    >
      <div className="whereHead">
        <span>Where this comes from</span>
        <button type="button" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      {target.kind === "prop" ? (
        <PropSource target={target} />
      ) : target.kind === "note" ? (
        <>
          <p className="whereValue">{target.value}</p>
          <p className="whereVerdict">{target.text}</p>
        </>
      ) : (
        <StoreSource target={target} />
      )}
    </div>,
    document.body,
  );
}
