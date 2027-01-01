import { describe, it, expect, vi, beforeEach } from "vitest";

// Expose mock functions so we can reference them without importing @mbe/agent-core
const mockRunAgentSession = vi.fn();
const mockResolveSessionAdapter = vi.fn(() => ({ name: "claude" }));
const mockResolveBudget = vi.fn().mockReturnValue({ budgetUsd: 1.0 });
const mockResolveModel = vi.fn().mockReturnValue("claude-sonnet-4-6");

vi.mock("@mbe/agent-core", () => ({
  runAgentSession: mockRunAgentSession,
  resolveSessionAdapter: mockResolveSessionAdapter,
  DEFAULT_SESSION_CONFIG: {
    taskDescription: "",
    repoPath: ".",
    model: "claude-sonnet-4-6",
    maxBudgetUsd: 1.0,
    maxTurns: 50,
  },
  resolveBudget: mockResolveBudget,
  resolveModel: mockResolveModel,
}));

describe("loop command", () => {
  let logSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    // Restore default implementations after resetAllMocks
    mockResolveBudget.mockReturnValue({ budgetUsd: 1.0 });
    mockResolveModel.mockReturnValue("claude-sonnet-4-6");
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(process, "exit").mockImplementation((() => {}) as never);
    vi.spyOn(process, "cwd").mockReturnValue("/repo");
  });

  async function runLoop(args: string[]): Promise<void> {
    const { loopCommand } = await import("../commands/loop.js");
    await loopCommand.parseAsync(args, { from: "user" });
  }

  it("runs one iteration and reports completion when agent returns COMPLETE", async () => {
    mockResolveBudget.mockReturnValue({ budgetUsd: 2.0 });
    mockRunAgentSession.mockResolvedValue({
      status: "succeeded",
      costUsd: 0.1,
      resultText: "<promise>COMPLETE</promise>",
    });

    await runLoop(["Fix the bug", "--max-loops", "3"]);

    const output = logSpy.mock.calls.flat().join("\n");
    expect(output).toContain("Successfully completed task");
    expect(output).toContain("1 iterations");
  });

  it("continues looping when no COMPLETE token is found", async () => {
    mockResolveBudget.mockReturnValue({ budgetUsd: 2.0 });
    mockRunAgentSession.mockResolvedValue({
      status: "succeeded",
      costUsd: 0.1,
      resultText: "Some output without completion token",
    });

    await runLoop(["Fix the bug", "--max-loops", "2"]);

    const output = logSpy.mock.calls.flat().join("\n");
    expect(output).toContain("Reached maximum iterations (2)");
    expect(mockRunAgentSession).toHaveBeenCalledTimes(2);
  });

  it("stops when budget is exhausted", async () => {
    mockResolveBudget.mockReturnValue({ budgetUsd: 0.05 });
    mockRunAgentSession.mockResolvedValue({
      status: "succeeded",
      costUsd: 0.1, // More than budget
      resultText: "No completion",
    });

    await runLoop(["Fix the bug", "--max-loops", "5", "--max-budget", "0.05"]);

    const output = logSpy.mock.calls.flat().join("\n");
    expect(output).toContain("Budget limit reached");
    expect(output).toContain("Total iterations: 1,");
    expect(mockRunAgentSession).toHaveBeenCalledTimes(1);
  });

  it("counts the iteration that both completed the task and used up the budget", async () => {
    mockRunAgentSession.mockResolvedValue({
      status: "succeeded",
      costUsd: 0.1,
      resultText: "<promise>COMPLETE</promise>",
    });

    await runLoop(["Fix the bug", "--max-budget", "0.05"]);

    const output = logSpy.mock.calls.flat().join("\n");
    expect(output).toContain("Successfully completed task in 1 iterations");
    expect(output).toContain("Total iterations: 1,");
  });

  it("logs error and continues when iteration fails", async () => {
    mockResolveBudget.mockReturnValue({ budgetUsd: 5.0 });
    mockRunAgentSession.mockRejectedValueOnce(new Error("iteration error")).mockResolvedValueOnce({
      status: "succeeded",
      costUsd: 0.1,
      resultText: "<promise>COMPLETE</promise>",
    });

    await runLoop(["Fix the bug", "--max-loops", "3"]);

    const errOutput = errorSpy.mock.calls.flat().join("\n");
    expect(errOutput).toContain("iteration error");

    const output = logSpy.mock.calls.flat().join("\n");
    expect(output).toContain("Successfully completed task");
  });

  it("reports failed status without stopping", async () => {
    mockResolveBudget.mockReturnValue({ budgetUsd: 5.0 });
    mockRunAgentSession.mockResolvedValue({
      status: "failed",
      costUsd: 0.1,
      resultText: "",
    });

    await runLoop(["Fix the bug", "--max-loops", "2"]);

    const output = logSpy.mock.calls.flat().join("\n");
    expect(output).toContain("Iteration failed with status");
    expect(mockRunAgentSession).toHaveBeenCalledTimes(2);
  });

  it("shows verbose events when --verbose flag is set", async () => {
    mockResolveBudget.mockReturnValue({ budgetUsd: 2.0 });

    // Simulate the onEvent callback being invoked via the options object,
    // matching runAgentSession's (config, { adapter, onEvent }) signature.
    mockRunAgentSession.mockImplementation(
      async (_config: unknown, options: { onEvent?: (event: unknown) => void }) => {
        options.onEvent?.({
          type: "session:start",
          timestamp: Date.now(),
          data: { message: "Starting session" },
        });
        options.onEvent?.({
          type: "session:result",
          timestamp: Date.now(),
          data: { message: "Session complete" },
        });
        return {
          status: "succeeded",
          costUsd: 0.1,
          resultText: "<promise>COMPLETE</promise>",
        };
      }
    );

    await runLoop(["Fix the bug", "--max-loops", "1", "--verbose"]);

    const output = logSpy.mock.calls.flat().join("\n");
    expect(output).toContain("Starting session");
    expect(output).toContain("Session complete");
  });

  it("uses an explicit --model verbatim instead of classifying it", async () => {
    mockRunAgentSession.mockResolvedValue({
      status: "succeeded",
      costUsd: 0.1,
      resultText: "<promise>COMPLETE</promise>",
    });

    await runLoop(["Fix the bug", "--model", "claude-opus-4-1"]);

    const config = mockRunAgentSession.mock.calls[0]?.[0] as { model: string };
    expect(config.model).toBe("claude-opus-4-1");
    expect(mockResolveModel).not.toHaveBeenCalled();
  });

  it("classifies the directive when --model is not passed", async () => {
    mockResolveModel.mockReturnValue("claude-haiku-4-5");
    mockRunAgentSession.mockResolvedValue({
      status: "succeeded",
      costUsd: 0.1,
      resultText: "<promise>COMPLETE</promise>",
    });

    await runLoop(["Fix the bug"]);

    const config = mockRunAgentSession.mock.calls[0]?.[0] as { model: string };
    expect(mockResolveModel).toHaveBeenCalledWith("Fix the bug");
    expect(config.model).toBe("claude-haiku-4-5");
  });
});
