import { describe, it, expect } from "vitest";
import {
  REMEDY_TEXT_MAX_LENGTH,
  TONE_GUIDELINES_MAX_LENGTH,
  LATE_SEATING_THRESHOLD_MINUTES_MIN,
  LATE_SEATING_THRESHOLD_MINUTES_MAX,
  RemedyPolicySchema,
} from "./venue.js";
import { UpdateVenueBodySchema } from "./reservation-requests.js";

const FULL_POLICY = {
  lateSeatingThresholdMinutes: 20,
  lateSeatingRemedy: "Offer a complimentary round of drinks.",
  depositDisputeRemedy: "Refund the deposit in full and apologize.",
  generalRemedy: "Offer a 20% discount on the next visit.",
  toneGuidelines: "Warm, concise, no corporate language.",
};

describe("RemedyPolicySchema", () => {
  it("accepts a fully-populated policy", () => {
    expect(RemedyPolicySchema.parse(FULL_POLICY)).toEqual(FULL_POLICY);
  });

  it("accepts an empty policy — a venue with no policy set is valid", () => {
    expect(RemedyPolicySchema.parse({})).toEqual({});
  });

  it("rejects a threshold below the 1-minute floor", () => {
    expect(
      RemedyPolicySchema.safeParse({
        lateSeatingThresholdMinutes: LATE_SEATING_THRESHOLD_MINUTES_MIN - 1,
      }).success
    ).toBe(false);
    expect(
      RemedyPolicySchema.safeParse({
        lateSeatingThresholdMinutes: LATE_SEATING_THRESHOLD_MINUTES_MIN,
      }).success
    ).toBe(true);
  });

  it("rejects a threshold above the 240-minute ceiling", () => {
    expect(
      RemedyPolicySchema.safeParse({
        lateSeatingThresholdMinutes: LATE_SEATING_THRESHOLD_MINUTES_MAX + 1,
      }).success
    ).toBe(false);
    expect(
      RemedyPolicySchema.safeParse({
        lateSeatingThresholdMinutes: LATE_SEATING_THRESHOLD_MINUTES_MAX,
      }).success
    ).toBe(true);
  });

  it("rejects a non-integer threshold", () => {
    expect(RemedyPolicySchema.safeParse({ lateSeatingThresholdMinutes: 10.5 }).success).toBe(false);
  });

  it.each(["lateSeatingRemedy", "depositDisputeRemedy", "generalRemedy"] as const)(
    "rejects %s over the character cap",
    (field) => {
      const tooLong = "x".repeat(REMEDY_TEXT_MAX_LENGTH + 1);
      expect(RemedyPolicySchema.safeParse({ [field]: tooLong }).success).toBe(false);
      expect(RemedyPolicySchema.safeParse({ [field]: tooLong.slice(0, -1) }).success).toBe(true);
    }
  );

  it("rejects toneGuidelines over its character cap", () => {
    const tooLong = "x".repeat(TONE_GUIDELINES_MAX_LENGTH + 1);
    expect(RemedyPolicySchema.safeParse({ toneGuidelines: tooLong }).success).toBe(false);
    expect(RemedyPolicySchema.safeParse({ toneGuidelines: tooLong.slice(0, -1) }).success).toBe(
      true
    );
  });

  it("trims remedy text", () => {
    const parsed = RemedyPolicySchema.parse({ generalRemedy: "  Offer a discount.  " });
    expect(parsed.generalRemedy).toBe("Offer a discount.");
  });

  it("strips keys it does not declare", () => {
    const parsed = RemedyPolicySchema.parse({ ...FULL_POLICY, stripeSecretKey: "sk_live_nope" });
    expect(parsed).toEqual(FULL_POLICY);
  });
});

describe("UpdateVenueBodySchema.settings.remedyPolicy — the PATCH boundary", () => {
  it("accepts a settingsPatch carrying a remedy policy", () => {
    const parsed = UpdateVenueBodySchema.safeParse({
      settingsPatch: { remedyPolicy: FULL_POLICY },
    });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.settingsPatch?.remedyPolicy).toEqual(FULL_POLICY);
  });

  it("accepts clearing a remedy policy with null", () => {
    const parsed = UpdateVenueBodySchema.safeParse({
      settingsPatch: { remedyPolicy: null },
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects an invalid remedy policy at the PATCH boundary", () => {
    const parsed = UpdateVenueBodySchema.safeParse({
      settingsPatch: { remedyPolicy: { lateSeatingThresholdMinutes: -5 } },
    });
    expect(parsed.success).toBe(false);
  });

  it("still accepts arbitrary operational settings alongside the policy", () => {
    const parsed = UpdateVenueBodySchema.safeParse({
      settings: { maxPartySize: 12, remedyPolicy: FULL_POLICY },
    });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.settings).toEqual({
      maxPartySize: 12,
      remedyPolicy: FULL_POLICY,
    });
  });
});
