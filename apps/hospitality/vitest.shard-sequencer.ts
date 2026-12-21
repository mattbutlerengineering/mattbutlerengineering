import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

/**
 * Relative cost multiplier by Vitest project name.
 *
 * DOM projects (`dom`, `dom-default-pool`) pay jsdom, RTL rendering, and component
 * setup per test file (~4x compared to pure `node` tests).
 */
const DOM_PROJECT_WEIGHT = 4;
const NODE_PROJECT_WEIGHT = 1;

/**
 * Static-signal cost model calibrated across hospitality CI shard logs.
 *
 * Byte size alone over-weights large fixture-heavy files and under-weights compact
 * suites that run `axe`, `ESLint`, or dozens of RTL renders/interactions. Counting
 * those structural signals once per file keeps `hospitality-1` and `hospitality-2`
 * balanced without maintaining a separate timing ledger.
 */
const BASE_FILE_WEIGHT = 10;
const TEST_CASE_WEIGHT = 15;
const RENDER_CALL_WEIGHT = 25;
const INTERACTION_WEIGHT = 4;
const AXE_CALL_WEIGHT = 150;
const ESLINT_PROGRAM_WEIGHT = 2000;

const TEST_CASE_RE = /\b(?:it|test)(?:\.(?:each|for))?\(/g;
const RENDER_CALL_RE = /\brender\w*\(/g;
const INTERACTION_RE = /\b(?:user\.|fireEvent\.|waitFor\(|findBy|findAllBy|advanceTimers)/g;
const AXE_CALL_RE = /\baxe\(/g;
const ESLINT_PROGRAM_RE = /\bnew\s+ESLint\b/;

export interface WeightedShardItem<T> {
  readonly item: T;
  readonly id: string;
  readonly project: string;
  readonly weight: number;
}

function countMatches(source: string, pattern: RegExp): number {
  return source.match(pattern)?.length ?? 0;
}

export function estimateTestWeight(project: string, source: string): number {
  const factor = project === "node" ? NODE_PROJECT_WEIGHT : DOM_PROJECT_WEIGHT;
  const tests = countMatches(source, TEST_CASE_RE);
  const renders = countMatches(source, RENDER_CALL_RE);
  const interactions = countMatches(source, INTERACTION_RE);
  const axeCalls = countMatches(source, AXE_CALL_RE);
  const hasEslint = ESLINT_PROGRAM_RE.test(source) ? 1 : 0;

  return (
    factor *
    (BASE_FILE_WEIGHT +
      TEST_CASE_WEIGHT * tests +
      RENDER_CALL_WEIGHT * renders +
      INTERACTION_WEIGHT * interactions +
      AXE_CALL_WEIGHT * axeCalls +
      ESLINT_PROGRAM_WEIGHT * hasEslint)
  );
}

/**
 * Deterministic Longest-Processing-Time-first (LPT) shard partition.
 *
 * Sorts items by descending estimated weight (breaking ties by POSIX path, then
 * project name) and greedily assigns each item to the currently lightest shard.
 * For any `shardCount >= 1`, the union over `shardIndex = 1..shardCount` is an
 * exact, pairwise-disjoint partition of `items`.
 */
export function selectBalancedShard<T>(
  items: readonly WeightedShardItem<T>[],
  shardIndex: number,
  shardCount: number
): T[] {
  if (shardCount <= 1) return items.map((entry) => entry.item);

  const ranked = [...items].sort((a, b) => {
    const weightDiff = b.weight - a.weight;
    if (weightDiff !== 0) return weightDiff;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    if (a.project !== b.project) return a.project < b.project ? -1 : 1;
    return 0;
  });

  const loads = new Array<number>(shardCount).fill(0);
  const targetShard = shardIndex - 1;
  const selected: T[] = [];

  for (const entry of ranked) {
    let bestShard = 0;
    let bestLoad = loads[0]!;
    for (let s = 1; s < shardCount; s += 1) {
      if (loads[s]! < bestLoad) {
        bestLoad = loads[s]!;
        bestShard = s;
      }
    }
    loads[bestShard] = bestLoad + Math.max(1, entry.weight);
    if (bestShard === targetShard) {
      selected.push(entry.item);
    }
  }

  return selected;
}

function safeReadSource(filePath: string): string {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

/**
 * Vitest sequencer that replaces default SHA-1 hash sharding with deterministic
 * static-signal LPT sharding so CI shards (`hospitality-1` / `hospitality-2`)
 * finish together instead of clustering heavy integration suites in one shard.
 */
export class BalancedShardSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const shardConfig = this.ctx.config.shard;
    if (!shardConfig) return files;

    const { index, count } = shardConfig;
    const root = this.ctx.config.root;
    const items: WeightedShardItem<TestSpecification>[] = files.map((spec) => ({
      item: spec,
      id: relative(root, spec.moduleId).replaceAll("\\", "/"),
      project: spec.project.name,
      weight: estimateTestWeight(spec.project.name, safeReadSource(spec.moduleId)),
    }));

    return selectBalancedShard(items, index, count);
  }
}
