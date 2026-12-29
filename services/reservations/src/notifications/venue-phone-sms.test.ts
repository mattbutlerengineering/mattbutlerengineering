import { describe, expect, it, vi } from "vitest";
import { runWithVenueContext } from "../services/venue-context-store.js";
import type { SmsPort } from "./sms-port.js";
import { withVenuePhoneCountry } from "./venue-phone-sms.js";

function makeInner() {
  return {
    sendClosureNotice: vi.fn().mockResolvedValue(undefined),
    sendTimeUpgradeNotice: vi.fn().mockResolvedValue({ providerMessageId: "m1" }),
    sendBookingReminder: vi.fn().mockResolvedValue(undefined),
    sendWaitlistUpdate: vi.fn().mockResolvedValue(undefined),
    sendWinbackMessage: vi.fn().mockResolvedValue(undefined),
    sendWaitlistAdded: vi.fn().mockResolvedValue(undefined),
    sendWaitlistPositionUpdate: vi.fn().mockResolvedValue(undefined),
    sendWaitlistTableReady: vi.fn().mockResolvedValue(undefined),
    sendTimeWaitlistOffer: vi.fn().mockResolvedValue(undefined),
  } satisfies SmsPort;
}

describe("withVenuePhoneCountry (#14721)", () => {
  it("adds the venue's country code to the number a text goes to", async () => {
    const inner = makeInner();
    const resolve = vi.fn().mockResolvedValue("GB");
    const sms = withVenuePhoneCountry(inner, resolve);
    await runWithVenueContext("v1", () =>
      sms.sendWaitlistTableReady({ guestPhone: "07700 900123", guestName: null })
    );
    expect(resolve).toHaveBeenCalledWith("v1");
    expect(inner.sendWaitlistTableReady).toHaveBeenCalledWith({
      guestPhone: "+447700900123",
      guestName: null,
    });
  });

  it("covers the `to` of closure and time-upgrade texts", async () => {
    const inner = makeInner();
    const sms = withVenuePhoneCountry(inner, async () => "US");
    await runWithVenueContext("v1", async () => {
      await sms.sendClosureNotice({ to: "(555) 123-4567", body: "b" });
      await sms.sendTimeUpgradeNotice!({ to: "(555) 123-4567", body: "b" });
    });
    expect(inner.sendClosureNotice).toHaveBeenCalledWith({ to: "+15551234567", body: "b" });
    expect(inner.sendTimeUpgradeNotice).toHaveBeenCalledWith({ to: "+15551234567", body: "b" });
  });

  it("sends the number as typed when no venue is in context or it has no country", async () => {
    const inner = makeInner();
    const resolve = vi.fn().mockResolvedValue(null);
    const sms = withVenuePhoneCountry(inner, resolve);
    await sms.sendWaitlistAdded({
      guestPhone: "07700 900123",
      guestName: null,
      position: 1,
      estimatedWaitMinutes: null,
    });
    expect(resolve).not.toHaveBeenCalled();
    await runWithVenueContext("v1", () =>
      sms.sendWaitlistAdded({
        guestPhone: "07700 900123",
        guestName: null,
        position: 1,
        estimatedWaitMinutes: null,
      })
    );
    // No context: untouched. No country: the digits as typed, as `normalizeGuestPhone` keeps them.
    expect(inner.sendWaitlistAdded).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ guestPhone: "07700 900123" })
    );
    expect(inner.sendWaitlistAdded).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ guestPhone: "07700900123" })
    );
  });

  it("sends as typed when the venue lookup fails", async () => {
    const inner = makeInner();
    const sms = withVenuePhoneCountry(inner, async () => {
      throw new Error("db down");
    });
    await runWithVenueContext("v1", () =>
      sms.sendWinbackMessage({
        guestPhone: "07700 900123",
        guestName: null,
        venueName: "V",
        manageBaseUrl: "u",
      })
    );
    expect(inner.sendWinbackMessage).toHaveBeenCalledWith(
      expect.objectContaining({ guestPhone: "07700 900123" })
    );
  });

  it("omits optional methods the inner port lacks", () => {
    const { sendTimeUpgradeNotice: _a, sendTimeWaitlistOffer: _b, ...rest } = makeInner();
    const sms = withVenuePhoneCountry(rest, async () => null);
    expect(sms.sendTimeUpgradeNotice).toBeUndefined();
    expect(sms.sendTimeWaitlistOffer).toBeUndefined();
  });
});
