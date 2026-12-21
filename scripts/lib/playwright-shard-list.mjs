import { availableParallelism } from "node:os";

/**
 * Resolve several `playwright test --list` shard listings at once.
 *
 * Listing one shard loads and transpiles the whole spec tree before Playwright can
 * name the shard's tests, so each call costs seconds rather than milliseconds (2.1s
 * warm, 4.6s cold on `apps/hospitality`, measured 2026-12-15).
 * `e2e-hospitality-shards.test.mjs` needs multiple shard listings to prove that no
 * test is dropped and that the weights balance the shards, and running them one after
 * another was the whole of that file's 54.6s in CI's `Test (Node 22, rest)` leg.
 *
 * A listing starts no server and writes no file of its own, but Playwright keeps a
 * transpile cache, and six cold listings started together returned different line
 * numbers for one spec in CI (#12337). A race on that cache is the likely cause; it
 * was not reproduced locally. So the first listing runs alone to warm the cache and
 * the rest run concurrently with a bounded worker pool (preventing a 16-way Node/esbuild
 * fork storm from starving sibling vitest workers on 4-vCPU CI runners). The order is
 * pinned by `scripts/__tests__/playwright-shard-list.test.mjs`, so a later edit that
 * awaits them in a loop fails there instead of quietly costing the minutes back.
 *
 * `listOne` is injected rather than built in so the pin above can observe the
 * overlap without spawning Playwright.
 */

const DEFAULT_CONCURRENCY = Math.max(2, Math.min(4, availableParallelism()));

/**
 * The key a listing is stored under: the same shard listed with different shard
 * totals or weights is a distinct listing, so both are part of the key.
 *
 * @param {{ shard: number, total?: number, weights?: string }} request
 * @returns {string}
 */
export function shardListKey({ shard, total, weights }) {
  return total == null ? `${shard}|${weights ?? ""}` : `${shard}/${total}|${weights ?? ""}`;
}

/**
 * Run every listing concurrently (after warming with the first) with bounded
 * concurrency and return them keyed by `shardListKey`.
 *
 * @template T
 * @param {ReadonlyArray<{ shard: number, total?: number, weights?: string }>} requests
 * @param {(request: { shard: number, total?: number, weights?: string }) => Promise<T>} listOne
 * @param {{ concurrency?: number }} [options]
 * @returns {Promise<Map<string, T>>}
 */
export async function listAllShards(requests, listOne, options = {}) {
  // The first listing runs alone so it fills Playwright's transpile cache. Six cold
  // listings started together reported different line numbers for the same spec in CI
  // (#12337); a cache race is the likely cause, not proven.
  const [first, ...rest] = requests;
  if (!first) return new Map();
  const firstList = await listOne(first);
  const concurrency = Math.max(
    1,
    Math.min(rest.length, options.concurrency ?? DEFAULT_CONCURRENCY)
  );
  const restLists = new Array(rest.length);
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < rest.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      restLists[currentIndex] = await listOne(rest[currentIndex]);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const lists = [firstList, ...restLists];
  return new Map(requests.map((request, index) => [shardListKey(request), lists[index]]));
}

/**
 * Partition unsharded Playwright test entries into weighted contiguous shards,
 * matching Playwright's `createTestGroups` + `filterForShard` semantics for
 * `fullyParallel: false` suites where selected files opt into top-level
 * `test.describe.configure({ mode: "parallel" })`.
 *
 * Callers cross-check this against real `playwright test --list --shard` output
 * so any upstream sharding change or newly parallelized spec fails loudly rather
 * than silently drifting.
 *
 * @param {ReadonlyArray<{ id: string, file: string, skipped?: boolean }>} entries
 * @param {ReadonlySet<string>} parallelFiles
 * @param {string} weightsStr Colon-separated positive integer weights, one per shard.
 * @returns {string[][]} Array of shard test-id lists (length === weights.length).
 */
export function partitionWeightedShards(entries, parallelFiles, weightsStr) {
  const weights = weightsStr.split(":").map((part) => Number.parseInt(part, 10));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  /** @type {Array<Array<{ id: string, skipped?: boolean }>>} */
  const groups = [];
  /** @type {Map<string, Array<{ id: string, skipped?: boolean }>>} */
  const sequentialByFile = new Map();

  for (const entry of entries) {
    if (parallelFiles.has(entry.file)) {
      groups.push([entry]);
    } else {
      let group = sequentialByFile.get(entry.file);
      if (!group) {
        group = [];
        sequentialByFile.set(entry.file, group);
        groups.push(group);
      }
      group.push(entry);
    }
  }

  const activeSizes = groups.map((group) => group.filter((entry) => !entry.skipped).length);
  const groupSizes = activeSizes.some(Boolean) ? activeSizes : groups.map((group) => group.length);
  const shardableTotal = groupSizes.reduce((a, b) => a + b, 0);

  const shardSizes = weights.map((weight) => Math.floor((weight * shardableTotal) / totalWeight));
  const remainder = shardableTotal - shardSizes.reduce((a, b) => a + b, 0);
  for (let i = 0; i < remainder; i += 1) {
    shardSizes[i % shardSizes.length] += 1;
  }

  const shards = weights.map(() => /** @type {string[]} */ ([]));
  let from = 0;
  for (let shardIndex = 0; shardIndex < shardSizes.length; shardIndex += 1) {
    const to = from + shardSizes[shardIndex];
    let current = 0;
    for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
      const size = groupSizes[groupIndex];
      const position = size ? current : Math.max(current - 1, 0);
      if (position >= from && position < to) {
        for (const entry of groups[groupIndex]) shards[shardIndex].push(entry.id);
      }
      current += size;
    }
    from = to;
  }

  return shards;
}
