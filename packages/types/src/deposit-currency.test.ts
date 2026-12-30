import { describe, expect, it } from "vitest";
import { depositIn, takesDepositsIn } from "./deposit-currency.js";

describe("takesDepositsIn (#15104)", () => {
  it.each(["BHD", "JOD", "KWD", "OMR", "TND", "kwd"])("is off in %s", (code) => {
    expect(takesDepositsIn(code)).toBe(false);
  });

  it.each(["USD", "eur", "JPY", "HUF"])("is on in %s", (code) => {
    expect(takesDepositsIn(code)).toBe(true);
  });
});

describe("depositIn", () => {
  it("is nothing in a currency we take no deposits in, whatever is stored", () => {
    expect(depositIn("KWD", 2500)).toBe(0);
    expect(depositIn("USD", 2500)).toBe(2500);
  });
});
