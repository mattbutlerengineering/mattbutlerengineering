import { describe, it, expect } from "vitest";
import { ModifyReservationBodySchema } from "./reservation-requests.js";

describe("ModifyReservationBodySchema partySize cap", () => {
  // ChangeBookingDialog (apps/hospitality/src/components/manage-reservation/ChangeBookingDialog.tsx)
  // passes `maxPartySize={null}` to DatePartySelector whenever the venue has not configured
  // guestMaxPartySizeChange, which disables the "call the venue" overflow warning entirely — a
  // guest can reach partySize 21 with a single click on DatePartySelector's own overflow button.
  // useChangeBooking's selectSlot then holds that slot via the public create route
  // (PublicHoldBodySchema, capped at 100 per #10510) and succeeds, so confirm() is this route's
  // only remaining gate: it must accept the same ceiling or the guest hits a generic 400 after
  // already being told (by the UI) that their slot was held.
  it("accepts a party size above 20 up to the venue-configurable ceiling of 100", () => {
    expect(ModifyReservationBodySchema.safeParse({ partySize: 21 }).success).toBe(true);
    expect(ModifyReservationBodySchema.safeParse({ partySize: 100 }).success).toBe(true);
  });

  it("still rejects a party size above the 100 ceiling", () => {
    expect(ModifyReservationBodySchema.safeParse({ partySize: 101 }).success).toBe(false);
  });
});
