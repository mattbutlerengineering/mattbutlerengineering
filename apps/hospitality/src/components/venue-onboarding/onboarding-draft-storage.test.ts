// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  ONBOARDING_DRAFT_KEY,
  clearOnboardingDraft,
  loadOnboardingDraft,
  saveOnboardingDraft,
  type OnboardingDraft,
} from "./onboarding-draft-storage.js";

const DRAFT: OnboardingDraft = {
  step: 3,
  highestStepReached: 4,
  data: { basicInfo: { name: "Rosa", slug: "rosa", venueGroupId: "" } },
  launch: { venueId: null },
};

afterEach(() => window.localStorage.clear());

describe("onboarding draft storage", () => {
  it("round-trips a saved draft", () => {
    saveOnboardingDraft(DRAFT);
    expect(loadOnboardingDraft()).toEqual(DRAFT);
  });

  it("returns null when nothing is stored", () => {
    expect(loadOnboardingDraft()).toBeNull();
  });

  it("returns null for junk JSON or a wrong shape instead of throwing", () => {
    window.localStorage.setItem(ONBOARDING_DRAFT_KEY, "{not json");
    expect(loadOnboardingDraft()).toBeNull();
    window.localStorage.setItem(ONBOARDING_DRAFT_KEY, JSON.stringify({ version: 1, step: "x" }));
    expect(loadOnboardingDraft()).toBeNull();
  });

  it("returns null for a draft written by another schema version", () => {
    window.localStorage.setItem(
      ONBOARDING_DRAFT_KEY,
      JSON.stringify({ version: 999, draft: DRAFT })
    );
    expect(loadOnboardingDraft()).toBeNull();
  });

  it("clears the stored draft", () => {
    saveOnboardingDraft(DRAFT);
    clearOnboardingDraft();
    expect(loadOnboardingDraft()).toBeNull();
  });
});
