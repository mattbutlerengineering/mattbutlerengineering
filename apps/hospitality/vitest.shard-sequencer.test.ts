import { describe, expect, it } from "vitest";
import type { TestSpecification } from "vitest/node";
import {
  BalancedShardSequencer,
  estimateTestWeight,
  selectBalancedShard,
  type WeightedShardItem,
} from "./vitest.shard-sequencer.js";

function item(id: string, project: string, weight: number): WeightedShardItem<string> {
  return { item: `${project}:${id}`, id, project, weight };
}

describe("estimateTestWeight", () => {
  it("weights DOM projects above node projects for equal source", () => {
    const src = `it("renders", () => { render(<App />); });`;
    expect(estimateTestWeight("dom", src)).toBeGreaterThan(estimateTestWeight("node", src));
    expect(estimateTestWeight("dom-default-pool", src)).toBeGreaterThan(
      estimateTestWeight("node", src)
    );
    expect(estimateTestWeight("node", "")).toBeGreaterThanOrEqual(1);
  });

  it("ranks compact ESLint and axe suites above large fixture-only files", () => {
    const largeFixtureOnly = `const data = "${"x".repeat(50_000)}";\nit("checks", () => {});`;
    const eslintSuite = `const eslint = new ESLint({});\nit("lints", async () => {});`;
    const axeSuite = `it("a11y", async () => { render(<Page />); expect(await axe(el)).toHaveNoViolations(); });`;

    expect(estimateTestWeight("node", eslintSuite)).toBeGreaterThan(
      estimateTestWeight("dom", largeFixtureOnly)
    );
    expect(estimateTestWeight("dom", axeSuite)).toBeGreaterThan(
      estimateTestWeight("dom", largeFixtureOnly)
    );
  });

  it("scales with test cases, renders, and user interactions", () => {
    const simple = `it("a", () => { render(<A />); });`;
    const interactive = [
      `it("a", async () => { render(<A />); await user.click(btn); await waitFor(() => {}); });`,
      `it("b", async () => { render(<A />); fireEvent.click(btn); await findByText("ok"); });`,
    ].join("\n");

    expect(estimateTestWeight("dom", interactive)).toBeGreaterThan(
      estimateTestWeight("dom", simple)
    );
  });
});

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
        return acc + found.weight;
      }, 0);

    expect(Math.abs(weightOf(shard1) - weightOf(shard2))).toBeLessThanOrEqual(10_000);
  });

  it("is deterministic regardless of input discovery order", () => {
    const items = [
      item("c.test.tsx", "dom", 10_000),
      item("a.test.tsx", "dom", 10_000),
      item("b.test.tsx", "dom", 10_000),
      item("d.test.ts", "node", 10_000),
    ];

    const forward = selectBalancedShard(items, 1, 2);
    const reversed = selectBalancedShard([...items].reverse(), 1, 2);

    expect(forward).toEqual(reversed);
  });

  it("breaks ties by project name when weight and id match", () => {
    const items = [item("same.test.ts", "node", 100), item("same.test.ts", "dom", 100)];
    expect(selectBalancedShard(items, 1, 2)).toEqual(["dom:same.test.ts"]);
    expect(selectBalancedShard(items, 2, 2)).toEqual(["node:same.test.ts"]);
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
      makeSpec(`${root}/playwright-rules.test.ts`, "node"),
      makeSpec(`${root}/vitest.shard-sequencer.test.ts`, "node"),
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
