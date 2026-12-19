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
 * A listing starts no server and writes no file of its own, but Playwright keeps a
 * transpile cache, and six cold listings started together returned different line
 * numbers for one spec in CI (#12337). A race on that cache is the likely cause; it
 * was not reproduced locally. So the first listing runs alone to warm the cache and
 * the rest start together, which keeps most of the wall-time saving. The order is pinned by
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
 * @param {{ shard: number, weights?: string, total?: number }} request
 * @returns {string}
 */
export function shardListKey({ shard, weights, total }) {
  // `total` is only part of the key when a request names its own shard count, so a
  // listing under the workflow's matrix size keeps its original key.
  return total === undefined ? `${shard}|${weights ?? ""}` : `${shard}|${weights ?? ""}|${total}`;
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
  // The first listing runs alone so it fills Playwright's transpile cache. Six cold
  // listings started together reported different line numbers for the same spec in CI
  // (#12337); a cache race is the likely cause, not proven.
  const [first, ...rest] = requests;
  if (!first) return new Map();
  const firstList = await listOne(first);
  // `map` starts every remaining call before the first `await`, which is what makes
  // these concurrent; awaiting inside a loop would serialize them again.
  const restLists = await Promise.all(rest.map((request) => listOne(request)));
  const lists = [firstList, ...restLists];
  return new Map(requests.map((request, index) => [shardListKey(request), lists[index]]));
}
