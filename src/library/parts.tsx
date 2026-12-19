import { type ReactNode, useContext } from "react";
import { likedTag } from "../../shared/haul";
import type { Game } from "../../shared/types";
import { compactCount } from "../lib/format";
import { PlayersContext, useHaul } from "./context";
import { whereStore } from "./where";

export function Icon({
  name,
  size = 16,
}: {
  name: "plus" | "check" | "out" | "arrow" | "pin" | "swap" | "heart" | "receipt" | "play" | "chat";
  size?: number;
}) {
  const paths = {
    heart: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
    receipt: "M6 3h12v18l-3-2-3 2-3-2-3 2V3zM9 8h6M9 12h6",
    plus: "M12 5v14M5 12h14",
    check: "M5 12.5l4.5 4.5L19 7.5",
    out: "M9 5h10v10M19 5L6 18",
    arrow: "M5 12h14M13 6l6 6-6 6",
    pin: "M9 4h6l-1 5 3 4H7l3-4-1-5zM12 13v7",
    swap: "M4 8h14l-3-3M20 16H6l3 3",
    play: "M8 5.5v13l10.5-6.5z",
    chat: "M4 5h16v11H10l-5 4v-4H4z",
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

function reviewTone(pct: number): string {
  if (pct >= 85) return "great";
  if (pct >= 70) return "good";
  if (pct >= 40) return "mixed";
  return "bad";
}

export function ReviewChip({ game }: { game: Game }) {
  if (game.reviewPct === null) return <span className="review none">No reviews yet</span>;
  return (
    <span className={"review " + reviewTone(game.reviewPct)} title={game.reviewLabel} {...whereStore("reviews", game.appId)}>
      <b>{game.reviewPct}%</b> of {compactCount(game.reviewCount)}
    </span>
  );
}

/** `bare` leaves the discount out, for a card that already shows it on the art. */
export function PriceTag({ game, bare }: { game: Game; bare?: boolean }) {
  if (game.free) return <span className="price">Free</span>;
  if (!game.priced) return <span className="price muted">No price</span>;
  return (
    <span className="price" {...whereStore("price", game.appId)}>
      {game.discount > 0 && !bare && <span className="off">-{game.discount}%</span>}
      {game.discount > 0 && <s>{game.baseText}</s>}
      <strong>{game.priceText}</strong>
    </span>
  );
}

export function PlanButton({ appId }: { appId: number }) {
  const { plan, togglePlan } = useHaul();
  const added = plan.includes(appId);
  return (
    <button
      type="button"
      className={"planButton" + (added ? " added" : "")}
      aria-pressed={added}
      onClick={() => togglePlan(appId)}
    >
      <Icon name={added ? "check" : "plus"} size={14} />
      {added ? "In haul" : "Add"}
    </button>
  );
}

export function GameCard({ game, badge, children }: { game: Game; badge?: string; children?: ReactNode }) {
  const { taste, plan } = useHaul();
  const askPlayers = useContext(PlayersContext);
  const liked = taste ? likedTag(game, taste.tags)?.tag : undefined;
  // The tag the shopper asked for leads the row, so a glance says why this card is here.
  const tags = [...(liked ? [liked] : []), ...game.tags.filter((tag) => tag !== liked)].slice(0, 3);
  return (
    <article className={"gameCard" + (plan.includes(game.appId) ? " picked" : "")}>
      <a className="art" href={game.url} target="_blank" rel="noreferrer" aria-label={"Open " + game.name + " on Steam"}>
        {game.image && <img src={game.image} alt="" loading="lazy" />}
        {badge && <span className="badge">{badge}</span>}
        {game.priced && game.discount > 0 && <span className="off">-{game.discount}%</span>}
      </a>
      <div className="cardBody">
        <h3>
          <a href={game.url} target="_blank" rel="noreferrer" title={game.name}>
            {game.name}
          </a>
        </h3>
        <div className="meta">
          <ReviewChip game={game} />
          {tags.map((tag) => (
            <span className={"tag" + (tag === liked ? " liked" : "")} key={tag} title={tag === liked ? "In your taste" : undefined}>
              {tag === liked && <Icon name="heart" size={11} />}
              {tag}
            </span>
          ))}
        </div>
        {children}
        <div className="cardFoot">
          <PriceTag game={game} bare />
          {askPlayers && (
            <button
              type="button"
              className="playersButton"
              onClick={() => askPlayers(game)}
              aria-label={"What players say about " + game.name}
              title="What players say on Reddit"
            >
              <Icon name="chat" size={14} />
            </button>
          )}
          <PlanButton appId={game.appId} />
        </div>
      </div>
    </article>
  );
}

export function CardSkeleton() {
  return (
    <article className="gameCard skeleton" aria-hidden="true">
      <div className="art" />
      <div className="cardBody">
        <div className="bone wide" />
        <div className="bone" />
        <div className="bone short" />
      </div>
    </article>
  );
}
