import { describe, expect, it } from "vitest";
import { BriefingEntrySchema, BriefingStatusSchema } from "./briefing.js";

describe("BriefingStatusSchema", () => {
  it("accepts the two statuses the briefing service returns", () => {
    expect(BriefingStatusSchema.safeParse("PENDING").success).toBe(true);
    expect(BriefingStatusSchema.safeParse("CONFIRMED").success).toBe(true);
  });

  it("rejects a reservation status the briefing service never returns", () => {
    expect(BriefingStatusSchema.safeParse("CANCELLED").success).toBe(false);
    expect(BriefingStatusSchema.safeParse("COMPLETED").success).toBe(false);
    expect(BriefingStatusSchema.safeParse("NO_SHOW").success).toBe(false);
  });
});

describe("BriefingEntrySchema status field", () => {
  it("uses the narrow briefing status, not every ReservationStatus", () => {
    expect(BriefingEntrySchema.shape.status.safeParse("CANCELLED").success).toBe(false);
    expect(BriefingEntrySchema.shape.status.safeParse("PENDING").success).toBe(true);
  });
});
