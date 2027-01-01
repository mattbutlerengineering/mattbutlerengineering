import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { Venue, CreateTableRequest } from "@mbe/types";
import { ApiClientError } from "@mbe/api-client";
import { SHAPE_DEFAULTS } from "../floor-plan/floor-plan-geometry.js";
import { EMPTY_FLOOR_PLAN_DRAFT } from "./floor-plan-draft.js";
import { draftFromTemplate } from "./floor-plan-templates.js";
import { ONBOARDING_STEPS } from "./onboarding-steps.js";
import { INITIAL_LAUNCH_PROGRESS } from "./launch-sequence.js";
import type { LaunchProgress } from "./launch-sequence.js";
import { applyPreset, emptyDraft } from "../availability/quick-setup-draft.js";
import { useOnboardingWizard, buildOnboardingPayload, TOTAL_STEPS } from "./useOnboardingWizard.js";

function apiError(status: number): ApiClientError {
  return new ApiClientError({ type: "about:blank", title: "Error", status, detail: "Error" });
}

/** Minimal valid CreateTableRequest for addDraftTable — localId ends up === name. */
function makeCreateTableRequest(name: string, x = 100, y = 100): CreateTableRequest {
  return {
    name,
    capacity: 4,
    minCovers: 2,
    shapeMetadata: { shape: "rectangle", x, y, ...SHAPE_DEFAULTS.rectangle },
  };
}

/**
 * Drives the wizard from step 1 to step 5 with valid data at every step
 * (settings is pre-filled with RECOMMENDED_SETTINGS, so step 4 needs no
 * explicit data). Shared by every step-5 test below.
 */
function advanceToStep5(result: { current: ReturnType<typeof useOnboardingWizard> }): void {
  act(() =>
    result.current.actions.setStepData("basicInfo", {
      name: "My Venue",
      slug: "my-venue",
      venueGroupId: "",
    })
  );
  act(() => result.current.actions.next());
  act(() =>
    result.current.actions.setStepData("locationTime", {
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
    })
  );
  act(() => result.current.actions.next());
  act(() =>
    result.current.actions.setStepData("operatingHours", {
      monday: { open: "09:00", close: "17:00" },
    })
  );
  act(() => result.current.actions.next());
  act(() => result.current.actions.next());
}

const mockVenue: Venue = {
  id: "venue-1",
  name: "My Venue",
  slug: "my-venue",
  venueGroupId: null,
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  operatingHours: null,
  settings: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

describe("useOnboardingWizard", () => {
  describe("initial state", () => {
    it("starts on step 1 with highestStepReached 1", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      expect(result.current.step).toBe(1);
      expect(result.current.highestStepReached).toBe(1);
      expect(result.current.slugStatus).toBe("idle");
    });

    it("seeds data.floorPlan and launch with the additive slices' initial values", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      expect(result.current.data.floorPlan).toEqual(EMPTY_FLOOR_PLAN_DRAFT);
      expect(result.current.launch).toEqual(INITIAL_LAUNCH_PROGRESS);
      expect(result.current.errors.floorPlan).toBeNull();
    });
  });

  describe("setStepData", () => {
    it("updates basicInfo data", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      act(() =>
        result.current.actions.setStepData("basicInfo", {
          name: "My Venue",
          slug: "my-venue",
          venueGroupId: "",
        })
      );
      expect(result.current.data.basicInfo.name).toBe("My Venue");
    });

    it("resets slugStatus to idle when the slug value changes", async () => {
      const { result } = renderHook(() => useOnboardingWizard());
      await act(async () => {
        await result.current.actions.checkSlugAvailability(Promise.resolve(mockVenue));
      });
      act(() =>
        result.current.actions.setStepData("basicInfo", {
          name: "My Venue",
          slug: "my-venue-2",
          venueGroupId: "",
        })
      );
      expect(result.current.slugStatus).toBe("idle");
    });
  });

  describe("forward-nav gating (next)", () => {
    it("does not advance and populates errors when step 1 data is invalid", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      act(() => result.current.actions.next());
      expect(result.current.step).toBe(1);
      expect(result.current.errors.basicInfo.name).toBe("Name must be at least 2 characters");
      expect(result.current.errors.basicInfo.slug).toBe("Enter a booking page address");
    });

    it("advances to step 2 and raises highestStepReached when step 1 is valid", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      act(() =>
        result.current.actions.setStepData("basicInfo", {
          name: "My Venue",
          slug: "my-venue",
          venueGroupId: "",
        })
      );
      act(() => result.current.actions.next());
      expect(result.current.step).toBe(2);
      expect(result.current.highestStepReached).toBe(2);
    });

    it("keeps the hours draft, including the service name, across back and next", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      const lunch = applyPreset(emptyDraft("s1").services[0]!, "lunch", "Lunch");
      act(() =>
        result.current.actions.setStepData("hoursDraft", {
          services: [lunch],
          days: [1, 2, 3, 4, 5],
        })
      );

      expect(result.current.data.hoursDraft.services[0]?.name).toBe("Lunch");
      expect(result.current.data.operatingHours.monday).toEqual({
        open: "11:30",
        close: "14:30",
      });

      act(() =>
        result.current.actions.setStepData("basicInfo", {
          name: "My Venue",
          slug: "my-venue",
          venueGroupId: "",
        })
      );
      act(() => result.current.actions.next());
      act(() =>
        result.current.actions.setStepData("locationTime", {
          ianaTimezone: "America/New_York",
          currencyCode: "USD",
        })
      );
      act(() => result.current.actions.next());
      expect(result.current.step).toBe(3);
      act(() => result.current.actions.next());
      act(() => result.current.actions.back());

      expect(result.current.step).toBe(3);
      expect(result.current.data.hoursDraft.services[0]?.name).toBe("Lunch");
      expect(result.current.data.operatingHours.monday?.open).toBe("11:30");
    });

    it("blocks advancing from step 3 when no operating-hours day is enabled", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      act(() =>
        result.current.actions.setStepData("basicInfo", {
          name: "My Venue",
          slug: "my-venue",
          venueGroupId: "",
        })
      );
      act(() => result.current.actions.next());
      act(() =>
        result.current.actions.setStepData("locationTime", {
          ianaTimezone: "America/New_York",
          currencyCode: "USD",
        })
      );
      act(() => result.current.actions.next());
      act(() => result.current.actions.next());
      expect(result.current.step).toBe(3);
      expect(result.current.errors.operatingHours?.global).toBe("At least one day must be open");
    });
  });

  describe("back", () => {
    it("moves back one step, floored at 1", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      act(() =>
        result.current.actions.setStepData("basicInfo", {
          name: "My Venue",
          slug: "my-venue",
          venueGroupId: "",
        })
      );
      act(() => result.current.actions.next());
      expect(result.current.step).toBe(2);
      act(() => result.current.actions.back());
      expect(result.current.step).toBe(1);
      act(() => result.current.actions.back());
      expect(result.current.step).toBe(1);
    });
  });

  describe("goToStep", () => {
    it("cannot skip to a step beyond highestStepReached", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      act(() => result.current.actions.goToStep(3));
      expect(result.current.step).toBe(1);
    });

    it("can jump back to any previously-reached step", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      act(() =>
        result.current.actions.setStepData("basicInfo", {
          name: "My Venue",
          slug: "my-venue",
          venueGroupId: "",
        })
      );
      act(() => result.current.actions.next());
      act(() => result.current.actions.goToStep(1));
      expect(result.current.step).toBe(1);
      act(() => result.current.actions.goToStep(2));
      expect(result.current.step).toBe(2);
    });
  });

  describe("checkSlugAvailability", () => {
    it("sets slugStatus to checking while pending", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      const neverResolve = new Promise<Venue>(() => {});
      void act(() => {
        result.current.actions.checkSlugAvailability(neverResolve);
      });
      expect(result.current.slugStatus).toBe("checking");
    });

    it("slug-taken: resolved check marks slugStatus taken and sets a slug error", async () => {
      const { result } = renderHook(() => useOnboardingWizard());
      act(() =>
        result.current.actions.setStepData("basicInfo", {
          ...result.current.data.basicInfo,
          slug: "bistro",
        })
      );
      await act(async () => {
        await result.current.actions.checkSlugAvailability(Promise.resolve(mockVenue));
      });
      expect(result.current.slugStatus).toBe("taken");
      expect(result.current.errors.basicInfo.slug).toMatch(/^That booking page address is taken\./);
    });

    it("ignores an out-of-order earlier slug check that resolves after a newer check", async () => {
      let resolve1!: (value: Venue) => void;
      let reject2!: (reason?: unknown) => void;
      const check1 = new Promise<Venue>((resolve) => {
        resolve1 = resolve;
      });
      const check2 = new Promise<Venue>((_, reject) => {
        reject2 = reject;
      });
      const { result } = renderHook(() => useOnboardingWizard());

      let p1!: Promise<void>;
      let p2!: Promise<void>;
      act(() => {
        p1 = result.current.actions.checkSlugAvailability(check1);
        p2 = result.current.actions.checkSlugAvailability(check2);
      });

      reject2(apiError(404));
      await act(async () => {
        await p2;
      });
      expect(result.current.slugStatus).toBe("available");

      resolve1(mockVenue);
      await act(async () => {
        await p1;
      });
      expect(result.current.slugStatus).toBe("available");
      expect(result.current.errors.basicInfo.slug).toBeUndefined();
    });

    it("ignores a stale slug check that settles after basicInfo is edited", async () => {
      let resolve1!: (value: Venue) => void;
      const check1 = new Promise<Venue>((resolve) => {
        resolve1 = resolve;
      });
      const { result } = renderHook(() => useOnboardingWizard());

      let p1!: Promise<void>;
      act(() => {
        p1 = result.current.actions.checkSlugAvailability(check1);
      });
      act(() => {
        result.current.actions.setStepData("basicInfo", {
          name: "New Name",
          slug: "new-name",
          venueGroupId: "",
        });
      });

      resolve1(mockVenue);
      await act(async () => {
        await p1;
      });
      expect(result.current.slugStatus).toBe("idle");
      expect(result.current.errors.basicInfo.slug).toBeUndefined();
    });

    it("rejected check (404) marks slugStatus available and clears the slug error", async () => {
      const { result } = renderHook(() => useOnboardingWizard());
      await act(async () => {
        await result.current.actions.checkSlugAvailability(Promise.reject(apiError(404)));
      });
      expect(result.current.slugStatus).toBe("available");
      expect(result.current.errors.basicInfo.slug).toBeUndefined();
    });

    it.each([
      ["rate limited", apiError(429)],
      ["server error", apiError(500)],
      ["offline", new TypeError("Failed to fetch")],
    ])("a check that fails (%s) claims neither available nor taken", async (_name, failure) => {
      const { result } = renderHook(() => useOnboardingWizard());
      await act(async () => {
        await result.current.actions.checkSlugAvailability(Promise.reject(failure));
      });
      expect(result.current.slugStatus).toBe("idle");
    });
  });

  describe("setTemplate", () => {
    it("a room yields its own tables and pristine true; blank afterward empties the floor again", () => {
      const { result } = renderHook(() => useOnboardingWizard());

      act(() => result.current.actions.setTemplate("fine-dining"));
      expect(result.current.data.floorPlan.tables).toHaveLength(
        draftFromTemplate("fine-dining", "cozy").tables.length
      );
      expect(result.current.data.floorPlan.planName).toBe("Dining Room");
      expect(result.current.data.floorPlan.pristine).toBe(true);
      expect(result.current.data.floorPlan.sections).toHaveLength(2);
      expect(result.current.data.floorPlan.walls.length).toBeGreaterThan(0);

      act(() => result.current.actions.setTemplate("blank"));
      expect(result.current.data.floorPlan.tables).toHaveLength(0);
      expect(result.current.data.floorPlan.sections).toHaveLength(0);
      expect(result.current.data.floorPlan.walls).toHaveLength(0);
      expect(result.current.data.floorPlan.pristine).toBe(true);
    });

    it("defaults to Cozy, and rebuilds the chosen room when the size changes", () => {
      const { result } = renderHook(() => useOnboardingWizard());

      act(() => result.current.actions.setTemplate("fine-dining"));
      expect(result.current.data.floorPlan.sizeId).toBe("cozy");
      expect([result.current.data.floorPlan.width, result.current.data.floorPlan.height]).toEqual([
        800, 600,
      ]);

      act(() => result.current.actions.setRoomSize("grand"));
      expect(result.current.data.floorPlan.templateId).toBe("fine-dining");
      expect([result.current.data.floorPlan.width, result.current.data.floorPlan.height]).toEqual([
        2000, 1200,
      ]);
      expect(result.current.data.floorPlan.pristine).toBe(true);
    });

    it("remembers a size picked before any room, then builds the room at it", () => {
      const { result } = renderHook(() => useOnboardingWizard());

      act(() => result.current.actions.setRoomSize("spacious"));
      expect(result.current.data.floorPlan.templateId).toBeNull();
      expect(result.current.data.floorPlan.sizeId).toBe("spacious");

      act(() => result.current.actions.setTemplate("cafe"));
      expect([result.current.data.floorPlan.width, result.current.data.floorPlan.height]).toEqual([
        1600, 1000,
      ]);
    });

    it("takes a whole floor plan draft from a chat patch and clears the step's error", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      advanceToStep5(result);
      act(() => result.current.actions.next());
      expect(result.current.errors.floorPlan).not.toBeNull();

      act(() =>
        result.current.actions.setStepData("floorPlan", draftFromTemplate("cafe", "grand"))
      );

      expect(result.current.data.floorPlan).toEqual(draftFromTemplate("cafe", "grand"));
      expect(result.current.errors.floorPlan).toBeNull();
    });

    it("clears errors.floorPlan", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      advanceToStep5(result);
      act(() => result.current.actions.next());
      expect(result.current.errors.floorPlan).not.toBeNull();

      act(() => result.current.actions.setTemplate("fine-dining"));
      expect(result.current.errors.floorPlan).toBeNull();
    });
  });

  describe("draft table mutations", () => {
    it("addDraftTable appends one table keyed by request.name and flips pristine to false, without mutating the previous state", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      act(() => result.current.actions.setTemplate("blank"));
      const prevFloorPlan = result.current.data.floorPlan;

      act(() => result.current.actions.addDraftTable(makeCreateTableRequest("T1")));

      expect(result.current.data.floorPlan.tables).toHaveLength(1);
      expect(result.current.data.floorPlan.tables[0]?.localId).toBe("T1");
      expect(result.current.data.floorPlan.pristine).toBe(false);
      expect(prevFloorPlan.tables).toHaveLength(0);
      expect(prevFloorPlan.pristine).toBe(true);
    });

    it("moveDraftTable changes only the target table's x/y, without mutating the previous state", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      act(() => result.current.actions.setTemplate("blank"));
      act(() => result.current.actions.addDraftTable(makeCreateTableRequest("T1", 100, 100)));
      act(() => result.current.actions.addDraftTable(makeCreateTableRequest("T2", 200, 200)));
      const prevTables = result.current.data.floorPlan.tables;

      act(() => result.current.actions.moveDraftTable("T1", 300, 340));

      const tables = result.current.data.floorPlan.tables;
      expect(tables.find((t) => t.localId === "T1")).toMatchObject({ x: 300, y: 340 });
      expect(tables.find((t) => t.localId === "T2")).toMatchObject({ x: 200, y: 200 });
      expect(result.current.data.floorPlan.pristine).toBe(false);
      expect(prevTables.find((t) => t.localId === "T1")).toMatchObject({ x: 100, y: 100 });
    });

    it("removeDraftTable drops exactly one table, without mutating the previous state", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      act(() => result.current.actions.setTemplate("blank"));
      act(() => result.current.actions.addDraftTable(makeCreateTableRequest("T1")));
      act(() => result.current.actions.addDraftTable(makeCreateTableRequest("T2", 200, 200)));
      const prevTables = result.current.data.floorPlan.tables;

      act(() => result.current.actions.removeDraftTable("T1"));

      expect(result.current.data.floorPlan.tables.map((t) => t.localId)).toEqual(["T2"]);
      expect(result.current.data.floorPlan.pristine).toBe(false);
      expect(prevTables).toHaveLength(2);
    });
  });

  describe("floor plan draft persists across navigation", () => {
    it("leaves data.floorPlan deep-equal across next()/back() and goToStep() round trips at step 5", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      advanceToStep5(result);
      act(() => result.current.actions.setTemplate("fine-dining"));
      act(() => result.current.actions.addDraftTable(makeCreateTableRequest("Extra", 300, 300)));
      act(() => result.current.actions.moveDraftTable("Extra", 340, 340));
      const beforeNav = result.current.data.floorPlan;

      act(() => result.current.actions.next());
      act(() => result.current.actions.back());
      expect(result.current.data.floorPlan).toEqual(beforeNav);

      act(() => result.current.actions.goToStep(2));
      act(() => result.current.actions.goToStep(5));
      expect(result.current.data.floorPlan).toEqual(beforeNav);
    });
  });

  describe("post-venue navigation locks", () => {
    it("with launch.venueId set: GO_TO_STEP below 5 is refused and BACK floors at step 5", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      advanceToStep5(result);
      act(() =>
        result.current.actions.setLaunchProgress({
          ...INITIAL_LAUNCH_PROGRESS,
          venueId: "venue-1",
        })
      );

      act(() => result.current.actions.goToStep(2));
      expect(result.current.step).toBe(5);

      act(() => result.current.actions.back());
      expect(result.current.step).toBe(5);
    });

    it("with launch.venueId null: GO_TO_STEP and BACK behave exactly as today", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      advanceToStep5(result);

      act(() => result.current.actions.goToStep(2));
      expect(result.current.step).toBe(2);

      act(() => result.current.actions.goToStep(5));
      act(() => result.current.actions.back());
      expect(result.current.step).toBe(4);
    });
  });

  describe("step 5 validation (floor plan)", () => {
    it("next() with templateId null sets errors.floorPlan to the exact sentence and does not advance", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      advanceToStep5(result);

      act(() => result.current.actions.next());

      expect(result.current.step).toBe(5);
      expect(result.current.errors.floorPlan).toBe(
        "Choose a layout to continue — pick Blank to start with an empty floor."
      );
    });

    it("next() with a template chosen is valid and clears the error", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      advanceToStep5(result);
      act(() => result.current.actions.next());
      expect(result.current.errors.floorPlan).not.toBeNull();

      act(() => result.current.actions.setTemplate("blank"));
      act(() => result.current.actions.next());

      expect(result.current.errors.floorPlan).toBeNull();
    });
  });

  describe("setLaunchProgress", () => {
    it("replaces state.launch wholesale and is exposed as result.current.launch", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      const next: LaunchProgress = {
        ...INITIAL_LAUNCH_PROGRESS,
        venueId: "venue-1",
        inFlightStage: "floorPlan",
      };

      act(() => result.current.actions.setLaunchProgress(next));

      expect(result.current.launch).toEqual(next);
    });
  });
});

describe("buildOnboardingPayload", () => {
  it("builds the minimal payload from required fields", () => {
    const payload = buildOnboardingPayload({
      basicInfo: { name: "My Venue", slug: "my-venue", venueGroupId: "" },
      locationTime: { ianaTimezone: "America/New_York", currencyCode: "USD" },
      operatingHours: {},
      settings: { defaultReservationDuration: "", maxPartySize: "", advanceBookingDays: "" },
      floorPlan: EMPTY_FLOOR_PLAN_DRAFT,
      hoursDraft: emptyDraft("s1"),
      theme: null,
    });
    expect(payload).toEqual({
      name: "My Venue",
      slug: "my-venue",
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
    });
  });

  it("includes operatingHours and numeric settings when provided", () => {
    const payload = buildOnboardingPayload({
      basicInfo: { name: "My Venue", slug: "my-venue", venueGroupId: "" },
      locationTime: { ianaTimezone: "Europe/London", currencyCode: "GBP" },
      operatingHours: { monday: { open: "09:00", close: "22:00" } },
      settings: { defaultReservationDuration: "60", maxPartySize: "8", advanceBookingDays: "" },
      floorPlan: EMPTY_FLOOR_PLAN_DRAFT,
      hoursDraft: emptyDraft("s1"),
      theme: null,
    });
    expect(payload.operatingHours).toEqual({ monday: { open: "09:00", close: "22:00" } });
    expect(payload.settings).toEqual({ defaultReservationDuration: 60, maxPartySize: 8 });
  });

  it("carries a chosen theme into the venue settings, and omits it when skipped", () => {
    const theme = { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" as const };
    const base = {
      basicInfo: { name: "My Venue", slug: "my-venue", venueGroupId: "" },
      locationTime: { ianaTimezone: "UTC", currencyCode: "USD" },
      operatingHours: {},
      settings: { defaultReservationDuration: "", maxPartySize: "", advanceBookingDays: "" },
      floorPlan: EMPTY_FLOOR_PLAN_DRAFT,
      hoursDraft: emptyDraft("s1"),
    };
    expect(buildOnboardingPayload({ ...base, theme }).settings).toEqual({ theme });
    expect(buildOnboardingPayload({ ...base, theme: null }).settings).toBeUndefined();
  });

  it("caps advancement at TOTAL_STEPS", () => {
    expect(TOTAL_STEPS).toBe(6);
  });

  // Drift guard (#4822): ONBOARDING_STEPS (rail/indicator metadata) and
  // TOTAL_STEPS (wizard-navigation cap) are two independent constants that must
  // stay in lock-step — nothing else enforces it.
  it("pins ONBOARDING_STEPS.length to TOTAL_STEPS", () => {
    expect(ONBOARDING_STEPS.length).toBe(TOTAL_STEPS);
  });

  // Regression: #3082 refactor returned `actions` as a fresh object literal every
  // render. Because VenueOnboardingPage lists `actions` in the debounced slug-check
  // effect deps, that unstable identity re-ran the effect every render → a
  // self-sustaining ~500ms poll of api.venues.getBySlug with no user input.
  describe("actions identity stability", () => {
    it("keeps the actions object referentially stable across a plain re-render", () => {
      const { result, rerender } = renderHook(() => useOnboardingWizard());
      const first = result.current.actions;
      rerender();
      expect(result.current.actions).toBe(first);
    });

    it("keeps the actions object stable after a state-changing re-render", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      const first = result.current.actions;
      act(() =>
        result.current.actions.setStepData("basicInfo", {
          name: "My Venue",
          slug: "my-venue",
          venueGroupId: "",
        })
      );
      expect(result.current.actions).toBe(first);
    });
  });

  // Regression: on-blur field validation. Step inputs wire onBlur -> onValidate;
  // validateStep must recompute the current step's errors without advancing.
  describe("validateStep", () => {
    it("populates the current step's errors without changing step", () => {
      const { result } = renderHook(() => useOnboardingWizard());
      act(() => result.current.actions.validateStep());
      expect(result.current.step).toBe(1);
      expect(result.current.errors.basicInfo.name).toBeDefined();
      expect(result.current.errors.basicInfo.slug).toBeDefined();
    });
  });
});
