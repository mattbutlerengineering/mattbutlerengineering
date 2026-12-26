/**
 * Shared KV access helper for health handler modules.
 *
 * A single place for the "read JSON from KV, return null on miss/error"
 * pattern used by all health aggregation handlers.
 */

/**
 * Read a KV key as JSON, returning null if missing or on error.
 */
async function readKvJson(kv, key) {
  try {
    return await kv.get(key, "json");
  } catch {
    return null;
  }
}

/**
 * Answer from the edge cache, building and storing the response on a miss.
 * The key drops the query string. Without a usable cache, builds every time.
 */
async function withEdgeCache(url, ttlSeconds, build) {
  const cache = globalThis.caches?.default;
  const key = new Request(`${url.origin}${url.pathname}`);

  const hit = await cache?.match(key).catch(() => undefined);
  if (hit) return hit;

  const built = await build();
  const headers = new Headers(built.headers);
  headers.set("Cache-Control", `public, max-age=${ttlSeconds}`);
  const response = new Response(built.body, { status: built.status, headers });
  await cache?.put(key, response.clone()).catch(() => undefined);
  return response;
}

export { readKvJson, withEdgeCache };
