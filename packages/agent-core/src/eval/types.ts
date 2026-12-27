import { z } from "zod";
import type { SessionResult } from "../types.js";
import type { EvaluationResult } from "../success-evaluator.js";

/**
 * Golden-task eval harness types.
 *
 * A {@link Task} is a fixed, versioned benchmark case. The harness runs each
 * task through the agent (via an injected runner — see {@link TaskRunner}),
 * producing a {@link TaskRunResult}; the scorer turns that into a
 * {@link TaskScore}; the harness aggregates scores into an {@link EvalReport}.
 */

export const TASK_CATEGORIES = [
  "bugfix",
  "refactor",
  "new-route",
  "dep-bump",
  "test-writing",
] as const;

export type TaskCategory = (typeof TASK_CATEGORIES)[number];

/** Objective expectations a task is scored against. */
export const rubricSchema = z.object({
  /** Target test command(s) that must pass for the change to count. */
  testsMustPass: z.boolean().default(true),
  /** Typecheck must be clean. */
  typecheckMustPass: z.boolean().default(true),
  /** Lint must be clean. */
  lintMustPass: z.boolean().default(false),
  /** Free-text criteria for the LLM judge (added in a later slice). */
  judgeCriteria: z.array(z.string()).default([]),
});

export type Rubric = z.infer<typeof rubricSchema>;

export const taskBudgetSchema = z.object({
  maxTurns: z.number().int().positive().default(50),
  maxCostUsd: z.number().positive().default(1),
});

export type TaskBudget = z.infer<typeof taskBudgetSchema>;

export const taskSchema = z.object({
  id: z.string().min(1),
  category: z.enum(TASK_CATEGORIES),
  /** The instruction handed to the agent. */
  prompt: z.string().min(1),
  /** Identifier for the fixture the task runs against (repo subdir, ref, etc.). */
  fixtureRef: z.string().min(1),
  rubric: rubricSchema.default({
    testsMustPass: true,
    typecheckMustPass: true,
    lintMustPass: false,
    judgeCriteria: [],
  }),
  budget: taskBudgetSchema.default({ maxTurns: 50, maxCostUsd: 1 }),
  /**
   * Text that must NOT yet be in `file` on the base branch. Present means the
   * requested change already landed and the task cannot be run (#14137).
   */
  precondition: z.object({ file: z.string().min(1), absent: z.string().min(1) }).optional(),
  /**
   * Commands (first two words) the task cannot be done without. Only a denial
   * of one of these can mark a run as blocked rather than failed (#14137).
   */
  requiredCommands: z.array(z.string().min(1)).optional(),
});

export type Task = z.infer<typeof taskSchema>;

/** Deterministic check outcomes computed by the runner after the agent runs. */
export interface DeterministicChecks {
  readonly testsPass: boolean;
  readonly typecheckPass: boolean;
  readonly lintPass: boolean;
  readonly withinBudget: boolean;
}

/** Raw outcome of running one task through the agent + deterministic checks. */
export interface TaskRunResult {
  readonly task: Task;
  readonly session: SessionResult;
  readonly checks: DeterministicChecks;
  /**
   * The whole session's change as a unified diff, captured by the runner for
   * the LLM judge. `""` = captured, nothing changed; `undefined` = could not
   * be captured (judge is inconclusive).
   */
  readonly diff?: string;
  /** Compiler error lines from the checks that failed. */
  readonly compilerErrors?: readonly string[];
}

/** A task's score after applying its rubric to the run result. */
export interface TaskScore {
  readonly taskId: string;
  readonly category: TaskCategory;
  readonly passed: boolean;
  /** 0..1 — fraction of applicable rubric signals satisfied. */
  readonly score: number;
  readonly deterministic: DeterministicChecks;
  /**
   * Self-reported agent evaluation — used for calibration. Both the SDK
   * pipeline and the CLI-adapter pipeline (e.g. `claude-cli`) populate it from
   * the post-commit gateway's LLM evaluation; it is absent whenever that gate
   * did not run (e.g. no changes or a failed dispatch). The
   * suite's authoritative semantic verdict is {@link TaskScore.judgeResult},
   * not this.
   */
  readonly selfEvaluation?: SessionResult["evaluation"];
  /**
   * LLM-judge result, present whenever `rubric.judgeCriteria` is non-empty.
   * `evaluationFailed: true` marks an inconclusive judge (it could not run, or
   * none was wired) — fails closed, and is distinct from a genuine fail.
   */
  readonly judgeResult?: EvaluationResult;
  readonly costUsd: number;
  readonly turns: number;
  /** Set when the task crashed mid-run rather than completing. */
  readonly error?: string;
  /**
   * The `SessionResult.errors` of a task that ran (e.g. a post-dispatch commit
   * that failed); omitted when empty. Unlike `error`, never read by
   * `taskDidNotRun`, `suiteDidNotRun` or `stuckCount`.
   */
  readonly sessionErrors?: readonly string[];
  /** Compiler error lines, so a typecheck failure has a readable cause; omitted when none. */
  readonly compilerErrors?: readonly string[];
  /**
   * Set when the run could not work (stale task, blocked tool call). Such a
   * score is excluded from the pass rate and counted in `nonRunCount`.
   */
  readonly infrastructureFailure?: string;
}

export interface EvalAggregate {
  readonly total: number;
  readonly passRate: number;
  readonly meanScore: number;
  readonly meanCostUsd: number;
  readonly meanTurns: number;
  readonly stuckCount: number;
}

export interface EvalReport {
  readonly runId: string;
  readonly tasks: readonly TaskScore[];
  readonly aggregate: EvalAggregate;
  /** Per-category aggregates — only categories present in the run appear. */
  readonly byCategory: Partial<Record<TaskCategory, EvalAggregate>>;
  /**
   * Count of tasks excluded from `aggregate`/`byCategory` because they never
   * ran (see {@link taskDidNotRun}) — e.g. a broken `fixtureRef` or missing
   * credentials for one task in an otherwise-genuine suite. `tasks` still
   * lists every task's raw score; only the aggregates omit them, so a caller
   * always knows how many tasks the aggregate actually covers.
   */
  readonly nonRunCount: number;
}

/** Injected agent-invocation seam. Real impl runs `runSession` + checks; tests stub it. */
export type TaskRunner = (task: Task) => Promise<TaskRunResult>;

/**
 * Injectable LLM-judge seam for `scoreTask`.
 *
 * Receives the task prompt and a concatenated string of all rubric
 * `judgeCriteria`; returns an {@link EvaluationResult}.  Tests stub this
 * instead of making live LLM calls.
 *
 * Production implementations delegate to {@link evaluateSuccess} from
 * `success-evaluator.ts`.
 */
export type JudgeFunction = (taskPrompt: string, criteria: string) => Promise<EvaluationResult>;
