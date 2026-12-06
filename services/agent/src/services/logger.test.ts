import { describe, it, expect, vi, afterEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { getServiceLogger, setServiceLogger } from "./logger.js";

describe("service logger seam", () => {
  afterEach(() => {
    // Every real caller wires its own logger at boot before any request runs
    // (src/index.ts); reset to the module's own default so tests don't leak
    // a mock logger across files.
    setServiceLogger({
      error: console.error as unknown as FastifyBaseLogger["error"],
    } as FastifyBaseLogger);
  });

  it("defaults to a console.error-backed logger before boot wires one in", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    getServiceLogger().error({ sessionId: "sess-1" }, "boot-time failure");

    expect(spy).toHaveBeenCalledWith({ sessionId: "sess-1" }, "boot-time failure");
    spy.mockRestore();
  });

  it("routes to the logger setServiceLogger wires in, not the default", () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fastifyError = vi.fn();

    setServiceLogger({ error: fastifyError } as unknown as FastifyBaseLogger);
    getServiceLogger().error({ sessionId: "sess-2" }, "post-boot failure");

    expect(fastifyError).toHaveBeenCalledWith({ sessionId: "sess-2" }, "post-boot failure");
    expect(consoleSpy).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });
});
