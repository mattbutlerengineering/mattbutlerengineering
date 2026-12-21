import { setImmediate } from "node:timers";

import { describe, it, expect } from "vitest";

import {
  listAllShards,
  partitionWeightedShards,
  shardListKey,
} from "../lib/playwright-shard-list.mjs";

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

  it("caps concurrent listings to the requested concurrency after warming", async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ shard: i + 1, total: 7 }));
    let inFlight = 0;
    let peak = 0;

    const lists = await listAllShards(
      many,
      async ({ shard }) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await yieldTurns(3);
        inFlight -= 1;
        return [`test-${shard}`];
      },
      { concurrency: 2 }
    );

    expect(peak).toBe(2);
    expect(lists.size).toBe(7);
    expect(lists.get(shardListKey({ shard: 7, total: 7 }))).toEqual(["test-7"]);
  });
});

describe("partitionWeightedShards", () => {
  it("keeps sequential files whole while splitting parallel files across weighted shards", () => {
    const entries = [
      { id: "a:1", file: "a.spec.ts" },
      { id: "a:2", file: "a.spec.ts" },
      { id: "p:1", file: "p.spec.ts" },
      { id: "p:2", file: "p.spec.ts" },
      { id: "p:3", file: "p.spec.ts" },
      { id: "b:1", file: "b.spec.ts" },
    ];
    const shards = partitionWeightedShards(entries, new Set(["p.spec.ts"]), "1:2");
    // 6 tests with 1:2 weights -> shard sizes 2 and 4.
    expect(shards).toEqual([
      ["a:1", "a:2"],
      ["p:1", "p:2", "p:3", "b:1"],
    ]);
  });

  it("distributes remainders to earlier shards and attaches all-skipped groups to the preceding position", () => {
    const entries = [
      { id: "a:1", file: "a.spec.ts" },
      { id: "s:1", file: "skip.spec.ts", skipped: true },
      { id: "b:1", file: "b.spec.ts" },
      { id: "c:1", file: "c.spec.ts" },
    ];
    // 3 active tests across 2 equal shards -> shard sizes [2, 1].
    // skip.spec.ts has 0 active tests at current=1 -> position=0 -> shard 0.
    const shards = partitionWeightedShards(entries, new Set(), "1:1");
    expect(shards).toEqual([["a:1", "s:1", "b:1"], ["c:1"]]);
  });

  it("falls back to total test count when every test is skipped", () => {
    const entries = [
      { id: "s:1", file: "s1.spec.ts", skipped: true },
      { id: "s:2", file: "s2.spec.ts", skipped: true },
    ];
    expect(partitionWeightedShards(entries, new Set(), "1:1")).toEqual([["s:1"], ["s:2"]]);
  });
});
