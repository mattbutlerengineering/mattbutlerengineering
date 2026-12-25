import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  assertNoWarnings,
  createWarningGuardController,
  formatWarningEntry,
} from "./warning-guard.js";

function makeHarness() {
  const emitter = new EventEmitter();
  const targetConsole = {
    warn: (..._args: unknown[]) => {},
    error: (..._args: unknown[]) => {},
  };
  return {
    emitter,
    targetConsole,
    guard: createWarningGuardController({ emitter, targetConsole }),
  };
}

describe("warning-guard", () => {
  it("formats string and Error entries cleanly", () => {
    expect(formatWarningEntry({ kind: "console.warn", args: ["heads up"] })).toBe(
      "[console.warn] heads up"
    );
    expect(formatWarningEntry({ kind: "console.error", args: [new Error("boom")] })).toContain(
      "[console.error] Error: boom"
    );
  });

  it("throws when unexpected console.warn is emitted", () => {
    const { guard, targetConsole } = makeHarness();
    guard.before();
    targetConsole.warn("unexpected warning");
    expect(() => guard.after("test")).toThrow(/unexpected warning/);
  });

  it("throws when unexpected console.error (including React act warning) is emitted", () => {
    const { guard, targetConsole } = makeHarness();
    guard.before();
    targetConsole.error("An update to Foo inside a test was not wrapped in act(...).");
    expect(() => guard.after("test")).toThrow(/not wrapped in act\(/);
  });

  it("throws when unexpected Node process warning is emitted", () => {
    const { guard, emitter } = makeHarness();
    guard.before();
    const warning = new Error("shadowed callback");
    (warning as Error & { code?: string }).code = "TEST_WARN_CODE";
    emitter.emit("warning", warning);
    expect(() => guard.after("test")).toThrow(/\[TEST_WARN_CODE\] shadowed callback/);
  });

  it("allows warnings when explicitly spied with mockImplementation", () => {
    const { guard, targetConsole } = makeHarness();
    guard.before();
    const warnSpy = vi.spyOn(targetConsole, "warn").mockImplementation(() => {});
    targetConsole.warn("expected warning");
    expect(warnSpy).toHaveBeenCalledWith("expected warning");
    expect(() => guard.after("test")).not.toThrow();
    warnSpy.mockRestore();
  });

  it("respects a spy already active before the guard starts (e.g. beforeAll)", () => {
    const { guard, targetConsole } = makeHarness();
    const warnSpy = vi.spyOn(targetConsole, "warn").mockImplementation(() => {});
    try {
      guard.before();
      targetConsole.warn("expected in beforeAll spy");
      expect(() => guard.after("test")).not.toThrow();
      expect(targetConsole.warn).toBe(warnSpy);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("restores console.warn after a test forgets mockRestore so the next test stays guarded", () => {
    const { guard, targetConsole } = makeHarness();
    guard.before();
    vi.spyOn(targetConsole, "warn").mockImplementation(() => {});
    targetConsole.warn("expected in test 1");
    expect(() => guard.after("test 1")).not.toThrow();

    // Test 2 starts with the original console method restored and guarded again.
    guard.before();
    targetConsole.warn("unexpected in test 2");
    expect(() => guard.after("test 2")).toThrow(/unexpected in test 2/);
  });

  it("clears the buffer when assertNoWarnings throws", () => {
    const state = { buffer: [{ kind: "console.warn", args: ["once"] }] };
    expect(() => assertNoWarnings(state, "test")).toThrow(/once/);
    expect(state.buffer).toEqual([]);
  });
});
