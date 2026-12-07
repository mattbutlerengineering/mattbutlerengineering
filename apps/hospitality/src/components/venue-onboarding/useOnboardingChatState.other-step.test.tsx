import { describe, expect, it, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { defaultT } from "../../i18n/default-t.js";
import type { AppliedPatch } from "./onboarding-chat-stream.js";
import { describeOnboardingRejection, useOnboardingChatState } from "./useOnboardingChatState.js";

const options = (step: "locationTime" | "hours", announce = vi.fn()) => ({
  step,
  locationTime: { ianaTimezone: "Europe/Lisbon", currencyCode: "EUR" },
  settings: {
    defaultReservationDuration: "90",
    maxPartySize: "8",
    advanceBookingDays: "30",
  },
  hours: {
    serviceName: "Dinner",
    opens: "17:00",
    closes: "22:00",
    lastSeating: "21:30",
    days: "mon",
  },
  floorPlan: { templateId: "bistro", roomSize: "medium" },
  setStepData: vi.fn(),
  announce,
});

describe("another step's patch (#11233)", () => {
  it("announces it with the step and field names, and marks nothing on the current step", () => {
    const announce = vi.fn();

    const { result } = renderHook(() =>
      useOnboardingChatState(options("locationTime", announce) as any)
    );
    const patch = {
      kind: "applied",
      step: "settings",
      data: { defaultReservationDuration: "120", maxPartySize: "8", advanceBookingDays: "30" },
      changed: ["defaultReservationDuration"],
    } as unknown as AppliedPatch;

    act(() => result.current.onApplied(patch));

    expect(announce).toHaveBeenCalledTimes(1);
    const text = String(announce.mock.calls[0]?.[0]);
    expect(text).toContain("Settings");
    expect(text.toLowerCase()).toContain("reservation");
    expect(result.current.filledItems).toEqual([]);
  });
});

describe("describeOnboardingRejection", () => {
  it("keeps the current-step copy for a rejection on the current step", () => {
    const text = describeOnboardingRejection(defaultT, "hours", {
      kind: "rejected",
      step: "hours",
      errors: { opens: "Bad time" },
    });
    expect(text).toContain("doesn't fit this step");
  });

  it("names the step and field for a rejection on another step", () => {
    const text = describeOnboardingRejection(defaultT, "hours", {
      kind: "rejected",
      step: "settings",
      errors: { maxPartySize: "Too big" },
    });
    expect(text).toContain("Settings");
    expect(text).toContain("Too big");
    expect(text).not.toContain("doesn't fit this step");
  });
});
