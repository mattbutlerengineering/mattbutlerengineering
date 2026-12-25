/**
 * Exercises the hooks the setup module installs on import, against the real
 * `console`. `warning-guard.test.ts` covers the injectable controller.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "./warning-guard.js";

describe("warning-guard installed hooks", () => {
  it.fails("fails a test that emits an unexpected console.warn", () => {
    expect(() => console.warn("deliberate warning")).not.toThrow();
  });

  it.fails("fails a test that emits an unexpected console.error", () => {
    expect(() => console.error("deliberate error")).not.toThrow();
  });

  // Node delivers process warnings on the next tick, after a synchronous test
  // has already returned.
  it.fails("fails a synchronous test that emits a process warning", () => {
    expect(() => process.emitWarning("deliberate process warning")).not.toThrow();
  });

  it("allows a spy that the test never restores", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    console.warn("expected");
    console.error("expected");
    expect(console.warn).toHaveBeenCalledWith("expected");
    expect(console.error).toHaveBeenCalledWith("expected");
  });

  it("restores the guard after an unrestored spy", () => {
    expect(vi.isMockFunction(console.warn)).toBe(false);
    expect(vi.isMockFunction(console.error)).toBe(false);
  });

  describe("with a spy installed in beforeAll", () => {
    const spies: { mockRestore: () => void }[] = [];

    beforeAll(() => {
      spies.push(vi.spyOn(console, "warn").mockImplementation(() => {}));
    });

    afterAll(() => {
      spies.forEach((spy) => spy.mockRestore());
    });

    it("keeps the spy in place", () => {
      console.warn("expected");
      expect(vi.isMockFunction(console.warn)).toBe(true);
    });
  });
});
