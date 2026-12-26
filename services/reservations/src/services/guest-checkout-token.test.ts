import { describe, expect, it } from "vitest";
import { generateManageToken, verifyManageToken } from "../routes/public-reservations.js";
import {
  GUEST_CHECKOUT_TOKEN_MAX_TTL_MS,
  generateGuestCheckoutToken,
  verifyGuestCheckoutToken,
} from "./guest-checkout-token.js";

const NOW = Date.parse("2026-06-15T18:00:00Z");
const MINUTE = 60_000;
const BINDING = { venueId: "venue_1", holdId: "hold_1" };
const holdExpiresAt = new Date(NOW + 10 * MINUTE).toISOString();

const mint = (expires: string = holdExpiresAt) =>
  generateGuestCheckoutToken({ ...BINDING, guestId: "guest_1" }, expires, NOW);

describe("guest checkout token", () => {
  it("names the guest for the venue and hold it was minted for", () => {
    expect(verifyGuestCheckoutToken(mint(), BINDING, NOW)).toEqual({
      valid: true,
      guestId: "guest_1",
    });
  });

  it.each([
    ["another venue", { venueId: "venue_2", holdId: "hold_1" }],
    ["another hold", { venueId: "venue_1", holdId: "hold_2" }],
  ])("is refused for %s", (_label, binding) => {
    expect(verifyGuestCheckoutToken(mint(), binding, NOW)).toEqual({ valid: false });
  });

  it("outlives the one payment extension of its hold, and no longer", () => {
    const token = mint();
    expect(verifyGuestCheckoutToken(token, BINDING, NOW + 19 * MINUTE).valid).toBe(true);
    expect(verifyGuestCheckoutToken(token, BINDING, NOW + 20 * MINUTE).valid).toBe(false);
  });

  it("is capped however long the hold claims to live", () => {
    const token = mint(new Date(NOW + 30 * 24 * 60 * MINUTE).toISOString());
    const past = NOW + GUEST_CHECKOUT_TOKEN_MAX_TTL_MS;
    expect(verifyGuestCheckoutToken(token, BINDING, past).valid).toBe(false);
  });

  it("is expired at once when the hold's expiry is unreadable", () => {
    expect(verifyGuestCheckoutToken(mint("not-a-date"), BINDING, NOW).valid).toBe(false);
  });

  it("is refused when the payload or signature is altered", () => {
    const [prefix, payload, signature] = mint().split(".") as [string, string, string];
    const fields = JSON.parse(Buffer.from(payload, "base64url").toString()) as unknown[];
    const forged = Buffer.from(
      JSON.stringify(fields.map((f) => (f === "guest_1" ? "guest_2" : f)))
    ).toString("base64url");

    expect(verifyGuestCheckoutToken(`${prefix}.${forged}.${signature}`, BINDING, NOW).valid).toBe(
      false
    );
    expect(verifyGuestCheckoutToken(`${prefix}.${payload}.00`, BINDING, NOW).valid).toBe(false);
    expect(verifyGuestCheckoutToken("", BINDING, NOW).valid).toBe(false);
    expect(verifyGuestCheckoutToken("gc1.x", BINDING, NOW).valid).toBe(false);
  });

  it("is not interchangeable with a manage token", () => {
    expect(verifyManageToken(mint()).valid).toBe(false);
    const manage = generateManageToken("res_1", "guest@example.com");
    expect(verifyGuestCheckoutToken(manage, BINDING, NOW).valid).toBe(false);
  });
});
