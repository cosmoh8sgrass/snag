# Snag

Ask your Steam wishlist a question. Get a screen you can use, not a paragraph.

Snag is a Steam sale copilot. Paste a Steam profile, or use the sample wishlist, and ask things like "what should I buy with $60?", "is Hogwarts Legacy worth it, or should I wait?" or "check my haul". Every answer is a working screen written in [OpenUI Lang](https://www.openui.com): a budget planner you can drag and pin, a verdict with the price record, what players on Reddit say and the moments in a YouTube review that answer the question, a haul check with one-tap swaps, a friend's wishlist to pick a gift from.

**Try it:** https://getsnag.pages.dev (no account needed, pick "Try a sample wishlist").

**Demo video (72 s, updated):** https://youtu.be/_yiAJ6s5oLA

https://github.com/user-attachments/assets/e8e653bb-7edd-4b1b-807a-750e993891ac

A minute with it:

1. Tap **Is Terraria worth it?** You get a verdict, the price record, what Reddit players said and a YouTube review. Tap a moment under the video and the review plays from there.
2. Tap **What should I buy with $60?** Drag the budget, pin a game, then press **Save screen** at the bottom.
3. Reload the page. The saved screen waits on the home screen and opens with today's prices.

Built by cosmo for [Burn The Chat](https://www.burnthechat.com), the OpenUI buildathon. Application track.

![The first page: the pitch, and an example question being answered with a screen](docs/welcome.jpeg)

![The home screen: picks for the shopper's taste, what is on sale, and the haul on a receipt](docs/home.jpeg)

## What a question turns into

| You ask | You get |
| --- | --- |
| What should I buy with $60? | A budget planner. Drag the budget and the picks refit on the spot. Pin a must-have and the rest is refit around it for the best value, and a line names what came in and what went out. One tap adds them to your haul, or makes them your haul when it already holds other games. Anything that takes games out can be undone. |
| Is this game worth it, or should I wait? | A buy, wait or skip verdict, today's price against the lowest price on record, and what players said: reasons to buy and reasons to wait, each linked to the Reddit comment it comes from. Then a YouTube review with the moments that answer your question: tap one and the video plays from there. Works for any game on Steam, not only your wishlist. The speech bubble on any game card opens the same Reddit summary in a side panel, without a new screen. |
| Check my haul | What each game adds, the total against your budget, a rough playtime, games of the same kind flagged, and swaps you apply with one tap. |
| Pick a gift for a friend | Their wishlist at your prices. Paste their profile, set a budget, and switch between everything, on sale, games you both want and co-op games. A sample friend is built in. |
| Compare these two | A side by side table and one verdict. Either game can be one you have not wishlisted. |
| Find co-op games under $15 | A deal grid with a price slider and tag chips. Moving them reruns the search with no model call. |
| Which of my games run well on Steam Deck? | Your wishlist filtered and counted on the page, with controls to change the filter. |

![A budget screen: the slider, one pinned game, and the picks refit around it](docs/budget.jpeg)

![A haul check: the total against the budget, games of the same kind flagged, and playtime per game](docs/haul.jpeg)

![A verdict with the price record, buying call and the data receipt](docs/verdict.jpeg)

![What players say: reasons to buy and reasons to wait, each linked to its Reddit comment](docs/players.jpeg)

![What reviewers say: a YouTube review and the moments in it that answer the question, each one a button that plays from there](docs/reviews.jpeg)

![Gift mode: a friend's wishlist, filtered to the games both people want](docs/gift.jpeg)

## It ranks for you

Tell Snag what you like once: kinds of games, alone or with others, short or long, PC or Steam Deck. It takes about 20 seconds and is kept in your browser only. After that the home screen opens on picks for your taste, plans and verdicts are ranked with it, and a game that will not run on your Steam Deck is called out instead of recommended.

![The taste panel](docs/taste.jpeg)

## Come back to it

Save any screen from its footer. Your saved screens wait on the home screen, in your browser only. Open one tomorrow and it shows tomorrow's prices: the plan refits to them and the verdict's price check is redrawn. The model does not write the screen again, and its Reddit and review lookups are kept for a week, so reopening it within the week costs nothing. Sliders and filters stay where you left them.

## How OpenUI does the work

The model does not write chat text. It writes an OpenUI Lang program, and `@openuidev/react-lang` renders it as it streams.

- **A library made for this job.** 26 components in [`src/library/index.tsx`](src/library/index.tsx): `Screen`, `BudgetPlanner`, `Pick`, `DealGrid`, `Verdict`, `PriceCheck`, `Quotes`, `Reviews`, `Compare`, `HaulCheck`, `Swap`, `FriendPicker`, `Controls`, `Slider`, `Chips`, `Stats`, `BarChart` and more. The system prompt is generated from the library with `generateSystemPrompt`, so the model only knows these parts.
- **The model cannot invent a price.** It writes Steam app ids. Each component looks the game up in a live store and draws the name, art, price, discount and reviews itself. The prompt also bans prices and percentages in any text the model writes.
- **Tap any number to see where it came from.** A total or a chart value opens its formula as OpenUI traced it with `useDataSources` and `readSourceTarget`: each statement down to the `Query` it reads and the `$variables` it follows. A price or review score says it came live from Steam and that the screen only named the game by its id. A value the model typed in is called just that.
- **Any game, by name.** A game named in a question is looked up in the Steam store before the model is called, and handed to it as a row of real data. A store result counts only when it is the game that was asked for, so a stray word never turns into a verdict.
- **Screens that stay right while you use them.** A haul check is written once, but its totals, its overlap notes and its swap cards read the live haul, so they follow every swap and removal.
- **Screens that work without the model.** Lists that can be narrowed use `$variables`, `Query` and `@Filter`. Moving a slider or tapping a chip refreshes the data straight from the tool, so the screen keeps working with no new model call.
- **One budget everywhere.** `$budget` on a screen and the budget on the receipt are the same number, synced both ways through `initialState` and `onStateUpdate`.
- **Actions.** Follow-up buttons use `@ToAssistant`. A custom `AddToPlan(appId)` action lets a screen put games in the haul.
- **A fallback that speaks the same language.** [`worker/planner.ts`](worker/planner.ts) writes OpenUI Lang by rule. It draws the home screen, and it takes over when there is no model key, the visitor is rate limited or the model call fails. The app is never a blank page.
- **Screens you can keep.** A saved screen is its OpenUI Lang program plus the values of its controls. Reopening it runs the same program against live data, so the components fetch today's numbers themselves.
- **Every answer is checked before it is kept.** A model answer is parsed with `createParser`; only a complete program with no errors is cached.

"View source" on any screen shows the program behind it:

![A model-written haul check next to the OpenUI Lang that produced it](docs/source.jpeg)

A list the shopper can narrow is written with `$variables`, a `Query` and `@Filter`. This is the gift screen:

```
root = Screen("A gift from their wishlist", "Paste a friend's Steam profile. The picks are theirs, the prices are yours.", [who, controls, count, grid, leads])
$friend = ""
$cap = 20
$show = "Everything"
theirs = Query("friend_wishlist", {profile: $friend}, {rows: [], friend: null, problem: ""})
who = FriendPicker("Their Steam profile link or name", $friend, theirs.friend, theirs.problem)
match = @Filter(@Filter(theirs.rows, "shelf", "contains", $show), "price", "<=", $cap)
controls = Controls([Slider("Budget for one game", $cap, 0, 60, 2, "money"), Chips("Show", ["Everything", "On sale", "We both want", "Co-op for two"], $show)])
count = Stats([c1, c2])
c1 = Stat("On their wishlist", @Count(theirs.rows), "count")
c2 = Stat("Fit this budget", @Count(match), "count")
grid = DealGrid(match, "No games to show yet. Paste a profile above, or raise the budget.", 12)
```

## How Monid is used

Steam knows the price. It does not know whether a game is worth your evening. For that, Snag reads Reddit and YouTube through [Monid](https://monid.ai), and shows what it paid.

| Step | Monid endpoint | Price per call | Ceiling sent as `maxCost` |
| --- | --- | --- | --- |
| Find threads that ask the shopper's question | `scrapecreators` `/reddit/search` | $0.00188 | $0.004 |
| Read the answers in the best thread | `litescrape` `/reddit/post` | $0.00015 | $0.001 |
| Find video reviews of the game | `litescrape` `/youtube/search` | $0.00015 | $0.001 |
| Read the best review's transcript | `mrscraper` `/youtube/transcript` | $0.0005 | $0.002 |

- A verdict costs about $0.003 the first time. Every lookup, and the model's summary and moments, are kept for a week in Workers KV, which every Cloudflare data centre shares. So the next shopper who asks about the same game pays nothing, wherever they are.
- A lookup that fails on the scraper's side is tried once more before the screen says it is missing. Rate limits and refused costs are not retried.
- The answers are then summed up for the shopper's question: up to three reasons to buy and three to wait. A point is kept only if it names a comment that exists, so every point links to its source. The summary loads after the comments, so they never wait on it.
- Reviews are picked by title. The title must name the game, not a sequel, and the video must run 2 to 40 minutes. A recent "is it worth it" review beats an old one, and both beat a video about someone else's review.
- The model then picks up to four moments from the transcript that answer the shopper's question, marked as a reason to buy, a reason to wait or a plain fact. A moment is kept only if it names a part of the transcript that exists, so every timestamp is real. Tap one and the video plays from there. Nothing from YouTube loads until the shopper presses play.
- A subreddit bot's pinned notice is dropped. It is not a player talking.
- Threads are kept only if the title names the game as whole words. A search for Silksong does not return Hollow Knight threads. A name like Stray is also an everyday word, so the thread must also sit in the game's own subreddit or a gaming one, or talk about a game. A thread that asks the shopper's question and has plenty of replies is opened first.
- Every screen has a **data receipt**: each source, the endpoint, how long it took, and the cost down to a thousandth of a cent. A lookup shows on it the moment it starts, with a timer, so the shopper can watch Monid work. The amount comes from Monid's own `billing.reportedCost`, not from a guess.
- Without a Monid key the rest of the app works, and the quotes and reviews blocks say what is missing.

The code is in [`worker/monid.ts`](worker/monid.ts) and [`worker/videos.ts`](worker/videos.ts).

## Where the numbers come from

| Data | Source | Cost |
| --- | --- | --- |
| Wishlist, prices, discounts, reviews, Steam Deck status | Steam's public store endpoints, no key | free |
| A game by name, a friend's wishlist | Steam's public store search and wishlist endpoints, no key | free |
| Lowest price on record | CheapShark | free |
| Player answers and video reviews | Reddit and YouTube, through Monid | about $0.003 per uncached verdict |
| Screens, the summary of player answers and the review moments | Any OpenAI-compatible model. Set up for the OpenUI Gateway with a free model. | free tier |

Prices show in the shopper's own store region and currency. Snag is not affiliated with Valve, Reddit, YouTube or CheapShark.

## Run it

Needs Node 22.18 or newer and pnpm.

```sh
pnpm install
pnpm dev
```

Open `http://localhost:5173` and pick "Try a sample wishlist". No account and no keys are needed: without keys the built-in planner writes every screen.

To turn on the model, the Reddit answers and the video reviews, copy `.dev.vars.example` to `.dev.vars` and fill in:

| Variable | What it is |
| --- | --- |
| `LLM_API_KEY` | Key for the model endpoint. An OpenUI Gateway key from `console.thesys.dev/keys` works as is. |
| `MONID_API_KEY` | Monid key for the Reddit and YouTube lookups. |

The endpoint and model are plain settings in [`wrangler.jsonc`](wrangler.jsonc): `LLM_BASE_URL`, `LLM_MODEL` and `LLM_REASONING_EFFORT`.

To use your own wishlist, your Steam profile and game details must be public.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Generates the library spec, then starts Vite with the Worker. |
| `pnpm test` | Runs the unit tests with Node's test runner. |
| `pnpm typecheck` | Type checks the app and the Worker. |
| `pnpm build` | Production build. |
| `pnpm run deploy` | Builds and deploys to Cloudflare Pages (the API runs as the Pages Worker). |

## How it is put together

```
src/library/   the OpenUI component library and its game store
src/App.tsx    the shell: screen trail, renderer, haul and data receipt
worker/        Cloudflare Worker: Steam, CheapShark, Monid, prompt, planner, model stream
shared/        types, the budget fit and the haul overlap rules, used by both sides
test/          unit tests
```

One Cloudflare Pages project serves the app, and its Worker serves the API. Model answers to fresh questions are kept in Workers KV, so every data centre shares them: a week for the sample wishlist, 3 hours for a shopper's own. Paid lookups are rate limited per visitor and capped per call.

## Known limits

- The free model tier allows roughly 100 calls a day. Past that, the planner answers instead.
- Rate limits are best effort, counted per Cloudflare data centre.
- Reddit thread quality depends on the game. Small games may have no thread that fits.
- Price history is in US dollars, whatever the store region.
- CheapShark refuses requests from Cloudflare, so the price check reads the record from the shopper's browser. On the hosted copy the model writes its verdict without the record, and the price check beside it still shows the record.
- Playtime on a haul check is the model's rough estimate, and is labelled that way. The store has no such number.
- A first-time verdict makes two extra model calls: the summary of player answers and the review moments.
- Some reviews have no transcript. Those still play, without moments.
- Two games count as the same kind when they share one of their two leading Steam tags, so the call is only as good as the tags.

## License

MIT. See [LICENSE](LICENSE).
