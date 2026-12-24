import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { CircuitBreaker, CircuitState } from "../circuit-breaker.js";

describe("CircuitBreaker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts in CLOSED state", () => {
    const cb = new CircuitBreaker({ failureThreshold: 3, resetTimeoutMs: 1000 });
    expect(cb.getState()).toBe(CircuitState.Closed);
  });

  it("transitions to OPEN after threshold reached", async () => {
    const cb = new CircuitBreaker({ failureThreshold: 2, resetTimeoutMs: 1000 });
    const fn = vi.fn().mockRejectedValue(new Error("fail"));

    await expect(cb.wrap(fn)).rejects.toThrow("fail");
    expect(cb.getState()).toBe(CircuitState.Closed);

    await expect(cb.wrap(fn)).rejects.toThrow("fail");
    expect(cb.getState()).toBe(CircuitState.Open);
  });

  it("fails fast when OPEN", async () => {
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 1000 });
    const fn = vi.fn().mockRejectedValue(new Error("fail"));

    await expect(cb.wrap(fn)).rejects.toThrow("fail");
    expect(cb.getState()).toBe(CircuitState.Open);

    const fn2 = vi.fn().mockResolvedValue("ok");
    await expect(cb.wrap(fn2)).rejects.toThrow(/Circuit breaker is OPEN/);
    expect(fn2).not.toHaveBeenCalled();
  });

  it("transitions to HALF_OPEN after reset timeout", async () => {
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 1000 });
    const fn = vi.fn().mockRejectedValue(new Error("fail"));

    await expect(cb.wrap(fn)).rejects.toThrow("fail");
    expect(cb.getState()).toBe(CircuitState.Open);

    vi.advanceTimersByTime(1001);

    const fn2 = vi.fn().mockResolvedValue("ok");
    const result = await cb.wrap(fn2);
    expect(result).toBe("ok");
    expect(cb.getState()).toBe(CircuitState.Closed);
  });

  it("transitions back to OPEN if HALF_OPEN request fails", async () => {
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 1000 });
    const fn = vi.fn().mockRejectedValue(new Error("fail"));

    await expect(cb.wrap(fn)).rejects.toThrow("fail");
    expect(cb.getState()).toBe(CircuitState.Open);

    vi.advanceTimersByTime(1001);

    const fn2 = vi.fn().mockRejectedValue(new Error("fail again"));
    await expect(cb.wrap(fn2)).rejects.toThrow("fail again");
    expect(cb.getState()).toBe(CircuitState.Open);
  });

  it("calls onStateChange callback", async () => {
    const onStateChange = vi.fn();
    const cb = new CircuitBreaker({
      failureThreshold: 1,
      resetTimeoutMs: 1000,
      onStateChange,
    });

    await expect(cb.wrap(() => Promise.reject(new Error("fail")))).rejects.toThrow();
    expect(onStateChange).toHaveBeenCalledWith(CircuitState.Open, expect.any(Error));
  });

  it("admits only one in-flight probe request while HALF_OPEN and resets on completion", async () => {
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 1000 });
    await expect(cb.wrap(() => Promise.reject(new Error("fail")))).rejects.toThrow("fail");
    expect(cb.getState()).toBe(CircuitState.Open);

    vi.advanceTimersByTime(1001);

    let resolveProbe!: (value: string) => void;
    const probePromise = cb.wrap(
      () =>
        new Promise<string>((resolve) => {
          resolveProbe = resolve;
        })
    );
    expect(cb.getState()).toBe(CircuitState.HalfOpen);

    const secondFn = vi.fn().mockResolvedValue("second");
    await expect(cb.wrap(secondFn)).rejects.toThrow(/HALF_OPEN/);
    expect(secondFn).not.toHaveBeenCalled();

    resolveProbe("probe-ok");
    await expect(probePromise).resolves.toBe("probe-ok");
    expect(cb.getState()).toBe(CircuitState.Closed);
    await expect(cb.wrap(secondFn)).resolves.toBe("second");
  });

  it("clears the HALF_OPEN probe flag when a probe fails so a later retry can run", async () => {
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 1000 });
    await expect(cb.wrap(() => Promise.reject(new Error("fail")))).rejects.toThrow("fail");

    vi.advanceTimersByTime(1001);

    let rejectProbe!: (err: Error) => void;
    const probePromise = cb.wrap(
      () =>
        new Promise<string>((_, reject) => {
          rejectProbe = reject;
        })
    );

    const concurrentFn = vi.fn().mockResolvedValue("concurrent");
    await expect(cb.wrap(concurrentFn)).rejects.toThrow(/HALF_OPEN/);
    expect(concurrentFn).not.toHaveBeenCalled();

    rejectProbe(new Error("probe-failed"));
    await expect(probePromise).rejects.toThrow("probe-failed");
    expect(cb.getState()).toBe(CircuitState.Open);

    vi.advanceTimersByTime(1001);
    await expect(cb.wrap(() => Promise.resolve("recovered"))).resolves.toBe("recovered");
    expect(cb.getState()).toBe(CircuitState.Closed);
  });

  it("transitions from OPEN to HALF_OPEN when opened at epoch 0", async () => {
    vi.setSystemTime(0);
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 1000 });

    await expect(cb.wrap(() => Promise.reject(new Error("fail")))).rejects.toThrow("fail");
    expect(cb.getState()).toBe(CircuitState.Open);

    vi.advanceTimersByTime(1001);
    expect(cb.getState()).toBe(CircuitState.HalfOpen);
    await expect(cb.wrap(() => Promise.resolve("ok"))).resolves.toBe("ok");
    expect(cb.getState()).toBe(CircuitState.Closed);
  });
});
