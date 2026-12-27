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
 * A response built from a failed KV read is returned but never stored.
 */
async function withEdgeCache(url, ttlSeconds, kv, build) {
  const cache = globalThis.caches?.default;
  const key = new Request(`${url.origin}${url.pathname}`);

  const hit = await cache?.match(key).catch(() => undefined);
  if (hit) return hit;

  let readFailed = false;
  const trackedKv = {
    get: async (...args) => {
      try {
        return await kv.get(...args);
      } catch (error) {
        readFailed = true;
        throw error;
      }
    },
  };
  const built = await build(trackedKv);
  if (readFailed) return built;

  const headers = new Headers(built.headers);
  headers.set("Cache-Control", `public, max-age=${ttlSeconds}`);
  const response = new Response(built.body, { status: built.status, headers });
  await cache?.put(key, response.clone()).catch(() => undefined);
  return response;
}

export { readKvJson, withEdgeCache };
