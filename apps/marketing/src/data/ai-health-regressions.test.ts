import { describe, it, expect } from "vitest";
import { normalizeSensorReport } from "./ai-health";

const first = (regression: unknown) =>
  normalizeSensorReport({ regressions: [regression] }).regressions[0];

describe("normalizeSensorReport — regressions (#14078)", () => {
  it("carries current, previous, change and severity", () => {
    expect(
      first({
        sensor: "ciHealth",
        metric: "pass_rate_pct",
        current: 89,
        previous: 72,
        delta: 17,
        severity: "critical",
      })?.detail
    ).toBe("Now 89, was 72, change +17, critical severity");
  });

  it("rounds floating-point noise", () => {
    expect(
      first({ sensor: "a", metric: "b", current: 0.5, previous: 0.7, delta: -0.19999999999999996 })
        ?.detail
    ).toBe("Now 0.5, was 0.7, change −0.2");
  });

  it("omits values the report does not hold instead of inventing zeros", () => {
    expect(first({ sensor: "a", metric: "b", current: 3, previous: null })?.detail).toBe("Now 3");
    expect(
      first({ sensor: "a", metric: "b", current: 0.76, baseline: 0.9, delta: -0.14 })?.detail
    ).toBe("Now 0.76, normally 0.9, change −0.14");
    expect(first({ sensor: "a", metric: "b" })?.detail).toBeNull();
  });

  it("has no detail for a plain string regression", () => {
    expect(first("Churn rate")).toEqual({ label: "Churn rate", detail: null });
  });
});
