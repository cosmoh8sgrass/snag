# Haul

Ask your Steam wishlist a question. Get a screen you can use, not a paragraph.

Haul is a Steam sale copilot. Paste a Steam profile, or use the sample wishlist, and ask things like "what should I buy with $60?" or "is Baldur's Gate 3 worth it, or should I wait?". Every answer is a working screen written in [OpenUI Lang](https://www.openui.com): a budget planner you can drag, a deal grid with filters, a verdict with the price record and what players on Reddit say.

Built by cosmo for [Burn The Chat](https://www.burnthechat.com), the OpenUI buildathon. Application track.

![The home screen: 28 wishlist games on sale, biggest savings, and the haul on a receipt](docs/home.jpeg)

## What a question turns into

| You ask | You get |
| --- | --- |
| What should I buy with $60? | A budget planner. Drag the budget and the picks refit on the spot. One tap adds them to your haul. |
| Is this game worth it, or should I wait? | A buy, wait or skip verdict, today's price against the lowest price on record, and answers from the Reddit thread that asks the same question. |
| Compare these two | A side by side table and one verdict. |
| Find co-op games under $15 | A deal grid with a price slider and tag chips. Moving them reruns the search with no model call. |
| Which of my games run well on Steam Deck? | Your wishlist filtered and counted on the page, with controls to change the filter. |

![A budget screen: the slider, the picks that fit, and the haul filled from it](docs/budget.jpeg)

![A verdict: buy now, the price record, and the data receipt with what each lookup cost](docs/verdict.jpeg)

![What players say: answers from the top Reddit thread, read through Monid](docs/players.jpeg)

## How OpenUI does the work

The model does not write chat text. It writes an OpenUI Lang program, and `@openuidev/react-lang` renders it as it streams.

- **A library made for this job.** 21 components in [`src/library/index.tsx`](src/library/index.tsx): `Screen`, `BudgetPlanner`, `Pick`, `DealGrid`, `Verdict`, `PriceCheck`, `Quotes`, `Compare`, `Controls`, `Slider`, `Chips`, `Stats`, `BarChart` and more. The system prompt is generated from the library with `generateSystemPrompt`, so the model only knows these parts.
- **The model cannot invent a price.** It writes Steam app ids. Each component looks the game up in a live store and draws the name, art, price, discount and reviews itself. The prompt also bans prices and percentages in any text the model writes.
- **Screens that work without the model.** Lists that can be narrowed use `$variables`, `Query` and `@Filter`. Moving a slider or tapping a chip refreshes the data straight from the tool, so the screen keeps working with no new model call.
- **One budget everywhere.** `$budget` on a screen and the budget on the receipt are the same number, synced both ways through `initialState` and `onStateUpdate`.
- **Actions.** Follow-up buttons use `@ToAssistant`. A custom `AddToPlan(appId)` action lets a screen put games in the haul.
- **A fallback that speaks the same language.** [`worker/planner.ts`](worker/planner.ts) writes OpenUI Lang by rule. It draws the home screen, and it takes over when there is no model key, the visitor is rate limited or the model call fails. The app is never a blank page.
- **Every answer is checked before it is kept.** A model answer is parsed with `createParser`; only a complete program with no errors is cached.

"View source" on any screen shows the program behind it:

![A model-written Steam Deck screen next to the OpenUI Lang that produced it](docs/source.jpeg)

```
root = Screen("Your wishlist on Steam Deck", "Verified games first. Switch the status or cap the price.", [stats, controls, grid, leads])
$status = "verified"
$cap = 40
list = Query("wishlist", {}, {rows: []})
match = @Filter(@Filter(list.rows, "deck", "==", $status), "price", "<=", $cap)
stats = Stats([s1, s2])
s1 = Stat("Games that match", @Count(match), "count")
s2 = Stat("All of them cost", @Sum(match.price), "money")
controls = Controls([Chips("Deck status", ["verified", "playable"], $status), Slider("Price cap", $cap, 0, 50, 5, "money")])
grid = DealGrid(@Sort(match, "reviewPct", "desc"), "Nothing matches. Raise the cap.")
```

## How Monid is used

Steam knows the price. It does not know whether a game is worth your evening. For that, Haul reads Reddit through [Monid](https://monid.ai), and shows what it paid.

| Step | Monid endpoint | Price per call | Ceiling sent as `maxCost` |
| --- | --- | --- | --- |
| Find threads that ask the shopper's question | `scrapecreators` `/reddit/search` | $0.00188 | $0.004 |
| Read the answers in the best thread | `litescrape` `/reddit/post` | $0.00015 | $0.001 |

- A verdict costs about $0.002 the first time. Results are cached for 6 hours, so the next shopper who asks about the same game pays nothing.
- Threads are kept only if the title names the game as whole words. A search for Silksong does not return Hollow Knight threads. A thread that asks the shopper's question and has plenty of replies is opened first.
- Every screen has a **data receipt**: each source, the endpoint, and the cost down to a thousandth of a cent. The amount comes from Monid's own `billing.reportedCost`, not from a guess.
- Without a Monid key the rest of the app works and the quotes block says what is missing.

The code is in [`worker/monid.ts`](worker/monid.ts).

## Where the numbers come from

| Data | Source | Cost |
| --- | --- | --- |
| Wishlist, prices, discounts, reviews, Steam Deck status | Steam's public store endpoints, no key | free |
| Lowest price on record | CheapShark | free |
| Player answers | Reddit, through Monid | about $0.002 per uncached verdict |
| Screens | Any OpenAI-compatible model. Set up for the OpenUI Gateway with a free model. | free tier |

Prices show in the shopper's own store region and currency. Haul is not affiliated with Valve, Reddit or CheapShark.

## Run it

Needs Node 22.18 or newer and pnpm.

```sh
pnpm install
pnpm dev
```

Open `http://localhost:5173` and pick "Try a sample wishlist". No account and no keys are needed: without keys the built-in planner writes every screen.

To turn on the model and the Reddit answers, copy `.dev.vars.example` to `.dev.vars` and fill in:

| Variable | What it is |
| --- | --- |
| `LLM_API_KEY` | Key for the model endpoint. An OpenUI Gateway key from `console.thesys.dev/keys` works as is. |
| `MONID_API_KEY` | Monid key for the Reddit lookups. |

The endpoint and model are plain settings in [`wrangler.jsonc`](wrangler.jsonc): `LLM_BASE_URL`, `LLM_MODEL` and `LLM_REASONING_EFFORT`.

To use your own wishlist, your Steam profile and game details must be public.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Generates the library spec, then starts Vite with the Worker. |
| `pnpm test` | Runs the unit tests with Node's test runner. |
| `pnpm typecheck` | Type checks the app and the Worker. |
| `pnpm build` | Production build. |
| `pnpm run deploy` | Builds and deploys to Cloudflare Workers. |

## How it is put together

```
src/library/   the OpenUI component library and its game store
src/App.tsx    the shell: screen trail, renderer, haul and data receipt
worker/        Cloudflare Worker: Steam, CheapShark, Monid, prompt, planner, model stream
shared/        types used by both sides
test/          unit tests
```

One Cloudflare Worker serves the app and the API. Model answers to fresh questions are cached for 3 hours. Paid lookups are rate limited per visitor and capped per call.

## Known limits

- The free model tier allows roughly 100 calls a day. Past that, the planner answers instead.
- Rate limits are best effort, counted per Cloudflare data centre.
- Reddit thread quality depends on the game. Small games may have no thread that fits.
- Price history is in US dollars, whatever the store region.
