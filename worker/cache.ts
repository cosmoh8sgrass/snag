/**
 * JSON cache on the Workers Cache API. Steam and CheapShark rate-limit by IP and Workers share
 * egress IPs, so every upstream read goes through here.
 */
export async function cached<T>(
  key: string,
  ttlSeconds: number,
  load: () => Promise<T>,
): Promise<{ value: T; hit: boolean }> {
  const request = new Request("https://cache.haul.internal/" + encodeURIComponent(key));
  const cache = caches.default;
  const found = await cache.match(request);
  if (found) return { value: (await found.json()) as T, hit: true };
  const value = await load();
  await cache.put(
    request,
    new Response(JSON.stringify(value), {
      headers: { "Content-Type": "application/json", "Cache-Control": "max-age=" + ttlSeconds },
    }),
  );
  return { value, hit: false };
}
