import { useCallback, useEffect, useId, useMemo, useRef } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useAuth } from "@mbe/auth/react";
import { useDescribeChatTool } from "../../constants/chatToolLabel.js";
import { useChatFeedback } from "../../hooks/useChatFeedback.js";
import { streamNDJSON } from "@mbe/api-client/streaming";
import { reportHandledError } from "@mbe/sentry/react";
import { Button, ChatPanel, Text } from "@mattbutlerengineering/rialto";
import { useMotionPreset } from "@mattbutlerengineering/rialto/providers";
import { detectTimezone } from "./LocationTimeStep.js";
import { onboardingDraftOf, type OnboardingPatchTarget } from "./onboarding-chat-patch.js";
import {
  createOnboardingChatStream,
  type AppliedPatch,
  type FallbackReason,
} from "./onboarding-chat-stream.js";
import {
  describeOnboardingRejection,
  focusFirstFilledField,
  type FilledItem,
} from "./useOnboardingChatState.js";
import { useClippedEdges } from "./useClippedEdges.js";
import styles from "./OnboardingChat.module.css";

import type { OnboardingChatStep } from "./onboarding-chat-types.js";

const ONBOARDING_CHAT_API = "/api/gen/onboarding";
// ChatPanel's request body does not use the domain schemas; the server owns the prompt.
const NO_DOMAIN_CONTEXT = { schemas: [] };
const NOOP = () => {};

/** One filled field as a phrase with its unit, e.g. "Reservation length: 90 min". */
function summarize({ field, value }: FilledItem, t: TFunction): string {
  switch (field) {
    case "ianaTimezone":
      return t("onboarding.chat.summary.ianaTimezone", { value });
    case "currencyCode":
      return t("onboarding.chat.summary.currencyCode", { value });
    case "defaultReservationDuration":
      return t("onboarding.chat.summary.defaultReservationDuration", { value });
    case "maxPartySize":
      return t("onboarding.chat.summary.maxPartySize", { value });
    case "advanceBookingDays":
      return Number(value) === 0
        ? t("onboarding.chat.summary.advanceBookingToday")
        : t("onboarding.chat.summary.advanceBookingDays", { count: Number(value) });
    case "serviceName":
    case "opens":
    case "closes":
    case "lastSeating":
    case "days":
    case "templateId":
    case "roomSize":
      return t(`onboarding.chat.summary.${field}`, { value });
  }
}

/** The steps whose form fields carry the "Filled from chat" mark the Review action focuses. */
const MARKED_STEPS: readonly OnboardingChatStep[] = ["locationTime", "settings"];

/** The wizard step each chat step's Next button leads to. */
const NEXT_STEP = {
  locationTime: "hours",
  hours: "settings",
  settings: "floorPlan",
  floorPlan: "launch",
} as const satisfies Record<OnboardingChatStep, string>;

/** Moves focus to the form's heading, for the steps whose fields carry no chat mark. */
function focusStepHeading(reducedMotion: boolean): void {
  const heading = document.querySelector<HTMLElement>("[data-step-heading]");
  if (!heading) return;
  heading.focus({ preventScroll: true });
  heading.scrollIntoView?.({ block: "start", behavior: reducedMotion ? "auto" : "smooth" });
}

/** Brings the summary into view when the chat fills something new, not when it mounts with it. */
function useRevealNewFill(filled: readonly FilledItem[]) {
  const ref = useRef<HTMLDivElement>(null);
  const signature = filled.map(({ field, value }) => `${field}:${value}`).join("|");
  const shown = useRef(signature);
  useEffect(() => {
    if (shown.current === signature) return;
    shown.current = signature;
    if (signature !== "") ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [signature]);
  return ref;
}

/** A stable getter for the newest `value`, safe to call from callbacks that outlive a render. */
function useLatest<T>(value: T): () => T {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  }, [value]);
  return useCallback(() => ref.current, []);
}

interface OnboardingChatProps {
  step: OnboardingChatStep;
  /** The wizard's current data: patches merge over it and the step's values ride along as `draft`. */
  target: OnboardingPatchTarget;
  onApplied: (patch: AppliedPatch) => void;
  /** The chat steps aside (cost ceiling or a failed stream); the form carries on. */
  onFallback: (reason: FallbackReason) => void;
  /** What the chat just filled, for the summary under it. Empty when nothing is marked. */
  filled: readonly FilledItem[];
}

const ONBOARDING_WELCOME_KEYS = {
  locationTime: {
    title: "onboarding.chat.welcome.locationTime.title",
    description: "onboarding.chat.welcome.locationTime.description",
  },
  hours: {
    title: "onboarding.chat.welcome.hours.title",
    description: "onboarding.chat.welcome.hours.description",
  },
  settings: {
    title: "onboarding.chat.welcome.settings.title",
    description: "onboarding.chat.welcome.settings.description",
  },
  floorPlan: {
    title: "onboarding.chat.welcome.floorPlan.title",
    description: "onboarding.chat.welcome.floorPlan.description",
  },
} as const satisfies Record<OnboardingChatStep, { title: string; description: string }>;

const ONBOARDING_WELCOME_FALLBACK = {
  title: "onboarding.chat.welcome.default.title",
  description: "onboarding.chat.welcome.default.description",
} as const;

/** Contextual welcome keys for an onboarding step, with a venue-setup fallback. */
export function onboardingWelcomeKeys(step: string | undefined) {
  return step && Object.hasOwn(ONBOARDING_WELCOME_KEYS, step)
    ? ONBOARDING_WELCOME_KEYS[step as OnboardingChatStep]
    : ONBOARDING_WELCOME_FALLBACK;
}

/**
 * The lead surface on a chat-supported onboarding step (#9474): rialto's `ChatPanel` over a
 * stream that applies typed patches through the step validator. Nothing is written to the
 * server here; the wizard still saves once, at Launch.
 */
export function OnboardingChat({
  step,
  target,
  onApplied,
  onFallback,
  filled,
}: OnboardingChatProps) {
  const { t, i18n } = useTranslation();
  const describeTool = useDescribeChatTool();
  const sendFeedback = useChatFeedback();
  const { accessToken } = useAuth();
  const { reduced } = useMotionPreset();
  const panelRef = useRef<HTMLDivElement>(null);
  useClippedEdges(panelRef);
  const summaryRef = useRevealNewFill(filled);
  const filledHeadingId = useId();

  // The stream outlives renders (ChatPanel keeps it in a ref), so it reads the wizard's data and
  // the callbacks as they are when a patch arrives, not as they were when it was built.
  const latest = useLatest({ step, target, onApplied, onFallback });

  const stream = useMemo(
    () =>
      createOnboardingChatStream({
        base: streamNDJSON,
        getTarget: () => latest().target,
        onApplied: (patch) => latest().onApplied(patch),
        onFallback: (reason) => latest().onFallback(reason),
        onMalformed: () =>
          reportHandledError(new Error("Malformed onboarding patch"), "onboarding-chat"),
        describeRejection: (result) => describeOnboardingRejection(t, latest().step, result),
      }),
    [t, latest]
  );

  const getAccessToken = useCallback(() => accessToken, [accessToken]);
  // The server takes the step's values as flat strings (hand edits reach the model that way).
  const draft = useMemo(() => onboardingDraftOf(step, target), [step, target]);
  const browserTimeZone = useMemo(() => detectTimezone(), []);
  const requestContext = useMemo(
    () => ({
      step,
      draft,
      locale: i18n.language,
      // The browser's zone, when it is one the form offers; omitted otherwise.
      ...(browserTimeZone ? { timeZone: browserTimeZone } : {}),
    }),
    [step, draft, i18n.language, browserTimeZone]
  );
  const suggestions = useMemo(() => [t(`onboarding.chat.suggestion.${step}`)], [t, step]);
  const welcome = useMemo(() => {
    const keys = onboardingWelcomeKeys(step);
    return { title: t(keys.title), description: t(keys.description) };
  }, [t, step]);

  return (
    <section className={styles.chat} aria-label={t("onboarding.chat.region")}>
      <div ref={panelRef} className={styles.panel}>
        <ChatPanel
          standalone
          headerTitle={t("onboarding.chat.heading")}
          onClose={NOOP}
          api={ONBOARDING_CHAT_API}
          stream={stream}
          domainContext={NO_DOMAIN_CONTEXT}
          getAccessToken={getAccessToken}
          requestContext={requestContext}
          suggestions={suggestions}
          welcome={welcome}
          describeTool={describeTool}
          onFeedback={sendFeedback}
          voiceInput
        />
      </div>
      {filled.length > 0 && (
        // On a phone the form is below the fold of the chat, so say what changed right here.
        <div ref={summaryRef} className={styles.summary}>
          <Text variant="label" id={filledHeadingId}>
            {t("onboarding.chat.filledHeading")}
          </Text>
          <ul className={styles.filledList} aria-labelledby={filledHeadingId}>
            {filled.map((item) => (
              <li key={item.field}>
                <Text variant="caption" color="secondary">
                  {summarize(item, t)}
                </Text>
              </li>
            ))}
          </ul>
          <Text variant="caption">
            {t("onboarding.chat.nextHint", {
              next: t("onboarding.actions.nextTo", {
                step: t(`onboarding.steps.${NEXT_STEP[step]}.label`),
              }),
            })}
          </Text>
          <Button
            variant="secondary"
            aria-label={t("onboarding.chat.reviewLabel")}
            onClick={() =>
              MARKED_STEPS.includes(step)
                ? focusFirstFilledField(reduced)
                : focusStepHeading(reduced)
            }
          >
            {t("onboarding.chat.review")}
          </Button>
        </div>
      )}
    </section>
  );
}
