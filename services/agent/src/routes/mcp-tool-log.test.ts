import { describe, it, expect, vi } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { withoutErrorObjects } from "./mcp-call-log.js";

describe("withoutErrorObjects (ADR-052 O1, #11909)", () => {
  it("drops the err object but keeps the other fields and the message", () => {
    const error = vi.fn();
    const log = withoutErrorObjects({ error } as unknown as FastifyBaseLogger);
    log.error({ err: new Error("upstream said guest Ana Lopez"), venueId: "v1" }, "list failed");
    expect(error).toHaveBeenCalledWith({ venueId: "v1" }, "list failed");
  });

  it("passes calls with no err field through untouched", () => {
    const error = vi.fn();
    const log = withoutErrorObjects({ error } as unknown as FastifyBaseLogger);
    log.error({ status: 500, code: "x" }, "failed");
    expect(error).toHaveBeenCalledWith({ status: 500, code: "x" }, "failed");
  });
});
