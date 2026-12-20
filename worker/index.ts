import { createParser, type LibraryJSONSchema } from "@openuidev/lang-core";
import type { Game, Health, ScreenRequest, Taste } from "../shared/types.ts";
import spec from "../src/generated/spec.json";
import type { Env } from "./env.ts";
import { LlmError, modelName, streamText } from "./llm.ts";
import { MonidError } from "./monid.ts";
import { priceHistory } from "./cheapshark.ts";
import { findGames, lookUp } from "./names.ts";
import { overviewScreen, planScreen } from "./planner.ts";
import { buildMessages, SYSTEM_PROMPT } from "./prompt.ts";
import { getGames, SteamError } from "./steam.ts";
import { loadWishlist, openSession, runTool, ToolError, type Shopper } from "./tools.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const fail = (message: string, status: number) => json({ error: message }, status);

function region(value: unknown, request: Request): string {
  if (typeof value === "string" && /^[A-Za-z]{2}$/.test(value)) return value.toUpperCase();
  const country = (request as Request & { cf?: { country?: string } }).cf?.country;
  return country && /^[A-Z]{2}$/.test(country) ? country : "US";
}

function shopperFrom(value: unknown, request: Request): Shopper {
  const input = (value ?? {}) as Record<string, unknown>;
  const sample = input.sample === true;
  const steamId = typeof input.steamId === "string" ? input.steamId : "";
  if (!sample && !/^\d{17}$/.test(steamId)) throw new ToolError("Open a wishlist first.");
  return { steamId, sample, cc: region(input.cc, request) };
}

/** The taste the app sent, kept only in the shapes the planner and the prompt expect. */
function tasteFrom(value: unknown): Taste | undefined {
  if (!value || typeof value !== "object") return undefined;
  const input = value as Record<string, unknown>;
  const tags = (Array.isArray(input.tags) ? input.tags : [])
    .filter((tag): tag is string => typeof tag === "string" && /^[\w &'+.-]{2,30}$/.test(tag))
    .slice(0, 8);
  const taste: Taste = {
    tags,
    play: input.play === "solo" || input.play === "co-op" ? input.play : "any",
    length: input.length === "short" || input.length === "long" ? input.length : "any",
    deck: input.deck === true,
  };
  return tags.length || taste.play !== "any" || taste.length !== "any" || taste.deck ? taste : undefined;
}

/**
 * Best-effort limit per visitor. The Cache API is per data centre, so this slows one abusive
 * client down; the hard ceilings are the providers' own (Monid maxCost, the LLM plan's quota).
 */
async function allow(request: Request, bucket: string, limit: number, windowSeconds: number): Promise<boolean> {
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  const slot = Math.floor(Date.now() / 1000 / windowSeconds);
  const key = new Request("https://limit.haul.internal/" + bucket + "/" + encodeURIComponent(ip) + "/" + slot);
  const cache = caches.default;
  const seen = Number((await (await cache.match(key))?.text()) ?? 0);
  if (seen >= limit) return false;
  await cache.put(key, new Response(String(seen + 1), { headers: { "Cache-Control": "max-age=" + windowSeconds } }));
  return true;
}

/** Streams ready text in small pieces, so a planned screen fills in like a generated one. */
function trickle(text: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let offset = 0;
  return new ReadableStream({
    async pull(controller) {
      if (offset >= text.length) return controller.close();
      controller.enqueue(encoder.encode(text.slice(offset, offset + 28)));
      offset += 28;
      await new Promise((resolve) => setTimeout(resolve, 14));
    },
  });
}

const streamHeaders = (source: "model" | "planner", notice = "") => ({
  "Content-Type": "text/plain; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Snag-Source": source,
  "X-Snag-Notice": encodeURIComponent(notice),
});

// The sample wishlist never changes and the sale runs about two weeks, so its answers last a week.
// A shopper's own wishlist and prices move, so theirs last a few hours.
const screenTtl = (input: ScreenRequest) => (input.sample ? 7 * 86400 : 3 * 3600);

/**
 * Where a model's answer to a fresh question is kept. The starter questions are the same for
 * every visitor, and the free model plan allows about a hundred calls a day, so answers are
 * reused. A program holds no prices (components look them up live), so it does not go stale.
 */
async function screenKey(env: Env, input: ScreenRequest): Promise<string> {
  const parts = [
    env.LLM_MODEL,
    // An answer written for an older component library must not be replayed by a newer one.
    SYSTEM_PROMPT,
    input.sample ? "sample" : input.steamId,
    input.cc,
    input.budget,
    input.plan.join("."),
    JSON.stringify(input.taste ?? null),
    input.question.toLowerCase(),
  ];
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts.join("|")));
  return "screen-v3/" + [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Keeps a finished answer only if it is a whole, valid program: a cut-off one must not be replayed. */
async function keepScreen(env: Env, key: string, ttl: number, stream: ReadableStream<Uint8Array>): Promise<void> {
  const program = await new Response(stream).text().catch(() => "");
  if (!program) return;
  const result = createParser(spec.schema as unknown as LibraryJSONSchema, spec.root).parse(program);
  if (!result.root || result.meta.incomplete || result.meta.errors.length || result.meta.unresolved.length) return;
  await env.SCREENS.put(key, program, { expirationTtl: ttl });
}

/** The haul as games. It can hold finds from sale search, which the wishlist fetch does not bring back. */
async function haulGames(plan: number[], games: Game[], cc: string): Promise<Game[]> {
  const known = new Map(games.map((game) => [game.appId, game]));
  const missing = plan.filter((id) => !known.has(id));
  const fetched = missing.length ? await getGames(missing, cc).catch(() => [] as Game[]) : [];
  for (const game of fetched) known.set(game.appId, game);
  return plan.map((id) => known.get(id)).filter((game): game is Game => !!game);
}

async function screen(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = (await request.json().catch(() => null)) as ScreenRequest | null;
  if (!body || typeof body.question !== "string") return fail("Ask a question.", 400);
  const question = body.question.trim().slice(0, 400);
  const shopper = shopperFrom(body, request);
  const { games, total } = await loadWishlist(shopper);
  const input: ScreenRequest = {
    question,
    steamId: shopper.steamId,
    sample: shopper.sample,
    cc: shopper.cc,
    budget: Number.isFinite(body.budget) && body.budget > 0 ? Math.min(body.budget, 10_000_000) : 0,
    plan: Array.isArray(body.plan) ? body.plan.filter((id) => Number.isInteger(id)).slice(0, 60) : [],
    taste: tasteFrom(body.taste),
    current:
      body.current && typeof body.current.program === "string"
        ? {
            question: String(body.current.question ?? "").slice(0, 400),
            program: body.current.program.slice(0, 6000),
            state: body.current.state && typeof body.current.state === "object" ? body.current.state : {},
          }
        : undefined,
  };

  // The home screen is laid out from the wishlist and the shopper's taste alone, so it never needs a model.
  if (!question) return new Response(trickle(overviewScreen(games, total, input.taste)), { headers: streamHeaders("planner") });

  // A follow-up depends on the screen it came from, so only fresh questions are reused.
  const key = env.LLM_API_KEY && !input.current ? await screenKey(env, input) : null;
  const kept = key ? await env.SCREENS.get(key) : null;
  if (kept) return new Response(trickle(kept), { headers: streamHeaders("model") });

  const [others, haul] = await Promise.all([
    lookUp(question, games, shopper.cc).catch(() => [] as Game[]),
    haulGames(input.plan, games, shopper.cc),
  ]);
  // A call on a named game should rest on its price record, not only on today's discount.
  const records = (
    await Promise.all(
      [...findGames(question, games), ...others]
        .slice(0, 2)
        .map((game) => priceHistory(game.appId).catch(() => null)),
    )
  ).filter((r) => !!r);
  const context = { records, others, haul, total };
  const planned = (notice: string) =>
    new Response(trickle(planScreen(input, games, context)), { headers: streamHeaders("planner", notice) });

  if (!env.LLM_API_KEY) return planned("No model key is configured, so the built-in planner answered.");
  if (!(await allow(request, "screen", 40, 3600)))
    return planned("You have asked a lot this hour, so the built-in planner answered.");

  const sample = games.find((g) => g.priced)?.priceText ?? "$9.99";
  const ends = games.map((g) => g.saleEnds).filter((t): t is number => !!t).sort()[0] ?? null;
  try {
    const stream = await streamText(
      env,
      buildMessages(input, games, total, sample, ends, context),
      AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]),
    );
    if (!key) return new Response(stream, { headers: streamHeaders("model") });
    const [toShopper, toCache] = stream.tee();
    ctx.waitUntil(keepScreen(env, key, screenTtl(input), toCache));
    return new Response(toShopper, { headers: streamHeaders("model") });
  } catch (error) {
    const reason =
      error instanceof LlmError && error.status === 429
        ? "The model's free quota is used up for now, so the built-in planner answered."
        : "The model did not answer, so the built-in planner answered.";
    console.error("screen: model call failed", error instanceof LlmError ? error.status : "", String(error));
    return planned(reason);
  }
}

async function api(request: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
  const path = url.pathname;
  if (path === "/api/health" && request.method === "GET")
    return json({ llm: !!env.LLM_API_KEY, monid: !!env.MONID_API_KEY, model: modelName(env.LLM_MODEL) } satisfies Health);

  if (path === "/api/session" && request.method === "GET") {
    const profile = url.searchParams.get("profile")?.trim() || null;
    return json(await openSession(profile, region(url.searchParams.get("cc"), request)));
  }

  if (path === "/api/games" && request.method === "GET") {
    const ids = (url.searchParams.get("ids") ?? "").split(",").map(Number).filter(Number.isInteger).slice(0, 40);
    return json({ rows: await getGames(ids, region(url.searchParams.get("cc"), request)) });
  }

  if (request.method !== "POST") return fail("Not found.", 404);
  // Paid and metered routes only answer the app itself.
  const origin = request.headers.get("Origin");
  if (origin && new URL(origin).host !== url.host) return fail("Cross-site requests are not allowed.", 403);

  if (path === "/api/screen") return screen(request, env, ctx);

  const tool = path.match(/^\/api\/tool\/([a-z_]+)$/)?.[1];
  if (tool) {
    const body = (await request.json().catch(() => null)) as { args?: unknown; shopper?: unknown } | null;
    const args = body?.args && typeof body.args === "object" ? (body.args as Record<string, unknown>) : {};
    // One verdict makes five of these calls: the Reddit search, its thread and summary, the video search and its moments.
    if (["player_voices", "thread_answers", "thread_take", "review_videos", "video_moments"].includes(tool) && !(await allow(request, "voices", 100, 3600)))
      return fail("You have looked up a lot of player comments and reviews this hour. Try again later.", 429);
    return json(await runTool(env, tool, args, shopperFrom(body?.shopper, request)));
  }
  return fail("Not found.", 404);
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return await api(request, env, ctx, url);
    } catch (error) {
      if (error instanceof ToolError) return fail(error.message, error.status);
      if (error instanceof SteamError) return fail(error.message, 502);
      if (error instanceof MonidError) return fail(error.message, 502);
      console.error("api: unexpected failure", url.pathname, String(error));
      return fail("Something went wrong on our side. Try again.", 500);
    }
  },
} satisfies ExportedHandler<Env>;
