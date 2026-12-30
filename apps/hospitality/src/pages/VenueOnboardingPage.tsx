import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "@mbe/auth/react";
import { Button, Card, Text, Stack, useToast } from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import { useApiClient } from "../hooks/useApiClient.js";
import { StepIndicator } from "../components/venue-onboarding/StepIndicator";
import { StepHeading } from "../components/venue-onboarding/StepHeading.js";
import { ONBOARDING_STEPS } from "../components/venue-onboarding/onboarding-steps.js";
import { isValidSlug } from "../components/venue-onboarding/BasicInfoStep";
import { WelcomeStep } from "../components/venue-onboarding/WelcomeStep";
import { LocationTimeStep } from "../components/venue-onboarding/LocationTimeStep";
import { QuickSetupHoursStep } from "../components/availability/QuickSetupHoursStep.js";
import { SettingsStep } from "../components/venue-onboarding/SettingsStep";
import { FloorPlanStep } from "../components/venue-onboarding/FloorPlanStep";
import { ThemeOptionalSection } from "../components/venue-onboarding/ThemeOptionalSection.js";
import { LaunchStep } from "../components/venue-onboarding/LaunchStep";
import { layoutCounts } from "../components/venue-onboarding/floor-plan-copy.js";
import {
  draftFromTemplate,
  resizeDraft,
} from "../components/venue-onboarding/floor-plan-templates.js";
import { runLaunchSequence } from "../components/venue-onboarding/launch-sequence.js";
import {
  buildOnboardingPayload,
  TOTAL_STEPS,
} from "../components/venue-onboarding/useOnboardingWizard.js";
import { useOnboardingWizardContext } from "../components/venue-onboarding/OnboardingWizardContext.js";
import { OnboardingChat } from "../components/venue-onboarding/OnboardingChat.js";
import { chatStepFor } from "../components/venue-onboarding/onboarding-chat-types.js";
import type { AppliedPatch } from "../components/venue-onboarding/onboarding-chat-stream.js";
import { useOnboardingChatState } from "../components/venue-onboarding/useOnboardingChatState.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { LiveStatus } from "../components/LiveStatus.js";
import { useStatusMessage } from "../hooks/useStatusMessage.js";
import styles from "./VenueOnboardingPage.module.css";
import { availabilityPath } from "../components/availability/availability-address.js";

export function VenueOnboardingPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { accessToken } = useAuth();
  const api = useApiClient();
  const { venues, venuesError, selectedVenueId, setVenueId, refetchVenues } = useVenue();
  const { toast } = useToast();
  // Set once LaunchStep's celebration animation finishes — a useState setter
  // is stable across renders, unlike setVenueId from context, so the
  // celebration timer's captured onCelebrationDone callback is never stale.
  const [celebrationDone, setCelebrationDone] = useState(false);
  const [rehearseAfterLaunch, setRehearseAfterLaunch] = useState(false);
  const launchingRef = useRef(false);

  const { step, data, errors, highestStepReached, slugStatus, launch, actions } =
    useOnboardingWizardContext();

  // The only real "a launch is in progress, don't let the user navigate away"
  // signal — isSubmitting/submitError were retired (#4824): nothing has
  // dispatched SUBMIT_START since actions.submit was retired in #4804, so
  // that flag was permanently false and never actually guarded anything.
  const launchInFlight = launch.inFlightStage !== null;
  const isLaunchedVenueListed = venues.some((venue) => venue.id === launch.venueId);
  const listFailure =
    celebrationDone && venuesError && !isLaunchedVenueListed ? describeApiError(venuesError) : null;

  // Chat beside the form (#9474, #9475). The venue's name (1) and Launch (6) have no chat.
  const { status, announce } = useStatusMessage();
  const chatStep = chatStepFor(step);
  const applyPatch = (patch: AppliedPatch) => {
    switch (patch.step) {
      case "locationTime":
        return actions.setStepData("locationTime", patch.data);
      case "settings":
        return actions.setStepData("settings", patch.data);
      case "hours":
        return actions.setStepData("hoursDraft", patch.data);
      case "floorPlan":
        return actions.setStepData("floorPlan", patch.data);
    }
  };
  const chat = useOnboardingChatState({
    step: chatStep,
    locationTime: data.locationTime,
    settings: data.settings,
    hours: data.hoursDraft,
    floorPlan: data.floorPlan,
    setStepData: applyPatch,
    announce,
  });

  // Debounced slug-uniqueness check — the actual check-and-dispatch lifecycle
  // (checking -> taken/available) lives entirely inside actions.checkSlugAvailability.
  useEffect(() => {
    const slug = data.basicInfo.slug.trim();
    if (!slug || !isValidSlug(slug) || !accessToken) {
      return;
    }

    const timer = setTimeout(() => {
      actions.checkSlugAvailability(api.venues.getBySlug(slug));
    }, 500);

    return () => clearTimeout(timer);
  }, [data.basicInfo.slug, accessToken, api, actions]);

  // Called by LaunchStep's Launch button, and by its Retry banner once a
  // stage fails. One resumable pass of the launch sequence from the
  // wizard's current progress — retry is the same call with the same
  // (partially-completed) progress, so a done stage never repeats. Errors
  // propagate so LaunchStep knows not to celebrate — the failure is already
  // visible via launch.failedStage, updated live through onProgress.
  const handleLaunch = async () => {
    if (launchingRef.current) return;
    launchingRef.current = true;
    try {
      const result = await runLaunchSequence(
        api,
        data.floorPlan,
        buildOnboardingPayload(data),
        launch,
        actions.setLaunchProgress,
        data.hoursDraft
      );

      if (result.failedStage !== null) {
        throw new Error(result.errorMessage ?? t("onboarding.errors.generic"));
      }

      await refetchVenues();

      const venueName = data.basicInfo.name.trim();
      const planName = data.floorPlan.planName;
      const tableCount = data.floorPlan.tables.length;
      const description =
        tableCount > 0
          ? t("onboarding.page.toastReady", {
              name: venueName,
              tables: layoutCounts(t, data.floorPlan.tables).tables,
              plan: planName,
            })
          : t("onboarding.page.toastReadyEmpty", { name: venueName, plan: planName });

      toast({
        title: t("onboarding.page.toastTitle"),
        description,
        variant: "success",
        duration: 5000,
      });
    } finally {
      launchingRef.current = false;
    }
  };

  // Called by LaunchStep once its brief success celebration finishes.
  // Navigation itself waits on the handoff effect below, which needs the
  // refetched venue list to have landed first.
  const handleCelebrationDone = () => {
    setCelebrationDone(true);
    // The read after the launch may have failed, and nothing else would ask again (#14997).
    if (!isLaunchedVenueListed) void refetchVenues();
  };

  const handleRehearse = () => {
    setRehearseAfterLaunch(true);
    handleCelebrationDone();
  };

  // Called by LaunchStep's Retry banner. Retry bypasses LaunchStep's own
  // celebration wrapper (that wrapper only wraps the primary Launch button),
  // so a successful retry never fires onCelebrationDone on its own — the
  // handoff effect below would then never navigate, leaving the manager
  // parked on the launch screen with a disabled Launch button even though
  // the venue is live. Marking celebrationDone directly on retry success
  // closes that gap without touching LaunchStep.
  const handleRetry = async () => {
    if (launchingRef.current) return;
    try {
      await handleLaunch();
      setCelebrationDone(true);
    } catch {
      // A failed retry already surfaces via launch.failedStage/errorMessage
      // (dispatched inside runLaunchSequence's onProgress) — nothing further
      // to do here besides preventing an unhandled rejection on a repeat
      // failure (#4824 Finding 2).
    }
  };

  // Handoff, part 1: once the refetched venue list contains the launched
  // venue and it isn't the active selection yet, select it. setVenueId
  // refuses an id absent from venues, which is exactly why this waits for
  // refetchVenues (inside handleLaunch) to land first.
  useEffect(() => {
    if (launch.venueId === null || selectedVenueId === launch.venueId) return;
    if (!isLaunchedVenueListed) return;
    setVenueId(launch.venueId);
  }, [isLaunchedVenueListed, launch.venueId, selectedVenueId, setVenueId]);

  // Handoff, part 2: once the new venue is selected and the celebration has
  // finished, hand off into the floor plan editor. If the refetch above
  // never surfaces the new venue, selectedVenueId never matches and the
  // manager stays on the celebration rather than bouncing through
  // DashboardLayout's no-venue gate back to /onboarding.
  useEffect(() => {
    if (!celebrationDone || launch.floorPlanId === null) return;
    if (selectedVenueId !== launch.venueId) return;
    navigate(
      rehearseAfterLaunch
        ? "/timeline?rehearsal=true"
        : availabilityPath({ view: "floorPlans", floorPlanId: launch.floorPlanId }),
      {
        replace: true,
      }
    );
  }, [
    celebrationDone,
    rehearseAfterLaunch,
    launch.floorPlanId,
    launch.venueId,
    selectedVenueId,
    navigate,
  ]);

  // Chat beside the form on the steps with patch support (#9474). A step the chat stepped aside
  // from (cost ceiling or a failed stream) shows the form alone, with a calm note.
  const chatSteppedAside = chatStep !== undefined && chat.asideReason !== undefined;
  // Once Launch has created the venue the floor plan is frozen (#4825), so a patch cannot apply.
  const planFrozen = chatStep === "floorPlan" && launch.venueId !== null;
  const showChat = chatStep !== undefined && !chatSteppedAside && !planFrozen;

  const chatNote = showChat ? t("onboarding.chat.sharedFields") : undefined;

  // The floor plan canvas wants more room than the 40rem review card — widen
  // the container on step 5 only; the chat steps need room for two columns.
  const containerClassName = [
    styles.wizardContainer,
    step === 5 ? styles.wizardContainerWide : null,
    showChat ? styles.wizardContainerChat : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={containerClassName}>
      <LiveStatus status={status} />
      {/* Condensed progress indicator — mobile only; desktop uses the vertical
          rail in the OnboardingLayout brand panel (hidden here at >= 768px). */}
      <div className={styles.mobileProgress}>
        <StepIndicator
          currentStep={step}
          totalSteps={TOTAL_STEPS}
          highestStepReached={highestStepReached}
          onStepClick={launchInFlight ? undefined : actions.goToStep}
        />
      </div>

      <div className={showChat ? styles.chatLayoutHost : undefined}>
        <div className={showChat ? styles.chatLayout : undefined}>
          {showChat && (
            <OnboardingChat
              key={chatStep}
              step={chatStep}
              target={chat.target}
              onApplied={chat.onApplied}
              onFallback={(reason) => chat.onFallback(chatStep, reason)}
              filled={chat.filledItems}
            />
          )}

          <Card>
            <Stack gap="lg">
              {chatStep !== undefined && chat.asideReason !== undefined && (
                <Stack direction="row" gap="sm" align="center" wrap>
                  <Text variant="caption" color="secondary">
                    {t("onboarding.chat.fallbackNote")}
                  </Text>
                  {/* Only the cost ceiling is final; a network or stream failure may pass. */}
                  {chat.asideReason === "error" && (
                    <Button variant="secondary" onClick={() => chat.retry(chatStep)}>
                      {t("onboarding.chat.tryAgain")}
                    </Button>
                  )}
                </Stack>
              )}

              {step === 1 && (
                <WelcomeStep
                  data={data.basicInfo}
                  errors={errors.basicInfo}
                  onChange={(basicInfo) => actions.setStepData("basicInfo", basicInfo)}
                  onValidate={actions.validateStep}
                  slugStatus={slugStatus}
                />
              )}

              {step === 2 && (
                <>
                  <StepHeading
                    title={t("onboarding.locationTime.heading")}
                    intro={t("onboarding.locationTime.intro")}
                    note={chatNote}
                  />
                  <LocationTimeStep
                    data={data.locationTime}
                    errors={errors.locationTime}
                    onChange={(locationTime) => {
                      chat.noteEdit("locationTime", locationTime);
                      actions.setStepData("locationTime", locationTime);
                    }}
                    onValidate={actions.validateStep}
                    filled={chat.filledFields}
                  />
                </>
              )}

              {step === 3 && (
                <>
                  <StepHeading
                    title={t("onboarding.hours.heading")}
                    intro={t("onboarding.hours.intro")}
                    note={chatNote}
                  />
                  <QuickSetupHoursStep
                    draft={data.hoursDraft}
                    errors={errors.operatingHours ?? undefined}
                    onChange={(hoursDraft) => {
                      chat.noteEdit("hours", hoursDraft);
                      actions.setStepData("hoursDraft", hoursDraft);
                    }}
                  />
                </>
              )}

              {step === 4 && (
                <>
                  <StepHeading
                    title={t("onboarding.settings.heading")}
                    intro={t("onboarding.settings.intro")}
                    note={chatNote}
                  />
                  <SettingsStep
                    data={data.settings}
                    errors={errors.settings}
                    onChange={(settings) => {
                      chat.noteEdit("settings", settings);
                      actions.setStepData("settings", settings);
                    }}
                    onValidate={actions.validateStep}
                    filled={chat.filledFields}
                  />
                  <ThemeOptionalSection
                    theme={data.theme}
                    onChange={(theme) => actions.setStepData("theme", theme)}
                  />
                </>
              )}

              {step === 5 && (
                <>
                  <StepHeading
                    title={t("onboarding.floorPlan.heading")}
                    intro={t("onboarding.floorPlan.intro")}
                    note={chatNote}
                  />
                  <FloorPlanStep
                    draft={data.floorPlan}
                    error={errors.floorPlan}
                    onSelectTemplate={(templateId) => {
                      chat.noteEdit(
                        "floorPlan",
                        draftFromTemplate(templateId, data.floorPlan.sizeId)
                      );
                      actions.setTemplate(templateId);
                    }}
                    onSelectSize={(sizeId) => {
                      chat.noteEdit("floorPlan", resizeDraft(data.floorPlan, sizeId));
                      actions.setRoomSize(sizeId);
                    }}
                    onAddTable={actions.addDraftTable}
                    onMoveTable={actions.moveDraftTable}
                    onRemoveTable={actions.removeDraftTable}
                    readOnly={launch.venueId !== null}
                  />
                </>
              )}

              {listFailure && (
                <ErrorRetryBanner
                  title={t("layout.venuesNotLoaded")}
                  error={listFailure.detail}
                  details={listFailure.raw}
                  onRetry={() => void refetchVenues()}
                />
              )}

              {step === 6 && (
                <LaunchStep
                  basicInfo={data.basicInfo}
                  locationTime={data.locationTime}
                  hoursDraft={data.hoursDraft}
                  settings={data.settings}
                  onLaunch={handleLaunch}
                  onCelebrationDone={handleCelebrationDone}
                  onRehearse={handleRehearse}
                  floorPlan={data.floorPlan}
                  launch={launch}
                  onRetry={handleRetry}
                />
              )}

              <Stack direction="row" gap="md" justify="between">
                <Button
                  variant="secondary"
                  onClick={actions.back}
                  disabled={step === 1 || launchInFlight}
                >
                  {t("onboarding.actions.back")}
                </Button>

                {step < TOTAL_STEPS && (
                  <Button variant="primary" onClick={actions.next}>
                    {t("onboarding.actions.nextTo", {
                      step: t(`onboarding.steps.${ONBOARDING_STEPS[step]!.id}.label`),
                    })}
                  </Button>
                )}
              </Stack>
            </Stack>
          </Card>
        </div>
      </div>
    </div>
  );
}
