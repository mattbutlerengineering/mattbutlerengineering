import { describe, expect, it } from "vitest";
import { plainNumberText } from "./written-number";

describe("plainNumberText", () => {
  it.each([
    ["$1,234,567.50", "1234567.50"],
    ["1\u00a0200,50\u00a0$", "1200.50"],
    ["1\u202f200 $ US", "1200"],
    ["\u2212CA$40.00", "-40.00"],
    ["USD 900", "900"],
    ["$20k", "20k"],
    ["-USD\u00a01,200.00", "-1200.00"],
    ["1,2\u00a0k\u00a0$", "1.2 k"],
    ["12,5\u00a0%", "12.5 %"],
    ["2026 500", "2026 500"],
    ["VIP 1", "VIP 1"],
    ["1,2,3", "1,2,3"],
  ])("writes %j as %j", (text, plain) => {
    expect(plainNumberText(text)).toBe(plain);
  });
});
