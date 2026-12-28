// A session whose diff changes a protected file fails and publishes nothing, on
// the Claude SDK path and on the CLI-subprocess path alike.

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { AdapterConfig, AdapterResult } from "../cli-adapter.js";
import type { PhaseDeps } from "../phases/index.js";
import type { SessionConfig, SessionResult } from "../types.js";
import { CliAdapterBase } from "../adapters/cli-adapter-base.js";
import { runCliAdapterSession } from "../adapters/run-cli-adapter-session.js";
import { runSession } from "../session-runner.js";
import { ProtectedFilesError } from "../protected-files.js";
import { makeFakePhaseDeps } from "./fake-phase-deps.js";
import type * as SuccessEvaluator from "../success-evaluator.js";
import type * as PostCommitGateway from "../post-commit-gateway.js";

vi.mock("../spend-recorder.js", () => ({ recordSpend: vi.fn() }));

vi.mock("../success-evaluator.js", async (importActual) => ({
  ...(await importActual<typeof SuccessEvaluator>()),
  getGitDiff: vi.fn().mockResolvedValue("diff --git a/.env b/.env\n+X"),
}));

vi.mock("../post-commit-gateway.js", async (importActual) => ({
  ...(await importActual<typeof PostCommitGateway>()),
  runPostCommitGateway: vi
    .fn()
    .mockResolvedValue({ outcome: "create-pr", passed: true, gateFailures: [], errors: [] }),
}));

const CONFIG: SessionConfig = {
  taskDescription: "Fix the login bug",
  repoPath: "/repo",
  baseBranch: "main",
  model: "claude-sonnet-5-5",
  maxTurns: 10,
  maxBudgetUsd: 1,
  allowedTools: ["Read"],
  createPr: true,
};

class FakeCliAdapter extends CliAdapterBase {
  readonly cliBinary = "fake-cli";
  readonly name = "codex";

  protected buildArgs(): string[] {
    return [];
  }

  override async dispatch(_config: AdapterConfig): Promise<AdapterResult> {
    return { success: true, hasChanges: true, rateLimited: false, durationMs: 1 };
  }
}

type Run = (config: SessionConfig, deps: PhaseDeps) => Promise<SessionResult>;

const ADAPTERS: ReadonlyArray<readonly [string, Run]> = [
  ["claude", (config, deps) => runSession(config, undefined, deps)],
  ["cli", (config, deps) => runCliAdapterSession(new FakeCliAdapter(), config, undefined, deps)],
];

const BLOCK = new ProtectedFilesError([{ file: ".env", rule: "env-file" }]);

function makeDeps(dirty: boolean): PhaseDeps {
  const deps = makeFakePhaseDeps();
  vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(dirty);
  vi.mocked(deps.queryRunner.runHardenedQuery).mockResolvedValue({
    resultMessage: {
      type: "result",
      subtype: "success",
      session_id: "s1",
      total_cost_usd: 0,
      num_turns: 1,
      duration_ms: 1,
      result: "done",
      usage: { input_tokens: 0, output_tokens: 0 },
    },
    stuckReason: null,
    rawTurnMetrics: [],
    rawToolCallMetrics: [],
    errorMessage: null,
    contextMetrics: null,
  } as unknown as Awaited<ReturnType<PhaseDeps["queryRunner"]["runHardenedQuery"]>>);
  return deps;
}

function expectNothingPublished(deps: PhaseDeps): void {
  expect(deps.worktreeManager.pushBranch).not.toHaveBeenCalled();
  expect(deps.prCreator.createPullRequest).not.toHaveBeenCalled();
  expect(deps.prCreator.mergeDirectly).not.toHaveBeenCalled();
}

describe.each(ADAPTERS)("protected files, %s adapter", (_name, run) => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it.each([
    ["uncommitted changes", true, true],
    ["changes the agent committed itself", false, true],
    ["a non-publishing session", true, false],
  ])("fails and publishes nothing for %s", async (_case, dirty, createPr) => {
    const deps = makeDeps(dirty);
    vi.mocked(deps.worktreeManager.assertNoProtectedChanges).mockRejectedValue(BLOCK);

    const result = await run({ ...CONFIG, createPr }, deps);

    expect(result.status).toBe("failed");
    expect(result.errors).toContain(BLOCK.message);
    expectNothingPublished(deps);
  });

  it("publishes when the check passes", async () => {
    const deps = makeDeps(true);

    const result = await run(CONFIG, deps);

    expect(result.status).toBe("succeeded");
    expect(deps.worktreeManager.assertNoProtectedChanges).toHaveBeenCalledWith(
      "/repo/.agent-worktrees/agent-fix-bug-abc123",
      "agent/fix-bug-abc123",
      "a".repeat(40),
      { url: "https://example.test/repo.git", branch: "main" }
    );
    expect(deps.prCreator.createPullRequest).toHaveBeenCalledOnce();
  });
});

describe("protected files in the partial work of a failed session", () => {
  it("reports the file and rule when the partial-work push is blocked", async () => {
    const deps = makeDeps(true);
    vi.mocked(deps.queryRunner.runHardenedQuery).mockRejectedValue(new Error("boom"));
    vi.mocked(deps.worktreeManager.pushBranch).mockRejectedValue(BLOCK);

    const result = await runSession(CONFIG, undefined, deps);

    expect(result.status).toBe("failed");
    expect(result.errors).toContain(BLOCK.message);
    expect(deps.prCreator.createPullRequest).not.toHaveBeenCalled();
  });
});
