import { afterEach, describe, expect, it, vi } from "vitest";
import { serviceLog, setServiceLogger } from "./service-log.js";

describe("serviceLog (ADR-062)", () => {
  afterEach(() => {
    setServiceLogger(null);
    vi.restoreAllMocks();
  });

  it("routes through the bound logger, never console", () => {
    const bound = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
    const consoleInfo = vi.spyOn(console, "info").mockImplementation(() => undefined);
    setServiceLogger(bound);

    serviceLog().info({ caller: "list_day" }, "summary");
    serviceLog().warn("plain message");
    serviceLog().error({ venueId: "v1" }, "failed");

    expect(bound.info).toHaveBeenCalledWith({ caller: "list_day" }, "summary");
    expect(bound.warn).toHaveBeenCalledWith("plain message");
    expect(bound.error).toHaveBeenCalledWith({ venueId: "v1" }, "failed");
    expect(consoleInfo).not.toHaveBeenCalled();
  });

  it("resolves the bound logger at call time, so an early reference follows a later bind", () => {
    const early = serviceLog();
    const bound = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
    setServiceLogger(bound);
    early.warn({ a: 1 }, "late");
    expect(bound.warn).toHaveBeenCalledWith({ a: 1 }, "late");
  });

  it("falls back to the same JSON line shape before a logger is bound", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    serviceLog().warn({ venueId: "v1" }, "slow");
    expect(warn).toHaveBeenCalledWith(
      JSON.stringify({ level: "warn", msg: "slow", venueId: "v1" })
    );
  });

  it("falls back to the bare message for string-only calls", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    serviceLog().error("[ERROR] boot problem");
    expect(error).toHaveBeenCalledWith("[ERROR] boot problem");
  });
});
