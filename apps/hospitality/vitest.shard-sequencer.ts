import { statSync } from "node:fs";
import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

/**
 * Relative cost weight by Vitest project name.
 *
 * DOM projects (`dom`, `dom-default-pool`) pay jsdom, RTL rendering, and component
 * setup per test file (~4x per source byte compared to pure `node` tests). Weighting
 * by project + file byte size balances multi-shard CI runs without maintaining a
 * separate timing ledger.
 */
const DOM_PROJECT_WEIGHT = 4;
const NODE_PROJECT_WEIGHT = 1;

export interface WeightedShardItem<T> {
  readonly item: T;
  readonly id: string;
  readonly project: string;
  readonly bytes: number;
}

export function shardWeight(project: string, bytes: number): number {
  const factor = project === "node" ? NODE_PROJECT_WEIGHT : DOM_PROJECT_WEIGHT;
  return Math.max(1, bytes) * factor;
}

/**
 * Deterministic Longest-Processing-Time-first (LPT) shard partition.
 *
 * Sorts items by descending weighted size (breaking ties by POSIX path, then project
 * name) and greedily assigns each item to the currently lightest shard. For any
 * `shardCount >= 1`, the union over `shardIndex = 1..shardCount` is an exact,
 * pairwise-disjoint partition of `items`.
 */
export function selectBalancedShard<T>(
  items: readonly WeightedShardItem<T>[],
  shardIndex: number,
  shardCount: number
): T[] {
  if (shardCount <= 1) return items.map((entry) => entry.item);

  const ranked = [...items].sort((a, b) => {
    const weightDiff = shardWeight(b.project, b.bytes) - shardWeight(a.project, a.bytes);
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
    loads[bestShard] = bestLoad + shardWeight(entry.project, entry.bytes);
    if (bestShard === targetShard) {
      selected.push(entry.item);
    }
  }

  return selected;
}

function safeFileSize(filePath: string): number {
  try {
    return statSync(filePath).size;
  } catch {
    return 1;
  }
}

/**
 * Vitest sequencer that replaces default SHA-1 hash sharding with deterministic
 * weighted-size LPT sharding so CI shards (`hospitality-1` / `hospitality-2`)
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
      bytes: safeFileSize(spec.moduleId),
    }));

    return selectBalancedShard(items, index, count);
  }
}
