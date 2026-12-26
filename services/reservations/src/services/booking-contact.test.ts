import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./venue.js", () => ({ venueService: { getById: vi.fn() } }));

import { venueService } from "./venue.js";
import { invalidGuestPhoneReason, missingRequiredContact } from "./booking-contact.js";

function venueWith(settings: Record<string, unknown> | null): void {
  vi.mocked(venueService.getById).mockResolvedValueOnce({ settings } as never);
}

describe("missingRequiredContact", () => {
  beforeEach(() => vi.clearAllMocks());

  it("asks for nothing when the venue requires nothing", async () => {
    venueWith(null);
    expect(await missingRequiredContact("venue_1", {})).toBeNull();
  });

  it("treats a false or null setting as not required", async () => {
    venueWith({ requirePhone: false, requireEmail: null });
    expect(await missingRequiredContact("venue_1", {})).toBeNull();
  });

  it.each([undefined, "", "   "])("rejects a %j phone when a phone is required", async (phone) => {
    venueWith({ requirePhone: true });
    expect(
      await missingRequiredContact("venue_1", { guestEmail: "a@b.co", guestPhone: phone })
    ).toBe("This venue requires a phone number to book.");
  });

  it("rejects a missing email when an email is required", async () => {
    venueWith({ requireEmail: true });
    expect(await missingRequiredContact("venue_1", { guestPhone: "5551234567" })).toBe(
      "This venue requires an email address to book."
    );
  });

  it("names both when both are required and missing", async () => {
    venueWith({ requireEmail: true, requirePhone: true });
    expect(await missingRequiredContact("venue_1", {})).toBe(
      "This venue requires an email address and a phone number to book."
    );
  });

  it("accepts a booking that carries what is required", async () => {
    venueWith({ requireEmail: true, requirePhone: true });
    expect(
      await missingRequiredContact("venue_1", {
        guestEmail: "a@b.co",
        guestPhone: "5551234567",
      })
    ).toBeNull();
  });
});

describe("invalidGuestPhoneReason", () => {
  it.each([undefined, "", "   "])("accepts a %j phone as not given", (phone) => {
    expect(invalidGuestPhoneReason(phone)).toBeNull();
  });

  it("accepts a real-looking phone number", () => {
    expect(invalidGuestPhoneReason("555-123-4567")).toBeNull();
  });

  it("rejects a phone with fewer than 7 digits", () => {
    expect(invalidGuestPhoneReason("123")).toBe("Enter a valid phone number.");
  });

  it("ignores surrounding whitespace", () => {
    expect(invalidGuestPhoneReason("  5551234567  ")).toBeNull();
  });
});
