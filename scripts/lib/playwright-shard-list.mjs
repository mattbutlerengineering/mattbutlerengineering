/**
 * Resolve several `playwright test --list` shard listings at once.
 *
 * Listing one shard loads and transpiles the whole spec tree before Playwright can
 * name the shard's tests, so each call costs seconds rather than milliseconds (2.1s
 * warm, 4.6s cold on `apps/hospitality`, measured 2026-12-15).
 * `e2e-hospitality-shards.test.mjs` needs six listings — three shards, each weighted
 * and unweighted — to prove that no test is dropped and that the weights balance the
 * shards, and running them one after another was the whole of that file's 54.6s in
 * CI's `Test (Node 22, rest)` leg.
 *
 * A listing only reads the spec tree: it starts no server, writes no file and shares
 * no state with the others, so nothing orders them. Starting them together trades
 * wall time for runner cores the test already has. Concurrency is pinned by
 * `scripts/__tests__/playwright-shard-list.test.mjs`, so a later edit that awaits
 * them in a loop fails there instead of quietly costing the minutes back.
 *
 * `listOne` is injected rather than built in so the pin above can observe the
 * overlap without spawning Playwright.
 */

/**
 * The key a listing is stored under: the same shard listed with and without weights
 * is two different listings, so the weights are part of the key.
 *
 * @param {{ shard: number, weights?: string }} request
 * @returns {string}
 */
export function shardListKey({ shard, weights }) {
  return `${shard}|${weights ?? ""}`;
}

/**
 * Run every listing concurrently and return them keyed by `shardListKey`.
 *
 * @template T
 * @param {ReadonlyArray<{ shard: number, weights?: string }>} requests
 * @param {(request: { shard: number, weights?: string }) => Promise<T>} listOne
 * @returns {Promise<Map<string, T>>}
 */
export async function listAllShards(requests, listOne) {
  // `map` starts every call before the first `await`, which is what makes these
  // concurrent; awaiting inside a loop would serialize them again.
  const lists = await Promise.all(requests.map((request) => listOne(request)));
  return new Map(requests.map((request, index) => [shardListKey(request), lists[index]]));
}
