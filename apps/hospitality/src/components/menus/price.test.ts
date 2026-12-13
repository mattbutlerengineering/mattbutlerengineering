import { describe, it, expect } from "vitest";
import { OFFERED_CURRENCY_CODES } from "@mbe/types";
import { parsePriceToCents, formatCentsForInput } from "./price.js";

describe("parsePriceToCents", () => {
  it.each([
    ["12.50", "USD", 1250],
    ["12.5", "USD", 1250],
    ["12", "USD", 1200],
    ["0", "USD", 0],
    ["0.07", "USD", 7],
    [" 8.00 ", "USD", 800],
  ])("parses %s %s to %i minor units", (text, currency, cents) => {
    expect(parsePriceToCents(text, currency)).toBe(cents);
  });

  it.each(["-1", "-0.50", "12.345", "1.", ".5", "", "abc", "1,50", "1e3"])(
    "rejects %j for USD",
    (text) => {
      expect(parsePriceToCents(text, "USD")).toBeNull();
    }
  );

  it("uses the currency's real minor-unit count instead of assuming cents", () => {
    // Zero-decimal currencies (JPY, KRW): no fraction, no 100x conversion.
    expect(parsePriceToCents("1200", "JPY")).toBe(1200);
    expect(parsePriceToCents("1200", "KRW")).toBe(1200);
    expect(parsePriceToCents("1200.50", "JPY")).toBeNull();

    // Three-decimal currencies accept a third decimal digit.
    expect(parsePriceToCents("2.500", "KWD")).toBe(2500);
  });
});

describe("formatCentsForInput", () => {
  it("renders integer cents as a two-decimal string for USD", () => {
    expect(formatCentsForInput(1250, "USD")).toBe("12.50");
    expect(formatCentsForInput(7, "USD")).toBe("0.07");
    expect(formatCentsForInput(0, "USD")).toBe("0.00");
  });

  it("renders a zero-decimal currency without a decimal point", () => {
    expect(formatCentsForInput(1200, "JPY")).toBe("1200");
  });

  it("round-trips with parsePriceToCents for every offered currency", () => {
    for (const currency of OFFERED_CURRENCY_CODES) {
      for (const cents of [0, 1, 99, 100, 1250, 99999]) {
        expect(parsePriceToCents(formatCentsForInput(cents, currency), currency)).toBe(cents);
      }
    }
  });
});
