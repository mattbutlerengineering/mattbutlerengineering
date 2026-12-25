import { describe, expect, it } from "vitest";
import {
  GUEST_FEEDBACK_COMMENT_MAX,
  PUBLIC_FEEDBACK_PATH,
  publicFeedbackEndpoints,
} from "./public-feedback.js";

describe("publicFeedbackEndpoints", () => {
  it("mounts GET and POST on the public token path", () => {
    expect(PUBLIC_FEEDBACK_PATH).toBe("/public/v1/feedback/:token");
    expect(publicFeedbackEndpoints.get.method).toBe("GET");
    expect(publicFeedbackEndpoints.submit.method).toBe("POST");
    expect(publicFeedbackEndpoints.get.path).toBe(PUBLIC_FEEDBACK_PATH);
    expect(publicFeedbackEndpoints.submit.path).toBe(PUBLIC_FEEDBACK_PATH);
  });

  it("body: rating 1..5, optional tags, comment max 2000", () => {
    const body = publicFeedbackEndpoints.submit.body;
    expect(body.safeParse({ rating: 5 }).success).toBe(true);
    expect(body.safeParse({ rating: 1, tags: ["service"], comment: "ok" }).success).toBe(true);
    expect(body.safeParse({ rating: 0 }).success).toBe(false);
    expect(body.safeParse({ rating: 6 }).success).toBe(false);
    expect(body.safeParse({ rating: 3.5 }).success).toBe(false);
    expect(
      body.safeParse({ rating: 3, comment: "x".repeat(GUEST_FEEDBACK_COMMENT_MAX) }).success
    ).toBe(true);
    expect(
      body.safeParse({ rating: 3, comment: "x".repeat(GUEST_FEEDBACK_COMMENT_MAX + 1) }).success
    ).toBe(false);
  });

  it("GET response carries no guest PII keys", () => {
    const res = publicFeedbackEndpoints.get.responses[200];
    const parsed = res.body.safeParse({
      data: { venueName: "Bistro", venueSlug: "bistro", visitDate: "2026-12-01", submitted: false },
    });
    expect(parsed.success).toBe(true);
    expect(Object.keys(parsed.success ? parsed.data.data : {}).sort()).toEqual([
      "submitted",
      "venueName",
      "venueSlug",
      "visitDate",
    ]);
  });
});
