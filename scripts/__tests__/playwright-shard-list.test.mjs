import { setImmediate } from "node:timers";

import { describe, it, expect } from "vitest";

import { listAllShards, shardListKey } from "../lib/playwright-shard-list.mjs";

/**
 * `playwright test --list` loads and transpiles the whole spec tree before it can
 * name a shard's tests, so each call costs seconds (2.1s warm, 4.6s cold, measured
 * on `apps/hospitality` 2026-12-15). `e2e-hospitality-shards.test.mjs` needs six of
 * them — three shards, weighted and unweighted — and ran them one at a time, which
 * was the whole of that file's 54.6s in CI's `Test (Node 22, rest)` leg. The calls
 * read the spec tree, so this helper runs the first one alone to warm Playwright's
 * transpile cache and starts the rest together; the first two tests below keep that
 * order (#12337).
 */
describe("listAllShards", () => {
  const requests = [
    { shard: 1, weights: "3:2:2" },
    { shard: 2, weights: "3:2:2" },
    { shard: 3, weights: undefined },
  ];

  /** Yield the event loop `turns` times, so a serial caller cannot stall the test. */
  const yieldTurns = async (turns) => {
    for (let i = 0; i < turns; i += 1) await new Promise(setImmediate);
  };

  it("lists the first request alone, so the rest read a warm transpile cache", async () => {
    const events = [];
    const listOne = async ({ shard }) => {
      events.push(`start-${shard}`);
      await yieldTurns(4);
      events.push(`end-${shard}`);
      return [`test-${shard}`];
    };

    await listAllShards(requests, listOne);

    // Concurrent cold transpiles of one spec tree raced on Playwright's cache and
    // returned different line numbers for the same spec (#12337).
    expect(events.slice(0, 2)).toEqual(["start-1", "end-1"]);
  });

  it("starts every remaining listing before the first of them finishes", async () => {
    const rest = requests.slice(1);
    const started = [];
    let resolveAllStarted;
    const allStarted = new Promise((resolve) => {
      resolveAllStarted = resolve;
    });
    let startedWhenFirstSettled;

    const listOne = async ({ shard }) => {
      if (shard === requests[0].shard) return [`test-${shard}`];
      started.push(shard);
      if (started.length === rest.length) resolveAllStarted();
      // `allStarted` can only settle once every remaining listing has begun, so a
      // concurrent caller gets past this line and a serial one falls through on the
      // turns instead, which reads as 1 below rather than hanging the test.
      await Promise.race([allStarted, yieldTurns(rest.length * 4)]);
      startedWhenFirstSettled ??= started.length;
      return [`test-${shard}`];
    };

    await listAllShards(requests, listOne);

    expect(started).toEqual(rest.map((request) => request.shard));
    expect(startedWhenFirstSettled).toBe(rest.length);
  });

  it("returns no listings for no requests", async () => {
    const lists = await listAllShards([], async () => {
      throw new Error("no listing should run");
    });

    expect(lists.size).toBe(0);
  });

  it("keys each listing by its shard and weights", async () => {
    const lists = await listAllShards(requests, async ({ shard }) => [`test-${shard}`]);

    expect([...lists.keys()]).toEqual(requests.map(shardListKey));
    expect(lists.get(shardListKey({ shard: 1, weights: "3:2:2" }))).toEqual(["test-1"]);
    expect(lists.get(shardListKey({ shard: 3, weights: undefined }))).toEqual(["test-3"]);
  });

  it("distinguishes a weighted listing from an unweighted one for the same shard", () => {
    expect(shardListKey({ shard: 1, weights: "3:2:2" })).not.toBe(
      shardListKey({ shard: 1, weights: undefined })
    );
  });

  it("distinguishes the same shard index across different shard totals (#12752)", () => {
    expect(shardListKey({ shard: 1, total: 3, weights: undefined })).not.toBe(
      shardListKey({ shard: 1, total: 4, weights: undefined })
    );
    expect(shardListKey({ shard: 1, total: 1, weights: undefined })).not.toBe(
      shardListKey({ shard: 1, total: 4, weights: undefined })
    );
  });
});
