import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useBookingStepCounts } from "./useBookingStepCounts.js";

it("counts each booking step once, and ignores steps outside the booking (ADR-103)", () => {
  const countBookingStep = vi.fn(async () => undefined);
  const { result } = renderHook(() =>
    useBookingStepCounts({ publicVenue: { countBookingStep } }, "oak")
  );
  for (const step of ["date-party", "time-slot", "date-party", "waitlist-join"]) {
    result.current(step);
  }
  expect(countBookingStep.mock.calls).toEqual([
    ["oak", "date-party"],
    ["oak", "time-slot"],
  ]);
});

it("drops a count that fails", async () => {
  const countBookingStep = vi.fn(() => Promise.reject(new Error("offline")));
  const { result } = renderHook(() =>
    useBookingStepCounts({ publicVenue: { countBookingStep } }, "oak")
  );
  expect(() => result.current("payment")).not.toThrow();
  await Promise.resolve();
});
