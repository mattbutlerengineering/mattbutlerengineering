// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ONBOARDING_DRAFT_KEY,
  ONBOARDING_DRAFT_TTL_MS,
  clearOnboardingDraft,
  loadOnboardingDraft,
  saveOnboardingDraft,
  type OnboardingDraft,
} from "./onboarding-draft-storage.js";

const DRAFT: OnboardingDraft = {
  step: 3,
  highestStepReached: 4,
  data: { basicInfo: { name: "Rosa", slug: "rosa", venueGroupId: "" } },
  launch: { venueId: "venue-a" },
};
const NOW = 1_800_000_000_000;

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("onboarding draft storage", () => {
  it("round-trips a saved draft for the same user", () => {
    saveOnboardingDraft("user-a", DRAFT, NOW);
    expect(loadOnboardingDraft("user-a", NOW)).toEqual(DRAFT);
  });

  it("returns null when nothing is stored", () => {
    expect(loadOnboardingDraft("user-a", NOW)).toBeNull();
  });

  it("reads another user's draft as null and removes it", () => {
    saveOnboardingDraft("user-a", DRAFT, NOW);
    expect(loadOnboardingDraft("user-b", NOW)).toBeNull();
    expect(window.localStorage.getItem(ONBOARDING_DRAFT_KEY)).toBeNull();
    // Owner A does not get it back either: it is gone, not hidden.
    expect(loadOnboardingDraft("user-a", NOW)).toBeNull();
  });

  it("expires a draft after the TTL and removes it", () => {
    saveOnboardingDraft("user-a", DRAFT, NOW);
    expect(loadOnboardingDraft("user-a", NOW + ONBOARDING_DRAFT_TTL_MS)).toEqual(DRAFT);
    expect(loadOnboardingDraft("user-a", NOW + ONBOARDING_DRAFT_TTL_MS + 1)).toBeNull();
    expect(window.localStorage.getItem(ONBOARDING_DRAFT_KEY)).toBeNull();
  });

  it("returns null for junk JSON or a wrong shape instead of throwing", () => {
    window.localStorage.setItem(ONBOARDING_DRAFT_KEY, "{not json");
    expect(loadOnboardingDraft("user-a", NOW)).toBeNull();
    window.localStorage.setItem(
      ONBOARDING_DRAFT_KEY,
      JSON.stringify({ version: 2, userId: "user-a", savedAt: NOW, draft: { step: "x" } })
    );
    expect(loadOnboardingDraft("user-a", NOW)).toBeNull();
  });

  it("returns null for a draft written by another schema version", () => {
    window.localStorage.setItem(
      ONBOARDING_DRAFT_KEY,
      JSON.stringify({ version: 999, userId: "user-a", savedAt: NOW, draft: DRAFT })
    );
    expect(loadOnboardingDraft("user-a", NOW)).toBeNull();
  });

  it("clears the stored draft", () => {
    saveOnboardingDraft("user-a", DRAFT, NOW);
    expect(clearOnboardingDraft()).toBe(true);
    expect(loadOnboardingDraft("user-a", NOW)).toBeNull();
  });

  it("returns safely when storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(loadOnboardingDraft("user-a", NOW)).toBeNull();
    expect(saveOnboardingDraft("user-a", DRAFT, NOW)).toBe(false);
    expect(clearOnboardingDraft()).toBe(false);
  });
});
