import type { Env } from "./env.ts";

/** How long a paid lookup is reused. Threads, reviews and transcripts barely change within a sale. */
export const WEEK = 7 * 86400;

/**
 * JSON cache on the Workers Cache API. Steam and CheapShark rate-limit by IP and Workers share
 * egress IPs, so every upstream read goes through here.
 */
export async function cached<T>(
  key: string,
  ttlSeconds: number,
  load: () => Promise<T>,
  // A result that came out empty because something failed should be tried again, not replayed.
  worthKeeping: (value: T) => boolean = () => true,
): Promise<{ value: T; hit: boolean }> {
  const request = new Request("https://cache.haul.internal/" + encodeURIComponent(key));
  const cache = caches.default;
  const found = await cache.match(request);
  if (found) return { value: (await found.json()) as T, hit: true };
  const value = await load();
  if (!worthKeeping(value)) return { value, hit: false };
  await keepLocal(request, value, ttlSeconds);
  return { value, hit: false };
}

function keepLocal(request: Request, value: unknown, ttlSeconds: number): Promise<void> {
  return caches.default.put(
    request,
    new Response(JSON.stringify(value), {
      headers: { "Content-Type": "application/json", "Cache-Control": "max-age=" + ttlSeconds },
    }),
  );
}

async function digest(key: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * For lookups that cost money or model quota. The Cache API keeps a copy per data centre, so a
 * visitor in another region would pay for the same Monid call again, and could meet a scraper
 * failure the first visitor never saw. KV is shared by every data centre; the local copy stays in
 * front of it because it answers faster.
 */
export async function shared<T>(
  env: Env,
  key: string,
  ttlSeconds: number,
  load: () => Promise<T>,
  worthKeeping: (value: T) => boolean = () => true,
): Promise<{ value: T; hit: boolean; ms: number }> {
  // The receipt shows how long each lookup took, so the shopper can see a stored answer is instant.
  const started = Date.now();
  const request = new Request("https://cache.haul.internal/" + encodeURIComponent(key));
  const local = await caches.default.match(request);
  if (local) return { value: (await local.json()) as T, hit: true, ms: Date.now() - started };
  // KV keys are capped at 512 bytes, and a thread link or a question can be long.
  const kvKey = "lookup/" + (await digest(key));
  const stored = await env.SCREENS.get<T>(kvKey, "json").catch(() => null);
  if (stored !== null) {
    const ms = Date.now() - started;
    await keepLocal(request, stored, ttlSeconds);
    return { value: stored, hit: true, ms };
  }
  const value = await load();
  const ms = Date.now() - started;
  if (!worthKeeping(value)) return { value, hit: false, ms };
  await Promise.all([
    keepLocal(request, value, ttlSeconds),
    env.SCREENS.put(kvKey, JSON.stringify(value), { expirationTtl: ttlSeconds }).catch((error) => {
      console.error("shared: KV write failed", String(error));
    }),
  ]);
  return { value, hit: false, ms };
}
