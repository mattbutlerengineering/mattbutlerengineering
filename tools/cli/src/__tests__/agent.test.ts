import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Mock } from "vitest";

// Mock @mbe/agent-core at the top level (hoisted by vitest).
// The package's dist/ is not compiled in this worktree, so a static import
// would fail.  vi.mock intercepts the require before the module is resolved.
vi.mock("@mbe/agent-core", () => ({
  runAgentSession: vi.fn(),
  resolveSessionAdapter: vi.fn(() => ({ name: "claude" })),
  DEFAULT_SESSION_CONFIG: {
    model: "claude-sonnet-4-6",
    maxBudgetUsd: 1.0,
    maxTurns: 50,
    baseBranch: "main",
    allowedTools: [],
  },
  DEFAULT_FEEDBACK_LOOP_CONFIG: {},
  loadSuite: vi.fn(),
  runEvalSuite: vi.fn(),
  resolveBudget: vi.fn(() => ({ budgetUsd: 1.0, maxTurns: 50 })),
  resolveModel: vi.fn(() => "claude-sonnet-4-6"),
  resolveModelId: vi.fn(
    (tier: string) =>
      ({
        haiku: "claude-haiku-4-5-20251001",
        sonnet: "claude-sonnet-4-6",
        opus: "claude-opus-4-8",
      })[tier]
  ),
  routeModelWithReason: vi.fn(() => ({
    tier: "standard",
    modelId: "claude-sonnet-4-6",
    reason: "Default model selection",
  })),
  estimateIssueTokens: vi.fn(() => ({
    estimatedTokens: 180000,
    estimatedCostUsd: 1.08,
    confidence: "low",
    basis: "per-tier default (no opus history)",
  })),
  AllAdaptersUnavailableError: class AllAdaptersUnavailableError extends Error {
    cooldowns = new Map();
    constructor(msg?: string) {
      super(msg || "All adapters unavailable");
      this.name = "AllAdaptersUnavailableError";
    }
  },
}));

// Controllable stdout for the `gh issue view` call inside fetchIssueForRouting.
const ghState = vi.hoisted(() => ({ stdout: "" }));

// Mock @mbe/gh-client so check-model --issue does not actually shell out to
// (or REST-fetch from) GitHub — fetchIssueForRouting reads issue.view()'s
// return value, same shape `gh issue view --json title,body,labels` prints.
vi.mock("@mbe/gh-client", () => ({
  createGhClient: vi.fn(() => ({
    issue: { view: () => JSON.parse(ghState.stdout) },
  })),
}));

describe("agent command", () => {
  const originalFetch = globalThis.fetch;

  let logSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let exitSpy: ReturnType<typeof vi.spyOn>;

  // References to the mock fns — populated in beforeEach via vi.importMock
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let core: Record<string, any>;

  beforeEach(async () => {
    vi.resetModules();
    vi.resetAllMocks();

    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {}) as never);

    // After resetModules the mock factory will re-run on next import, so
    // grabbing the module here gives fresh vi.fn() instances for each test.
    core = (await import("@mbe/agent-core")) as Record<string, unknown>;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  // ── Helper: check-model subcommand ──────────────────────────────────────

  describe("check-model subcommand", () => {
    it("prints model routing information for a directive", async () => {
      // Override the default mock return value
      vi.mocked(core.routeModelWithReason as ReturnType<typeof vi.fn>).mockReturnValue({
        tier: "premium",
        modelId: "claude-opus-4",
        reason: "Complex task detected",
      });

      const { checkModelCommand } = await import("../commands/agent.js");
      await checkModelCommand.parseAsync(["Fix the auth bug"], { from: "user" });

      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("Model Selection Dry-Run");
      expect(allOutput).toContain("PREMIUM");
      expect(allOutput).toContain("claude-opus-4");
      expect(allOutput).toContain("Complex task detected");
    });

    it("issue mode prints the resolved tier (not the full model ID) to stdout for Agent(model:)", async () => {
      // The Agent/Task tool's `model` parameter is a tier-only enum
      // (sonnet|opus|haiku|fable). check-model --issue must emit the tier so
      // /implement-queue can pass it straight into Agent(model:); a full ID
      // like "claude-opus-4-8" is out-of-enum and would be rejected.
      ghState.stdout = JSON.stringify({
        title: "refactor: extract the listbox state machine",
        body: "",
        labels: [{ name: "feature" }],
      });
      vi.mocked(core.routeModelWithReason as ReturnType<typeof vi.fn>).mockReturnValue({
        tier: "opus",
        modelId: "claude-opus-4-8",
        reason: "Feature with complexity keyword",
      });

      const { checkModelCommand } = await import("../commands/agent.js");
      await checkModelCommand.parseAsync(["--issue", "123"], { from: "user" });

      // stdout is the machine-readable channel consumed by the skill.
      const stdout = logSpy.mock.calls.flat().join("\n").trim();
      expect(stdout).toBe("opus");
      expect(stdout).not.toContain("claude-opus");
    });

    it("issue mode prints a token estimate on stderr without polluting the stdout tier contract", async () => {
      ghState.stdout = JSON.stringify({
        title: "refactor: extract the listbox state machine",
        body: "",
        labels: [{ name: "feature" }],
      });
      vi.mocked(core.routeModelWithReason as ReturnType<typeof vi.fn>).mockReturnValue({
        tier: "opus",
        modelId: "claude-opus-4-8",
        reason: "Feature with complexity keyword",
      });

      const { checkModelCommand } = await import("../commands/agent.js");
      await checkModelCommand.parseAsync(["--issue", "123"], { from: "user" });

      // stdout stays byte-identical: just the tier.
      const stdout = logSpy.mock.calls.flat().join("\n").trim();
      expect(stdout).toBe("opus");

      // The estimate line goes to stderr only.
      const stderr = errorSpy.mock.calls.flat().join("\n");
      expect(stderr.toLowerCase()).toContain("estimate");
      expect(stderr).toContain("180000");
      expect(core.estimateIssueTokens).toHaveBeenCalledOnce();
    });
  });

  // ── agent run (local mode) ───────────────────────────────────────────────

  describe("agent run subcommand", () => {
    it("runs a successful session and exits 0", async () => {
      vi.mocked(core.runAgentSession as ReturnType<typeof vi.fn>).mockResolvedValue({
        status: "succeeded",
        branchName: "fix/agent-a1b2c3",
        durationMs: 5000,
        costUsd: 0.0123,
        numTurns: 8,
        tokenUsage: { inputTokens: 1000, outputTokens: 500 },
        prUrl: "https://github.com/org/repo/pull/42",
        errors: [],
        resultText: null,
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["run", "Fix the login bug"], { from: "user" });

      expect(core.runAgentSession).toHaveBeenCalledOnce();
      const [firstCall] = (core.runAgentSession as ReturnType<typeof vi.fn>).mock.calls;
      if (!firstCall) throw new Error("expected runAgentSession to have been called");
      const [callConfig] = firstCall;
      expect(callConfig.taskDescription).toBe("Fix the login bug");

      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("succeeded");
      expect(allOutput).toContain("fix/agent-a1b2c3");
      expect(allOutput).toContain("PR:");
      expect(exitSpy).toHaveBeenCalledWith(0);
    });

    it("exits 1 when the session fails", async () => {
      vi.mocked(core.runAgentSession as ReturnType<typeof vi.fn>).mockResolvedValue({
        status: "failed",
        branchName: "fix/agent-dead",
        durationMs: 1000,
        costUsd: 0.002,
        numTurns: 2,
        tokenUsage: { inputTokens: 100, outputTokens: 50 },
        prUrl: null,
        errors: ["Tool execution failed"],
        resultText: null,
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["run", "Bad task"], { from: "user" });

      expect(exitSpy).toHaveBeenCalledWith(1);
      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("failed");
      expect(allOutput).toContain("Tool execution failed");
    });

    it("calls process.exit(1) on unexpected thrown error", async () => {
      vi.mocked(core.runAgentSession as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error("Unexpected crash")
      );

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["run", "Crash task"], { from: "user" });

      expect(exitSpy).toHaveBeenCalledWith(1);
      const errOutput = errorSpy.mock.calls.flat().join("\n");
      expect(errOutput).toContain("Unexpected crash");
    });

    it("uses smart defaults from resolveBudget / resolveModel", async () => {
      vi.mocked(core.runAgentSession as ReturnType<typeof vi.fn>).mockResolvedValue({
        status: "succeeded",
        branchName: "branch",
        durationMs: 1000,
        costUsd: 0.001,
        numTurns: 1,
        tokenUsage: { inputTokens: 10, outputTokens: 5 },
        prUrl: null,
        errors: [],
        resultText: null,
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["run", "Simple fix"], { from: "user" });

      expect(core.runAgentSession).toHaveBeenCalledOnce();
      const [firstCall] = (core.runAgentSession as ReturnType<typeof vi.fn>).mock.calls;
      if (!firstCall) throw new Error("expected runAgentSession to have been called");
      const [config] = firstCall;
      expect(config.maxBudgetUsd).toBe(1.0);
      expect(config.maxTurns).toBe(50);
    });

    it("honors an explicit --model even when it equals the default (frontmatter override, #2021)", async () => {
      // Smart router would pick haiku; an explicit --model must pin the model
      // even when the value matches DEFAULT_SESSION_CONFIG.model.
      vi.mocked(core.resolveModel as ReturnType<typeof vi.fn>).mockReturnValue(
        "claude-haiku-4-5-20251001"
      );
      vi.mocked(core.runAgentSession as ReturnType<typeof vi.fn>).mockResolvedValue({
        status: "succeeded",
        branchName: "b",
        durationMs: 100,
        costUsd: 0,
        numTurns: 1,
        tokenUsage: { inputTokens: 1, outputTokens: 1 },
        prUrl: null,
        errors: [],
        resultText: null,
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["run", "Pinned task", "--model", "claude-sonnet-4-6"], {
        from: "user",
      });

      const [firstCall] = (core.runAgentSession as ReturnType<typeof vi.fn>).mock.calls;
      if (!firstCall) throw new Error("expected runAgentSession to have been called");
      const [config] = firstCall;
      expect(config.model).toBe("claude-sonnet-4-6");
    });

    it("prints verbose agent events when --verbose flag is set", async () => {
      const mockedRunAgentSession: Mock = core.runAgentSession as Mock;
      mockedRunAgentSession.mockImplementation(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        async (_config: unknown, options: { onEvent: (e: any) => void }) => {
          const { onEvent } = options;
          onEvent({
            type: "session:start",
            timestamp: new Date().toISOString(),
            data: { message: "Session started" },
          });
          onEvent({
            type: "session:result",
            timestamp: new Date().toISOString(),
            data: { message: "Done" },
          });
          return {
            status: "succeeded",
            branchName: "b",
            durationMs: 100,
            costUsd: 0,
            numTurns: 1,
            tokenUsage: { inputTokens: 1, outputTokens: 1 },
            prUrl: null,
            errors: [],
            resultText: "All done!",
          };
        }
      );

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["run", "Verbose task", "--verbose"], { from: "user" });

      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("Session started");
      expect(allOutput).toContain("All done!");
    });
  });

  // ── agent start (API mode) ───────────────────────────────────────────────

  describe("agent start subcommand", () => {
    const mockSession = {
      id: "sess-123",
      status: "pending",
      taskDescription: "Fix bug",
      model: "claude-sonnet-4-6",
      maxBudgetUsd: 1.0,
      maxTurns: 50,
      branchName: null,
      prUrl: null,
      costUsd: null,
      numTurns: null,
      durationMs: null,
      inputTokens: null,
      outputTokens: null,
      errors: [],
      resultText: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
    };

    it("creates a session and prints details", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: mockSession }),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["start", "Fix bug"], { from: "user" });

      expect(globalThis.fetch).toHaveBeenCalledOnce();
      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("sess-123");
      expect(allOutput).toContain("pending");
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it("calls process.exit(1) when API request fails", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        json: () => Promise.resolve({ message: "Service unavailable" }),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["start", "Fix bug"], { from: "user" });

      expect(exitSpy).toHaveBeenCalledWith(1);
      const errOutput = errorSpy.mock.calls.flat().join("\n");
      expect(errOutput).toContain("Service unavailable");
    });
  });

  // ── agent logs ────────────────────────────────────────────────────────────

  describe("agent logs subcommand", () => {
    const frame = (event: string, data: unknown): string =>
      `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

    const liveEvent = {
      id: "ev-1",
      type: "session:text",
      createdAt: new Date().toISOString(),
      data: { message: "still working" },
    };
    const end = frame("stream:end", { reason: "session_complete", status: "succeeded" });

    async function runLogs(chunks: string[]): Promise<string> {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
          controller.close();
        },
      });
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ data: { id: "sess-123", status: "running" } }),
        })
        .mockResolvedValueOnce({ ok: true, status: 200, body });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["logs", "sess-123"], { from: "user" });
      return logSpy.mock.calls.flat().join("\n");
    }

    it("reports truncated history and keeps streaming", async () => {
      const output = await runLogs([
        frame("events:truncated", { sessionId: "sess-123", deliveredCount: 1100 }),
        frame(liveEvent.type, liveEvent),
        end,
      ]);

      expect(exitSpy).not.toHaveBeenCalled();
      expect(errorSpy.mock.calls.flat().join("\n")).toContain(
        "History truncated after 1100 events"
      );
      expect(output).toContain("still working");
      expect(output).toContain("Stream ended: session_complete (succeeded)");
    });

    it("reads a frame split between its event and data lines", async () => {
      const split = end.indexOf("data: ");
      const output = await runLogs([end.slice(0, split), end.slice(split)]);

      expect(exitSpy).not.toHaveBeenCalled();
      expect(output).toContain("Stream ended: session_complete (succeeded)");
    });
  });

  // ── agent list ────────────────────────────────────────────────────────────

  describe("agent list subcommand", () => {
    it("displays sessions in a table", async () => {
      const sessions = [
        {
          id: "sess-abc-00000000001",
          status: "succeeded",
          taskDescription: "Fix login",
          costUsd: 0.05,
          numTurns: 10,
          createdAt: new Date().toISOString(),
        },
      ];

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            data: sessions,
            pagination: { page: 1, totalPages: 1, total: 1 },
          }),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["list"], { from: "user" });

      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("Fix login");
      expect(allOutput).toContain("succeeded");
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it("prints 'No sessions found' when list is empty", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            data: [],
            pagination: { page: 1, totalPages: 0, total: 0 },
          }),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["list"], { from: "user" });

      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("No sessions found");
    });

    it("handles API errors gracefully", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        json: () => Promise.resolve({ message: "API Error Message" }),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["list"], { from: "user" });

      expect(exitSpy).toHaveBeenCalledWith(1);
      const errOutput = errorSpy.mock.calls.flat().join("\n");
      expect(errOutput).toContain("API Error Message");
    });
  });

  // ── agent status ──────────────────────────────────────────────────────────

  describe("agent status subcommand", () => {
    it("prints session details", async () => {
      const session = {
        id: "sess-xyz",
        status: "running",
        taskDescription: "Update dependencies",
        model: "claude-sonnet-4-6",
        maxBudgetUsd: 2.0,
        maxTurns: 50,
        branchName: "fix/deps-xyz",
        prUrl: null,
        costUsd: 0.12,
        numTurns: 5,
        durationMs: 30000,
        inputTokens: 5000,
        outputTokens: 2000,
        errors: [],
        resultText: null,
        createdAt: new Date().toISOString(),
        startedAt: new Date().toISOString(),
        completedAt: null,
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: session }),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["status", "sess-xyz"], { from: "user" });

      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("sess-xyz");
      expect(allOutput).toContain("Update dependencies");
      expect(allOutput).toContain("fix/deps-xyz");
      expect(exitSpy).not.toHaveBeenCalled();
    });
  });

  // ── agent cancel ──────────────────────────────────────────────────────────

  describe("agent cancel subcommand", () => {
    it("cancels a session and prints the result", async () => {
      const cancelledSession = {
        id: "sess-cancel",
        status: "cancelled",
        taskDescription: "Long running task",
        model: "claude-sonnet-4-6",
        maxBudgetUsd: 1.0,
        maxTurns: 50,
        branchName: null,
        prUrl: null,
        costUsd: 0.02,
        numTurns: 3,
        durationMs: 10000,
        inputTokens: 1000,
        outputTokens: 300,
        errors: [],
        resultText: null,
        createdAt: new Date().toISOString(),
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: cancelledSession }),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["cancel", "sess-cancel"], { from: "user" });

      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("cancelled");
      expect(exitSpy).not.toHaveBeenCalled();
    });
  });

  // ── agent delete ──────────────────────────────────────────────────────────

  describe("agent delete subcommand", () => {
    it("deletes a session and prints confirmation", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 204,
        json: () => Promise.reject(new Error("no body")),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["delete", "sess-dead"], { from: "user" });

      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("sess-dead");
      expect(allOutput).toContain("deleted");
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it("exits with error when delete fails", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        statusText: "Not Found",
        json: () => Promise.resolve({ message: "Session not found" }),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["delete", "sess-missing"], { from: "user" });

      expect(exitSpy).toHaveBeenCalledWith(1);
      const errOutput = errorSpy.mock.calls.flat().join("\n");
      expect(errOutput).toContain("Session not found");
    });
  });

  // ── agent cost ────────────────────────────────────────────────────────────

  describe("agent cost subcommand", () => {
    it("shows cost summary when no id is provided", async () => {
      const sessions = [
        {
          id: "sess-001",
          status: "succeeded",
          taskDescription: "Task 1",
          costUsd: 0.1,
          numTurns: 5,
          createdAt: new Date().toISOString(),
        },
        {
          id: "sess-002",
          status: "failed",
          taskDescription: "Task 2",
          costUsd: 0.05,
          numTurns: 2,
          createdAt: new Date().toISOString(),
        },
      ];

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            data: sessions,
            pagination: { page: 1, totalPages: 1, total: 2 },
          }),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["cost"], { from: "user" });

      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("Cost Summary");
      expect(allOutput).toContain("2 total");
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it("totals every page of sessions, not only the first", async () => {
      const session = (id: string) => ({ id, status: "succeeded", costUsd: 1, numTurns: 1 });
      globalThis.fetch = vi.fn().mockImplementation((url: string) => {
        const page = Number(new URL(url).searchParams.get("page") ?? "1");
        const body = {
          // Page 2 repeats page 1's session, as when one is created mid-read.
          data: page === 1 ? [session("sess-a")] : [session("sess-a"), session("sess-b")],
          pagination: { page, limit: 100, total: 2, totalPages: 2, hasNext: page < 2 },
        };
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve(body),
        });
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["cost", "--summary"], { from: "user" });

      const allOutput = logSpy.mock.calls.map((c: unknown[]) => c[0]).join("\n");
      expect(allOutput).toContain("2 total");
      expect(allOutput).toContain("Total cost: $2.0000");
    });

    it("shows per-session breakdown when id is provided", async () => {
      const session = {
        id: "sess-detail",
        status: "succeeded",
        taskDescription: "Refactor auth",
        model: "claude-sonnet-4-6",
        maxBudgetUsd: 1.0,
        maxTurns: 50,
        branchName: "fix/auth",
        prUrl: null,
        costUsd: 0.42,
        numTurns: 12,
        durationMs: 60000,
        inputTokens: 20000,
        outputTokens: 8000,
        errors: [],
        resultText: null,
        createdAt: new Date().toISOString(),
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        turnMetrics: [
          {
            turnIndex: 1,
            startedAt: new Date().toISOString(),
            inputTokens: 10000,
            outputTokens: 4000,
            thinkingTokens: 0,
            costUsd: 0.21,
            modelId: "claude-sonnet-4-6",
          },
        ],
        toolCallMetrics: [
          { toolName: "Bash", toolUseId: "tu-1", latencyMs: 250, isError: false },
          { toolName: "Bash", toolUseId: "tu-2", latencyMs: 150, isError: false },
          { toolName: "Read", toolUseId: "tu-3", latencyMs: 50, isError: false },
        ],
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: session }),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["cost", "sess-detail"], { from: "user" });

      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("Cost Breakdown");
      expect(allOutput).toContain("Per-Turn");
      expect(allOutput).toContain("Tool Call Latency");
      expect(allOutput).toContain("Bash");
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it("shows 'No sessions found' when summary is empty", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            data: [],
            pagination: { page: 1, totalPages: 0, total: 0 },
          }),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["cost"], { from: "user" });

      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("No sessions found");
    });

    it("shows 'No per-turn metrics' when session has no turnMetrics", async () => {
      const session = {
        id: "sess-noturn",
        status: "succeeded",
        taskDescription: "No metrics task",
        model: "claude-sonnet-4-6",
        maxBudgetUsd: 1.0,
        maxTurns: 50,
        branchName: null,
        prUrl: null,
        costUsd: 0.1,
        numTurns: 2,
        durationMs: 5000,
        inputTokens: null,
        outputTokens: null,
        errors: [],
        resultText: null,
        createdAt: new Date().toISOString(),
        startedAt: null,
        completedAt: null,
        turnMetrics: [],
        toolCallMetrics: [],
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: session }),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["cost", "sess-noturn"], { from: "user" });

      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("No per-turn metrics");
      expect(exitSpy).not.toHaveBeenCalled();
    });

    it("shows failureCategory in cost breakdown when present", async () => {
      const session = {
        id: "sess-failed",
        status: "failed",
        taskDescription: "Failed task",
        model: "claude-sonnet-4-6",
        maxBudgetUsd: 1.0,
        maxTurns: 50,
        branchName: null,
        prUrl: null,
        costUsd: 0.05,
        numTurns: 1,
        durationMs: 2000,
        inputTokens: 1000,
        outputTokens: 200,
        errors: ["tool error"],
        resultText: null,
        createdAt: new Date().toISOString(),
        startedAt: null,
        completedAt: null,
        failureCategory: "tool_error",
        turnMetrics: [],
        toolCallMetrics: [],
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ data: session }),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["cost", "sess-failed"], { from: "user" });

      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("tool_error");
    });

    it("shows '--summary' flag triggers summary mode", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            data: [
              {
                id: "sess-s1",
                status: "succeeded",
                taskDescription: "Task",
                costUsd: null,
                numTurns: null,
                createdAt: new Date().toISOString(),
              },
            ],
            pagination: { page: 1, totalPages: 1, total: 1 },
          }),
      });

      const { agentCommand } = await import("../commands/agent.js");
      await agentCommand.parseAsync(["cost", "sess-s1", "--summary"], { from: "user" });

      const allOutput = logSpy.mock.calls.flat().join("\n");
      expect(allOutput).toContain("Cost Summary");
    });
  });
});

describe("agent orchestrate subcommand", () => {
  const originalFetch = globalThis.fetch;

  let logSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let exitSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {}) as never);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("prints orchestration result when succeeded (no child sessions)", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          data: {
            parentSessionId: "parent-001",
            status: "succeeded",
            childSessionIds: [],
            summary: "",
            totalCostUsd: 0.5,
            durationMs: 30000,
          },
        }),
    });

    const { agentCommand } = await import("../commands/agent.js");
    await agentCommand.parseAsync(["orchestrate", "Build a feature"], { from: "user" });

    const allOutput = logSpy.mock.calls.flat().join("\n");
    expect(allOutput).toContain("Orchestration");
    expect(allOutput).toContain("parent-001");
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it("exits with 1 when orchestration status is failed", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          data: {
            parentSessionId: "parent-002",
            status: "failed",
            childSessionIds: [],
            summary: "Something went wrong",
            totalCostUsd: 0.1,
            durationMs: 5000,
          },
        }),
    });

    const { agentCommand } = await import("../commands/agent.js");
    await agentCommand.parseAsync(["orchestrate", "Build a feature"], { from: "user" });

    expect(exitSpy).toHaveBeenCalledWith(1);
    const allOutput = logSpy.mock.calls.flat().join("\n");
    expect(allOutput).toContain("Something went wrong");
  });

  it("fetches child session details when childSessionIds is non-empty", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn().mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              data: {
                parentSessionId: "parent-003",
                status: "succeeded",
                childSessionIds: ["child-001"],
                summary: "Done",
                totalCostUsd: 0.8,
                durationMs: 60000,
              },
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            data: {
              id: "child-001",
              status: "succeeded",
              taskDescription: "Child task",
              model: "claude-sonnet-4-6",
              maxBudgetUsd: 1.0,
              maxTurns: 50,
              branchName: "fix/child-001",
              prUrl: "https://github.com/org/repo/pull/99",
              costUsd: 0.4,
              numTurns: 5,
              durationMs: 30000,
              inputTokens: 5000,
              outputTokens: 2000,
              errors: [],
              resultText: null,
              createdAt: new Date().toISOString(),
              startedAt: new Date().toISOString(),
              completedAt: new Date().toISOString(),
            },
          }),
      });
    });

    const { agentCommand } = await import("../commands/agent.js");
    await agentCommand.parseAsync(["orchestrate", "Big task"], { from: "user" });

    const allOutput = logSpy.mock.calls.flat().join("\n");
    expect(allOutput).toContain("child-001");
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it("handles child session fetch error gracefully (prints ? fallback)", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn().mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              data: {
                parentSessionId: "parent-004",
                status: "succeeded",
                childSessionIds: ["child-bad"],
                summary: "",
                totalCostUsd: 0.2,
                durationMs: 10000,
              },
            }),
        });
      }
      return Promise.resolve({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        json: () => Promise.resolve({ message: "child not found" }),
      });
    });

    const { agentCommand } = await import("../commands/agent.js");
    await agentCommand.parseAsync(["orchestrate", "Big task"], { from: "user" });

    const allOutput = logSpy.mock.calls.flat().join("\n");
    expect(allOutput).toContain("child-bad");
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it("exits with 1 when orchestrate API request fails", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      statusText: "Internal Server Error",
      json: () => Promise.resolve({ message: "Service unavailable" }),
    });

    const { agentCommand } = await import("../commands/agent.js");
    await agentCommand.parseAsync(["orchestrate", "Build a feature"], { from: "user" });

    expect(exitSpy).toHaveBeenCalledWith(1);
    const errOutput = errorSpy.mock.calls.flat().join("\n");
    expect(errOutput).toContain("Service unavailable");
  });
});

describe("agent run – invalid adapter and non-default option branches", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let exitSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {}) as never);
    vi.spyOn(process, "cwd").mockReturnValue("/repo");
  });

  it("exits with error when adapter is invalid", async () => {
    const { agentCommand } = await import("../commands/agent.js");
    const [runSubcommand] = agentCommand.commands;
    if (!runSubcommand) throw new Error("expected agent run subcommand");
    await runSubcommand.parseAsync(["fix the bug", "--adapter", "invalid-adapter"], {
      from: "user",
    });

    expect(exitSpy).toHaveBeenCalledWith(1);
    const errOutput = errorSpy.mock.calls.flat().join("\n");
    expect(errOutput).toContain("Invalid adapter");
  });

  it("uses non-default model when --model is explicitly provided", async () => {
    const { runAgentSession } = await import("@mbe/agent-core");
    vi.mocked(runAgentSession).mockResolvedValue({
      sessionId: "test",
      status: "succeeded",
      branchName: "test-branch",
      prUrl: null,
      costUsd: 0.1,
      tokenUsage: { inputTokens: 100, outputTokens: 50 },
      durationMs: 1000,
      numTurns: 2,
      resultText: "",
      errors: [],
    });

    const { agentCommand } = await import("../commands/agent.js");
    const [runSubcommand] = agentCommand.commands;
    if (!runSubcommand) throw new Error("expected agent run subcommand");
    await runSubcommand.parseAsync(["fix the bug", "--model", "claude-opus-4-6"], {
      from: "user",
    });

    expect(runAgentSession).toHaveBeenCalled();
    const callArgs = vi.mocked(runAgentSession).mock.calls[0];
    if (!callArgs) throw new Error("expected runAgentSession to have been called");
    expect(callArgs[0]).toMatchObject({ model: "claude-opus-4-6" });
  });

  it("uses non-default budget when --max-budget is explicitly provided", async () => {
    const { runAgentSession } = await import("@mbe/agent-core");
    vi.mocked(runAgentSession).mockResolvedValue({
      sessionId: "test",
      status: "succeeded",
      branchName: "test-branch",
      prUrl: null,
      costUsd: 0.5,
      tokenUsage: { inputTokens: 100, outputTokens: 50 },
      durationMs: 1000,
      numTurns: 3,
      resultText: "",
      errors: [],
    });

    const { agentCommand } = await import("../commands/agent.js");
    const [runSubcommand] = agentCommand.commands;
    if (!runSubcommand) throw new Error("expected agent run subcommand");
    await runSubcommand.parseAsync(["fix the bug", "--max-budget", "5"], {
      from: "user",
    });

    expect(runAgentSession).toHaveBeenCalled();
    const callArgs = vi.mocked(runAgentSession).mock.calls[0];
    if (!callArgs) throw new Error("expected runAgentSession to have been called");
    expect(callArgs[0]).toMatchObject({ maxBudgetUsd: 5 });
  });

  it("uses non-default maxTurns when --max-turns is explicitly provided", async () => {
    const { runAgentSession } = await import("@mbe/agent-core");
    vi.mocked(runAgentSession).mockResolvedValue({
      sessionId: "test",
      status: "succeeded",
      branchName: "test-branch",
      prUrl: null,
      costUsd: 0.1,
      tokenUsage: { inputTokens: 100, outputTokens: 50 },
      durationMs: 1000,
      numTurns: 1,
      resultText: "",
      errors: [],
    });

    const { agentCommand } = await import("../commands/agent.js");
    const [runSubcommand] = agentCommand.commands;
    if (!runSubcommand) throw new Error("expected agent run subcommand");
    await runSubcommand.parseAsync(["fix the bug", "--max-turns", "25"], {
      from: "user",
    });

    expect(runAgentSession).toHaveBeenCalled();
    const callArgs = vi.mocked(runAgentSession).mock.calls[0];
    if (!callArgs) throw new Error("expected runAgentSession to have been called");
    expect(callArgs[0]).toMatchObject({ maxTurns: 25 });
  });
});
