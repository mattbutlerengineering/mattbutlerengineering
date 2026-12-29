import { describe, expect, it } from "vitest";
import { TABLE_NOT_IN_VENUE_DETAIL } from "./table-venue.js";
import { refusalDetail, refused, type BookingRefusal } from "./booking-refusal.js";

type Fixed = Exclude<BookingRefusal, { detail: string } | { kind: "gate_rejected" }>;

describe("refusalDetail", () => {
  it("passes a detail-carrying refusal's own detail through unchanged", () => {
    expect(refusalDetail({ kind: "invalid_request", detail: "party size must be positive" })).toBe(
      "party size must be positive"
    );
    expect(refusalDetail({ kind: "unavailable", detail: "table already held" })).toBe(
      "table already held"
    );
    expect(refusalDetail({ kind: "party_does_not_fit", detail: "no table seats 12" })).toBe(
      "no table seats 12"
    );
  });

  it.each([
    ["table_not_in_venue", TABLE_NOT_IN_VENUE_DETAIL],
    ["venue_not_found", "Venue not found"],
    ["reservation_not_found", "Reservation not found"],
    ["waitlist_party_not_waiting", "Waitlist party is no longer waiting"],
    ["hold_not_found", "Hold not found"],
    ["hold_session_mismatch", "Session ID does not match the hold"],
    ["hold_expired", "Hold has expired"],
    ["payment_required", "The deposit must be authorised before this booking can be confirmed"],
    ["member_required", "A valid member link for this email is required to book this time"],
    ["member_cap_reached", "This member has reached the weekly limit for early bookings"],
    [
      "member_suspended",
      "Early booking is paused for this member; please book in the public window",
    ],
  ] as const)("%s answers its fixed detail sentence, not just some string", (kind, detail) => {
    expect(refusalDetail({ kind } as Fixed)).toBe(detail);
  });
});

describe("refused", () => {
  it("wraps a refusal in the shared failure shape", () => {
    const refusal: BookingRefusal = { kind: "venue_not_found" };
    expect(refused(refusal)).toEqual({ success: false, refusal });
  });
});
