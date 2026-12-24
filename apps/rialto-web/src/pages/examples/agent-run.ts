/** State for the agent run review example. Scripted data: no model is called. */
import type { AgentActivityStep, FieldDescriptor, PlanStep } from "@mattbutlerengineering/rialto";

export const PLAN: readonly PlanStep[] = [
  { id: "read", label: "Read the last 20 runs of the test job" },
  { id: "find", label: "Find what makes it slow and flaky" },
  { id: "try", label: "Try the fix in a scratch branch" },
  { id: "propose", label: "Propose new settings for you to review" },
];

type StepStatus = AgentActivityStep["status"];

const frame = (...statuses: readonly StepStatus[]): readonly AgentActivityStep[] =>
  statuses.map((status, i) => {
    const step = PLAN[i]!;
    return { id: step.id, label: step.label, status, detail: DETAILS[step.id]?.[status] };
  });

const DETAILS: Record<string, Partial<Record<StepStatus, string>>> = {
  read: { done: "20 runs read. 6 failed and passed on a second try. Median time 14 minutes." },
  find: { done: "Two tests share one database, and all 432 files run on a single worker." },
  try: {
    failed: "First try: 4 workers, shared database. 3 tests collided. Retrying with one each.",
    done: "Second try passed with one database per worker. The job took 6 minutes.",
  },
  propose: { done: "Three settings differ from today. Nothing is changed yet." },
};

export const RUN_FRAMES: readonly (readonly AgentActivityStep[])[] = [
  frame("running"),
  frame("done", "running"),
  frame("done", "done", "running"),
  frame("done", "done", "failed"),
  frame("done", "done", "running"),
  frame("done", "done", "done", "running"),
  frame("done", "done", "done", "done"),
];

export const PROPOSAL: readonly FieldDescriptor[] = [
  { field: "workers", kind: "number", label: "Test workers", previous: 1, value: 4, min: 1 },
  {
    field: "database",
    kind: "select",
    label: "Test database",
    previous: "shared",
    value: "per-worker",
    options: [
      { value: "shared", label: "One shared database" },
      { value: "per-worker", label: "One per worker" },
    ],
  },
  {
    field: "timeout",
    kind: "number",
    label: "Job timeout (minutes)",
    previous: 30,
    value: 12,
    min: 1,
  },
];

export type Settings = Readonly<Record<string, unknown>>;

export interface AgentRun {
  readonly stage: "plan" | "running" | "review" | "applied" | "cancelled";
  /** Index into RUN_FRAMES while running. */
  readonly tick: number;
  /** The settings in force. */
  readonly settings: Settings;
  /** The settings Undo puts back, once something was applied. */
  readonly before: Settings | null;
  readonly undoableUntil: string | null;
  readonly undone: boolean;
}

export const initialRun: AgentRun = {
  stage: "plan",
  tick: 0,
  settings: Object.fromEntries(PROPOSAL.map((f) => [f.field, f.previous])),
  before: null,
  undoableUntil: null,
  undone: false,
};

export type RunAction =
  | { readonly type: "proceed" | "advance" | "cancel" | "undo" | "restart" }
  | { readonly type: "apply"; readonly values: Settings; readonly until: string };

export function agentRunReducer(run: AgentRun, action: RunAction): AgentRun {
  switch (action.type) {
    case "proceed":
      return run.stage === "plan" ? { ...run, stage: "running", tick: 0 } : run;
    case "advance":
      if (run.stage !== "running") return run;
      return run.tick >= RUN_FRAMES.length - 1
        ? { ...run, stage: "review" }
        : { ...run, tick: run.tick + 1 };
    case "cancel":
      return run.stage === "plan" || run.stage === "review" ? { ...run, stage: "cancelled" } : run;
    case "apply":
      return run.stage === "review"
        ? {
            ...run,
            stage: "applied",
            settings: action.values,
            before: run.settings,
            undoableUntil: action.until,
          }
        : run;
    case "undo":
      return run.before ? { ...run, settings: run.before, before: null, undone: true } : run;
    case "restart":
      return initialRun;
  }
}
