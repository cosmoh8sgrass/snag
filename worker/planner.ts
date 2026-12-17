import type { Game, ScreenRequest } from "../shared/types";

/**
 * Writes a screen without a model. It answers the home screen for everyone, and every question
 * when no LLM key is configured or the model call fails, so the app never shows a dead end.
 * The output is OpenUI Lang, rendered by the same Renderer as a model's answer.
 */

const q = (value: string) => JSON.stringify(value);

/** Higher is a better buy: well reviewed, deeply discounted, wanted more. */
function score(game: Game, rank: number): number {
  const review = (game.reviewPct ?? 60) / 100;
  // Few reviews say little, so they count for less.
  const confidence = Math.min(Math.log10(game.reviewCount + 10) / 5, 1);
  const wanted = 1 / Math.sqrt(rank + 1);
  return review * confidence * 0.5 + (game.discount / 100) * 0.35 + wanted * 0.15;
}

function reason(game: Game, rank = 99): string {
  const kind = game.tags[0] ? game.tags[0].toLowerCase() + " game" : "game";
  const opening =
    rank < 3
      ? "Near the top of your wishlist"
      : game.reviewPct !== null && game.reviewPct >= 95
        ? "One of the best reviewed " + kind + "s on Steam"
        : game.reviewPct !== null && game.reviewPct >= 85
          ? "A very well reviewed " + kind
          : "A " + kind + " from your wishlist";
  const deal =
    game.discount >= 70 ? "at a deep discount" : game.discount >= 40 ? "at a solid discount" : "at a modest discount";
  return opening + ", " + deal + (game.deck === "verified" ? ". Verified on Steam Deck." : ".");
}

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Wishlist games named in the question, in the order they are mentioned. */
function findGames(question: string, games: Game[]): Game[] {
  let rest = " " + plain(question) + " ";
  const found: { game: Game; at: number }[] = [];
  // Longest names first, and each match is blanked out, so "Hades II" does not also count as "Hades".
  for (const game of [...games].sort((a, b) => b.name.length - a.name.length)) {
    const name = plain(game.name);
    const at = name.length > 2 ? rest.indexOf(" " + name + " ") : -1;
    if (at < 0) continue;
    found.push({ game, at });
    rest = rest.slice(0, at + 1) + "#".repeat(name.length) + rest.slice(at + 1 + name.length);
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.game);
}

function leads(items: [string, string][]): string[] {
  return [
    "leads = Leads([" + items.map((_, i) => "lead" + i).join(", ") + "])",
    ...items.map(([label, ask], i) => "lead" + i + " = Lead(" + q(label) + ", " + q(ask) + ")"),
  ];
}

function budgetScreen(games: Game[], budget: number): string {
  const ranked = games
    .map((game, i) => ({ game, rank: i, value: score(game, i) }))
    .filter((r) => r.game.priced && r.game.discount > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 12);
  if (!ranked.length) return overviewScreen(games);
  const top = ranked[0].game;
  return [
    "root = Screen(" + q("Your haul for this budget") + ", " + q("Ranked by reviews, discount and how much you want each one. Drag the budget to refit.") + ", [plan, leads])",
    "$budget = " + Math.max(Math.round(budget), 0),
    "plan = BudgetPlanner($budget, [" + ranked.map((_, i) => "p" + i).join(", ") + "])",
    ...ranked.map((r, i) => "p" + i + " = Pick(" + r.game.appId + ", " + q(reason(r.game, r.rank)) + (i === 0 ? ", " + q("Best value") : "") + ")"),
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

function compareScreen(a: Game, b: Game, rankA: number, rankB: number): string {
  const better = score(a, rankA) >= score(b, rankB) ? a : b;
  return [
    "root = Screen(" + q(a.name + " or " + b.name + "?") + ", " + q("Side by side on what the store knows today.") + ", [table, verdict, leads])",
    "table = Compare([" + a.appId + ", " + b.appId + "])",
    "verdict = Verdict(" + better.appId + ", \"buy\", " + q("Start with " + better.name) + ", [" + q(reason(better)) + ", " + q("It scores higher on reviews and discount together.") + "])",
    ...leads([
      ["What do players say?", "Is " + better.name + " worth it? Show me what players say."],
      ["Fit both in my budget", "What should I buy from my wishlist with my budget?"],
    ]),
  ].join("\n");
}

function verdictScreen(game: Game): string {
  const good = (game.reviewPct ?? 0) >= 80;
  const call = !good && (game.reviewPct ?? 100) < 60 ? "skip" : game.discount >= 40 && good ? "buy" : "wait";
  const headline =
    call === "buy" ? "Take it at this price" : call === "skip" ? "Players are not happy with it" : "Hold off for a deeper cut";
  const reasons = [
    game.reviewLabel ? "Steam reviews are " + game.reviewLabel.toLowerCase() : "It has few reviews so far",
    game.discount ? "It is on sale right now" : "It is at full price right now",
    game.deck === "verified" ? "Verified on Steam Deck" : "Check the price history below before you decide",
  ];
  return [
    "root = Screen(" + q(game.name + ": " + call) + ", " + q("A call from the store's numbers, the price record and what players wrote.") + ", [verdict, check, voices, leads])",
    "verdict = Verdict(" + game.appId + ", " + q(call) + ", " + q(headline) + ", " + JSON.stringify(reasons) + ")",
    "check = PriceCheck(" + game.appId + ")",
    'talk = Query("player_voices", {game: ' + q(game.name) + ', topic: "worth it"}, {rows: []})',
    'voices = Quotes("What players say", talk.rows)',
    ...leads([
      ["Plan my whole budget", "What should I buy from my wishlist with my budget?"],
      ["Find similar deals", "Find well reviewed " + (game.tags[0] ?? "indie") + " games on sale"],
    ]),
  ].join("\n");
}

export function overviewScreen(games: Game[]): string {
  const onSale = games.filter((g) => g.discount > 0);
  const best = [...onSale].sort((a, b) => b.saving - a.saving)[0];
  return [
    "root = Screen(" + q(onSale.length + " of your wishlist games are on sale") + ", " + q("Live prices from Steam. Tap Add on anything you want and it lands in your haul.") + ", [stats, chart, grid, leads])",
    'list = Query("wishlist", {}, {rows: []})',
    'sale = @Filter(list.rows, "discount", ">", 0)',
    "stats = Stats([s1, s2, s3])",
    's1 = Stat("On sale", @Count(sale), "count", "of " + @Count(list.rows) + " on your wishlist")',
    's2 = Stat("Buy all of them", @Sum(sale.price), "money")',
    's3 = Stat("You would save", @Sum(sale.saving), "money", "against full price")',
    'top = @Sort(sale, "saving", "desc")',
    'chart = BarChart("Biggest savings", top.name, top.saving, "money")',
    'grid = DealGrid(@Sort(sale, "discount", "desc"), "Nothing on your wishlist is on sale right now.", 9)',
    ...leads([
      ["Plan my budget", "What should I buy from my wishlist with my budget?"],
      best
        ? ["Is " + best.name + " worth it?", "Is " + best.name + " worth it at this price, or should I wait?"]
        : ["Find deals", "Find well reviewed games on sale"],
      ["Find co-op deals", "Find well reviewed co-op games on sale under my budget"],
    ]),
  ].join("\n");
}

/** Picks a screen from the question's shape. The model does this far better; this keeps the app usable without one. */
export function planScreen(request: ScreenRequest, games: Game[]): string {
  const question = request.question.toLowerCase();
  const named = findGames(request.question, games);
  const rank = (game: Game) => games.indexOf(game);
  if (named.length >= 2 && /\bvs\b|versus|compare|\bor\b/.test(question))
    return compareScreen(named[0], named[1], rank(named[0]), rank(named[1]));
  if (named.length >= 1 && /worth|wait|lowest|cheap|should i (buy|get)|good deal|price/.test(question))
    return verdictScreen(named[0]);
  if (/find|co-?op|under|below|recommend|similar|games? (on sale|like)|deals? (for|on|under)/.test(question) && !/wishlist/.test(question))
    return dealsScreen(request.question, request.budget);
  if (/budget|buy|spend|afford|haul|plan|\d{3,}/.test(question)) {
    const asked = Number(question.match(/[\d,]{3,}/)?.[0]?.replace(/,/g, ""));
    return budgetScreen(games, asked > 0 ? asked : request.budget);
  }
  return overviewScreen(games);
}
