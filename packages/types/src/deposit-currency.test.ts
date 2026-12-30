import { describe, expect, it } from "vitest";
import { takesDepositsIn } from "./deposit-currency.js";

describe("takesDepositsIn (#15104)", () => {
  it.each(["BHD", "JOD", "KWD", "OMR", "TND", "kwd"])("is off in %s", (code) => {
    expect(takesDepositsIn(code)).toBe(false);
  });

  it.each(["USD", "eur", "JPY", "HUF"])("is on in %s", (code) => {
    expect(takesDepositsIn(code)).toBe(true);
  });
});
