import { describe, it, expect } from "vitest";
import {
  STATUS_BADGE_VARIANT,
  formatReservationTime,
  specialRequestsText,
} from "./reservation-display.js";

describe("reservation-display", () => {
  describe("STATUS_BADGE_VARIANT", () => {
    it("maps PENDING to warning", () => {
      expect(STATUS_BADGE_VARIANT.PENDING).toBe("warning");
    });

    it("maps CONFIRMED to success", () => {
      expect(STATUS_BADGE_VARIANT.CONFIRMED).toBe("success");
    });

    it("maps CANCELLED to neutral", () => {
      expect(STATUS_BADGE_VARIANT.CANCELLED).toBe("neutral");
    });

    it("maps COMPLETED to neutral", () => {
      expect(STATUS_BADGE_VARIANT.COMPLETED).toBe("neutral");
    });

    it("maps NO_SHOW to error", () => {
      expect(STATUS_BADGE_VARIANT.NO_SHOW).toBe("error");
    });
  });

  describe("formatReservationTime", () => {
    it("formats an ISO datetime without zero-padded hours in en-US", () => {
      expect(formatReservationTime("2026-01-15T18:00:00Z", "en-US", "UTC")).toBe("6:00 PM");
      expect(formatReservationTime("2026-06-22T09:05:00Z", "en-US", "UTC")).toBe("9:05 AM");
    });

    it("formats times according to the given locale and time zone", () => {
      expect(formatReservationTime("2026-01-15T18:00:00Z", "en-GB", "UTC")).toBe("18:00");
      expect(formatReservationTime("2026-01-15T18:00:00Z", "fr-CA", "UTC")).toMatch(/18\s*h\s*00/);
    });
  });

  describe("specialRequestsText", () => {
    it.each([null, undefined, "", "   ", "\n\t "])("returns null for %j", (notes) => {
      expect(specialRequestsText(notes)).toBeNull();
    });

    it("trims the ends and keeps the interior line break", () => {
      expect(
        specialRequestsText(
          "  Our anniversary.\nWindow seat if you can, and she can't have tree nuts.  \n"
        )
      ).toBe("Our anniversary.\nWindow seat if you can, and she can't have tree nuts.");
    });

    it("keeps interior spaces as typed", () => {
      expect(specialRequestsText("a  b")).toBe("a  b");
    });

    it("returns untrusted text character for character", () => {
      const untrusted = `<script>alert(1)</script>\n<a href="https://x">x</a> &amp; "double" 'single'`;
      expect(specialRequestsText(untrusted)).toBe(untrusted);
    });
  });
});
