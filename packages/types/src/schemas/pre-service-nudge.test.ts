import { describe, expect, it } from "vitest";
import {
  MAX_NUDGES_PER_SERVICE,
  NUDGE_SIGNALS,
  PreServiceNudgeDismissRequestSchema,
  PreServiceNudgeReenableRequestSchema,
  PreServiceNudgeSchema,
  PreServiceNudgesResponseSchema,
} from "./pre-service-nudge.js";

describe("pre-service nudge schemas", () => {
  it("orders the signals by priority and caps a service at three", () => {
    expect(NUDGE_SIGNALS).toEqual(["overbooking", "vip_arrivals", "eighty_sixed_items"]);
    expect(MAX_NUDGES_PER_SERVICE).toBe(3);
  });

  it("accepts a typed nudge with or without a structured action and rejects unknown kinds", () => {
    const nudge = {
      signal: "vip_arrivals",
      serviceKey: "2026-12-19:svc-1",
      count: 2,
    };
    expect(PreServiceNudgeSchema.parse(nudge)).toEqual(nudge);
    const withAction = {
      ...nudge,
      action: { kind: "view_vip_arrivals", path: "/briefing" },
    };
    expect(PreServiceNudgeSchema.parse(withAction)).toEqual(withAction);
    expect(
      PreServiceNudgeSchema.safeParse({
        ...nudge,
        action: { kind: "unknown_action", path: "/briefing" },
      }).success
    ).toBe(false);
    expect(
      PreServiceNudgeSchema.safeParse({
        ...nudge,
        action: { kind: "view_vip_arrivals", path: "" },
      }).success
    ).toBe(false);
    expect(
      PreServiceNudgeSchema.safeParse({
        ...nudge,
        action: { kind: "view_vip_arrivals", path: "/" + "a".repeat(200) },
      }).success
    ).toBe(false);
    expect(PreServiceNudgeSchema.safeParse({ ...nudge, signal: "weather" }).success).toBe(false);
  });

  it("parses the response with the service and the suppressed signals", () => {
    const parsed = PreServiceNudgesResponseSchema.parse({
      serviceKey: null,
      nudges: [],
      suppressedSignals: ["eighty_sixed_items"],
    });
    expect(parsed.suppressedSignals).toEqual(["eighty_sixed_items"]);
  });

  it("requires venue, signal and service on a dismissal, and venue and signal on re-enable", () => {
    expect(
      PreServiceNudgeDismissRequestSchema.safeParse({ venueId: "v1", signal: "overbooking" })
        .success
    ).toBe(false);
    expect(
      PreServiceNudgeDismissRequestSchema.safeParse({
        venueId: "v1",
        signal: "overbooking",
        serviceKey: "2026-12-19:svc-1",
      }).success
    ).toBe(true);
    expect(
      PreServiceNudgeReenableRequestSchema.safeParse({ venueId: "v1", signal: "nope" }).success
    ).toBe(false);
  });
});
