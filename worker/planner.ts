import { isBroad, kindOf, kindsOf, likedTag, overlaps } from "../shared/haul.ts";
import type { Game, PriceHistory, ScreenRequest, Taste } from "../shared/types.ts";
import { findGames } from "./names.ts";
import { reviewScore } from "./steam.ts";

/**
 * Writes a screen without a model. It answers the home screen for everyone, and every question
 * when no LLM key is configured or the model call fails, so the app never shows a dead end.
 * The output is OpenUI Lang, rendered by the same Renderer as a model's answer.
 */

const q = (value: string) => JSON.stringify(value);

/**
 * How well a game suits what the shopper said they like. `fit` runs from -1 (it cannot run on
 * the device they play on) to 1; `liked` is the tag of theirs it carries.
 */
export function tasteFit(game: Game, taste: Taste | undefined): { fit: number; liked: string; clash: string } {
  if (!taste) return { fit: 0, liked: "", clash: "" };
  const liked = likedTag(game, taste.tags)?.wanted ?? "";
  const coop = game.tags.some((tag) => /co-?op/i.test(tag));
  if (taste.deck && game.deck === "unsupported")
    return { fit: -1, liked, clash: "It does not run on Steam Deck, which you play on" };
  const fit = (liked ? 0.6 : 0) + (taste.play === "co-op" && coop ? 0.2 : 0) + (taste.deck && game.deck === "verified" ? 0.2 : 0);
  return { fit, liked, clash: "" };
}

/** Higher is a better buy: well reviewed, deeply discounted, wanted more, and in the shopper's taste. */
function score(game: Game, rank: number, taste?: Taste): number {
  const wanted = 1 / Math.sqrt(rank + 1);
  return reviewScore(game) * 0.5 + (game.discount / 100) * 0.35 + wanted * 0.15 + tasteFit(game, taste).fit * 0.3;
}

/** What kind of game it is, then the facts that set it apart. The discount is on the price tag already. */
function reason(game: Game, rank = 99, taste?: Taste, onCard = false): string {
  const facts: string[] = [];
  if (rank < 3) facts.push("near the top of your wishlist");
  if (game.reviewPct !== null && game.reviewPct >= 95 && game.reviewCount >= 5000) facts.push("loved by almost everyone who played it");
  else if (game.reviewPct !== null && game.reviewPct >= 85) facts.push("very well reviewed");
  else if (game.reviewPct !== null && game.reviewPct < 70) facts.push("players are split on it");
  if (onCard && game.discount >= 75) facts.push("at a deep discount");
  if (game.deck === "verified") facts.push("runs well on Steam Deck");
  if (!facts.length) facts.push(game.discount >= 50 ? "half price or better" : "on sale now");
  const sentence = facts.slice(0, 2).join(", ");
  // A card shows the game's tags and marks the one in the shopper's taste, so its sentence does not repeat them.
  if (onCard) return sentence[0].toUpperCase() + sentence.slice(1) + ".";
  // "Puzzle, Platformer" says more about a game than "Singleplayer, Indie" does.
  const telling = game.tags.filter((tag) => !isBroad(tag));
  const kind = (telling.length ? telling : game.tags).slice(0, 2).join(", ");
  const { liked } = tasteFit(game, taste);
  // Naming the tag again right after it opened the sentence would only repeat it.
  const suits = !liked ? "" : kind.toLowerCase().includes(liked.toLowerCase()) ? " In your taste." : " In your taste: " + liked + ".";
  return (kind ? kind + ". " : "") + sentence[0].toUpperCase() + sentence.slice(1) + "." + suits;
}

function leads(items: [string, string][]): string[] {
  return [
    "leads = Leads([" + items.map((_, i) => "lead" + i).join(", ") + "])",
    ...items.map(([label, ask], i) => "lead" + i + " = Lead(" + q(label) + ", " + q(ask) + ")"),
  ];
}

function budgetScreen(games: Game[], total: number, budget: number, taste?: Taste): string {
  const ranked = games
    .map((game, i) => ({ game, rank: i, value: score(game, i, taste) }))
    .filter((r) => r.game.priced && r.game.discount > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 12);
  if (!ranked.length) return overviewScreen(games, total, taste);
  const top = ranked[0].game;
  const how = taste?.tags.length
    ? "Ranked for your taste, then by reviews and discount."
    : "Ranked by reviews, discount and how much you want each one.";
  return [
    "root = Screen(" + q("Your haul for this budget") + ", " + q(how + " Drag the budget, pin what you must have.") + ", [plan, leads])",
    "$budget = " + Math.max(Math.round(budget), 0),
    "plan = BudgetPlanner($budget, [" + ranked.map((_, i) => "p" + i).join(", ") + "])",
    ...ranked.map((r, i) => "p" + i + " = Pick(" + r.game.appId + ", " + q(reason(r.game, r.rank, taste)) + (i === 0 ? ", " + q("Best value") : "") + ")"),
    ...leads([
      ["Is " + top.name + " at its lowest?", "Is " + top.name + " at its lowest price ever, or should I wait?"],
      ["Find co-op deals", "Find well reviewed co-op games on sale under my budget"],
    ]),
  ].join("\n");
}

function dealsScreen(question: string, budget: number): string {
  const lower = question.toLowerCase();
  const tags: [RegExp, string][] = [
    [/co-?op|couch|friends|multiplayer/, "Co-op"],
    [/rogue/, "Roguelike"],
    [/cozy|relax/, "Cozy"],
    [/rpg/, "RPG"],
    [/horror/, "Horror"],
    [/strategy/, "Strategy"],
    [/puzzle/, "Puzzle"],
    [/open world/, "Open World"],
    [/indie/, "Indie"],
  ];
  const tag = tags.find(([pattern]) => pattern.test(lower))?.[1] ?? "Indie";
  const options = [...new Set([tag, "Co-op", "Roguelike", "RPG", "Cozy", "Strategy"])].slice(0, 6);
  const asked = Number(lower.match(/(?:under|below|less than|max)\s*[^\d]{0,3}([\d,]+)/)?.[1]?.replace(/,/g, ""));
  const cap = asked > 0 ? asked : Math.max(Math.round(budget / 4), 1);
  const ceiling = Math.max(cap * 4, 20);
  return [
    "root = Screen(" + q(tag + " games on sale") + ", " + q("Live from the Steam store. Move the cap or switch the tag and the list refreshes.") + ", [controls, grid, leads])",
    "$cap = " + cap,
    "$tag = " + q(tag),
    "controls = Controls([Slider(\"Price cap\", $cap, 0, " + ceiling + ", " + Math.max(Math.round(ceiling / 40), 1) + ", \"money\"), Chips(\"Tag\", " + JSON.stringify(options) + ", $tag)])",
    'deals = Query("find_deals", {maxPrice: $cap, tag: $tag, sort: "reviews", limit: 12}, {rows: []})',
    'grid = DealGrid(deals.rows, "Nothing on sale under this cap. Raise it or switch the tag.")',
    ...leads([
      ["Plan my whole budget", "What should I buy from my wishlist with my budget?"],
      ["Show my best wishlist deals", "Which games on my wishlist have the best deals right now?"],
    ]),
  ].join("\n");
}

function compareScreen(a: Game, b: Game, rankA: number, rankB: number, taste?: Taste): string {
  const better = score(a, rankA, taste) >= score(b, rankB, taste) ? a : b;
  return [
    "root = Screen(" + q(a.name + " or " + b.name + "?") + ", " + q("Side by side on what the store knows today.") + ", [table, verdict, leads])",
    "table = Compare([" + a.appId + ", " + b.appId + "])",
    "verdict = Verdict(" + better.appId + ", \"buy\", " + q("Start with " + better.name) + ", [" + q(reason(better, 99, taste)) + ", " + q("It scores higher on reviews and discount together.") + "])",
    ...leads([
      ["What do players say?", "Is " + better.name + " worth it? Show me what players say."],
      ["Fit both in my budget", "What should I buy from my wishlist with my budget?"],
    ]),
  ].join("\n");
}

const month = (unix: number) =>
  new Date(unix * 1000).toLocaleDateString("en", { month: "short", year: "numeric", timeZone: "UTC" });

function verdictScreen(game: Game, history: PriceHistory | undefined, taste?: Taste): string {
  const good = (game.reviewPct ?? 0) >= 80;
  const record = history && history.lowestUsd !== null && history.steamUsd !== null ? history : null;
  const nearLow = !!record && record.steamUsd! <= record.lowestUsd! * 1.1;
  // A low from years ago rarely comes back; a recent one usually does at the next sale.
  const recentLow = !!record?.lowestDate && Date.now() / 1000 - record.lowestDate < 550 * 86400;
  const cheaperLately = !!record && !nearLow && recentLow && record.steamUsd! > record.lowestUsd! * 1.25;
  const suits = tasteFit(game, taste);
  const call =
    (game.reviewPct ?? 100) < 60 || suits.clash
      ? "skip"
      : !game.discount || cheaperLately
        ? "wait"
        : good && (nearLow || game.discount >= 40)
          ? "buy"
          : "wait";
  const headline = suits.clash
    ? "It will not run on your Steam Deck"
    : call === "skip"
      ? "Players are not happy with it"
      : call === "buy"
        ? nearLow
          ? "As cheap as it has ever been"
          : "Take it at this price"
        : !game.discount
          ? "Wait for a sale"
          : "Hold off for a deeper cut";
  const priceFact = !game.discount
    ? "It is at full price right now"
    : nearLow
      ? "This matches the lowest price on record"
      : cheaperLately
        ? "It was cheaper in " + month(record!.lowestDate!) + " and may be again"
        : record?.lowestDate
          ? "Its record low dates from " + month(record.lowestDate) + ", so do not wait for that"
          : "It is on sale right now";
  const reasons = [
    ...(suits.clash ? [suits.clash] : []),
    game.reviewLabel ? "Steam reviews are " + game.reviewLabel.toLowerCase() : "It has few reviews so far",
    priceFact,
    ...(suits.liked ? ["It is in your taste: " + suits.liked] : game.deck === "verified" ? ["Verified on Steam Deck"] : []),
  ].slice(0, 3);
  const title = call === "buy" ? "Buy " + game.name + " now" : call === "skip" ? "Skip " + game.name : "Wait on " + game.name;
  return [
    "root = Screen(" + q(title) + ", " + q("A call from the store's numbers, the price record and what players wrote.") + ", [verdict, check, voices, reviews, leads])",
    "verdict = Verdict(" + game.appId + ", " + q(call) + ", " + q(headline) + ", " + JSON.stringify(reasons) + ")",
    "check = PriceCheck(" + game.appId + ")",
    'talk = Query("player_voices", {game: ' + q(game.name) + ', topic: "worth it"}, {rows: []})',
    'voices = Quotes("What players say", talk.rows)',
    'watch = Query("review_videos", {game: ' + q(game.name) + ', topic: "worth it"}, {rows: []})',
    'reviews = Reviews("What reviewers say", watch.rows)',
    ...leads([
      ["Plan my whole budget", "What should I buy from my wishlist with my budget?"],
      ["Find similar deals", "Find well reviewed " + (game.tags[0] ?? "indie") + " games on sale"],
    ]),
  ].join("\n");
}

/**
 * A second look at what is already in the haul: what each game is, what doubles up, and a swap
 * or two. The component adds up live prices itself, so the haul can change while this is open.
 */
function haulScreen(haul: Game[], games: Game[], budget: number, taste?: Taste): string {
  const rank = (game: Game) => {
    const at = games.findIndex((g) => g.appId === game.appId);
    return at < 0 ? games.length : at;
  };
  const worth = (game: Game) => score(game, rank(game), taste);
  const total = haul.reduce((sum, game) => sum + (game.priced ? game.price : 0), 0);
  const groups = overlaps(haul);
  const inHaul = new Set(haul.map((game) => game.appId));
  const kinds = new Set(haul.flatMap(kindsOf));
  const swaps: string[] = [];
  if (budget > 0 && total > budget) {
    // The way back under budget that costs the least quality: let go of the weakest picks first.
    let over = total - budget;
    for (const game of [...haul].sort((a, b) => worth(a) - worth(b))) {
      if (over <= 0 || swaps.length >= 2) break;
      swaps.push("Swap(" + game.appId + ", [], " + q("It is the weakest pick here, and letting it go helps bring the haul back under your budget.") + ")");
      over -= game.price;
    }
  } else {
    const left = Math.max(budget - total, 0);
    for (const group of groups.slice(0, 2)) {
      const drop = [...group.games].sort((a, b) => worth(a) - worth(b))[0];
      const add = games
        // Something the haul has none of yet, paid for by the game it replaces and what the budget has left.
        .filter((g) => g.priced && g.discount > 0 && !inHaul.has(g.appId) && kindOf(g) && kindsOf(g).every((kind) => !kinds.has(kind)) && g.price <= drop.price + left)
        .sort((a, b) => worth(b) - worth(a))[0];
      if (!add) continue;
      inHaul.add(add.appId);
      for (const kind of kindsOf(add)) kinds.add(kind);
      swaps.push(
        "Swap(" + drop.appId + ", [" + add.appId + "], " +
          q("This haul doubles up on " + group.kind + " games. " + add.name + " brings " + kindOf(add) + " instead.") + ")",
      );
    }
  }
  const role = (game: Game) => {
    const kind = kindOf(game) || game.tags[0] || "Game";
    return kind + (game.reviewLabel ? ", " + game.reviewLabel.toLowerCase() + " reviews" : "") + (tasteFit(game, taste).liked ? ", in your taste" : "");
  };
  const title = !haul.length
    ? "Your haul is empty"
    : budget > 0 && total > budget
      ? "Your haul is over budget"
      : groups.length
        ? "Your haul doubles up on " + groups[0].kind
        : "Your haul holds up";
  return [
    "root = Screen(" + q(title) + ", " + q("What each game adds, what overlaps, and what to swap. Totals follow your haul as you change it.") + ", [check, leads])",
    "check = HaulCheck([" + haul.map((_, i) => "h" + i).join(", ") + "], [" + swaps.map((_, i) => "s" + i).join(", ") + "])",
    ...haul.map((game, i) => "h" + i + " = HaulItem(" + game.appId + ", " + q(role(game)) + ")"),
    ...swaps.map((swap, i) => "s" + i + " = " + swap),
    ...leads([
      ["Plan my whole budget", "What should I buy from my wishlist with my budget?"],
      ["Pick a gift for a friend", "Pick a gift for a friend from their wishlist"],
    ]),
  ].join("\n");
}

/** A friend's wishlist at the shopper's prices, for gifts and for games both of them want. */
function giftScreen(question: string, budget: number): string {
  const lower = question.toLowerCase();
  const friend = question.match(/(?:https?:\/\/)?steamcommunity\.com\/(?:id|profiles)\/[\w.-]+/i)?.[0] ?? "";
  const asked = Number(lower.match(/(?:under|below|less than|max|up to|around)\s*[^\d]{0,3}([\d,]+)/)?.[1]?.replace(/,/g, ""));
  const cap = asked > 0 ? asked : Math.max(Math.round(budget / 2), 1);
  const ceiling = Math.max(cap * 3, 20);
  const coop = /co-?op|play with|together/.test(lower);
  const both = coop || /both/.test(lower);
  const show = coop ? "Co-op for two" : both ? "We both want" : "Everything";
  return [
    "root = Screen(" + q(both ? "Games you both want" : "A gift from their wishlist") + ", " + q("Paste a friend's Steam profile. The picks are theirs, the prices are yours.") + ", [who, controls, count, grid, note, leads])",
    "$friend = " + q(friend),
    "$cap = " + cap,
    "$show = " + q(show),
    'theirs = Query("friend_wishlist", {profile: $friend}, {rows: [], friend: null, problem: ""})',
    'who = FriendPicker("Their Steam profile link or name", $friend, theirs.friend, theirs.problem)',
    'match = @Filter(@Filter(theirs.rows, "shelf", "contains", $show), "price", "<=", $cap)',
    "controls = Controls([Slider(\"Budget for one game\", $cap, 0, " + ceiling + ", " + Math.max(Math.round(ceiling / 40), 1) + ', "money"), Chips("Show", ["Everything", "On sale", "We both want", "Co-op for two"], $show)])',
    "count = Stats([c0, c1])",
    'c0 = Stat("On their wishlist", @Count(theirs.rows), "count")',
    'c1 = Stat("Fit this budget", @Count(match), "count")',
    'grid = DealGrid(match, "No games to show yet. Paste a profile above, or raise the budget.", 12)',
    'note = Note("Their most wanted game comes first. At checkout on Steam you can buy any of these as a gift for someone on your friends list.", "info")',
    ...leads([
      ["Plan my own budget", "What should I buy from my wishlist with my budget?"],
      ["Check my haul", "Check my haul"],
    ]),
  ].join("\n");
}

export function overviewScreen(games: Game[], total: number, taste?: Taste): string {
  const onSale = games.filter((g) => g.discount > 0);
  // Only the top of a long wishlist is priced, and the counts must say so or they read as a miscount.
  const capped = total > games.length;
  const whose = capped ? "your top " + games.length + " wishlist games" : "your wishlist games";
  const best = [...onSale].sort((a, b) => b.saving - a.saving)[0];
  // With a taste on file the home screen opens on what suits this shopper, not on the same list for everyone.
  const suited = games
    .map((game, rank) => ({ game, rank, suits: tasteFit(game, taste) }))
    .filter((r) => r.game.priced && r.game.discount > 0 && r.suits.liked && !r.suits.clash)
    .sort((a, b) => score(b.game, b.rank, taste) - score(a.game, a.rank, taste))
    .slice(0, 4);
  const shelf = suited.length >= 2;
  // Without a taste shelf above the stats, put the deal cards ahead of the savings chart so games show above the fold.
  const blocks = shelf ? "foryou, stats, chart, grid, leads" : "stats, grid, chart, leads";
  return [
    "root = Screen(" + q(onSale.length + " of " + whose + " are on sale") + ", " + q("Live prices from Steam. Tap Add on anything you want and it lands in your haul.") + ", [" + blocks + "])",
    ...(shelf
      ? [
          "foryou = Shelf(" + q("Picked for your taste") + ", [" + suited.map((_, i) => "t" + i).join(", ") + "])",
          ...suited.map((r, i) => "t" + i + " = Pick(" + r.game.appId + ", " + q(reason(r.game, r.rank, taste, true)) + ")"),
        ]
      : []),
    'list = Query("wishlist", {}, {rows: []})',
    'sale = @Filter(list.rows, "discount", ">", 0)',
    "stats = Stats([s1, s2, s3])",
    capped
      ? 's1 = Stat("On sale", @Count(sale), "count", "of your top " + @Count(list.rows) + ' + q(", " + total.toLocaleString("en-US") + " in all") + ")"
      : 's1 = Stat("On sale", @Count(sale), "count", "of " + @Count(list.rows) + " on your wishlist")',
    's2 = Stat("Buy all of them", @Sum(sale.price), "money", "at today\'s prices")',
    's3 = Stat("You would save", @Sum(sale.saving), "money", "against full price")',
    'top = @Sort(sale, "saving", "desc")',
    'chart = BarChart("Biggest savings", top.name, top.saving, "money")',
    'grid = DealGrid(@Sort(sale, "discount", "desc"), "Nothing on your wishlist is on sale right now.", 8)',
    ...leads([
      ["Plan my budget", "What should I buy from my wishlist with my budget?"],
      best
        ? ["Is " + best.name + " worth it?", "Is " + best.name + " worth it at this price, or should I wait?"]
        : ["Find deals", "Find well reviewed games on sale"],
      ["Find co-op deals", "Find well reviewed co-op games on sale under my budget"],
    ]),
  ].join("\n");
}

export type PlanContext = {
  records?: PriceHistory[];
  /** Games the question names that are not on the wishlist, already looked up in the store. */
  others?: Game[];
  /** The games in the haul, which may come from outside the wishlist. */
  haul?: Game[];
  /** How many games the whole wishlist holds, when only its top was loaded. */
  total?: number;
};

/** Picks a screen from the question's shape. The model does this far better; this keeps the app usable without one. */
export function planScreen(request: ScreenRequest, games: Game[], context: PlanContext = {}): string {
  const question = request.question.toLowerCase();
  const taste = request.taste;
  const named = [...findGames(request.question, games)];
  for (const game of context.others ?? []) if (!named.some((g) => g.appId === game.appId)) named.push(game);
  // A game from outside the wishlist ranks behind everything the shopper asked for by wishlisting it.
  const rank = (game: Game) => {
    const at = games.indexOf(game);
    return at < 0 ? games.length : at;
  };
  if (/\b(check|review|rate|judge|audit)\b[^.]*\bhaul\b|\bhaul\b[^.]*\b(check|overlap|swap|too many)\b/.test(question))
    return haulScreen(context.haul ?? [], games, request.budget, taste);
  if (/\bgift|friend'?s? wishlist|for (a|my) (friend|brother|sister|partner|girlfriend|boyfriend|wife|husband|mate|buddy)|we both|both want|steamcommunity\.com/.test(question))
    return giftScreen(request.question, request.budget);
  if (named.length >= 2 && /\bvs\b|versus|compare|\bor\b/.test(question))
    return compareScreen(named[0], named[1], rank(named[0]), rank(named[1]), taste);
  if (named.length >= 1 && /worth|wait|lowest|cheap|should i (buy|get)|good deal|price|any good|about/.test(question))
    return verdictScreen(named[0], context.records?.find((r) => r.appId === named[0].appId), taste);
  if (/find|co-?op|under|below|recommend|similar|games? (on sale|like)|deals? (for|on|under)/.test(question) && !/wishlist/.test(question))
    return dealsScreen(request.question, request.budget);
  if (/budget|buy|spend|afford|haul|plan|\d{3,}/.test(question)) {
    const asked = Number(question.match(/[\d,]{3,}/)?.[0]?.replace(/,/g, ""));
    return budgetScreen(games, context.total ?? games.length, asked > 0 ? asked : request.budget, taste);
  }
  return overviewScreen(games, context.total ?? games.length, taste);
}
