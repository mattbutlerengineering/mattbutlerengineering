import { describe, expect, it, vi, beforeEach } from "vitest";

const { captureHandledError } = vi.hoisted(() => ({ captureHandledError: vi.fn() }));
vi.mock("@mbe/sentry/node", () => ({ captureHandledError }));

import { captureMcpToolError } from "./mcp-sentry.js";

describe("captureMcpToolError", () => {
  beforeEach(() => {
    captureHandledError.mockClear();
  });

  it("reports an unexpected error tagged with the tool", () => {
    const err = new Error("boom");

    captureMcpToolError(err, "get_menu");

    expect(captureHandledError).toHaveBeenCalledWith(err, { tool: "get_menu" });
  });

  it("adds the venue tag when a venueId is known", () => {
    const err = new Error("boom");

    captureMcpToolError(err, "get_menu", "venue-1");

    expect(captureHandledError).toHaveBeenCalledWith(err, {
      tool: "get_menu",
      venueId: "venue-1",
    });
  });

  it("never reports a refusal (expected 4xx) to Sentry", () => {
    const refusal = { problemDetails: { status: 404, detail: "Table not found" } };

    captureMcpToolError(refusal, "get_menu", "venue-1");

    expect(captureHandledError).not.toHaveBeenCalled();
  });

  it("still reports a 5xx failure, since refusalOf only covers 4xx", () => {
    const serverError = { problemDetails: { status: 500, detail: "boom" } };

    captureMcpToolError(serverError, "get_menu");

    expect(captureHandledError).toHaveBeenCalledWith(serverError, { tool: "get_menu" });
  });
});
