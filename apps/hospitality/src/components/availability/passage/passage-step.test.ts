import { describe, expect, it } from "vitest";
import { BLOCKED_WALK } from "../walk-test-fixtures";
import { passageStepFor } from "./passage-step";

describe("passageStepFor", () => {
  it("puts the token on the gate the panel shows and marks the refusal", () => {
    expect(passageStepFor(BLOCKED_WALK, 5)).toEqual({
      gate: 6,
      outcome: "refused",
      refusedAt: 6,
    });
  });

  it("keeps the token on the main lane before the gate that refused", () => {
    expect(passageStepFor(BLOCKED_WALK, 1)).toEqual({
      gate: 2,
      outcome: "refused",
      refusedAt: 6,
    });
  });

  it("treats an available request as booked", () => {
    const step = passageStepFor({ ...BLOCKED_WALK, outcome: "available", stoppedAt: undefined }, 7);
    expect(step).toEqual({ gate: 8, outcome: "booked" });
  });

  it("treats a soft limit awaiting an override as not refused", () => {
    const step = passageStepFor({ ...BLOCKED_WALK, outcome: "needs_override" }, 2);
    expect(step.outcome).toBe("booked");
  });
});
