import type { ReactNode } from "react";
import type { Game } from "../../shared/types";
import { compactCount } from "../lib/format";
import { useHaul } from "./context";

export function Icon({ name, size = 16 }: { name: "plus" | "check" | "out" | "arrow" | "pin" | "swap"; size?: number }) {
  const paths = {
    plus: "M12 5v14M5 12h14",
    check: "M5 12.5l4.5 4.5L19 7.5",
    out: "M9 5h10v10M19 5L6 18",
    arrow: "M5 12h14M13 6l6 6-6 6",
    pin: "M9 4h6l-1 5 3 4H7l3-4-1-5zM12 13v7",
    swap: "M4 8h14l-3-3M20 16H6l3 3",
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
    <span className={"review " + reviewTone(game.reviewPct)} title={game.reviewLabel}>
      <b>{game.reviewPct}%</b> of {compactCount(game.reviewCount)}
    </span>
  );
}

export function PriceTag({ game }: { game: Game }) {
  if (game.free) return <span className="price">Free</span>;
  if (!game.priced) return <span className="price muted">No price</span>;
  return (
    <span className="price">
      {game.discount > 0 && <span className="off">-{game.discount}%</span>}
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
  return (
    <article className="gameCard">
      <a className="art" href={game.url} target="_blank" rel="noreferrer" aria-label={"Open " + game.name + " on Steam"}>
        {game.image && <img src={game.image} alt="" loading="lazy" />}
        {badge && <span className="badge">{badge}</span>}
      </a>
      <div className="cardBody">
        <h3>
          <a href={game.url} target="_blank" rel="noreferrer">
            {game.name}
          </a>
        </h3>
        <div className="meta">
          <ReviewChip game={game} />
          {game.tags.slice(0, 2).map((tag) => (
            <span className="tag" key={tag}>
              {tag}
            </span>
          ))}
        </div>
        {children}
        <div className="cardFoot">
          <PriceTag game={game} />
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
