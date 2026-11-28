import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockCaptureUserFeedback, mockIsSentryActive } = vi.hoisted(() => ({
  mockCaptureUserFeedback: vi.fn(),
  mockIsSentryActive: vi.fn(),
}));

vi.mock("@mbe/sentry/node", () => ({
  captureUserFeedback: mockCaptureUserFeedback,
  isSentryActive: mockIsSentryActive,
}));

import {
  buildFeedbackReport,
  feedbackBodySchema,
  isFeedbackConfigured,
  sendFeedbackToSentry,
} from "./feedback-issue.js";

const BODY = feedbackBodySchema.parse({
  type: "idea",
  message: "Let me pin a table to a server.",
  context: { app: "hospitality", route: "/floor", viewport: "800x600", version: "dev" },
});

describe("buildFeedbackReport", () => {
  it("maps the body and user id onto a message plus low-cardinality tags", () => {
    expect(buildFeedbackReport(BODY, "u1")).toEqual({
      message: "Let me pin a table to a server.",
      email: undefined,
      tags: {
        feedbackType: "idea",
        app: "hospitality",
        route: "/floor",
        viewport: "800x600",
        version: "dev",
        userId: "u1",
      },
    });
  });
});

describe("sendFeedbackToSentry / isFeedbackConfigured", () => {
  beforeEach(() => {
    mockCaptureUserFeedback.mockReset();
    mockIsSentryActive.mockReset();
  });

  it("hands the report to the Sentry feedback capture", () => {
    const report = buildFeedbackReport(BODY, "u1");
    sendFeedbackToSentry(report);
    expect(mockCaptureUserFeedback).toHaveBeenCalledWith(report);
  });

  it("is configured exactly when Sentry is initialised", () => {
    mockIsSentryActive.mockReturnValue(false);
    expect(isFeedbackConfigured()).toBe(false);
    mockIsSentryActive.mockReturnValue(true);
    expect(isFeedbackConfigured()).toBe(true);
  });
});
