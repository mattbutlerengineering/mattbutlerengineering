import { describe, expect, it } from "vitest";
import { centsToAmount, parseAmountToCents } from "./parse-amount.js";

describe("parseAmountToCents", () => {
  it.each([
    ["500", 50_000],
    [" 95.50 ", 9550],
    ["95,50", 9550],
    ["95,5", 9550],
    ["1,500", 150_000],
    ["1,500.00", 150_000],
    ["12,345,678.90", 1_234_567_890],
    ["1 500,50", 150_050],
    ["1\u00a0500", 150_000],
    ["1\u202f500,50", 150_050],
    ["0", 0],
  ])("reads %j as %i cents", (text, cents) => {
    expect(parseAmountToCents(text, "USD")).toBe(cents);
  });

  it.each(["$500", "abc", "-5", "1,50,0", "1.500", "1,500,5", "5 0", "", "1e3"])(
    "refuses %j rather than guessing",
    (text) => {
      expect(parseAmountToCents(text, "USD")).toBeNull();
    }
  );

  it("counts whole units for a currency without minor units", () => {
    expect(parseAmountToCents("5,000", "JPY")).toBe(5000);
    expect(parseAmountToCents("50.5", "JPY")).toBeNull();
  });
});

describe("centsToAmount", () => {
  it.each([
    [150_000, "USD", "1500"],
    [9550, "USD", "95.50"],
    [0, "USD", "0"],
    [5000, "JPY", "5000"],
  ])("prefills %i %s as %j, which reads back as the same amount", (cents, currency, text) => {
    expect(centsToAmount(cents, currency)).toBe(text);
    expect(parseAmountToCents(text, currency)).toBe(cents);
  });

  it("leaves an unset amount blank", () => {
    expect(centsToAmount(null, "USD")).toBe("");
    expect(centsToAmount(undefined, "USD")).toBe("");
  });
});
