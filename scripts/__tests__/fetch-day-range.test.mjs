import { describe, it, expect } from "vitest";
import { fetchDayRange, RangeTruncatedError } from "../fetch-day-range.mjs";

class PaginationBudgetExceededError extends Error {
  name = "PaginationBudgetExceededError";
}

describe("fetchDayRange", () => {
  it("splits a multi-day range the lister could not finish scanning (#15691)", () => {
    const list = (range) => {
      if (range === "2027-01-01..2027-01-04") throw new PaginationBudgetExceededError("budget");
      return [{ number: range.length }];
    };
    expect(fetchDayRange(list, "2027-01-01", "2027-01-04").length).toBeGreaterThan(0);
  });

  it("reports a single day the lister could not finish as truncated, not short (#15691)", () => {
    const list = () => {
      throw new PaginationBudgetExceededError("budget");
    };
    expect(() => fetchDayRange(list, "2027-01-01", "2027-01-01")).toThrow(RangeTruncatedError);
  });

  it("does not swallow unrelated errors", () => {
    const list = () => {
      throw new Error("auth");
    };
    expect(() => fetchDayRange(list, "2027-01-01", "2027-01-01")).toThrow("auth");
  });
});
