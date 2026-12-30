import { describe, expect, it } from "vitest";
import { outcomeGuestMessage, outcomeOwnerId, outcomeOwnerWhere } from "./closure-outcome-link.js";

describe("outcomeOwnerWhere", () => {
  it("matches either the date-exception or the availability-block id for the venue", () => {
    expect(outcomeOwnerWhere("venue-1", "rule-1")).toEqual({
      venueId: "venue-1",
      OR: [{ dateExceptionId: "rule-1" }, { availabilityBlockId: "rule-1" }],
    });
  });
});

describe("outcomeOwnerId", () => {
  it("prefers the date-exception id when both are set", () => {
    expect(outcomeOwnerId({ dateExceptionId: "exc-1", availabilityBlockId: "block-1" })).toBe(
      "exc-1"
    );
  });

  it("falls back to the availability-block id", () => {
    expect(outcomeOwnerId({ dateExceptionId: null, availabilityBlockId: "block-1" })).toBe(
      "block-1"
    );
  });

  it("returns an empty string when neither owner is set", () => {
    expect(outcomeOwnerId({ dateExceptionId: null, availabilityBlockId: null })).toBe("");
  });
});

describe("outcomeGuestMessage", () => {
  it("prefers the date-exception's guest message when both are set", () => {
    expect(
      outcomeGuestMessage({
        dateException: { guestMessage: "We're closed for a private event." },
        availabilityBlock: { guestMessage: "Other message" },
      })
    ).toBe("We're closed for a private event.");
  });

  it("falls back to the availability-block's guest message", () => {
    expect(
      outcomeGuestMessage({
        dateException: null,
        availabilityBlock: { guestMessage: "Kitchen closed for maintenance." },
      })
    ).toBe("Kitchen closed for maintenance.");
  });

  it("returns null when neither owner has a guest message", () => {
    expect(
      outcomeGuestMessage({
        dateException: { guestMessage: null },
        availabilityBlock: null,
      })
    ).toBeNull();
  });
});
