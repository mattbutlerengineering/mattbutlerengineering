import { useReducer, useCallback, useEffect, useMemo, useRef } from "react";
import type {
  OperatingHours,
  CreateVenueRequest,
  VenueSettings,
  CreateTableRequest,
} from "@mbe/types";
import { VenueThemeSchema, type VenueTheme } from "@mbe/types/schemas";
import { ApiClientError } from "@mbe/api-client";
import { localeRuntime } from "../../i18n/runtime.js";
import { validateBasicInfo, type BasicInfoData, type SlugStatus } from "./BasicInfoStep.js";
import { validateLocationTime, detectTimezone, type LocationTimeData } from "./LocationTimeStep.js";
import {
  draftToLegacyHours,
  emptyDraft,
  validateQuickSetupHours,
  type OperatingHoursValidationErrors,
  type QuickSetupDraft,
} from "../availability/quick-setup-draft.js";
import { validateDraft } from "../availability/quick-setup-validate.js";
import { validateSettings, RECOMMENDED_SETTINGS, type SettingsData } from "./SettingsStep.js";
import {
  EMPTY_FLOOR_PLAN_DRAFT,
  draftTableFromCreateRequest,
  type FloorPlanDraft,
} from "./floor-plan-draft.js";
import { draftFromTemplate, resizeDraft, type TemplateId } from "./floor-plan-templates.js";
import type { RoomSizeId } from "../floor-plan/room-templates.js";
import { INITIAL_LAUNCH_PROGRESS, type LaunchProgress } from "./launch-sequence.js";
import {
  clearOnboardingDraft,
  loadOnboardingDraft,
  saveOnboardingDraft,
} from "./onboarding-draft-storage.js";

export const TOTAL_STEPS = 6;

export interface OnboardingWizardData {
  basicInfo: BasicInfoData;
  locationTime: LocationTimeData;
  operatingHours: OperatingHours;
  settings: SettingsData;
  floorPlan: FloorPlanDraft;
  /**
   * The hours step's own form. Legacy `operatingHours` has no service name, so the step
   * reads this draft back after Back/Next instead of rebuilding from the open/close map.
   */
  hoursDraft: QuickSetupDraft;
  /**
   * The optional brand palette, held here until Launch writes it into the new venue's settings.
   * `null` is the skipped state; only a readable palette is ever stored.
   */
  theme: VenueTheme | null;
}

export interface OnboardingWizardErrors {
  basicInfo: Partial<Record<keyof BasicInfoData, string>>;
  locationTime: Partial<Record<keyof LocationTimeData, string>>;
  operatingHours: OperatingHoursValidationErrors | null;
  settings: Partial<Record<keyof SettingsData, string>>;
  floorPlan: string | null;
}

interface OnboardingWizardState {
  step: number;
  data: OnboardingWizardData;
  errors: OnboardingWizardErrors;
  highestStepReached: number;
  slugStatus: SlugStatus;
  launch: LaunchProgress;
}

type OnboardingWizardAction =
  | { type: "SET_STEP_DATA"; step: "basicInfo"; data: BasicInfoData }
  | { type: "SET_STEP_DATA"; step: "locationTime"; data: LocationTimeData }
  | { type: "SET_STEP_DATA"; step: "operatingHours"; data: OperatingHours }
  | { type: "SET_STEP_DATA"; step: "hoursDraft"; data: QuickSetupDraft }
  | { type: "SET_STEP_DATA"; step: "settings"; data: SettingsData }
  | { type: "SET_STEP_DATA"; step: "floorPlan"; data: FloorPlanDraft }
  | { type: "SET_STEP_DATA"; step: "theme"; data: VenueTheme | null }
  | { type: "NEXT" }
  | { type: "BACK" }
  | { type: "GO_TO_STEP"; step: number }
  | { type: "VALIDATE" }
  | { type: "SLUG_CHECK_START" }
  | { type: "SLUG_CHECK_RESULT"; status: "taken" | "available" | "idle" }
  | { type: "SET_TEMPLATE"; templateId: TemplateId }
  | { type: "SET_ROOM_SIZE"; sizeId: RoomSizeId }
  | { type: "ADD_DRAFT_TABLE"; request: CreateTableRequest }
  | { type: "MOVE_DRAFT_TABLE"; localId: string; x: number; y: number }
  | { type: "REMOVE_DRAFT_TABLE"; localId: string }
  | { type: "SET_LAUNCH_PROGRESS"; progress: LaunchProgress };

const INITIAL_BASIC_INFO: BasicInfoData = { name: "", slug: "", venueGroupId: "" };

const INITIAL_LOCATION_TIME: LocationTimeData = {
  ianaTimezone: detectTimezone(),
  currencyCode: "USD",
};

const INITIAL_OPERATING_HOURS: OperatingHours = {};
const INITIAL_HOURS_DRAFT: QuickSetupDraft = emptyDraft("onboarding-service-1");

/** A valid draft becomes the legacy hours the venue create sends; anything else keeps Next gated. */
function hoursFromDraft(draft: QuickSetupDraft): OperatingHours {
  return validateDraft(draft, { legacyReader: true }).length === 0 ? draftToLegacyHours(draft) : {};
}

// Pre-fill the settings step with recommended values so the wizard opens
// ready to submit — the "Reset to recommended" action in
// SettingsStep reuses this same constant as its single source of truth.
const INITIAL_SETTINGS: SettingsData = RECOMMENDED_SETTINGS;

const INITIAL_STATE: OnboardingWizardState = {
  step: 1,
  data: {
    basicInfo: INITIAL_BASIC_INFO,
    locationTime: INITIAL_LOCATION_TIME,
    operatingHours: INITIAL_OPERATING_HOURS,
    hoursDraft: INITIAL_HOURS_DRAFT,
    settings: INITIAL_SETTINGS,
    floorPlan: EMPTY_FLOOR_PLAN_DRAFT,
    theme: null,
  },
  errors: {
    basicInfo: {},
    locationTime: {},
    operatingHours: null,
    settings: {},
    floorPlan: null,
  },
  highestStepReached: 1,
  slugStatus: "idle",
  launch: INITIAL_LAUNCH_PROGRESS,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A stored value only replaces a default when it has the shape the step reads; else the default stays. */
function restoreKey<K extends keyof OnboardingWizardData>(
  stored: Record<string, unknown>,
  key: K,
  fallback: OnboardingWizardData[K],
  hasShape: (value: Record<string, unknown>) => boolean = () => true
): OnboardingWizardData[K] {
  const value = stored[key];
  if (!isRecord(value) || !hasShape(value)) return fallback;
  return { ...fallback, ...value };
}

function restoreData(stored: Record<string, unknown>): OnboardingWizardData {
  const base = INITIAL_STATE.data;
  return {
    basicInfo: restoreKey(
      stored,
      "basicInfo",
      base.basicInfo,
      (v) => typeof v.name === "string" && typeof v.slug === "string"
    ),
    locationTime: restoreKey(stored, "locationTime", base.locationTime),
    operatingHours: restoreKey(stored, "operatingHours", base.operatingHours),
    settings: restoreKey(stored, "settings", base.settings),
    floorPlan: restoreKey(stored, "floorPlan", base.floorPlan, (v) => Array.isArray(v.tables)),
    hoursDraft: restoreKey(
      stored,
      "hoursDraft",
      base.hoursDraft,
      (v) => Array.isArray(v.services) && Array.isArray(v.days)
    ),
    theme: VenueThemeSchema.safeParse(stored["theme"]).data ?? null,
  };
}

/**
 * The launch resume point only: which writes already happened. Whether one is in flight or failed
 * belongs to the page that was just closed, so those fields start clear and Retry works as usual.
 */
function restoreLaunch(stored: Record<string, unknown>): LaunchProgress {
  const names = Array.isArray(stored.createdTableNames)
    ? stored.createdTableNames.filter((n): n is string => typeof n === "string")
    : [];
  const id = (value: unknown): string | null => (typeof value === "string" ? value : null);
  return {
    ...INITIAL_LAUNCH_PROGRESS,
    venueId: id(stored.venueId),
    floorPlanId: id(stored.floorPlanId),
    hoursSaved: stored.hoursSaved === true,
    sectionsDone: stored.sectionsDone === true,
    membershipDone: stored.membershipDone === true,
    createdTableNames: names,
  };
}

/** The stored draft if there is a usable one, else the blank wizard. */
function initState(userId: string | undefined): OnboardingWizardState {
  const draft = userId === undefined ? null : loadOnboardingDraft(userId);
  const inRange = (n: number) => Number.isInteger(n) && n >= 1 && n <= TOTAL_STEPS;
  if (!draft || !inRange(draft.step) || !inRange(draft.highestStepReached)) return INITIAL_STATE;
  return {
    ...INITIAL_STATE,
    step: draft.step,
    highestStepReached: Math.max(draft.highestStepReached, draft.step),
    data: restoreData(draft.data),
    launch: restoreLaunch(draft.launch),
  };
}

/** Recompute validation errors for the wizard's current step. Pure. */
function runStepValidation(state: OnboardingWizardState): {
  state: OnboardingWizardState;
  valid: boolean;
} {
  switch (state.step) {
    case 1: {
      const errors = validateBasicInfo(state.data.basicInfo, state.slugStatus);
      return {
        state: { ...state, errors: { ...state.errors, basicInfo: errors } },
        valid: Object.keys(errors).length === 0,
      };
    }
    case 2: {
      const errors = validateLocationTime(state.data.locationTime);
      return {
        state: { ...state, errors: { ...state.errors, locationTime: errors } },
        valid: Object.keys(errors).length === 0,
      };
    }
    case 3: {
      const errors = validateQuickSetupHours(state.data.operatingHours);
      return {
        state: { ...state, errors: { ...state.errors, operatingHours: errors } },
        valid: errors === null,
      };
    }
    case 4: {
      const errors = validateSettings(state.data.settings);
      return {
        state: { ...state, errors: { ...state.errors, settings: errors } },
        valid: Object.keys(errors).length === 0,
      };
    }
    case 5: {
      const valid = state.data.floorPlan.templateId !== null;
      return {
        state: {
          ...state,
          errors: {
            ...state.errors,
            floorPlan: valid ? null : localeRuntime.i18n.t("onboarding.floorPlan.required"),
          },
        },
        valid,
      };
    }
    default:
      return { state, valid: true };
  }
}

function reducer(
  state: OnboardingWizardState,
  action: OnboardingWizardAction
): OnboardingWizardState {
  switch (action.type) {
    case "SET_STEP_DATA":
      switch (action.step) {
        case "basicInfo": {
          const slugChanged = action.data.slug !== state.data.basicInfo.slug;
          return {
            ...state,
            data: { ...state.data, basicInfo: action.data },
            slugStatus: slugChanged ? "idle" : state.slugStatus,
          };
        }
        case "locationTime":
          return { ...state, data: { ...state.data, locationTime: action.data } };
        case "operatingHours":
          return {
            ...state,
            data: { ...state.data, operatingHours: action.data },
            errors: { ...state.errors, operatingHours: null },
          };
        case "hoursDraft":
          return {
            ...state,
            data: {
              ...state.data,
              hoursDraft: action.data,
              operatingHours: hoursFromDraft(action.data),
            },
            errors: { ...state.errors, operatingHours: null },
          };
        case "settings":
          return { ...state, data: { ...state.data, settings: action.data } };
        case "floorPlan":
          // A whole draft from the chat (#9475); the step's own picker uses SET_TEMPLATE.
          return {
            ...state,
            data: { ...state.data, floorPlan: action.data },
            errors: { ...state.errors, floorPlan: null },
          };
        case "theme":
          return { ...state, data: { ...state.data, theme: action.data } };
        default:
          return state;
      }

    case "NEXT": {
      const { state: validated, valid } = runStepValidation(state);
      if (!valid) return validated;
      const nextStep = Math.min(validated.step + 1, TOTAL_STEPS);
      return {
        ...validated,
        step: nextStep,
        highestStepReached: Math.max(validated.highestStepReached, nextStep),
      };
    }

    case "VALIDATE":
      // Recompute the current step's errors without advancing — restores the
      // on-blur field validation the step inputs wire to onValidate.
      return runStepValidation(state).state;

    case "BACK": {
      const floor = state.launch.venueId !== null ? 5 : 1;
      return { ...state, step: Math.max(state.step - 1, floor) };
    }

    case "GO_TO_STEP": {
      const floor = state.launch.venueId !== null ? 5 : 1;
      if (action.step >= floor && action.step <= state.highestStepReached) {
        return { ...state, step: action.step };
      }
      return state;
    }

    case "SLUG_CHECK_START":
      return { ...state, slugStatus: "checking" };

    case "SLUG_CHECK_RESULT": {
      if (action.status === "taken") {
        return {
          ...state,
          slugStatus: "taken",
          errors: {
            ...state.errors,
            basicInfo: {
              ...state.errors.basicInfo,
              slug: validateBasicInfo(state.data.basicInfo, "taken").slug,
            },
          },
        };
      }
      const { slug: _removed, ...rest } = state.errors.basicInfo;
      return { ...state, slugStatus: action.status, errors: { ...state.errors, basicInfo: rest } };
    }

    case "SET_TEMPLATE":
      return {
        ...state,
        data: {
          ...state.data,
          floorPlan: draftFromTemplate(action.templateId, state.data.floorPlan.sizeId),
        },
        errors: { ...state.errors, floorPlan: null },
      };

    case "SET_ROOM_SIZE":
      return {
        ...state,
        data: { ...state.data, floorPlan: resizeDraft(state.data.floorPlan, action.sizeId) },
      };

    case "ADD_DRAFT_TABLE": {
      const table = draftTableFromCreateRequest(action.request, action.request.name);
      return {
        ...state,
        data: {
          ...state.data,
          floorPlan: {
            ...state.data.floorPlan,
            tables: [...state.data.floorPlan.tables, table],
            pristine: false,
          },
        },
      };
    }

    case "MOVE_DRAFT_TABLE":
      return {
        ...state,
        data: {
          ...state.data,
          floorPlan: {
            ...state.data.floorPlan,
            tables: state.data.floorPlan.tables.map((table) =>
              table.localId === action.localId ? { ...table, x: action.x, y: action.y } : table
            ),
            pristine: false,
          },
        },
      };

    case "REMOVE_DRAFT_TABLE":
      return {
        ...state,
        data: {
          ...state.data,
          floorPlan: {
            ...state.data.floorPlan,
            tables: state.data.floorPlan.tables.filter((table) => table.localId !== action.localId),
            pristine: false,
          },
        },
      };

    case "SET_LAUNCH_PROGRESS":
      return { ...state, launch: action.progress };

    default:
      return state;
  }
}

export interface OnboardingWizardActions {
  setStepData: <K extends keyof OnboardingWizardData>(
    step: K,
    data: OnboardingWizardData[K]
  ) => void;
  next: () => void;
  back: () => void;
  goToStep: (step: number) => void;
  validateStep: () => void;
  checkSlugAvailability: (checkPromise: Promise<unknown>) => Promise<void>;
  setTemplate: (templateId: TemplateId) => void;
  setRoomSize: (sizeId: RoomSizeId) => void;
  addDraftTable: (request: CreateTableRequest) => void;
  moveDraftTable: (localId: string, x: number, y: number) => void;
  removeDraftTable: (localId: string) => void;
  setLaunchProgress: (progress: LaunchProgress) => void;
}

export interface OnboardingWizardResult {
  step: number;
  data: OnboardingWizardData;
  errors: OnboardingWizardErrors;
  highestStepReached: number;
  slugStatus: SlugStatus;
  launch: LaunchProgress;
  actions: OnboardingWizardActions;
}

/**
 * `userId` scopes the persisted draft to the signed-in user. Without one (not signed in, or an
 * auth user with no id) nothing is read or written, so no draft can ever cross accounts.
 */
export function useOnboardingWizard(userId?: string): OnboardingWizardResult {
  const [state, dispatch] = useReducer(reducer, userId, initState);

  // Persist as the owner goes, so a failed submit, a reload or a navigation away loses nothing
  // (#10567). Once Launch has activated the plan the venue exists and the draft is spent.
  useEffect(() => {
    if (userId === undefined) return;
    if (state.launch.activated) {
      clearOnboardingDraft();
      return;
    }
    saveOnboardingDraft(userId, {
      step: state.step,
      highestStepReached: state.highestStepReached,
      data: { ...state.data },
      launch: {
        venueId: state.launch.venueId,
        floorPlanId: state.launch.floorPlanId,
        hoursSaved: state.launch.hoursSaved,
        sectionsDone: state.launch.sectionsDone,
        membershipDone: state.launch.membershipDone,
        createdTableNames: state.launch.createdTableNames,
      },
    });
  }, [userId, state.step, state.highestStepReached, state.data, state.launch]);

  const slugCheckSeqRef = useRef(0);

  const setStepData = useCallback(
    <K extends keyof OnboardingWizardData>(step: K, data: OnboardingWizardData[K]) => {
      switch (step) {
        case "basicInfo":
          slugCheckSeqRef.current += 1;
          dispatch({ type: "SET_STEP_DATA", step: "basicInfo", data: data as BasicInfoData });
          return;
        case "locationTime":
          dispatch({
            type: "SET_STEP_DATA",
            step: "locationTime",
            data: data as LocationTimeData,
          });
          return;
        case "operatingHours":
          dispatch({
            type: "SET_STEP_DATA",
            step: "operatingHours",
            data: data as OperatingHours,
          });
          return;
        case "hoursDraft":
          dispatch({
            type: "SET_STEP_DATA",
            step: "hoursDraft",
            data: data as QuickSetupDraft,
          });
          return;
        case "settings":
          dispatch({ type: "SET_STEP_DATA", step: "settings", data: data as SettingsData });
          return;
        case "floorPlan":
          dispatch({ type: "SET_STEP_DATA", step: "floorPlan", data: data as FloorPlanDraft });
          return;
        case "theme":
          dispatch({ type: "SET_STEP_DATA", step: "theme", data: data as VenueTheme | null });
      }
    },
    []
  );

  const next = useCallback(() => dispatch({ type: "NEXT" }), []);
  const back = useCallback(() => dispatch({ type: "BACK" }), []);
  const goToStep = useCallback((step: number) => dispatch({ type: "GO_TO_STEP", step }), []);
  const validateStep = useCallback(() => dispatch({ type: "VALIDATE" }), []);

  const checkSlugAvailability = useCallback(
    async (checkPromise: Promise<unknown>): Promise<void> => {
      const seq = ++slugCheckSeqRef.current;
      dispatch({ type: "SLUG_CHECK_START" });
      try {
        await checkPromise;
        if (slugCheckSeqRef.current !== seq) return;
        dispatch({ type: "SLUG_CHECK_RESULT", status: "taken" });
      } catch (err) {
        if (slugCheckSeqRef.current !== seq) return;
        // Only "no venue has it" (404) means free; any other failure checked nothing.
        const free = err instanceof ApiClientError && err.statusCode === 404;
        dispatch({ type: "SLUG_CHECK_RESULT", status: free ? "available" : "idle" });
      }
    },
    []
  );

  const setRoomSize = useCallback(
    (sizeId: RoomSizeId) => dispatch({ type: "SET_ROOM_SIZE", sizeId }),
    []
  );

  const setTemplate = useCallback(
    (templateId: TemplateId) => dispatch({ type: "SET_TEMPLATE", templateId }),
    []
  );
  const addDraftTable = useCallback(
    (request: CreateTableRequest) => dispatch({ type: "ADD_DRAFT_TABLE", request }),
    []
  );
  const moveDraftTable = useCallback(
    (localId: string, x: number, y: number) =>
      dispatch({ type: "MOVE_DRAFT_TABLE", localId, x, y }),
    []
  );
  const removeDraftTable = useCallback(
    (localId: string) => dispatch({ type: "REMOVE_DRAFT_TABLE", localId }),
    []
  );
  const setLaunchProgress = useCallback(
    (progress: LaunchProgress) => dispatch({ type: "SET_LAUNCH_PROGRESS", progress }),
    []
  );

  // Stabilise the actions object identity across renders. Each callback is
  // already memoized, so this object never changes — consumers can safely list
  // `actions` in effect dependency arrays without re-running every render.
  const actions = useMemo<OnboardingWizardActions>(
    () => ({
      setStepData,
      next,
      back,
      goToStep,
      validateStep,
      checkSlugAvailability,
      setTemplate,
      setRoomSize,
      addDraftTable,
      moveDraftTable,
      removeDraftTable,
      setLaunchProgress,
    }),
    [
      setStepData,
      next,
      back,
      goToStep,
      validateStep,
      checkSlugAvailability,
      setTemplate,
      setRoomSize,
      addDraftTable,
      moveDraftTable,
      removeDraftTable,
      setLaunchProgress,
    ]
  );

  return {
    step: state.step,
    data: state.data,
    errors: state.errors,
    highestStepReached: state.highestStepReached,
    slugStatus: state.slugStatus,
    launch: state.launch,
    actions,
  };
}

/** Build the CreateVenueRequest payload from the wizard's collected data. Pure. */
export function buildOnboardingPayload(data: OnboardingWizardData): CreateVenueRequest {
  const payload: CreateVenueRequest = {
    name: data.basicInfo.name.trim(),
    slug: data.basicInfo.slug.trim(),
    ianaTimezone: data.locationTime.ianaTimezone,
    currencyCode: data.locationTime.currencyCode,
  };

  if (data.basicInfo.venueGroupId) {
    payload.venueGroupId = data.basicInfo.venueGroupId;
  }

  if (Object.keys(data.operatingHours).length > 0) {
    payload.operatingHours = data.operatingHours;
  }

  const venueSettings: VenueSettings = {};
  if (data.settings.defaultReservationDuration !== "") {
    venueSettings.defaultReservationDuration = Number(data.settings.defaultReservationDuration);
  }
  if (data.settings.maxPartySize !== "") {
    venueSettings.maxPartySize = Number(data.settings.maxPartySize);
  }
  if (data.settings.advanceBookingDays !== "") {
    venueSettings.maxAdvanceBooking = Number(data.settings.advanceBookingDays);
  }

  if (data.theme !== null) {
    venueSettings.theme = data.theme;
  }

  if (Object.keys(venueSettings).length > 0) {
    payload.settings = venueSettings;
  }

  return payload;
}
