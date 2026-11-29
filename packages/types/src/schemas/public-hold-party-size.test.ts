import { describe, it, expect } from "vitest";
import { PublicHoldBodySchema } from "./reservation-requests.js";

const BASE = { date: "2026-06-15", startTime: "19:00" };

describe("PublicHoldBodySchema partySize cap", () => {
  // Booking rules (apps/hospitality/src/components/availability/booking-rules.ts
  // LIMITS.largestParty) let an operator configure "largest party online" up to
  // 100, and the booking widget trusts that setting to decide whether a size is
  // online-bookable (DatePartySelector's isOverflowSelected). The public hold
  // route must accept any size up to that same ceiling, or a guest at a venue
  // configured above 20 hits a generic 400 the booking widget never warns them
  // about.
  it("accepts a party size above 20 up to the venue-configurable ceiling of 100", () => {
    expect(PublicHoldBodySchema.safeParse({ ...BASE, partySize: 21 }).success).toBe(true);
    expect(PublicHoldBodySchema.safeParse({ ...BASE, partySize: 100 }).success).toBe(true);
  });

  it("still rejects a party size above the 100 ceiling", () => {
    expect(PublicHoldBodySchema.safeParse({ ...BASE, partySize: 101 }).success).toBe(false);
  });
});
