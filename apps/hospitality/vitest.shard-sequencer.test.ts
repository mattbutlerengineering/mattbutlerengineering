import { describe, expect, it } from "vitest";
import type { TestSpecification } from "vitest/node";
import {
  BalancedShardSequencer,
  selectBalancedShard,
  shardWeight,
  type WeightedShardItem,
} from "./vitest.shard-sequencer.js";

function item(id: string, project: string, bytes: number): WeightedShardItem<string> {
  return { item: `${project}:${id}`, id, project, bytes };
}

describe("selectBalancedShard", () => {
  it("forms an exact pairwise-disjoint partition across all shards", () => {
    const items = [
      item("src/pages/AvailabilityPage.test.tsx", "dom-default-pool", 42_000),
      item("src/components/availability/ScheduleDrawers.test.tsx", "dom", 38_000),
      item("src/components/availability/AvailabilityDayEditor.test.tsx", "dom", 36_000),
      item("src/pages/TimelinePage.test.tsx", "dom", 31_000),
      item("src/components/a.test.tsx", "dom", 5_000),
      item("src/components/b.test.tsx", "dom", 5_000),
      item("src/utils/format.test.ts", "node", 9_000),
      item("src/utils/dates.test.ts", "node", 4_000),
    ];

    for (const count of [1, 2, 3, 4]) {
      const seen = new Set<string>();
      for (let index = 1; index <= count; index += 1) {
        const shard = selectBalancedShard(items, index, count);
        for (const entry of shard) {
          expect(seen.has(entry)).toBe(false);
          seen.add(entry);
        }
      }
      expect(seen.size).toBe(items.length);
    }
  });

  it("splits the two heaviest files into opposite shards and balances total weight", () => {
    const items = [
      item("heavy-1.test.tsx", "dom", 40_000),
      item("heavy-2.test.tsx", "dom", 38_000),
      item("med-1.test.tsx", "dom", 20_000),
      item("med-2.test.tsx", "dom", 18_000),
      item("node-1.test.ts", "node", 10_000),
    ];

    const shard1 = selectBalancedShard(items, 1, 2);
    const shard2 = selectBalancedShard(items, 2, 2);

    expect(shard1).toContain("dom:heavy-1.test.tsx");
    expect(shard2).toContain("dom:heavy-2.test.tsx");

    const weightOf = (shard: string[]) =>
      shard.reduce((acc, key) => {
        const found = items.find((entry) => entry.item === key)!;
        return acc + shardWeight(found.project, found.bytes);
      }, 0);

    expect(Math.abs(weightOf(shard1) - weightOf(shard2))).toBeLessThanOrEqual(40_000);
  });

  it("is deterministic regardless of input discovery order", () => {
    const items = [
      item("c.test.tsx", "dom", 10_000),
      item("a.test.tsx", "dom", 10_000),
      item("b.test.tsx", "dom", 10_000),
      item("d.test.ts", "node", 40_000),
    ];

    const forward = selectBalancedShard(items, 1, 2);
    const reversed = selectBalancedShard([...items].reverse(), 1, 2);

    expect(forward).toEqual(reversed);
  });

  it("weights DOM projects above node projects for equal file size", () => {
    expect(shardWeight("dom", 1000)).toBeGreaterThan(shardWeight("node", 1000));
    expect(shardWeight("dom-default-pool", 1000)).toBeGreaterThan(shardWeight("node", 1000));
    expect(shardWeight("node", 0)).toBeGreaterThanOrEqual(1);
  });
});

describe("BalancedShardSequencer", () => {
  const makeSpec = (moduleId: string, projectName: string): TestSpecification =>
    ({
      moduleId,
      project: { name: projectName },
    }) as unknown as TestSpecification;

  it("returns all files unchanged when sharding is disabled", async () => {
    const sequencer = new BalancedShardSequencer({
      config: { root: "/repo", shard: undefined },
    } as never);
    const specs = [makeSpec("/repo/a.test.ts", "node"), makeSpec("/repo/b.test.tsx", "dom")];

    await expect(sequencer.shard(specs)).resolves.toEqual(specs);
  });

  it("partitions real and missing file paths cleanly across shards", async () => {
    const root = import.meta.dirname;
    const specs = [
      makeSpec(`${root}/vitest.shard-sequencer.ts`, "node"),
      makeSpec(`${root}/vitest.config.ts`, "dom"),
      makeSpec(`${root}/nonexistent-a.test.tsx`, "dom"),
      makeSpec(`${root}/nonexistent-b.test.ts`, "node"),
    ];

    const s1 = new BalancedShardSequencer({
      config: { root, shard: { index: 1, count: 2 } },
    } as never);
    const s2 = new BalancedShardSequencer({
      config: { root, shard: { index: 2, count: 2 } },
    } as never);

    const part1 = await s1.shard(specs);
    const part2 = await s2.shard(specs);

    const combined = [...part1, ...part2].map((s) => s.moduleId).sort();
    expect(combined).toEqual(specs.map((s) => s.moduleId).sort());
    expect(part1.length).toBeGreaterThan(0);
    expect(part2.length).toBeGreaterThan(0);
  });
});
