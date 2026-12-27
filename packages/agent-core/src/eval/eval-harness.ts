import type {
  EvalAggregate,
  EvalReport,
  Task,
  TaskCategory,
  JudgeFunction,
  TaskRunner,
  TaskRunResult,
  TaskScore,
} from "./types.js";
import { scoreTask } from "./task-scorer.js";
import { EvalInfrastructureError, taskDidNotRun } from "./run-detection.js";

export interface RunEvalSuiteOptions {
  /** Agent-invocation seam. Real impl runs `runSession`; tests stub it. */
  readonly runTask: TaskRunner;
  /** Stable id for this run (callers pass a timestamp/uuid — kept injectable for determinism in tests). */
  readonly runId: string;
  /**
   * Builds the LLM judge for one run (it needs that run's diff). Omit and any
   * task with `judgeCriteria` fails closed as inconclusive — never silently
   * scores on the deterministic checks alone.
   */
  readonly judgeFor?: (run: TaskRunResult) => JudgeFunction;
  /** When set, run only the task with this id. */
  readonly only?: string;
}

/**
 * Runs each task through the agent (via `runTask`), scores it, and aggregates.
 *
 * A task that throws is recorded as a failed {@link TaskScore} (score 0) with
 * its error captured — one bad task never voids the suite.
 */
export async function runEvalSuite(
  tasks: readonly Task[],
  opts: RunEvalSuiteOptions
): Promise<EvalReport> {
  const selected = opts.only ? tasks.filter((t) => t.id === opts.only) : tasks;

  const scores: TaskScore[] = [];
  for (const task of selected) {
    try {
      const runResult = await opts.runTask(task);
      scores.push(await scoreTask(runResult, opts.judgeFor?.(runResult)));
    } catch (err) {
      scores.push(failedScore(task, err));
    }
  }

  return {
    runId: opts.runId,
    tasks: scores,
    nonRunCount: scores.filter(taskDidNotRun).length,
    aggregate: aggregate(
      scores.filter((s) => !taskDidNotRun(s)),
      scores
    ),
    byCategory: aggregateByCategory(scores),
  };
}

function failedScore(task: Task, err: unknown): TaskScore {
  return {
    taskId: task.id,
    category: task.category,
    passed: false,
    score: 0,
    deterministic: {
      testsPass: false,
      typecheckPass: false,
      lintPass: false,
      withinBudget: false,
    },
    costUsd: 0,
    turns: 0,
    error: err instanceof Error ? err.message : String(err),
    ...(err instanceof EvalInfrastructureError ? { infrastructureFailure: err.message } : {}),
  };
}

function aggregateByCategory(
  scores: readonly TaskScore[]
): Partial<Record<TaskCategory, EvalAggregate>> {
  const groups = new Map<TaskCategory, TaskScore[]>();
  for (const score of scores) {
    const group = groups.get(score.category) ?? [];
    groups.set(score.category, [...group, score]);
  }
  const result: Partial<Record<TaskCategory, EvalAggregate>> = {};
  for (const [cat, group] of groups) {
    result[cat] = aggregate(
      group.filter((s) => !taskDidNotRun(s)),
      group
    );
  }
  return result;
}

/**
 * `ranScores` (tasks that actually executed, per {@link taskDidNotRun}) drive
 * `total`/`passRate`/`meanScore`/`meanCostUsd`/`meanTurns` — a task that never
 * ran must not dilute these. `allScores` (the unfiltered set) still drives
 * `stuckCount`, since a crashed task is a genuine signal worth keeping even
 * though it's excluded from the score/cost averages. An infrastructure failure
 * is not a crashed task and is left out of it too.
 */
function aggregate(
  ranScores: readonly TaskScore[],
  allScores: readonly TaskScore[]
): EvalAggregate {
  const stuckCount = allScores.filter(
    (s) => s.error !== undefined && s.infrastructureFailure === undefined
  ).length;
  const total = ranScores.length;
  if (total === 0) {
    return { total: 0, passRate: 0, meanScore: 0, meanCostUsd: 0, meanTurns: 0, stuckCount };
  }
  const sum = (pick: (s: TaskScore) => number): number =>
    ranScores.reduce((acc, s) => acc + pick(s), 0);
  return {
    total,
    passRate: ranScores.filter((s) => s.passed).length / total,
    meanScore: sum((s) => s.score) / total,
    meanCostUsd: sum((s) => s.costUsd) / total,
    meanTurns: sum((s) => s.turns) / total,
    stuckCount,
  };
}
