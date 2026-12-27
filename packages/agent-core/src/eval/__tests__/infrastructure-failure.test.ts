import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { calibrate } from "../calibrate.js";
import { runEvalSuite } from "../eval-harness.js";
import { loadSuite } from "../golden-task-set.js";
import { assertTaskPrecondition } from "../precondition.js";
import { EvalInfrastructureError } from "../run-detection.js";
import type { Task, TaskRunResult } from "../types.js";
import type { SessionResult } from "../../types.js";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t",
    category: "dep-bump",
    prompt: "do it",
    fixtureRef: "fixtures/t",
    requiredCommands: ["pnpm view", "npm view"],
    rubric: {
      testsMustPass: true,
      typecheckMustPass: true,
      lintMustPass: false,
      judgeCriteria: ["did it"],
    },
    budget: { maxTurns: 50, maxCostUsd: 1 },
    ...overrides,
  };
}

function session(overrides: Partial<SessionResult> = {}): SessionResult {
  return {
    sessionId: "s",
    status: "succeeded",
    branchName: "b",
    prUrl: null,
    costUsd: 0.1,
    tokenUsage: { inputTokens: 0, outputTokens: 0 },
    durationMs: 1,
    numTurns: 5,
    resultText: "",
    errors: [],
    ...overrides,
  };
}

const CHECKS = { testsPass: true, typecheckPass: true, lintPass: true, withinBudget: true };

async function scoreRun(run: Partial<TaskRunResult>, judgePasses = false) {
  return runEvalSuite([makeTask()], {
    runId: "r",
    runTask: async (task) => ({ task, session: session(), checks: CHECKS, ...run }),
    judgeFor: () => async () => ({
      passed: judgePasses,
      confidence: 0.9,
      reasoning: "judged",
      issues: [],
    }),
  });
}

const DENIED = session({
  permissionDenials: ["Bash: pnpm view"],
  evaluation: { passed: true, confidence: 0.9, reasoning: "ok" },
});

describe("a task blocked by a denied tool call", () => {
  it("stays a scored failure when the denied command is not one it needs", async () => {
    const unrelated = session({ permissionDenials: ["Bash: pnpm bootstrap:worktree"] });

    const report = await scoreRun({ session: unrelated, diff: "" });

    expect(report.tasks[0]?.infrastructureFailure).toBeUndefined();
    expect(report.aggregate).toMatchObject({ total: 1, passRate: 0 });
  });

  it("stays a scored failure when the task declares no required command", async () => {
    const report = await runEvalSuite([makeTask({ requiredCommands: undefined })], {
      runId: "r",
      runTask: async (task) => ({ task, session: DENIED, checks: CHECKS, diff: "" }),
    });

    expect(report.tasks[0]?.infrastructureFailure).toBeUndefined();
  });

  it("is an infrastructure failure when it changed nothing and failed", async () => {
    const report = await scoreRun({ session: DENIED, diff: "" });

    expect(report.tasks[0]?.infrastructureFailure).toContain("Bash: pnpm view");
    expect(report.nonRunCount).toBe(1);
    expect(report.aggregate.total).toBe(0);
  });

  it("is left out of calibration", async () => {
    const report = await scoreRun({ session: DENIED, diff: "" });

    expect(calibrate(report).totalWithSelfEval).toBe(0);
    expect(calibrate(report).totalWithoutSelfEval).toBe(0);
  });

  it.each([
    ["the no-op passed", { session: DENIED, diff: "" }, true],
    ["the session changed files", { session: DENIED, diff: "+x" }, false],
    ["the diff could not be captured", { session: DENIED }, false],
    ["nothing was denied", { session: session(), diff: "" }, false],
  ])("is a scored task when %s", async (_label, run, judgePasses) => {
    const report = await scoreRun(run, judgePasses);

    expect(report.tasks[0]?.infrastructureFailure).toBeUndefined();
    expect(report.aggregate.total).toBe(1);
  });
});

describe("a task whose runner reports an infrastructure error", () => {
  it("is recorded as such and left out of the pass rate", async () => {
    const report = await runEvalSuite([makeTask()], {
      runId: "r",
      runTask: async () => {
        throw new EvalInfrastructureError("stale task");
      },
    });

    expect(report.tasks[0]?.infrastructureFailure).toBe("stale task");
    expect(report.nonRunCount).toBe(1);
    expect(report.aggregate.total).toBe(0);
    expect(report.aggregate.stuckCount).toBe(0);
    expect(report.byCategory["dep-bump"]?.stuckCount).toBe(0);
  });
});

describe("assertTaskPrecondition", () => {
  let repo: string;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" });

  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "eval-precondition-"));
    git("init", "-b", "main");
    writeFileSync(join(repo, "a.test.ts"), 'expect(parse("5abc"));\n');
    git("add", "a.test.ts");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", "seed", "--no-verify");
  });

  afterAll(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  const withPrecondition = (file: string, absent: string) =>
    makeTask({ precondition: { file, absent } });

  it("rejects a task whose requested change is already on the base branch", async () => {
    await expect(
      assertTaskPrecondition(withPrecondition("a.test.ts", '"5abc"'), repo, "main")
    ).rejects.toThrow(EvalInfrastructureError);
  });

  it("rejects a task whose precondition file cannot be read", async () => {
    await expect(
      assertTaskPrecondition(withPrecondition("missing.ts", "x"), repo, "main")
    ).rejects.toThrow(EvalInfrastructureError);
  });

  it("accepts a task whose change is still missing, or that declares no precondition", async () => {
    await expect(
      assertTaskPrecondition(withPrecondition("a.test.ts", "5e2"), repo, "main")
    ).resolves.toBeUndefined();
    await expect(assertTaskPrecondition(makeTask(), repo, "main")).resolves.toBeUndefined();
  });
});

describe("eval-dep-bump-js-yaml", () => {
  it("declares the registry lookups it cannot do without", async () => {
    const suite = resolve(dirname(fileURLToPath(import.meta.url)), "../../../eval-suite");
    const task = (await loadSuite(suite)).find((t) => t.id === "eval-dep-bump-js-yaml");

    expect(task?.requiredCommands).toEqual(["pnpm view", "npm view"]);
  });
});

describe("eval-bugfix-party-size", () => {
  it("declares a precondition, so the suite notices its bug is already fixed", async () => {
    const suite = resolve(dirname(fileURLToPath(import.meta.url)), "../../../eval-suite");
    const task = (await loadSuite(suite)).find((t) => t.id === "eval-bugfix-party-size");

    expect(task?.precondition).toEqual({
      file: "packages/database/src/validators.test.ts",
      absent: 'validatePartySize("5abc")',
    });
  });
});

describe("eval-new-route-user-preferences", () => {
  it("names preValidation, the hook the users routes use for auth", async () => {
    const suite = resolve(dirname(fileURLToPath(import.meta.url)), "../../../eval-suite");
    const task = (await loadSuite(suite)).find((t) => t.id === "eval-new-route-user-preferences");
    const text = JSON.stringify(task);

    expect(text).toContain("preValidation: requireAuth");
    expect(text).not.toContain("preHandler: requireAuth");
  });
});
