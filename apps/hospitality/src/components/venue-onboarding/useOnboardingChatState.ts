import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { RoomSizeId, RoomTemplateId } from "@mbe/types";
import type { QuickSetupDraft } from "../availability/quick-setup-draft.js";
import type { FloorPlanDraft } from "./floor-plan-draft.js";
import type { SettingsData } from "./SettingsStep.js";
import type { LocationTimeData } from "./LocationTimeStep.js";
import type { OnboardingChatStep } from "./onboarding-chat-types.js";
import type { AppliedPatch, FallbackReason } from "./onboarding-chat-stream.js";
import { parseDays, weekdayLabel } from "./onboarding-chat-patch-hours.js";
import {
  onboardingDraftOf,
  withApplied,
  type OnboardingPatchTarget,
} from "./onboarding-chat-patch.js";

// Moved to the shared form-chat folder; kept here for the onboarding call sites.
export { focusFirstFilledField } from "../form-chat/focus-first-filled-field.js";

/** How long the "Filled from chat" marks (and the summary chip) stay if the owner does nothing. */
const FILLED_MARK_MS = 12000;

const FIELD_LABEL_KEYS = {
  ianaTimezone: "onboarding.chat.fields.ianaTimezone",
  currencyCode: "onboarding.chat.fields.currencyCode",
  defaultReservationDuration: "onboarding.chat.fields.defaultReservationDuration",
  maxPartySize: "onboarding.chat.fields.maxPartySize",
  advanceBookingDays: "onboarding.chat.fields.advanceBookingDays",
  serviceName: "onboarding.chat.fields.serviceName",
  opens: "onboarding.chat.fields.opens",
  closes: "onboarding.chat.fields.closes",
  lastSeating: "onboarding.chat.fields.lastSeating",
  days: "onboarding.chat.fields.days",
  templateId: "onboarding.chat.fields.templateId",
  roomSize: "onboarding.chat.fields.roomSize",
} as const;

export type ChatField = keyof typeof FIELD_LABEL_KEYS;

function isChatField(field: string): field is ChatField {
  return field in FIELD_LABEL_KEYS;
}

/** One field the chat filled, with the value it was given and the step that holds it. */
export interface FilledItem {
  step: OnboardingChatStep;
  field: ChatField;
  value: string;
}

/** One reply's fills. `askedOn` is the step the owner was on; a field may belong to another. */
interface FilledFromChat {
  askedOn: OnboardingChatStep;
  items: readonly FilledItem[];
}

/** "mon,tue,sat" as the locale's short weekday names. */
function localizedDays(value: string, locale: string): string {
  const names = (parseDays(value) ?? []).map((day) => weekdayLabel(day, locale, "short"));
  return new Intl.ListFormat(locale, { style: "narrow", type: "unit" }).format(names);
}

/** The value as the owner will recognise it: a zone as its city, a room by its name, days by locale. */
function displayValue(field: ChatField, value: string, t: TFunction, locale: string): string {
  switch (field) {
    case "ianaTimezone":
      return (value.split("/").at(-1) ?? value).replace(/_/g, " ");
    case "days":
      return localizedDays(value, locale);
    case "templateId":
      // `value` is a validated template id (the patch gate refuses any other).
      return t(`floorPlan.templates.items.${value as RoomTemplateId}.name`);
    case "roomSize":
      return t(`floorPlan.templates.sizes.${value as RoomSizeId}.name`);
    default:
      return value;
  }
}

function itemsOf(
  patch: AppliedPatch,
  target: OnboardingPatchTarget,
  t: TFunction,
  locale: string
): FilledItem[] {
  const values = onboardingDraftOf(patch.step, withApplied(target, patch));
  return patch.changed.filter(isChatField).map((field) => ({
    step: patch.step,
    field,
    value: displayValue(field, values[field] ?? "", t, locale),
  }));
}

/** "Time zone and currency" / "a, b, and c", in the active locale, first letter capitalised. */
function formatFieldList(labels: readonly string[], locale: string): string {
  const list = new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(labels);
  return list.charAt(0).toLocaleUpperCase(locale) + list.slice(1);
}

interface Options {
  step: OnboardingChatStep | undefined;
  locationTime: LocationTimeData;
  settings: SettingsData;
  hours: QuickSetupDraft;
  floorPlan: FloorPlanDraft;
  /** Writes an applied patch's data into the wizard (the step's own `SET_STEP_DATA`). */
  setStepData: (patch: AppliedPatch) => void;
  announce: (text: string) => void;
}

/**
 * The page-level state of the onboarding chat (#9474, #9475): which steps it has stepped aside
 * from and why, which fields it just filled (marks plus the summary chip), and the announcements.
 */
export function useOnboardingChatState({
  step,
  locationTime,
  settings,
  hours,
  floorPlan,
  setStepData,
  announce,
}: Options) {
  const { t, i18n } = useTranslation();
  const [aside, setAside] = useState<Readonly<Partial<Record<OnboardingChatStep, FallbackReason>>>>(
    {}
  );
  const [filled, setFilled] = useState<FilledFromChat | null>(null);
  // The current reply's fills: a second patch adds to the first instead of replacing it.
  const turnItems = useRef<readonly FilledItem[]>([]);
  const onResponseStart = useCallback(() => {
    turnItems.current = [];
  }, []);

  const target = useMemo<OnboardingPatchTarget>(
    () => ({ locationTime, settings, hours, floorPlan }),
    [locationTime, settings, hours, floorPlan]
  );

  // The marks are for noticing, not for keeping.
  useEffect(() => {
    if (filled === null) return;
    const timer = setTimeout(() => setFilled(null), FILLED_MARK_MS);
    return () => clearTimeout(timer);
  }, [filled]);

  const onApplied = useCallback(
    (patch: AppliedPatch) => {
      setStepData(patch);
      const added = itemsOf(patch, target, t, i18n.language);
      if (added.length === 0 || step === undefined) return;
      const fields = added.map((item) => item.field);
      const items = [...turnItems.current.filter((item) => !fields.includes(item.field)), ...added];
      turnItems.current = items;
      setFilled({ askedOn: step, items });
      announce(
        t("onboarding.chat.filledAnnouncement", {
          fields: formatFieldList(
            items.map((item) => t(FIELD_LABEL_KEYS[item.field])),
            i18n.language
          ),
        })
      );
    },
    [step, setStepData, target, announce, t, i18n.language]
  );

  const onFallback = useCallback(
    (chatStep: OnboardingChatStep, reason: FallbackReason) => {
      setAside((current) => ({ ...current, [chatStep]: reason }));
      announce(t("onboarding.chat.fallbackNote"));
    },
    [announce, t]
  );

  const retry = useCallback((chatStep: OnboardingChatStep) => {
    setAside(({ [chatStep]: _removed, ...rest }) => rest);
  }, []);

  /** The owner changed a step's data by hand: the fields they touched are no longer "from chat". */
  const noteEdit = useCallback(
    <S extends OnboardingChatStep>(editedStep: S, next: OnboardingPatchTarget[S]) => {
      const was = onboardingDraftOf(editedStep, target);
      const now = onboardingDraftOf(editedStep, { ...target, [editedStep]: next });
      const edited = Object.keys(now).filter((key) => was[key] !== now[key]);
      setFilled((current) => {
        if (current === null) return current;
        // Field names are unique across steps, so this only drops the edited step's own.
        const items = current.items.filter((item) => !edited.includes(item.field));
        if (items.length === current.items.length) return current;
        return items.length === 0 ? null : { ...current, items };
      });
    },
    [target]
  );

  const items = filled?.items ?? [];
  const ownItems = items.filter((item) => item.step === step);
  return {
    target,
    asideReason: step === undefined ? undefined : aside[step],
    // Where the owner asked, the summary says everything the reply filled; elsewhere, its own.
    filledItems: filled !== null && filled.askedOn === step ? items : ownItems,
    filledFields: ownItems.map((item) => item.field),
    onResponseStart,
    onApplied,
    onFallback,
    retry,
    noteEdit,
  };
}
