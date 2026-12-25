import { describe, expect, it } from "vitest";
import {
  REMEDY_LATE_SEATING_THRESHOLD_MAX,
  REMEDY_LATE_SEATING_THRESHOLD_MIN,
  REMEDY_POLICY_TEXT_MAX_LENGTH,
  RemedyPolicySchema,
} from "./venue.js";
import { CreateVenueBodySchema, UpdateVenueBodySchema } from "./reservation-requests.js";

describe("RemedyPolicySchema (#13686)", () => {
  it("accepts a full structured remedy policy and trims text fields", () => {
    const parsed = RemedyPolicySchema.safeParse({
      lateSeatingThresholdMinutes: 20,
      lateSeatingRemedy: "  Offer complimentary dessert  ",
      depositDisputeRemedy: "Refund when cancellation reason was venue-side",
      generalRemedy: "Invite guest back for a chef's welcome drink",
      toneGuidelines: "Warm, factual, no over-promising",
    });

    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({
      lateSeatingThresholdMinutes: 20,
      lateSeatingRemedy: "Offer complimentary dessert",
      depositDisputeRemedy: "Refund when cancellation reason was venue-side",
      generalRemedy: "Invite guest back for a chef's welcome drink",
      toneGuidelines: "Warm, factual, no over-promising",
    });
  });

  it("accepts an empty or partial policy", () => {
    expect(RemedyPolicySchema.safeParse({}).success).toBe(true);
    expect(RemedyPolicySchema.safeParse({ lateSeatingThresholdMinutes: 0 }).success).toBe(true);
  });

  it("rejects out-of-range or non-integer lateSeatingThresholdMinutes", () => {
    expect(
      RemedyPolicySchema.safeParse({
        lateSeatingThresholdMinutes: REMEDY_LATE_SEATING_THRESHOLD_MIN - 1,
      }).success
    ).toBe(false);
    expect(
      RemedyPolicySchema.safeParse({
        lateSeatingThresholdMinutes: REMEDY_LATE_SEATING_THRESHOLD_MAX + 1,
      }).success
    ).toBe(false);
    expect(RemedyPolicySchema.safeParse({ lateSeatingThresholdMinutes: 15.5 }).success).toBe(false);
  });

  it("rejects policy text longer than REMEDY_POLICY_TEXT_MAX_LENGTH", () => {
    const over = "x".repeat(REMEDY_POLICY_TEXT_MAX_LENGTH + 1);
    expect(RemedyPolicySchema.safeParse({ lateSeatingRemedy: over }).success).toBe(false);
    expect(RemedyPolicySchema.safeParse({ depositDisputeRemedy: over }).success).toBe(false);
    expect(RemedyPolicySchema.safeParse({ generalRemedy: over }).success).toBe(false);
    expect(RemedyPolicySchema.safeParse({ toneGuidelines: over }).success).toBe(false);
  });

  it("validates remedyPolicy on venue create settings and update settingsPatch (including null clear)", () => {
    expect(
      CreateVenueBodySchema.safeParse({
        name: "Bistro",
        slug: "bistro",
        ianaTimezone: "America/Los_Angeles",
        settings: { remedyPolicy: { lateSeatingThresholdMinutes: 15 } },
      }).success
    ).toBe(true);

    expect(
      CreateVenueBodySchema.safeParse({
        name: "Bistro",
        slug: "bistro",
        ianaTimezone: "America/Los_Angeles",
        settings: { remedyPolicy: { lateSeatingThresholdMinutes: 999 } },
      }).success
    ).toBe(false);

    expect(
      UpdateVenueBodySchema.safeParse({
        settingsPatch: { remedyPolicy: { generalRemedy: "Follow up personally" } },
      }).success
    ).toBe(true);

    expect(
      UpdateVenueBodySchema.safeParse({
        settingsPatch: { remedyPolicy: null },
      }).success
    ).toBe(true);
  });
});
