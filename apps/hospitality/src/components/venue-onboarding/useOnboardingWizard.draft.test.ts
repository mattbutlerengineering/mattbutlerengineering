import { afterEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { ONBOARDING_DRAFT_KEY, loadOnboardingDraft } from "./onboarding-draft-storage.js";
import { INITIAL_LAUNCH_PROGRESS } from "./launch-sequence.js";
import { useOnboardingWizard } from "./useOnboardingWizard.js";

afterEach(() => window.localStorage.clear());

function fillNameAndAdvance(result: { current: ReturnType<typeof useOnboardingWizard> }): void {
  act(() =>
    result.current.actions.setStepData("basicInfo", {
      name: "Rosa's",
      slug: "rosas",
      venueGroupId: "",
    })
  );
  act(() => result.current.actions.next());
}

describe("useOnboardingWizard draft persistence (#10567)", () => {
  it("restores answers and the step after a remount (reload)", () => {
    const first = renderHook(() => useOnboardingWizard());
    fillNameAndAdvance(first.result);
    first.unmount();

    const second = renderHook(() => useOnboardingWizard());
    expect(second.result.current.step).toBe(2);
    expect(second.result.current.highestStepReached).toBe(2);
    expect(second.result.current.data.basicInfo).toEqual({
      name: "Rosa's",
      slug: "rosas",
      venueGroupId: "",
    });
  });

  it("starts fresh when the stored draft is junk", () => {
    window.localStorage.setItem(ONBOARDING_DRAFT_KEY, "{broken");
    const { result } = renderHook(() => useOnboardingWizard());
    expect(result.current.step).toBe(1);
    expect(result.current.data.basicInfo.name).toBe("");
  });

  it("ignores a stored step that is out of range", () => {
    window.localStorage.setItem(
      ONBOARDING_DRAFT_KEY,
      JSON.stringify({
        version: 1,
        draft: { step: 99, highestStepReached: 99, data: {}, launch: {} },
      })
    );
    const { result } = renderHook(() => useOnboardingWizard());
    expect(result.current.step).toBe(1);
  });

  it("never restores an in-flight or failed launch stage, only the resume point", () => {
    const first = renderHook(() => useOnboardingWizard());
    fillNameAndAdvance(first.result);
    act(() =>
      first.result.current.actions.setLaunchProgress({
        ...INITIAL_LAUNCH_PROGRESS,
        venueId: "venue-1",
        inFlightStage: "hours",
        failedStage: "venue",
        errorMessage: "boom",
      })
    );
    first.unmount();

    const second = renderHook(() => useOnboardingWizard());
    expect(second.result.current.launch.venueId).toBe("venue-1");
    expect(second.result.current.launch.inFlightStage).toBeNull();
    expect(second.result.current.launch.failedStage).toBeNull();
    expect(second.result.current.launch.errorMessage).toBeNull();
  });

  it("clears the draft once the venue is fully launched", () => {
    const { result } = renderHook(() => useOnboardingWizard());
    fillNameAndAdvance(result);
    expect(loadOnboardingDraft()).not.toBeNull();

    act(() =>
      result.current.actions.setLaunchProgress({
        ...INITIAL_LAUNCH_PROGRESS,
        venueId: "venue-1",
        floorPlanId: "plan-1",
        sectionsDone: true,
        activated: true,
      })
    );
    expect(loadOnboardingDraft()).toBeNull();
  });
});
