import { describe, it, expect } from "vitest";
import { UpdateVenueBodySchema } from "./reservation-requests.js";
import { VenueSchema } from "./venue.js";

describe("UpdateVenueBodySchema deposit & cancellation policy (#12867)", () => {
  it("accepts a full valid deposit & cancellation policy payload", () => {
    const payload = {
      depositEnabled: true,
      depositType: "per_person" as const,
      depositAmountCents: 2500,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    };
    const parsed = UpdateVenueBodySchema.safeParse(payload);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toMatchObject(payload);
    }
  });

  it("accepts disabling deposits with null or zero fields", () => {
    const parsed = UpdateVenueBodySchema.safeParse({
      depositEnabled: false,
      depositType: null,
      depositAmountCents: 0,
      freeCancellationHours: 0,
      lateCancellationFeePercent: 0,
      noShowFeePercent: 0,
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts enabling deposits without providing depositAmountCents", () => {
    const parsed = UpdateVenueBodySchema.safeParse({
      depositEnabled: true,
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts flat deposit type and boundary values", () => {
    const parsed = UpdateVenueBodySchema.safeParse({
      depositEnabled: true,
      depositType: "flat",
      depositAmountCents: 100,
      freeCancellationHours: 168,
      lateCancellationFeePercent: 100,
      noShowFeePercent: 100,
    });
    expect(parsed.success).toBe(true);
  });

  it.each([
    [
      "depositEnabled true with depositAmountCents < 100",
      { depositEnabled: true, depositAmountCents: 99 },
    ],
    [
      "depositEnabled true with depositAmountCents = 0",
      { depositEnabled: true, depositAmountCents: 0 },
    ],
    [
      "depositEnabled true with depositAmountCents = null",
      { depositEnabled: true, depositAmountCents: null },
    ],
    ["depositEnabled true with depositType = null", { depositEnabled: true, depositType: null }],
    ["depositAmountCents above cap / INT4 overflow", { depositAmountCents: 2_147_483_648 }],
    ["depositAmountCents above max cap", { depositAmountCents: 100_000_001 }],
    ["negative depositAmountCents", { depositAmountCents: -1 }],
    ["non-integer depositAmountCents", { depositAmountCents: 12.5 }],
    ["unknown depositType", { depositType: "percentage" }],
    ["freeCancellationHours < 0", { freeCancellationHours: -1 }],
    ["freeCancellationHours > 168", { freeCancellationHours: 169 }],
    ["non-integer freeCancellationHours", { freeCancellationHours: 2.5 }],
    ["lateCancellationFeePercent < 0", { lateCancellationFeePercent: -1 }],
    ["lateCancellationFeePercent > 100", { lateCancellationFeePercent: 101 }],
    ["noShowFeePercent < 0", { noShowFeePercent: -5 }],
    ["noShowFeePercent > 100", { noShowFeePercent: 101 }],
  ])("rejects %s", (_label, payload) => {
    expect(UpdateVenueBodySchema.safeParse(payload).success).toBe(false);
  });
});

describe("VenueSchema deposit & cancellation policy fields (#12867)", () => {
  const baseVenue = {
    id: "v-1",
    venueGroupId: null,
    name: "Chez Panisse",
    slug: "chez-panisse",
    ianaTimezone: "America/Los_Angeles",
    currencyCode: "USD",
    operatingHours: null,
    settings: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  it("parses deposit policy fields when present", () => {
    const parsed = VenueSchema.parse({
      ...baseVenue,
      depositEnabled: true,
      depositType: "per_person",
      depositAmountCents: 2500,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    });
    expect(parsed.depositEnabled).toBe(true);
    expect(parsed.depositType).toBe("per_person");
    expect(parsed.depositAmountCents).toBe(2500);
    expect(parsed.freeCancellationHours).toBe(24);
    expect(parsed.lateCancellationFeePercent).toBe(50);
    expect(parsed.noShowFeePercent).toBe(100);
  });

  it("keeps deposit policy fields optional for backward compatibility", () => {
    const parsed = VenueSchema.parse(baseVenue);
    expect(parsed.depositEnabled).toBeUndefined();
  });
});
