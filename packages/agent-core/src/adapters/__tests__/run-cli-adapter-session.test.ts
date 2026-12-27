import { describe, it, expect, vi, beforeEach } from "vitest";
import type { AdapterConfig, AdapterResult } from "../../cli-adapter.js";
import type { SessionConfig } from "../../types.js";
import { DEFAULT_FEEDBACK_LOOP_CONFIG } from "../../types.js";
import type { PhaseDeps } from "../../phases/index.js";
import { makeFakePhaseDeps } from "../../__tests__/fake-phase-deps.js";
import { recordSpend } from "../../spend-recorder.js";
import { CliAdapterBase } from "../cli-adapter-base.js";
import { runCliAdapterSession } from "../run-cli-adapter-session.js";
import { getGitDiff } from "../../success-evaluator.js";
import { runPostCommitGateway } from "../../post-commit-gateway.js";

vi.mock("../../spend-recorder.js", () => ({
  recordSpend: vi.fn(),
}));

vi.mock("../../success-evaluator.js", async () => {
  const actual = (await vi.importActual("../../success-evaluator.js")) as Record<string, unknown>;
  return { ...actual, getGitDiff: vi.fn() };
});

vi.mock("../../post-commit-gateway.js", async () => {
  const actual = (await vi.importActual("../../post-commit-gateway.js")) as Record<string, unknown>;
  return { ...actual, runPostCommitGateway: vi.fn() };
});

// ── Helpers ─────────────────────────────────────────────────────────

function makeSessionConfig(overrides: Partial<SessionConfig> = {}): SessionConfig {
  return {
    taskDescription: "Fix the login bug",
    repoPath: "/repo",
    baseBranch: "main",
    model: "gemini-2.5-pro",
    maxTurns: 50,
    maxBudgetUsd: 1.0,
    allowedTools: ["Read", "Write", "Edit", "Bash"],
    createPr: true,
    ...overrides,
  };
}

/** Minimal concrete CliAdapterBase whose `dispatch()` is fully controlled by tests. */
class FakeCliAdapter extends CliAdapterBase {
  readonly cliBinary = "fake-cli";
  readonly name: string;
  private readonly dispatchResult: AdapterResult;

  constructor(name: string, dispatchResult: Partial<AdapterResult> = {}) {
    super();
    this.name = name;
    this.dispatchResult = {
      success: true,
      hasChanges: true,
      rateLimited: false,
      durationMs: 4000,
      ...dispatchResult,
    };
  }

  protected buildArgs(): string[] {
    return [];
  }

  override async dispatch(_config: AdapterConfig): Promise<AdapterResult> {
    return this.dispatchResult;
  }
}

function makeCliAdapter(name: string, result: Partial<AdapterResult> = {}): FakeCliAdapter {
  return new FakeCliAdapter(name, result);
}

describe("runCliAdapterSession", () => {
  let deps: PhaseDeps;

  beforeEach(() => {
    vi.mocked(recordSpend).mockClear();
    deps = makeFakePhaseDeps();
    vi.mocked(deps.worktreeManager.createWorktree).mockResolvedValue({
      path: "/repo/.agent-worktrees/agent-fix-bug-abc123",
      branchName: "agent/fix-bug-abc123",
      mode: "full",
      baseSha: "base-sha",
    });
    vi.mocked(getGitDiff).mockReset().mockResolvedValue("diff --git a/file.ts\n+change");
    vi.mocked(runPostCommitGateway).mockReset().mockResolvedValue({
      outcome: "create-pr",
      passed: true,
      gateFailures: [],
      errors: [],
    });
  });

  it("creates a worktree and dispatches the CLI subprocess inside it", async () => {
    const adapter = makeCliAdapter("gemini", { hasChanges: false });
    const dispatchSpy = vi.spyOn(adapter, "dispatch");
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);
    const config = makeSessionConfig();

    await runCliAdapterSession(adapter, config, undefined, deps);

    expect(deps.worktreeManager.createWorktree).toHaveBeenCalledWith(
      config.repoPath,
      config.baseBranch,
      config.taskDescription
    );
    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        taskDescription: config.taskDescription,
        worktreePath: "/repo/.agent-worktrees/agent-fix-bug-abc123",
        repoPath: config.repoPath,
        baseBranch: config.baseBranch,
      })
    );
  });

  it("skips gates and PR creation when no changes are detected", async () => {
    const adapter = makeCliAdapter("gemini", { success: true });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(runPostCommitGateway).not.toHaveBeenCalled();
    expect(deps.prCreator.createPullRequest).not.toHaveBeenCalled();
    expect(result.status).toBe("succeeded");
    expect(result.prUrl).toBeNull();
    expect(result.branchName).toBe("agent/fix-bug-abc123");
  });

  it("runs the full gate suite and creates a non-draft PR when the adapter succeeds and gates pass", async () => {
    const adapter = makeCliAdapter("gemini", { success: true });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);
    vi.mocked(runPostCommitGateway).mockResolvedValue({
      outcome: "create-pr",
      passed: true,
      gateFailures: [],
      errors: [],
    });
    vi.mocked(deps.prCreator.createPullRequest).mockResolvedValue({
      url: "https://github.com/repo/pull/1",
      number: 1,
    });

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(deps.worktreeManager.pushBranch).toHaveBeenCalledOnce();
    expect(runPostCommitGateway).toHaveBeenCalledOnce();
    expect(deps.prCreator.createPullRequest).toHaveBeenCalledWith(
      expect.objectContaining({ draft: false })
    );
    expect(result.status).toBe("succeeded");
    expect(result.prUrl).toBe("https://github.com/repo/pull/1");
  });

  it("surfaces the gateway's LLM evaluation as SessionResult.evaluation, matching the SDK path", async () => {
    const adapter = makeCliAdapter("gemini", { success: true });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);
    vi.mocked(runPostCommitGateway).mockResolvedValue({
      outcome: "create-pr",
      passed: true,
      gateFailures: [],
      errors: [],
      evaluation: { passed: true, confidence: 0.8, reasoning: "addresses the task", issues: [] },
    });

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(result.evaluation).toEqual({
      passed: true,
      confidence: 0.8,
      reasoning: "addresses the task",
    });
  });

  it("carries the adapter's denied tool calls onto the SessionResult", async () => {
    const adapter = makeCliAdapter("claude-cli", { permissionDenials: ["Bash: pnpm view"] });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(result.permissionDenials).toEqual(["Bash: pnpm view"]);
  });

  it("omits SessionResult.evaluation when the gateway produced none", async () => {
    const adapter = makeCliAdapter("gemini", { success: true });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(result).not.toHaveProperty("evaluation");
  });

  it("passes the adapter's real costUsd (not a literal 0) to buildPrBody when gates pass", async () => {
    const adapter = makeCliAdapter("opencode", {
      success: true,
      costUsd: 0.0234,
      tokenUsage: { inputTokens: 900, outputTokens: 210 },
    });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);

    await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(deps.prCreator.buildPrBody).toHaveBeenCalledWith(
      expect.any(String),
      "opencode",
      0.0234,
      0
    );
  });

  it("reflects the adapter's real cost/tokenUsage in the returned SessionResult", async () => {
    const adapter = makeCliAdapter("opencode", {
      success: true,
      costUsd: 0.0234,
      tokenUsage: { inputTokens: 900, outputTokens: 210 },
    });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(result.costUsd).toBe(0.0234);
    expect(result.tokenUsage).toEqual({ inputTokens: 900, outputTokens: 210 });
  });

  it("defaults SessionResult cost/tokenUsage to 0 when the adapter reports no usage data", async () => {
    const adapter = makeCliAdapter("gemini", {});
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(result.costUsd).toBe(0);
    expect(result.tokenUsage).toEqual({ inputTokens: 0, outputTokens: 0 });
  });

  it("passes the adapter's real numTurns (not a hardcoded 0) to buildPrBody when gates pass", async () => {
    const adapter = makeCliAdapter("gemini", {
      success: true,
      numTurns: 4,
    });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);

    await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(deps.prCreator.buildPrBody).toHaveBeenCalledWith(
      expect.any(String),
      "gemini",
      expect.any(Number),
      4
    );
  });

  it("reflects the adapter's real numTurns in the returned SessionResult", async () => {
    const adapter = makeCliAdapter("opencode", {
      success: true,
      numTurns: 2,
    });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(result.numTurns).toBe(2);
  });

  it("defaults SessionResult numTurns to 0 (never a fabricated non-zero) when the adapter reports no turn signal", async () => {
    const adapter = makeCliAdapter("gemini", {});
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(result.numTurns).toBe(0);
  });

  it("surfaces the adapter's final summary as SessionResult.resultText so the eval judge can see a no-op's evidence (#10137)", async () => {
    const adapter = makeCliAdapter("claude-cli", {
      success: true,
      resultText: "js-yaml is already the latest 5.x patch; no change needed.",
    });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(result.resultText).toBe("js-yaml is already the latest 5.x patch; no change needed.");
  });

  it("defaults SessionResult.resultText to empty when the adapter reports no summary", async () => {
    const adapter = makeCliAdapter("gemini", {});
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(result.resultText).toBe("");
  });

  it("still creates a draft PR when a gate fails, matching the claude path's draft-PR outcome", async () => {
    const adapter = makeCliAdapter("gemini", { success: true });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);
    vi.mocked(runPostCommitGateway).mockResolvedValue({
      outcome: "create-draft-pr",
      passed: false,
      gateFailures: ["verification"],
      errors: ["Verification failed: typecheck errors"],
    });
    vi.mocked(deps.prCreator.createPullRequest).mockResolvedValue({
      url: "https://github.com/repo/pull/2",
      number: 2,
    });

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(deps.prCreator.createPullRequest).toHaveBeenCalledWith(
      expect.objectContaining({ draft: true })
    );
    expect(result.prUrl).toBe("https://github.com/repo/pull/2");
    expect(result.errors).toContain("Verification failed: typecheck errors");
  });

  it("merges directly (no PR) when the gateway verdict is a trivial dep bump", async () => {
    const adapter = makeCliAdapter("gemini", { success: true });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);
    vi.mocked(runPostCommitGateway).mockResolvedValue({
      outcome: "merge-direct",
      passed: true,
      gateFailures: [],
      errors: [],
    });
    vi.mocked(deps.prCreator.mergeDirectly).mockResolvedValue(
      "https://github.com/repo/pull/merged"
    );

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(deps.prCreator.mergeDirectly).toHaveBeenCalledOnce();
    expect(deps.prCreator.createPullRequest).not.toHaveBeenCalled();
    expect(result.prUrl).toBe("https://github.com/repo/pull/merged");
  });

  it("marks the session failed and skips gates when the CLI adapter itself fails with no changes", async () => {
    const adapter = makeCliAdapter("gemini", {
      success: false,
      hasChanges: false,
      error: "gemini CLI exited with non-zero status",
    });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(runPostCommitGateway).not.toHaveBeenCalled();
    expect(deps.prCreator.createPullRequest).not.toHaveBeenCalled();
    expect(result.status).toBe("failed");
    expect(result.errors).toContain("gemini CLI exited with non-zero status");
  });

  it("publishes a draft failure PR (not a normal PR) when the adapter fails but wrote changes", async () => {
    // Regression: a failed CLI dispatch (adapterResult.success === false) that
    // still wrote files must always publish via the draft/failure path,
    // independent of gatewayVerdict — VerificationPhase skips the gateway
    // entirely on failure (gatewayVerdict stays undefined), which
    // PublishPhase would otherwise treat identically to "gates passed, ship
    // a normal PR" (resultMessage is always a truthy object, even on
    // failure).
    const adapter = makeCliAdapter("gemini", {
      success: false,
      hasChanges: true,
      error: "gemini CLI exited with non-zero status",
    });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);
    vi.mocked(deps.prCreator.createPullRequest).mockResolvedValue({
      url: "https://github.com/repo/pull/3",
      number: 3,
    });

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(deps.prCreator.createPullRequest).toHaveBeenCalledWith(
      expect.objectContaining({ draft: true, title: expect.stringMatching(/^wip:/) })
    );
    expect(deps.prCreator.buildFailurePrBody).toHaveBeenCalledWith(
      expect.any(String),
      expect.arrayContaining(["gemini CLI exited with non-zero status"]),
      undefined
    );
    expect(deps.prCreator.buildPrBody).not.toHaveBeenCalled();
    expect(result.status).toBe("failed");
    expect(result.prUrl).toBe("https://github.com/repo/pull/3");
  });

  it("sets failureCategory to rate_limited when the adapter reports rate limiting", async () => {
    const adapter = makeCliAdapter("gemini", {
      success: false,
      hasChanges: false,
      rateLimited: true,
      error: "429 Too Many Requests",
    });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(result.failureCategory).toBe("rate_limited");
  });

  it("neither pushes nor creates a PR when createPr is false", async () => {
    const adapter = makeCliAdapter("gemini", { success: true });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);

    const result = await runCliAdapterSession(
      adapter,
      makeSessionConfig({ createPr: false }),
      undefined,
      deps
    );

    expect(deps.worktreeManager.pushBranch).not.toHaveBeenCalled();
    expect(deps.prCreator.createPullRequest).not.toHaveBeenCalled();
    expect(result.prUrl).toBeNull();
  });

  it("removes the worktree when createPr is true but preserves it when false", async () => {
    const adapter = makeCliAdapter("gemini", { success: true });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    await runCliAdapterSession(adapter, makeSessionConfig({ createPr: true }), undefined, deps);
    expect(deps.worktreeManager.removeWorktree).toHaveBeenCalledOnce();

    vi.mocked(deps.worktreeManager.removeWorktree).mockClear();

    await runCliAdapterSession(adapter, makeSessionConfig({ createPr: false }), undefined, deps);
    expect(deps.worktreeManager.removeWorktree).not.toHaveBeenCalled();
  });

  // SessionResult.worktreePath (amendment 2026-09-29): present iff kept.
  it("reports worktreePath on a successful session only when createPr is false", async () => {
    const adapter = makeCliAdapter("gemini", { success: true });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    const kept = await runCliAdapterSession(
      adapter,
      makeSessionConfig({ createPr: false }),
      undefined,
      deps
    );
    expect(kept.status).toBe("succeeded");
    expect(kept.worktreePath).toBe("/repo/.agent-worktrees/agent-fix-bug-abc123");

    const removed = await runCliAdapterSession(
      adapter,
      makeSessionConfig({ createPr: true }),
      undefined,
      deps
    );
    expect(removed.status).toBe("succeeded");
    expect("worktreePath" in removed).toBe(false);
  });

  // runCliAdapterSession(...) result contract (amendment 2026-09-29): a throw
  // after WorktreePhase becomes a failed result that keeps the adapter's usage.
  describe("outer catch", () => {
    it.each([
      // Review M1: a throw keeps the worktree on the createPr: true path too —
      // no commit exists yet, so removal would destroy the agent's only copy.
      { createPr: false },
      { createPr: true },
    ])(
      "a post-dispatch commit rejection resolves as failed with the adapter's usage and keeps the worktree (createPr: $createPr)",
      async ({ createPr }) => {
        const adapter = makeCliAdapter("claude-cli", {
          success: true,
          costUsd: 0.6,
          numTurns: 15,
        });
        vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);
        vi.mocked(deps.worktreeManager.commitChanges).mockRejectedValue(
          new Error("git commit -m feat: Fix the login bug failed: hook exited 1")
        );

        const result = await runCliAdapterSession(
          adapter,
          makeSessionConfig({ createPr }),
          undefined,
          deps
        );

        expect(result.status).toBe("failed");
        expect(result.numTurns).toBe(15);
        expect(result.costUsd).toBe(0.6);
        expect(result.errors).toContain(
          "git commit -m feat: Fix the login bug failed: hook exited 1"
        );
        expect(result.failureCategory).toBeDefined();
        expect(recordSpend).toHaveBeenCalledTimes(1);
        expect(recordSpend).toHaveBeenCalledWith(
          "/repo",
          expect.objectContaining({ costUsd: 0.6, numTurns: 15, status: "failed" })
        );
        expect(deps.worktreeManager.removeWorktree).not.toHaveBeenCalled();
        expect(result.worktreePath).toBe("/repo/.agent-worktrees/agent-fix-bug-abc123");
      }
    );

    it("still removes the worktree after a successful createPr: true session", async () => {
      const adapter = makeCliAdapter("claude-cli", { success: true, costUsd: 0.6, numTurns: 15 });
      vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);

      const result = await runCliAdapterSession(
        adapter,
        makeSessionConfig({ createPr: true }),
        undefined,
        deps
      );

      expect(result.status).toBe("succeeded");
      expect(deps.worktreeManager.removeWorktree).toHaveBeenCalledOnce();
      expect("worktreePath" in result).toBe(false);
      expect(recordSpend).toHaveBeenCalledTimes(1);
    });
  });

  it("reports durationMs from the adapter's own reported duration", async () => {
    const adapter = makeCliAdapter("gemini", { durationMs: 12_345 });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);
    expect(result.durationMs).toBe(12_345);
  });

  it("records exactly one spend entry through the single seam, attributed to the adapter", async () => {
    const adapter = makeCliAdapter("gemini", {
      success: true,
      costUsd: 0.0234,
      tokenUsage: { inputTokens: 900, outputTokens: 210 },
    });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(recordSpend).toHaveBeenCalledTimes(1);
    expect(recordSpend).toHaveBeenCalledWith(
      "/repo",
      expect.objectContaining({
        costUsd: 0.0234,
        adapter: "gemini",
        model: "gemini-2.5-pro",
        status: "succeeded",
        inputTokens: 900,
        outputTokens: 210,
      })
    );
  });

  it("records the adapter's real numTurns in the spend entry, matching the SDK path (#5627)", async () => {
    const adapter = makeCliAdapter("claude-cli", { success: true, costUsd: 0.17, numTurns: 3 });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    expect(recordSpend).toHaveBeenCalledWith(
      "/repo",
      expect.objectContaining({ adapter: "claude-cli", numTurns: 3 })
    );
  });

  it("omits numTurns from the spend entry (never a fabricated 0) when the adapter reports none", async () => {
    const adapter = makeCliAdapter("gemini", { success: true });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

    const [, entry] = vi.mocked(recordSpend).mock.calls[0]!;
    expect(entry.numTurns).toBeUndefined();
  });

  it("records a visible spend entry even for a cost-less adapter run", async () => {
    const adapter = makeCliAdapter("opencode", { success: true });
    vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

    await runCliAdapterSession(
      adapter,
      makeSessionConfig({ model: "opencode-model" }),
      undefined,
      deps
    );

    expect(recordSpend).toHaveBeenCalledTimes(1);
    expect(recordSpend).toHaveBeenCalledWith(
      "/repo",
      expect.objectContaining({ costUsd: 0, adapter: "opencode", status: "succeeded" })
    );
  });

  // ── AbortSignal cancellation (#3234) ────────────────────────────────

  describe("AbortSignal cancellation", () => {
    it("short-circuits before dispatch when the signal is already aborted", async () => {
      const adapter = makeCliAdapter("gemini", { success: true });
      const dispatchSpy = vi.spyOn(adapter, "dispatch");
      const controller = new AbortController();
      controller.abort();

      const result = await runCliAdapterSession(
        adapter,
        makeSessionConfig(),
        undefined,
        deps,
        controller.signal
      );

      expect(dispatchSpy).not.toHaveBeenCalled();
      expect(result.status).toBe("failed");
      expect(result.errors).toContain("Session aborted");
    });

    it("short-circuits before PublishPhase when the signal is aborted mid-pipeline", async () => {
      const adapter = makeCliAdapter("gemini", { success: true });
      const controller = new AbortController();
      vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);
      vi.mocked(runPostCommitGateway).mockImplementation(async () => {
        controller.abort();
        return { outcome: "create-pr", passed: true, gateFailures: [], errors: [] };
      });

      const result = await runCliAdapterSession(
        adapter,
        makeSessionConfig(),
        undefined,
        deps,
        controller.signal
      );

      // VerificationPhase's own gateway call still completed naturally.
      expect(runPostCommitGateway).toHaveBeenCalled();
      // But PublishPhase (a later phase) never ran.
      expect(deps.prCreator.createPullRequest).not.toHaveBeenCalled();
      expect(result.status).toBe("failed");
      expect(result.errors).toContain("Session aborted");
    });

    it("still creates the worktree and cleans it up even when pre-aborted", async () => {
      const adapter = makeCliAdapter("gemini", { success: true });
      const controller = new AbortController();
      controller.abort();

      await runCliAdapterSession(
        adapter,
        makeSessionConfig({ createPr: true }),
        undefined,
        deps,
        controller.signal
      );

      expect(deps.worktreeManager.createWorktree).toHaveBeenCalledOnce();
      expect(deps.worktreeManager.removeWorktree).toHaveBeenCalledOnce();
    });
  });

  // ── Budget gate (#3234) ──────────────────────────────────────────────

  describe("budget gate", () => {
    it("emits session:budget_breach when the adapter's cost exceeds maxBudgetUsd", async () => {
      const adapter = makeCliAdapter("gemini", { success: true, costUsd: 1.5 });
      vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);
      const events: { type: string; data: unknown }[] = [];

      await runCliAdapterSession(
        adapter,
        makeSessionConfig({ maxBudgetUsd: 1.0 }),
        (event) => events.push(event),
        deps
      );

      const breachEvents = events.filter((e) => e.type === "session:budget_breach");
      expect(breachEvents).toHaveLength(1);
    });

    it("does NOT halt the session by default when budget is breached (observe only)", async () => {
      const adapter = makeCliAdapter("gemini", { success: true, costUsd: 1.5 });
      vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

      const result = await runCliAdapterSession(
        adapter,
        makeSessionConfig({ maxBudgetUsd: 1.0 }),
        undefined,
        deps
      );

      expect(result.status).toBe("succeeded");
    });

    it("halts the session when enforceBudget=true and budget is breached", async () => {
      const adapter = makeCliAdapter("gemini", { success: true, hasChanges: true, costUsd: 5.0 });
      vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);

      const result = await runCliAdapterSession(
        adapter,
        makeSessionConfig({ maxBudgetUsd: 1.0, enforceBudget: true }),
        undefined,
        deps
      );

      expect(result.status).toBe("failed");
      expect(result.errors.some((e) => e.toLowerCase().includes("budget"))).toBe(true);
      expect(result.failureCategory).toBe("budget_exceeded");
      // Gates/publish never ran — the breach short-circuits the pipeline.
      expect(runPostCommitGateway).not.toHaveBeenCalled();
      expect(deps.prCreator.createPullRequest).not.toHaveBeenCalled();
    });

    it("does not emit budget_breach when costs are within budget", async () => {
      const adapter = makeCliAdapter("gemini", { success: true, costUsd: 0.5 });
      vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);
      const events: { type: string; data: unknown }[] = [];

      await runCliAdapterSession(
        adapter,
        makeSessionConfig({ maxBudgetUsd: 1.0 }),
        (event) => events.push(event),
        deps
      );

      const breachEvents = events.filter((e) => e.type === "session:budget_breach");
      expect(breachEvents).toHaveLength(0);
    });
  });

  // ── Gate-then-push parity (#3347) ─────────────────────────────────
  //
  // The pre-#3268 cli-adapter-session-runner.ts pushed the branch in its
  // OWN code before calling runPostCommitGateway, so un-gated branches
  // reached the remote. The composition runner owns no push of its own: it
  // delegates every push to the shared VerificationPhase and only publishes
  // via PublishPhase AFTER the gateway has run — identical to the claude
  // path (ADR-017). These tests lock that in.

  describe("gate-then-push parity", () => {
    it("runs the post-commit gateway before creating the PR", async () => {
      const adapter = makeCliAdapter("gemini", { success: true });
      vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);
      vi.mocked(deps.prCreator.createPullRequest).mockResolvedValue({
        url: "https://github.com/repo/pull/1",
        number: 1,
      });

      await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

      const gatewayOrder = vi.mocked(runPostCommitGateway).mock.invocationCallOrder[0];
      const publishOrder = vi.mocked(deps.prCreator.createPullRequest).mock.invocationCallOrder[0];
      expect(gatewayOrder).toBeDefined();
      expect(publishOrder).toBeDefined();
      expect(gatewayOrder as number).toBeLessThan(publishOrder as number);
    });

    it("never pushes or invokes the gateway when a failed session wrote no changes", async () => {
      const adapter = makeCliAdapter("gemini", {
        success: false,
        hasChanges: false,
        error: "gemini CLI exited with non-zero status",
      });
      vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(false);

      const result = await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

      expect(deps.worktreeManager.pushBranch).not.toHaveBeenCalled();
      expect(runPostCommitGateway).not.toHaveBeenCalled();
      expect(deps.prCreator.createPullRequest).not.toHaveBeenCalled();
      expect(result.status).toBe("failed");
    });

    it("does not push when the pipeline halts before verification on an enforced budget breach", async () => {
      const adapter = makeCliAdapter("gemini", { success: true, hasChanges: true, costUsd: 5.0 });
      vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);

      await runCliAdapterSession(
        adapter,
        makeSessionConfig({ maxBudgetUsd: 1.0, enforceBudget: true }),
        undefined,
        deps
      );

      expect(deps.worktreeManager.pushBranch).not.toHaveBeenCalled();
      expect(runPostCommitGateway).not.toHaveBeenCalled();
    });

    it("quarantines un-gated work as a draft PR — never a normal or direct-merged PR", async () => {
      const adapter = makeCliAdapter("gemini", { success: true });
      vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);
      vi.mocked(runPostCommitGateway).mockResolvedValue({
        outcome: "create-draft-pr",
        passed: false,
        gateFailures: ["security-review"],
        errors: ["Security review flagged a hardcoded secret"],
      });
      vi.mocked(deps.prCreator.createPullRequest).mockResolvedValue({
        url: "https://github.com/repo/pull/9",
        number: 9,
      });

      await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

      expect(deps.prCreator.createPullRequest).toHaveBeenCalledWith(
        expect.objectContaining({ draft: true })
      );
      expect(deps.prCreator.createPullRequest).not.toHaveBeenCalledWith(
        expect.objectContaining({ draft: false })
      );
      expect(deps.prCreator.mergeDirectly).not.toHaveBeenCalled();
    });
  });

  // ── Feedback loop (#3347) ─────────────────────────────────────────
  //
  // The pre-#3268 runner accepted SessionConfig.feedbackLoop but had no
  // FeedbackPhase equivalent, so gemini/opencode PRs never ran the review
  // feedback loop the claude path runs. The composition runner drives the
  // shared FeedbackPhase after PublishPhase.

  describe("feedback loop", () => {
    it("runs the feedback loop for a gemini session with feedbackLoop enabled, after the PR is created", async () => {
      const adapter = makeCliAdapter("gemini", { success: true });
      vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);
      vi.mocked(deps.prCreator.createPullRequest).mockResolvedValue({
        url: "https://github.com/repo/pull/7",
        number: 7,
      });

      await runCliAdapterSession(
        adapter,
        makeSessionConfig({ feedbackLoop: DEFAULT_FEEDBACK_LOOP_CONFIG }),
        undefined,
        deps
      );

      expect(deps.feedbackLoop.runFeedbackLoop).toHaveBeenCalledOnce();
      expect(deps.feedbackLoop.runFeedbackLoop).toHaveBeenCalledWith(
        expect.objectContaining({
          prNumber: 7,
          branchName: "agent/fix-bug-abc123",
          repoPath: "/repo/.agent-worktrees/agent-fix-bug-abc123",
        }),
        expect.anything(),
        undefined
      );
    });

    it("skips the feedback loop when no feedbackLoop config is provided", async () => {
      const adapter = makeCliAdapter("gemini", { success: true });
      vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);
      vi.mocked(deps.prCreator.createPullRequest).mockResolvedValue({
        url: "https://github.com/repo/pull/8",
        number: 8,
      });

      await runCliAdapterSession(adapter, makeSessionConfig(), undefined, deps);

      expect(deps.feedbackLoop.runFeedbackLoop).not.toHaveBeenCalled();
    });

    it("forwards the AbortSignal into the feedback loop", async () => {
      const adapter = makeCliAdapter("gemini", { success: true });
      const controller = new AbortController();
      vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);
      vi.mocked(deps.prCreator.createPullRequest).mockResolvedValue({
        url: "https://github.com/repo/pull/10",
        number: 10,
      });

      await runCliAdapterSession(
        adapter,
        makeSessionConfig({ feedbackLoop: DEFAULT_FEEDBACK_LOOP_CONFIG }),
        undefined,
        deps,
        controller.signal
      );

      expect(deps.feedbackLoop.runFeedbackLoop).toHaveBeenCalledWith(
        expect.objectContaining({ signal: controller.signal }),
        expect.anything(),
        undefined
      );
    });
  });

  // ── Abort mid-CLI-session (#3347) ─────────────────────────────────

  describe("abort mid-CLI-session", () => {
    it("terminates the run and reports an aborted result when the signal fires during dispatch", async () => {
      const adapter = makeCliAdapter("gemini", { success: true, hasChanges: true });
      const controller = new AbortController();
      // Signal fires WHILE the CLI subprocess is in flight; the in-flight
      // dispatch runs to its natural end, then the post-dispatch boundary
      // check catches the abort — mirroring session-runner.ts's phase-
      // boundary cancellation.
      vi.spyOn(adapter, "dispatch").mockImplementation(async () => {
        controller.abort();
        return { success: true, hasChanges: true, rateLimited: false, durationMs: 100 };
      });
      vi.mocked(deps.worktreeManager.hasChanges).mockResolvedValue(true);

      const result = await runCliAdapterSession(
        adapter,
        makeSessionConfig({ feedbackLoop: DEFAULT_FEEDBACK_LOOP_CONFIG }),
        undefined,
        deps,
        controller.signal
      );

      expect(runPostCommitGateway).not.toHaveBeenCalled();
      expect(deps.prCreator.createPullRequest).not.toHaveBeenCalled();
      expect(deps.feedbackLoop.runFeedbackLoop).not.toHaveBeenCalled();
      expect(result.status).toBe("failed");
      expect(result.errors).toContain("Session aborted");
    });
  });
});
