import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { useTapeChartI18n } from "./useTapeChartI18n";

describe("useTapeChartI18n", () => {
  describe("currency", () => {
    it("falls back to defaultCurrency when no code is passed", () => {
      const { result } = renderHook(() => useTapeChartI18n("en-US", "UTC", "EUR"));
      expect(result.current.currency(129000)).toBe("€1,290.00");
    });

    it("falls back to USD when neither code nor defaultCurrency is passed", () => {
      const { result } = renderHook(() => useTapeChartI18n("en-US", "UTC"));
      expect(result.current.currency(129000)).toBe("$1,290.00");
    });

    it("formats an explicit code, and a second distinct code in the same hook instance without cache collision", () => {
      const { result } = renderHook(() => useTapeChartI18n("en-US", "UTC"));
      expect(result.current.currency(129000, "USD")).toBe("$1,290.00");
      expect(result.current.currency(129000, "EUR")).toBe("€1,290.00");
      // re-request USD after EUR was cached — proves the per-code Map cache
      // keys correctly instead of returning the last-created formatter
      expect(result.current.currency(50000, "USD")).toBe("$500.00");
    });
  });

  describe("currency minor units", () => {
    it.each([
      ["JPY", 5000, "¥5,000"],
      ["KWD", 1500, "KWD\u00a01.500"],
      ["USD", 5000, "$50.00"],
    ])("reads %s amounts in that currency's own minor unit", (code, amount, expected) => {
      const { result } = renderHook(() => useTapeChartI18n("en-US", "UTC"));
      expect(result.current.currency(amount, code)).toBe(expected);
    });
  });

  describe("pluralCategory", () => {
    it("returns 'one' for a singular count", () => {
      const { result } = renderHook(() => useTapeChartI18n("en-US", "UTC"));
      expect(result.current.pluralCategory(1)).toBe("one");
    });

    it("returns 'other' for a plural count", () => {
      const { result } = renderHook(() => useTapeChartI18n("en-US", "UTC"));
      expect(result.current.pluralCategory(3)).toBe("other");
    });
  });

  describe("compare", () => {
    it("sorts room names numerically (numeric: true)", () => {
      const { result } = renderHook(() => useTapeChartI18n("en-US", "UTC"));
      const names = ["Room 10", "Room 2", "Room 1"];
      expect([...names].sort(result.current.compare)).toEqual(["Room 1", "Room 2", "Room 10"]);
    });

    it("is case/diacritic-insensitive (sensitivity: base)", () => {
      const { result } = renderHook(() => useTapeChartI18n("en-US", "UTC"));
      expect(result.current.compare("cafe", "Café")).toBe(0);
      expect(result.current.compare("suite", "SUITE")).toBe(0);
    });
  });

  describe("todayISO", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-03-05T12:00:00Z"));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("returns today's date as YYYY-MM-DD", () => {
      const { result } = renderHook(() => useTapeChartI18n("en-US", "UTC"));
      expect(result.current.todayISO()).toBe("2026-03-05");
    });
  });

  describe("dayLong / monthYearLong", () => {
    it("formats a known ISO date", () => {
      const { result } = renderHook(() => useTapeChartI18n("en-US", "UTC"));
      expect(result.current.dayLong("2022-10-28")).toBe("Friday, October 28, 2022");
      expect(result.current.monthYearLong("2022-10-28")).toBe("October 2022");
    });
  });

  describe("civil date labels", () => {
    // YYYY-MM-DD is a calendar day, parsed at UTC midnight. Formatting that
    // instant in a negative-offset zone (America/Los_Angeles) used to land on
    // the previous evening, so column headers and bar labels read one day early.
    it("keeps the calendar day in America/Los_Angeles", () => {
      const { result } = renderHook(() => useTapeChartI18n("en-US", "America/Los_Angeles"));
      expect(result.current.dayLong("2026-11-04")).toBe("Wednesday, November 4, 2026");
      expect(result.current.dayWeekdayShort("2026-11-04")).toBe("Wed");
      expect(result.current.dayNumeric("2026-11-04")).toBe("04");
      expect(result.current.monthYearLong("2026-11-04")).toBe("November 2026");
      expect(result.current.dayLong("2026-10-29")).toBe("Thursday, October 29, 2026");
      expect(result.current.dayLong("2026-04-06")).toBe("Monday, April 6, 2026");
    });

    it("keeps the calendar day when timeZone is omitted", () => {
      const { result } = renderHook(() => useTapeChartI18n("en-US"));
      expect(result.current.dayLong("2026-11-04")).toBe("Wednesday, November 4, 2026");
      expect(result.current.dayNumeric("2026-10-29")).toBe("29");
    });

    it("still decides today in the chart time zone", () => {
      vi.useFakeTimers();
      // 06:00Z on Nov 4 is still the evening of Nov 3 in Los Angeles (UTC-8).
      vi.setSystemTime(new Date("2026-11-04T06:00:00Z"));
      const la = renderHook(() => useTapeChartI18n("en-US", "America/Los_Angeles"));
      const utc = renderHook(() => useTapeChartI18n("en-US", "UTC"));
      expect(la.result.current.todayISO()).toBe("2026-11-03");
      expect(utc.result.current.todayISO()).toBe("2026-11-04");
      expect(la.result.current.dayLong("2026-11-04")).toBe("Wednesday, November 4, 2026");
      vi.useRealTimers();
    });
  });

  describe("locale fallback", () => {
    // jsdom always defines `navigator`, so calling the hook with no `locale`
    // arg exercises the `typeof navigator !== "undefined"` branch and picks
    // up `navigator.language`. The `"en-US"` no-`navigator` branch is
    // untestable in jsdom and is left as documented dead code for this
    // environment rather than silently dropped from the hook.
    it("falls back to navigator.language when locale is not passed", () => {
      const { result } = renderHook(() => useTapeChartI18n());
      expect(result.current.locale).toBe(navigator.language);
    });

    // ADR-028 order: explicit prop, then RialtoLocaleProvider, then navigator.
    const providerWrapper = ({ children }: { children: ReactNode }) =>
      // children travel as the third argument; the cast satisfies the required `children` prop.
      createElement(
        RialtoLocaleProvider,
        { locale: "fr-CA" } as { locale: string; children: ReactNode },
        children
      );

    it("uses the RialtoLocaleProvider locale when no prop is passed", () => {
      const { result } = renderHook(() => useTapeChartI18n(), { wrapper: providerWrapper });
      expect(result.current.locale).toBe("fr-CA");
      expect(result.current.dayWeekdayShort("2026-11-04")).toBe("mer.");
    });

    it("lets an explicit locale prop beat the provider", () => {
      const { result } = renderHook(() => useTapeChartI18n("en-US"), {
        wrapper: providerWrapper,
      });
      expect(result.current.locale).toBe("en-US");
      expect(result.current.dayWeekdayShort("2026-11-04")).toBe("Wed");
    });
  });
});
