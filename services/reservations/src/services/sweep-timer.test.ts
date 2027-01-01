import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createSweepTimer } from "./sweep-timer.js";

describe("createSweepTimer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("runs sweep once after the startup delay, then every interval", async () => {
    const sweep = vi.fn().mockResolvedValue(undefined);
    const timer = createSweepTimer(sweep, vi.fn(), { intervalMs: 100, startupDelayMs: 50 });

    timer.start();
    expect(sweep).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(50);
    expect(sweep).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(100);
    expect(sweep).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(100);
    expect(sweep).toHaveBeenCalledTimes(3);
  });

  it("never runs two sweeps at once: a tick during a slow sweep is skipped", async () => {
    let resolveSweep: () => void = () => {};
    const sweep = vi.fn().mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveSweep = resolve;
        })
    );
    const timer = createSweepTimer(sweep, vi.fn(), { intervalMs: 100, startupDelayMs: 0 });

    timer.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(sweep).toHaveBeenCalledTimes(1);

    // The first sweep is still in flight when the next interval tick fires.
    await vi.advanceTimersByTimeAsync(100);
    expect(sweep).toHaveBeenCalledTimes(1);

    resolveSweep();
    await vi.advanceTimersByTimeAsync(0);

    // Now that the first sweep settled, the following tick runs again.
    await vi.advanceTimersByTimeAsync(100);
    expect(sweep).toHaveBeenCalledTimes(2);
  });

  it("reports a rejected sweep via onError and still allows the next tick to run", async () => {
    const onError = vi.fn();
    const sweep = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(undefined);
    const timer = createSweepTimer(sweep, onError, { intervalMs: 100, startupDelayMs: 0 });

    timer.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).toHaveBeenCalledWith(new Error("boom"));

    await vi.advanceTimersByTimeAsync(100);
    expect(sweep).toHaveBeenCalledTimes(2);
  });

  it("stop() cancels both the pending startup timer and the recurring interval", async () => {
    const sweep = vi.fn().mockResolvedValue(undefined);
    const timer = createSweepTimer(sweep, vi.fn(), { intervalMs: 100, startupDelayMs: 50 });

    timer.start();
    timer.stop();

    await vi.advanceTimersByTimeAsync(1000);
    expect(sweep).not.toHaveBeenCalled();
  });

  it("start() is idempotent while already running", async () => {
    const sweep = vi.fn().mockResolvedValue(undefined);
    const timer = createSweepTimer(sweep, vi.fn(), { intervalMs: 100, startupDelayMs: 50 });

    timer.start();
    timer.start();

    await vi.advanceTimersByTimeAsync(100);
    expect(sweep).toHaveBeenCalledTimes(1);
  });
});
