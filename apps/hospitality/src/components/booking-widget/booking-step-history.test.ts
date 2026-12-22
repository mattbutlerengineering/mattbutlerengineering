import { describe, expect, it } from "vitest";
import {
  BOOKING_STEP_PARAM,
  bookingHistoryUrl,
  readBookingHistoryStep,
  resolveHistoryStep,
  resolveInitialHistoryStep,
  type BookingHistoryStep,
} from "./booking-step-history.js";

describe("booking-step-history", () => {
  it("reads a known step from the search string and ignores unknown values", () => {
    expect(readBookingHistoryStep("?step=time-slot")).toBe("time-slot");
    expect(readBookingHistoryStep("?member=tok&step=guest-details")).toBe("guest-details");
    expect(readBookingHistoryStep("?step=not-a-step")).toBeNull();
    expect(readBookingHistoryStep("")).toBeNull();
  });

  it("writes the step into the URL without dropping existing query params", () => {
    const next = bookingHistoryUrl(
      "https://example.test/hospitality/book/demo-bistro?member=tok&src=direct",
      "time-slot"
    );
    const url = new URL(next);
    expect(url.searchParams.get("member")).toBe("tok");
    expect(url.searchParams.get("src")).toBe("direct");
    expect(url.searchParams.get(BOOKING_STEP_PARAM)).toBe("time-slot");
  });

  it("omits the step param on the first step so a fresh booking URL stays clean", () => {
    const next = bookingHistoryUrl(
      "https://example.test/hospitality/book/demo-bistro?step=time-slot&member=tok",
      "date-party"
    );
    const url = new URL(next);
    expect(url.searchParams.get(BOOKING_STEP_PARAM)).toBeNull();
    expect(url.searchParams.get("member")).toBe("tok");
  });

  it("falls a later-step URL back to the first valid step when the session cannot support it", () => {
    expect(
      resolveInitialHistoryStep("guest-details", {
        hold: false,
        reservation: false,
        payment: false,
        tableChoice: false,
      })
    ).toBe("date-party");
    expect(
      resolveHistoryStep("payment", {
        hold: true,
        reservation: false,
        payment: false,
        tableChoice: false,
      })
    ).toBe("guest-details");
    expect(
      resolveInitialHistoryStep("confirmation", {
        hold: false,
        reservation: false,
        payment: false,
        tableChoice: false,
      })
    ).toBe("date-party");
  });

  it("does not keep a confirmed booking on screen when Back requests an earlier step", () => {
    expect(
      resolveHistoryStep("time-slot", {
        hold: false,
        reservation: true,
        payment: false,
        tableChoice: false,
      })
    ).toBe("time-slot");
  });

  it("keeps a requested step when the session can show it", () => {
    const session = {
      hold: true,
      reservation: false,
      payment: true,
      tableChoice: true,
    };
    const steps: BookingHistoryStep[] = [
      "date-party",
      "time-slot",
      "table-choice",
      "guest-details",
      "payment",
    ];
    for (const step of steps) {
      expect(resolveHistoryStep(step, session)).toBe(step);
    }
  });
});
