import { describe, it, expect, vi } from "vitest";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Guest } from "@mbe/types";
import { GUEST_CHECKOUT_TOKEN_HEADER } from "@mbe/types";

const { mockVerifyGuestCheckoutToken } = vi.hoisted(() => ({
  mockVerifyGuestCheckoutToken: vi.fn(),
}));

vi.mock("../services/guest-checkout-token.js", () => ({
  verifyGuestCheckoutToken: mockVerifyGuestCheckoutToken,
}));

import { checkoutDetails, readCheckoutGuest, sendInvalidGuestLink } from "./checkout-guest.js";

const VENUE_ID = "venue-1";
const HOLD_ID = "hold-1";

function requestWithHeader(header: string | string[] | undefined, getById = vi.fn()) {
  return {
    headers: header === undefined ? {} : { [GUEST_CHECKOUT_TOKEN_HEADER]: header },
    server: { services: { guestService: { getById } } },
  } as unknown as FastifyRequest;
}

describe("readCheckoutGuest", () => {
  it("is an ordinary anonymous booking when no token header is sent", async () => {
    const result = await readCheckoutGuest(requestWithHeader(undefined), {
      venueId: VENUE_ID,
      holdId: HOLD_ID,
    });

    expect(result).toEqual({ invalid: false, guest: null });
    expect(mockVerifyGuestCheckoutToken).not.toHaveBeenCalled();
  });

  it("is invalid when the header arrives as an array, never downgraded to anonymous", async () => {
    const result = await readCheckoutGuest(requestWithHeader(["a", "b"]), {
      venueId: VENUE_ID,
      holdId: HOLD_ID,
    });

    expect(result).toEqual({ invalid: true });
    expect(mockVerifyGuestCheckoutToken).not.toHaveBeenCalled();
  });

  it("is invalid when the token does not verify for this venue and hold", async () => {
    mockVerifyGuestCheckoutToken.mockReturnValueOnce({ valid: false });

    const result = await readCheckoutGuest(requestWithHeader("bad-token"), {
      venueId: VENUE_ID,
      holdId: HOLD_ID,
    });

    expect(result).toEqual({ invalid: true });
    expect(mockVerifyGuestCheckoutToken).toHaveBeenCalledWith("bad-token", {
      venueId: VENUE_ID,
      holdId: HOLD_ID,
    });
  });

  it("is invalid when the verified guest no longer exists", async () => {
    mockVerifyGuestCheckoutToken.mockReturnValueOnce({ valid: true, guestId: "guest-1" });
    const getById = vi.fn().mockResolvedValue(null);

    const result = await readCheckoutGuest(requestWithHeader("good-token", getById), {
      venueId: VENUE_ID,
      holdId: HOLD_ID,
    });

    expect(getById).toHaveBeenCalledWith("guest-1");
    expect(result).toEqual({ invalid: true });
  });

  it("is invalid when the verified guest belongs to a different venue", async () => {
    mockVerifyGuestCheckoutToken.mockReturnValueOnce({ valid: true, guestId: "guest-1" });
    const getById = vi.fn().mockResolvedValue({ id: "guest-1", venueId: "other-venue" });

    const result = await readCheckoutGuest(requestWithHeader("good-token", getById), {
      venueId: VENUE_ID,
      holdId: HOLD_ID,
    });

    expect(result).toEqual({ invalid: true });
  });

  it("returns the guest when the token verifies for this venue", async () => {
    mockVerifyGuestCheckoutToken.mockReturnValueOnce({ valid: true, guestId: "guest-1" });
    const guest = { id: "guest-1", venueId: VENUE_ID, name: "Pat" };
    const getById = vi.fn().mockResolvedValue(guest);

    const result = await readCheckoutGuest(requestWithHeader("good-token", getById), {
      venueId: VENUE_ID,
      holdId: HOLD_ID,
    });

    expect(result).toEqual({ invalid: false, guest });
  });
});

const RECORD: Guest = {
  id: "guest-1",
  venueId: VENUE_ID,
  email: "record@example.com",
  phone: "555-0100",
  name: "Record Name",
  notes: null,
  visitCount: 1,
  noShowCount: 0,
  riskScore: "standard",
  lifetimeSpend: null,
} as Guest;

describe("checkoutDetails", () => {
  it("uses only what was typed when there is no guest record", () => {
    const result = checkoutDetails(null, { name: "Walk In", email: "typed@example.com" });

    expect(result).toEqual({ fromRecord: false, name: "Walk In", email: "typed@example.com" });
  });

  it("uses only what was typed when a typed email fills a gap the record has", () => {
    const record = { ...RECORD, email: null };

    const result = checkoutDetails(record, { email: "typed@example.com", phone: "555-9999" });

    expect(result).toEqual({
      fromRecord: false,
      email: "typed@example.com",
      phone: "555-9999",
    });
  });

  it("uses only what was typed when a typed phone fills a gap the record has", () => {
    const record = { ...RECORD, phone: null };

    const result = checkoutDetails(record, { phone: "555-9999" });

    expect(result).toEqual({ fromRecord: false, phone: "555-9999" });
  });

  it("uses the record, never a mix, when the record already has email and phone", () => {
    const result = checkoutDetails(RECORD, { name: "Ignored", email: "ignored@example.com" });

    expect(result).toEqual({
      fromRecord: true,
      name: "Record Name",
      email: "record@example.com",
      phone: "555-0100",
    });
  });

  it("falls back to the typed name only when the record has none", () => {
    const record = { ...RECORD, name: "" };

    const result = checkoutDetails(record, { name: "Typed Name" });

    expect(result).toEqual({
      fromRecord: true,
      name: "Typed Name",
      email: "record@example.com",
      phone: "555-0100",
    });
  });
});

describe("sendInvalidGuestLink", () => {
  it("replies 403 with the GUEST_LINK_INVALID problem code", () => {
    const send = vi.fn().mockReturnThis();
    const reply = { status: vi.fn().mockReturnValue({ send }) } as unknown as FastifyReply;

    sendInvalidGuestLink(reply);

    expect(reply.status).toHaveBeenCalledWith(403);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 403, code: "GUEST_LINK_INVALID" })
    );
  });
});
