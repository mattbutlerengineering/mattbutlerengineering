import { describe, expect, it } from "vitest";
import {
  displayClockTime,
  normalizeGuestRisk,
  normalizeReservationStatus,
} from "./booking-vocabulary";
import { enUS } from "../i18n/messages";
import { esMX } from "../i18n/locales/es-MX";
import { frCA } from "../i18n/locales/fr-CA";

describe("normalizeReservationStatus", () => {
  it.each(["No show", "no-show", "NO_SHOW", "  no show  ", "No-Show"])(
    "%j resolves to noShow with the error tone",
    (raw) => {
      expect(normalizeReservationStatus(raw)).toEqual({ key: "noShow", tone: "error" });
    }
  );

  it.each([
    ["PENDING", "pending", "warning"],
    ["confirmed", "confirmed", "success"],
    ["Cancelled", "cancelled", "error"],
    ["COMPLETED", "completed", "neutral"],
    ["seated", "seated", "neutral"],
  ] as const)("%j resolves to %s with the %s tone", (raw, key, tone) => {
    expect(normalizeReservationStatus(raw)).toEqual({ key, tone });
  });

  it.each(["", "   ", "WAITLISTED", "on its way"])(
    "%j is unknown: no key and the neutral tone",
    (raw) => {
      expect(normalizeReservationStatus(raw)).toEqual({ key: undefined, tone: "neutral" });
    }
  );
});

describe("normalizeGuestRisk", () => {
  it.each([
    ["risky", "risky", "error"],
    ["STANDARD", "standard", "warning"],
    [" Trusted ", "trusted", "neutral"],
  ] as const)("%j resolves to %s with the %s tone", (raw, key, tone) => {
    expect(normalizeGuestRisk(raw)).toEqual({ key, tone });
  });

  it.each(["", "vip", "high-risk"])("%j is unknown: no key and the neutral tone", (raw) => {
    expect(normalizeGuestRisk(raw)).toEqual({ key: undefined, tone: "neutral" });
  });
});

// Live chat batch 8 (F30): the agent's localTime is 24-hour "HH:mm", and the chat
// showed "09:00" and "20:30" to an en-US host.
describe("displayClockTime", () => {
  it("formats a 24-hour HH:mm in the locale's clock", () => {
    expect(displayClockTime("09:26", "en-US")).toMatch(/^9:26\sAM$/);
    expect(displayClockTime("20:30", "en-US")).toMatch(/^8:30\sPM$/);
    expect(displayClockTime("20:30", "es-MX")).toMatch(/^8:30\s?p\.?\s?m\.?$/);
    expect(displayClockTime("20:30", "fr-CA")).toMatch(/^20\sh\s30$/);
  });

  // F38 (live batch 11): the model copied the tool's "2026-10-16 09:26" into the row time text.
  it("formats a venue-local date and time as a localized date plus clock", () => {
    for (const raw of ["2026-10-16 09:26", "2026-10-16T09:26", "2026-10-16T09:26:00"]) {
      expect(displayClockTime(raw, "en-US")).toMatch(/^Oct 16,?\s(at\s)?9:26\sAM$/);
    }
    expect(displayClockTime("2026-11-02 19:30", "en-US")).toMatch(/Nov 2.*7:30\sPM$/);
    expect(displayClockTime("2026-11-02 19:30", "fr-CA")).toMatch(/2 nov.*19\sh\s30$/);
  });

  // Live batch 14 (14.5): the model wrote the date in words and left the clock 24-hour.
  it("formats a 24-hour clock that follows a date the model wrote in words", () => {
    expect(displayClockTime("Nov 3, 21:15", "en-US")).toMatch(/^Nov 3, 9:15\sPM$/);
    expect(displayClockTime("Oct 16 09:26", "en-US")).toMatch(/^Oct 16 9:26\sAM$/);
    expect(displayClockTime("3 nov, 21:15", "es-MX")).toMatch(/^3 nov, 9:15\s?p\.?\s?m\.?$/);
    expect(displayClockTime("3 nov., 21:15", "fr-CA")).toMatch(/^3 nov\., 21\sh\s15$/);
  });

  it("leaves a clock that does not follow a date in words as written", () => {
    for (const raw of [
      "17:00 - 22:00",
      "17:00 to 22:00",
      "Wait 01:30",
      "Table 12 21:15",
      "Nov 3, 17:00 - 22:00",
    ]) {
      expect(displayClockTime(raw, "en-US")).toBe(raw);
    }
  });

  it("reads a long or yearly date in words before the clock", () => {
    expect(displayClockTime("Tue, November 3, 2026, 21:15", "en-US")).toMatch(/2026, 9:15\sPM$/);
    expect(displayClockTime("Nov 3 at 21:15", "en-US")).toMatch(/^Nov 3 at 9:15\sPM$/);
    expect(displayClockTime("3 de noviembre, 21:15", "es-MX")).toMatch(/9:15\s?p/);
    expect(displayClockTime("3 décembre à 21:15", "fr-CA")).toMatch(/à 21\sh\s15$/);
  });

  it("reads ordinal days and a Spanish 'de' before the year", () => {
    expect(displayClockTime("1er décembre à 21:15", "fr-CA")).toMatch(/à 21\sh\s15$/);
    expect(displayClockTime("1 de diciembre de 2026 a las 21:15", "es-MX")).toMatch(/9:15\s?p/);
    expect(displayClockTime("3 de noviembre de 2026, 21:15", "es-MX")).toMatch(/9:15\s?p/);
    expect(displayClockTime("Nov 3rd, 21:15", "en-US")).toMatch(/^Nov 3rd, 9:15\sPM$/);
  });

  it("passes datetimes it cannot read as venue-local through unchanged", () => {
    for (const raw of [
      "2026-13-16 09:26",
      "2026-02-30 09:26",
      "2026-10-16T09:26Z",
      "2026-10-16 09:26+02:00",
    ]) {
      expect(displayClockTime(raw, "en-US")).toBe(raw);
    }
  });

  it("passes display text that is not a bare HH:mm through unchanged", () => {
    for (const raw of ["7:30 PM", "24:00", "9:5", "noon", ""]) {
      expect(displayClockTime(raw, "en-US")).toBe(raw);
    }
  });
});

// Mirrors apps/hospitality `STATUS_BADGE_VARIANT` and `getRiskVariant`; the app's
// reservation-display test pins the same literals, so drift on either side fails a test.
describe("tone tables mirror the hospitality dashboard", () => {
  it.each([
    ["PENDING", "warning"],
    ["CONFIRMED", "success"],
    ["CANCELLED", "error"],
    ["COMPLETED", "neutral"],
    ["NO_SHOW", "error"],
    ["SEATED", "neutral"],
  ] as const)("status %s has the %s tone", (raw, tone) => {
    expect(normalizeReservationStatus(raw).tone).toBe(tone);
  });

  it.each([
    ["risky", "error"],
    ["standard", "warning"],
    ["trusted", "neutral"],
  ] as const)("risk %s has the %s tone", (raw, tone) => {
    expect(normalizeGuestRisk(raw).tone).toBe(tone);
  });
});

describe("NO_SHOW wording", () => {
  it.each([
    ["en-US", enUS],
    ["es-MX", esMX],
    ["fr-CA", frCA],
  ])("%s reads the same on a reservation chip and a timeline bar", (_name, messages) => {
    expect(messages.tapeChart.statusLabels.noShow).toBe(messages.reservationStatus.noShow);
  });
});
