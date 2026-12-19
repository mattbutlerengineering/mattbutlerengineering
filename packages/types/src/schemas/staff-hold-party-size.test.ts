import { describe, it, expect } from "vitest";
import { CreateHoldBodySchema } from "./reservation-requests.js";

const BASE = { venueId: "venue_1", date: "2026-06-15", time: "2026-06-15T19:00:00Z" };

describe("CreateHoldBodySchema partySize cap", () => {
  // Booking rules (apps/hospitality/src/components/availability/booking-rules.ts
  // LIMITS.largestParty) let an operator configure "largest party online" up to
  // 100, same ceiling PublicHoldBodySchema accepts (#4979/#10510). This
  // staff-facing sibling still carries the old max(20) literal those PRs
  // replaced, so a staff dashboard or API caller creating a hold for a venue
  // configured above 20 hits a generic 400 for a party size the venue itself
  // allows.
  it("accepts a party size above 20 up to the venue-configurable ceiling of 100", () => {
    expect(CreateHoldBodySchema.safeParse({ ...BASE, partySize: 21 }).success).toBe(true);
    expect(CreateHoldBodySchema.safeParse({ ...BASE, partySize: 100 }).success).toBe(true);
  });

  it("still rejects a party size above the 100 ceiling", () => {
    expect(CreateHoldBodySchema.safeParse({ ...BASE, partySize: 101 }).success).toBe(false);
  });
});
