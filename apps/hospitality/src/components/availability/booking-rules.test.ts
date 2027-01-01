import { describe, expect, it } from "vitest";
import {
  bookingRulesPatch,
  invalidBookingRules,
  toBookingRulesForm,
  withBookingRules,
} from "./booking-rules.js";

const form = (
  daysAhead = "",
  noticeHours = "",
  largestParty = "",
  pacingCovers = "",
  pacingMinutes = "",
  bookingLength = ""
) => ({
  daysAhead,
  noticeHours,
  largestParty,
  bookingLength,
  pacingCovers,
  pacingMinutes,
});

describe("booking rules", () => {
  it("reads the stored rules as text, and an unset one as empty", () => {
    expect(toBookingRulesForm({ maxAdvanceBooking: 60, maxPartySize: 10 })).toEqual(
      form("60", "", "10")
    );
    expect(toBookingRulesForm(null)).toEqual(form());
  });

  it("writes the rules and keeps every other setting, dropping a rule left empty", () => {
    const stored = { maxAdvanceBooking: 30, minAdvanceBooking: 2, profile: { website: "x" } };
    expect(withBookingRules(stored, form("90", "", "12"))).toEqual({
      maxAdvanceBooking: 90,
      maxPartySize: 12,
      profile: { website: "x" },
    });
    expect(withBookingRules(null, form())).toEqual({});
  });

  it("accepts today only and no notice, and refuses fractions, negatives and a party of 0", () => {
    expect(invalidBookingRules(form("0", "0", "1"))).toEqual([]);
    expect(invalidBookingRules(form("1.5"))).toEqual(["daysAhead"]);
    expect(invalidBookingRules(form("", "-1"))).toEqual(["noticeHours"]);
    expect(invalidBookingRules(form("", "", "0"))).toEqual(["largestParty"]);
    expect(invalidBookingRules(form("abc"))).toEqual(["daysAhead"]);
    expect(invalidBookingRules(form("731"))).toEqual(["daysAhead"]);
  });

  it("refuses scientific notation and hex, which `Number()` alone would silently accept", () => {
    expect(invalidBookingRules(form("", "7e2"))).toEqual(["noticeHours"]);
    expect(invalidBookingRules(form("", "", "1e1"))).toEqual(["largestParty"]);
    expect(invalidBookingRules(form("", "", "0x10"))).toEqual(["largestParty"]);
  });

  it("names every bad field at once, not only the first", () => {
    expect(invalidBookingRules(form("", "-3", "2.5"))).toEqual(["noticeHours", "largestParty"]);
  });

  describe("booking length (#15398)", () => {
    const length = (minutes: string) => form("", "", "", "", "", minutes);

    it("reads the stored length, writes it back, and clears it when emptied", () => {
      expect(toBookingRulesForm({ defaultReservationDuration: 60 })).toEqual(length("60"));
      expect(bookingRulesPatch(null, length("75"))).toMatchObject({
        defaultReservationDuration: 75,
      });
      expect(bookingRulesPatch({ defaultReservationDuration: 60 }, length(""))).toMatchObject({
        defaultReservationDuration: null,
      });
    });

    it.each(["14", "481", "60.5"])("refuses %s minutes", (minutes) => {
      expect(invalidBookingRules(length(minutes))).toEqual(["bookingLength"]);
    });
  });

  describe("pacing", () => {
    it("reads the first pacing rule as text", () => {
      expect(
        toBookingRulesForm({ pacingRules: [{ maxCoversPerSlot: 12, timeWindowMinutes: 30 }] })
      ).toEqual(form("", "", "", "12", "30"));
      expect(toBookingRulesForm({ pacingRules: [{ maxCoversPerSlot: 8 }] })).toEqual(
        form("", "", "", "8", "")
      );
    });

    it("writes the first rule and keeps any later rules and other settings", () => {
      const stored = {
        profile: { website: "x" },
        pacingRules: [{ maxCoversPerSlot: 4 }, { maxCoversPerSlot: 9, timeWindowMinutes: 60 }],
      };
      expect(withBookingRules(stored, form("", "", "", "10", "30"))).toEqual({
        profile: { website: "x" },
        pacingRules: [{ maxCoversPerSlot: 10, timeWindowMinutes: 30 }, stored.pacingRules[1]],
      });
    });

    it("leaves the window out when only the cap is set", () => {
      expect(withBookingRules(null, form("", "", "", "10", ""))).toEqual({
        pacingRules: [{ maxCoversPerSlot: 10 }],
      });
    });

    it("clearing the cap removes the first rule, and the key when none are left", () => {
      expect(
        withBookingRules({ pacingRules: [{ maxCoversPerSlot: 4 }] }, form("", "", "", "", ""))
      ).toEqual({});
      expect(
        withBookingRules(
          { pacingRules: [{ maxCoversPerSlot: 4 }, { maxCoversPerSlot: 9 }] },
          form()
        )
      ).toEqual({ pacingRules: [{ maxCoversPerSlot: 9 }] });
    });

    it("refuses a window without a cap, and out-of-range values", () => {
      expect(invalidBookingRules(form("", "", "", "", "30"))).toEqual(["pacingCovers"]);
      expect(invalidBookingRules(form("", "", "", "0", ""))).toEqual(["pacingCovers"]);
      expect(invalidBookingRules(form("", "", "", "10", "0"))).toEqual(["pacingMinutes"]);
      expect(invalidBookingRules(form("", "", "", "10", "30"))).toEqual([]);
    });

    it("bookingRulesPatch sends only the four rule keys, using null to clear and preserving later pacing rules", () => {
      const later = { maxCoversPerSlot: 9, timeWindowMinutes: 60 };
      expect(
        bookingRulesPatch({ pacingRules: [{ maxCoversPerSlot: 4 }, later] }, form("30", "", "8"))
      ).toEqual({
        pacingRules: [later],
        maxAdvanceBooking: 30,
        minAdvanceBooking: null,
        maxPartySize: 8,
        defaultReservationDuration: null,
      });
      expect(
        bookingRulesPatch({ pacingRules: [{ maxCoversPerSlot: 4 }] }, form("", "", "", "", ""))
      ).toEqual({
        pacingRules: null,
        maxAdvanceBooking: null,
        minAdvanceBooking: null,
        maxPartySize: null,
        defaultReservationDuration: null,
      });
    });
  });
});
