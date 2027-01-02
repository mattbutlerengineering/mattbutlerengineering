import { ExperiencePicker } from "../golden-hour/experience-picker.js";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type {
  ClaimSlotAlertResponse,
  PublicVenueConfig,
  ReservationSource,
  TimeSlot,
} from "@mbe/types";
import type { PublicTableMapTable } from "@mbe/api-client";
import { usePublicApiClient } from "../../hooks/usePublicApiClient.js";
import { Alert, Button, EmptyState, Steps, Text } from "@mattbutlerengineering/rialto";
import type { StepItem } from "@mattbutlerengineering/rialto";
import { quoteDeposit } from "@mbe/cancellation-policy";
import { manageReservationUrl, manageSlotAlertUrl } from "../../lib/host-brand.js";
import { WidgetLocalePicker } from "./WidgetLocalePicker.js";
import { DatePartySelector } from "./DatePartySelector";
import { TimeSlotPicker } from "./TimeSlotPicker";
import { TableChoiceStep } from "./TableChoiceStep";
import { GuestDetailsForm } from "./GuestDetailsForm";
import { PaymentStep } from "./PaymentStep";
import { ConfirmationView } from "./ConfirmationView";
import { WaitlistJoinView, formatSlotAlertWindow } from "./WaitlistJoinView";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { LiveWaitlistConfirmation } from "./LiveWaitlistConfirmation";
import { TimeWaitlistJoinView } from "./TimeWaitlistJoinView.js";
import { TimeWaitlistStatusView } from "./TimeWaitlistStatusView.js";
import { closureMessages } from "./closure-messages.js";
import { useBookingFlow, type BookingStep } from "./useBookingFlow.js";
import { effectiveDepositPolicy, withChargedAmount } from "./effectiveDepositPolicy.js";
import { useMemberStatus } from "./useMemberStatus.js";
import { useDepositCancellationTerms } from "./formatDepositCancellationTerms.js";
import {
  bookingHistoryUrl,
  historyStepFromFlow,
  resolveHistoryStep,
  resolveInitialHistoryStep,
  type BookingHistoryStep,
} from "./booking-step-history.js";
import {
  retreatBookingHistory,
  rewindBookingHistoryToStart,
  useBookingStepHistory,
} from "./useBookingStepHistory.js";
import styles from "./BookingWidget.module.css";

export interface BookingWidgetProps {
  venueId: string;
  /**
   * Required for booking: since #4487 the hold lifecycle runs through
   * `/public/v1/venues/:slug/holds`, the only hold route an unauthenticated
   * widget may call. Omitting it leaves the widget browsable but unable to
   * hold a slot (it reports `MISSING_VENUE_SLUG_ERROR`).
   */
  venueSlug?: string;
  apiBaseUrl?: string;
  maxPartySize?: number;
  enableDateRange?: boolean;
  minDate?: string;
  maxDate?: string;
  /**
   * Overrides the manage-token-derived cancellation link ConfirmationView
   * would otherwise build. Mainly for embeds/demos without a real backend
   * manage token; leave unset in production.
   */
  cancellationUrl?: string;
  /**
   * Notified whenever the active (unconfirmed) hold changes — see
   * useBookingFlow's onHoldChange. Lets the embedding page release the hold
   * if the guest closes the tab before confirming (#4978).
   */
  onHoldChange?: (info: { holdId: string; sessionId: string | null } | null) => void;
  className?: string;
  /** Venue contact phone, shown as a tel: link for parties above maxPartySize (#4979). */
  phone?: string;
  stripePublishableKey?: string;
  /** Optional server-derived wait estimate shown when no slots are available; never defaulted client-side. */
  defaultWaitMinutes?: number;
  /**
   * Whether the venue has operating hours configured. Defaults to `true`
   * (assume configured) — pass the result of checking the venue's
   * `operatingHours` to show a setup prompt instead of "No available times".
   */
  hasOperatingHours?: boolean;
  /** Who is viewing this widget — staff get a prompt to configure hours. Defaults to `"guest"`. */
  audience?: "staff" | "guest";
  /** Staff-only: called when the "Set up regular hours" prompt is clicked. */
  onSetHours?: () => void;
  /**
   * IANA timezone the venue operates in (e.g. "America/New_York"). Threaded
   * into every step that displays a slot/reservation time so it renders in
   * the venue's clock rather than the guest's device timezone (#4976).
   */
  venueTimezone?: string;
  /**
   * Regulars Club member link from the invite email (#9627). Sent on availability, hold and
   * confirm calls; the venue decides whether it is valid.
   */
  memberToken?: string;
  /**
   * Time-based waitlist SMS claim link (`?waitlistClaim=...`, ADR-042). Claimed once on mount
   * to create a hold and advance directly to the guest-details step.
   */
  waitlistClaimToken?: string;
  /** Booking channel attribution resolved from `?src=` / `?source=` (#12879). */
  bookingSource?: ReservationSource;
  /**
   * Optional prefill passed from the Guest Concierge Bot when a guest taps a
   * suggested time slot (#12949). Advances to the time step without writing.
   */
  prefill?: {
    key: string;
    date: string;
    partySize: number;
    timeSlot?: string;
    sectionId?: string | null;
    tableId?: string | null;
  } | null;
  /** Optional already-fetched venue config to skip duplicate public config fetch on mount. */
  initialVenueConfig?: PublicVenueConfig;
  /** Optional listener receiving the guest's active date and party size. */
  onSearchCriteriaChange?: (criteria: { date: string; partySize: number }) => void;
  /** Told each step as the guest reaches it, the first one included. */
  onStepReached?: (step: BookingStep) => void;
  /**
   * Cancellation backfill claim link (`?claim=...`, #12877). Validated once on mount
   * to hydrate the pre-held slot and advance directly to guest details.
   */
  slotAlertClaimToken?: string;
  /**
   * Already-claimed slot alert passed from ManageSlotAlertPage (#13122) so
   * guest details hydrate without re-POSTing the non-idempotent claim endpoint.
   */
  claimedSlotAlert?: ClaimSlotAlertResponse;
}

const STEP_LABEL_KEYS = {
  "date-party": "bookingWidget.steps.dateParty",
  "time-slot": "bookingWidget.steps.time",
  "guest-details": "bookingWidget.steps.details",
  payment: "bookingWidget.steps.payment",
} as const;

const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6";

/**
 * Focuses the widget's own step heading or, for steps that title themselves (waitlist,
 * confirmation), the first heading below the widget header, made programmatically focusable.
 */
function focusStepHeading(stepHeading: HTMLElement | null, header: HTMLElement | null) {
  const headings = header?.parentElement?.querySelectorAll<HTMLElement>(HEADING_SELECTOR) ?? [];
  const heading =
    stepHeading ?? Array.from(headings).find((candidate) => !header?.contains(candidate));
  if (!heading) return;
  if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
  heading.focus();
}

export function BookingWidget({
  venueId,
  venueSlug,
  apiBaseUrl = import.meta.env.VITE_API_URL ?? "",
  maxPartySize = 8,
  enableDateRange = false,
  minDate,
  maxDate,
  cancellationUrl,
  onHoldChange,
  className = "",
  phone,
  stripePublishableKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY ?? "",
  defaultWaitMinutes,
  hasOperatingHours = true,
  audience = "guest",
  onSetHours,
  venueTimezone,
  memberToken,
  waitlistClaimToken,
  bookingSource,
  slotAlertClaimToken,
  claimedSlotAlert,
  prefill,
  initialVenueConfig,
  onSearchCriteriaChange,
  onStepReached,
}: BookingWidgetProps) {
  // API client - no auth token for public booking
  const api = usePublicApiClient({ baseUrl: apiBaseUrl, memberToken });
  const member = useMemberStatus(api, venueSlug, memberToken);

  // useBookingFlow owns the availability + Hold effects (slot fetch, Hold
  // create/confirm/release, hold-expiry timer), the venue deposit-config
  // fetch/mapping, and the server's deposit-required verdict behind this
  // seam — the widget below is render-by-state + action-forwarding only.
  // It also owns the date picker's bound (`bookableThrough`): the venue's own
  // maxAdvanceBooking (days), run `leadDays` further for a verified member
  // (#9627); an explicit `maxDate` prop still wins. The closed-dates feed
  // asks for exactly that window (#9950).
  const { state, data, actions, stepKeys, currentStepIndex, bookableThrough } = useBookingFlow({
    api,
    venueSlug,
    stripePublishableKey,
    onHoldChange,
    venuePhone: phone,
    venueTimezone,
    maxDate,
    memberLeadDays: member.kind === "member" ? member.leadDays : 0,
    waitlistClaimToken,
    bookingSource,
    slotAlertClaimToken,
    claimedSlotAlert,
    prefill,
    initialVenueConfig,
  });

  useEffect(() => {
    if (data.selectedDate) {
      onSearchCriteriaChange?.({ date: data.selectedDate, partySize: data.partySize });
    }
  }, [onSearchCriteriaChange, data.selectedDate, data.partySize]);

  useEffect(() => {
    onStepReached?.(state);
  }, [onStepReached, state]);

  const lastSlotRef = useRef<TimeSlot | null>(null);
  const lastTableChoiceRef = useRef<{
    slot: TimeSlot;
    tables: PublicTableMapTable[];
    tableId: string | null;
  } | null>(null);
  const flowRef = useRef({ state, data, actions });
  useLayoutEffect(() => {
    flowRef.current = { state, data, actions };
  }, [state, data, actions]);

  useEffect(() => {
    if (data.selectedSlot) lastSlotRef.current = data.selectedSlot;
    else if (data.tableChoice?.slot) lastSlotRef.current = data.tableChoice.slot;
    if (data.tableChoice) {
      lastTableChoiceRef.current = {
        slot: data.tableChoice.slot,
        tables: data.tableChoice.tables,
        tableId: lastTableChoiceRef.current?.tableId ?? null,
      };
    }
  }, [data.selectedSlot, data.tableChoice]);

  const slotContextRef = useRef({
    date: data.selectedDate,
    partySize: data.partySize,
    sectionId: data.selectedSectionId,
  });
  useEffect(() => {
    const previous = slotContextRef.current;
    if (
      previous.date !== data.selectedDate ||
      previous.partySize !== data.partySize ||
      previous.sectionId !== data.selectedSectionId
    ) {
      lastSlotRef.current = null;
      lastTableChoiceRef.current = null;
      slotContextRef.current = {
        date: data.selectedDate,
        partySize: data.partySize,
        sectionId: data.selectedSectionId,
      };
    }
  }, [data.selectedDate, data.partySize, data.selectedSectionId]);

  const historyStep = historyStepFromFlow(state, Boolean(data.tableChoice));

  const applyHistoryStep = (requested: BookingHistoryStep | null, source: "initial" | "pop") => {
    const { state: currentStep, data: currentData, actions: currentActions } = flowRef.current;
    const current = historyStepFromFlow(currentStep, Boolean(currentData.tableChoice));
    const session = {
      hold: Boolean(currentData.hold),
      reservation: Boolean(currentData.reservation),
      payment: currentData.depositRequired,
      tableChoice: Boolean(currentData.tableChoice),
    };
    const target =
      source === "initial"
        ? resolveInitialHistoryStep(requested, session)
        : resolveHistoryStep(requested, session);

    if (currentData.reservation) {
      if (source === "pop" && requested !== "confirmation") currentActions.resetFlow();
      return;
    }

    if (target === current) return;

    if (target === "date-party") {
      currentActions.goToDateParty();
      return;
    }
    if (target === "table-choice") {
      if (currentData.tableChoice) return;
      const saved = lastTableChoiceRef.current;
      if (saved) {
        currentActions.reopenTableChoice(saved.slot, saved.tables);
        return;
      }
      currentActions.goToTimeSlot();
      return;
    }
    if (target === "time-slot") {
      if (currentData.isClaimedBackfillHold) currentActions.goToTimeSlotKeepingClaimHold();
      else currentActions.goToTimeSlot();
      return;
    }
    if (target === "guest-details") {
      if (currentStep === "payment") {
        currentActions.goToGuestDetails();
        return;
      }
      if (currentData.hold) return;
      const savedChoice = lastTableChoiceRef.current;
      if (savedChoice && currentData.tableChoice) {
        void currentActions.chooseTable(savedChoice.tableId);
        return;
      }
      const slot = lastSlotRef.current ?? currentData.selectedSlot;
      if (slot) {
        void currentActions.selectSlotAndHold(slot).then((held) => {
          if (held) return;
          currentActions.goToTimeSlot();
          window.history.replaceState(
            window.history.state,
            "",
            bookingHistoryUrl(window.location.href, "time-slot")
          );
        });
        return;
      }
      currentActions.goToTimeSlot();
      return;
    }
    if (target === "payment") {
      if (currentData.hold) currentActions.goToPayment();
      else currentActions.goToTimeSlot();
      return;
    }
    if (target === "waitlist-join") {
      currentActions.goToWaitlistJoin();
      return;
    }
    if (target === "time-waitlist-join" && currentData.selectedWaitlistSlot) {
      currentActions.goToTimeWaitlistJoin(currentData.selectedWaitlistSlot);
      return;
    }
    if (target === "slot-alert-join") {
      currentActions.goToSlotAlertJoin();
      return;
    }
    if (target === "confirmation") {
      currentActions.goToDateParty();
    }
  };

  useBookingStepHistory({
    step: historyStep,
    onPop: applyHistoryStep,
    skipSync: state === "confirmation",
    enabled: audience !== "staff",
  });

  const selectSlotAndHold = (slot: TimeSlot) => {
    lastSlotRef.current = slot;
    lastTableChoiceRef.current = null;
    return actions.selectSlotAndHold(slot);
  };

  const chooseTable = (tableId: string | null) => {
    if (lastTableChoiceRef.current) lastTableChoiceRef.current.tableId = tableId;
    return actions.chooseTable(tableId);
  };

  const leaveGuestDetails = () => {
    if (data.isClaimedBackfillHold) {
      actions.goToTimeSlotKeepingClaimHold();
      return;
    }
    const saved = lastTableChoiceRef.current;
    if (saved) {
      actions.reopenTableChoice(saved.slot, saved.tables);
      return;
    }
    actions.goToTimeSlot();
  };

  // stepKeys/currentStepIndex come from useBookingFlow — the single source
  // of truth for the deposit decision (the venue's policy up front, the server's
  // verdict at confirm). The widget must never recompute this decision separately.
  const { t } = useTranslation();
  const format = useVenueFormat({ ianaTimezone: venueTimezone ?? "", currencyCode: "USD" });
  const closures = closureMessages(data.closures, t);
  const bookingSteps: StepItem[] = stepKeys
    .filter((key): key is keyof typeof STEP_LABEL_KEYS => key in STEP_LABEL_KEYS)
    .map((key) => ({ label: t(STEP_LABEL_KEYS[key]) }));

  const intent = data.paymentIntentSecret;
  const quotedPaymentConfig = effectiveDepositPolicy({
    depositConfig: data.depositConfig,
    venueSlug,
    stripePublishableKey,
    serverRequiresDeposit: data.serverRequiresBaseDeposit,
    tableUpgradeFeeCents: data.selectedTableUpgradeFeeCents,
    partySize: data.partySize,
    currency: data.venueConfig?.currencyCode,
  });
  const effectivePaymentConfig = withChargedAmount(
    quotedPaymentConfig,
    data.partySize,
    intent && intent.holdId === data.hold?.id ? intent.amountCents : data.chargedDepositCents
  );

  // `data.depositRequired` is the final, risk-aware outcome resolved at
  // confirm time — gating on it (rather than raw depositConfig presence)
  // keeps a "configured then disabled" venue's terms hidden for bookings that
  // never actually required a deposit, while still showing them when the
  // risky-guest override applied.
  const cancellationPolicySummary = useDepositCancellationTerms(
    data.depositRequired ? effectivePaymentConfig : null,
    data.partySize
  );

  const isWaitlistState =
    state === "waitlist-join" ||
    state === "waitlist-confirmation" ||
    state === "time-waitlist-join" ||
    state === "time-waitlist-status" ||
    state === "slot-alert-join" ||
    state === "slot-alert-confirmation";

  // A step change unmounts the control that was pressed, dropping focus to <body> (#9995):
  // move it to the new step's heading so the change is announced. Back from the time step returns
  // to "Find Available Times", which renders synchronously; other Backs land on a step whose
  // advancing control isn't mounted yet (slots refetch), so they take the heading. The first
  // render keeps focus where the page put it.
  const visualStep = state === "time-slot" && data.tableChoice ? "table-choice" : state;
  const headerRef = useRef<HTMLDivElement>(null);
  const stepHeadingRef = useRef<HTMLElement>(null);
  const findTimesRef = useRef<HTMLButtonElement>(null);
  const focusedStateRef = useRef<string>(visualStep);
  useEffect(() => {
    const previous = focusedStateRef.current;
    if (previous === visualStep) return;
    focusedStateRef.current = visualStep;
    const findTimes = findTimesRef.current;
    if (
      previous === "time-slot" &&
      visualStep === "date-party" &&
      findTimes &&
      !findTimes.disabled
    ) {
      findTimes.focus();
      return;
    }
    focusStepHeading(stepHeadingRef.current, headerRef.current);
  }, [visualStep]);

  return (
    <div className={[styles.widget, className].filter(Boolean).join(" ")}>
      {/* Header */}
      <div ref={headerRef} className={styles.header}>
        <WidgetLocalePicker />
        {state !== "confirmation" && (
          <Text variant="display" as="h2" align="center" className={styles.title}>
            {t("bookingWidget.title")}
          </Text>
        )}
        {state !== "confirmation" && !isWaitlistState && (
          <Text
            ref={stepHeadingRef}
            variant="caption"
            color="secondary"
            align="center"
            as="h3"
            tabIndex={-1}
            className={styles.stepHeading}
          >
            {visualStep === "date-party" && t("bookingWidget.subtitle.dateParty")}
            {visualStep === "time-slot" && t("bookingWidget.subtitle.timeSlot")}
            {visualStep === "table-choice" && t("bookingWidget.tableChoice.listLabel")}
            {visualStep === "guest-details" && t("bookingWidget.subtitle.guestDetails")}
            {visualStep === "payment" && t("bookingWidget.subtitle.payment")}
          </Text>
        )}
      </div>

      {/* Step indicator — hidden during waitlist flow */}
      {state !== "confirmation" && !isWaitlistState && (
        <Steps steps={bookingSteps} currentStep={currentStepIndex} compact />
      )}

      {/* Step content */}
      {state === "date-party" && !hasOperatingHours && audience === "guest" && (
        <EmptyState
          illustration="booking"
          heading={t("bookingWidget.timeSlot.noHoursGuestHeading")}
          description={
            phone
              ? t("bookingWidget.timeSlot.noHoursGuestCall", { phone })
              : t("bookingWidget.timeSlot.noHoursGuestDescription")
          }
        />
      )}

      {state === "date-party" && member.kind === "member" && member.leadDays > 0 && (
        <Alert variant="info" title={t("alertTitle.memberBooking")}>
          {t("bookingWidget.member_banner", { count: member.leadDays })}
        </Alert>
      )}
      {state === "date-party" && member.kind === "invalid" && (
        <Alert variant="info" title={t("bookingWidget.member_invalid_title")}>
          {t("bookingWidget.member_invalid")}
        </Alert>
      )}
      {state === "date-party" && data.waitlistClaimError && (
        <Alert variant="error" title={t("bookingWidget.timeWaitlist.claimFailedTitle")}>
          {data.waitlistClaimError}
        </Alert>
      )}
      {state === "date-party" && data.slotAlertClaimError && (
        <Alert
          variant="warning"
          title={
            data.slotAlertClaimExpired
              ? t("bookingWidget.slotAlert.claimExpiredTitle")
              : t("bookingWidget.slotAlert.claimFailedTitle")
          }
        >
          {data.slotAlertClaimError}
        </Alert>
      )}

      {state === "date-party" && (hasOperatingHours || audience === "staff") && (
        <DatePartySelector
          selectedDate={data.selectedDate}
          selectedEndDate={data.selectedEndDate}
          partySize={data.partySize}
          preferredTime={data.preferredTime}
          acceptableWindowMinutes={data.acceptableWindowMinutes}
          onDateChange={actions.setSelectedDate}
          onEndDateChange={enableDateRange ? actions.setSelectedEndDate : undefined}
          onPartySizeChange={actions.setPartySize}
          onPreferredTimeChange={actions.setPreferredTime}
          onAcceptableWindowMinutesChange={actions.setAcceptableWindowMinutes}
          onNext={actions.goToTimeSlot}
          findTimesRef={findTimesRef}
          maxPartySize={maxPartySize}
          phone={phone}
          api={api}
          venueSlug={venueSlug}
          enableDateRange={enableDateRange}
          minDate={minDate}
          maxDate={bookableThrough}
          venueTimezone={venueTimezone}
          closedDates={closures}
          fallbackOperatingHours={data.venueConfig?.operatingHours}
          closedDatesCoverageEnd={data.closedDatesCoverageEnd}
        />
      )}

      {state === "time-slot" && data.selectedDate && data.tableChoice && (
        <TableChoiceStep
          tables={data.tableChoice.tables}
          notice={data.tableChoice.lostRace ? t("bookingWidget.tableChoice.lostRace") : null}
          error={data.holdError}
          busy={data.holdLoading}
          venue={data.venueConfig}
          onBack={() => retreatBookingHistory("time-slot", actions.goToTimeSlot)}
          onChoose={(tableId) => void chooseTable(tableId)}
        />
      )}

      {state === "time-slot" && data.selectedDate && !data.tableChoice && (
        <>
          {!data.slotsLoading && data.slots.some((s) => s.experience) && (
            <ExperiencePicker
              slots={data.slots}
              select={selectSlotAndHold}
              busy={data.holdLoading}
              timeZone={venueTimezone}
            />
          )}
          <TimeSlotPicker
            slots={data.slots}
            selectedSlot={data.selectedSlot}
            isLoading={data.slotsLoading || data.holdLoading}
            error={data.slotsError || data.holdError}
            onSelectSlot={selectSlotAndHold}
            onBack={() => retreatBookingHistory("date-party", actions.goToDateParty)}
            date={data.selectedDate}
            partySize={data.partySize}
            onJoinWaitlist={
              venueSlug && !data.waitlistPaused ? actions.goToWaitlistJoin : undefined
            }
            onNotifySlotAlert={venueSlug ? actions.goToSlotAlertJoin : undefined}
            waitlistTimes={data.waitlistTimes}
            onJoinTimeWaitlist={venueSlug ? actions.goToTimeWaitlistJoin : undefined}
            estimatedWaitMinutes={defaultWaitMinutes}
            hasOperatingHours={hasOperatingHours}
            audience={audience}
            onSetHours={onSetHours}
            venueTimezone={venueTimezone}
            closure={closures[data.selectedDate]}
            bookingPaused={data.bookingPaused}
            closedMidBooking={data.closedMidBooking}
            phone={phone}
            sections={data.publicSections}
            selectedSectionId={data.selectedSectionId}
            onSelectSection={actions.setSelectedSectionId}
            overflowSiblings={hasOperatingHours ? data.overflowSiblings : undefined}
          />
        </>
      )}
      {state !== "time-slot" && data.selectedSlot?.experience && (
        <Text>
          {data.selectedSlot.experience.name} ·{" "}
          {t("goldenHour.leave", { time: format.formatTime(data.selectedSlot.experience.end) })}
        </Text>
      )}

      {state === "guest-details" && data.slotAlertClaimBanner && (
        <Alert variant="info" title={t("bookingWidget.slotAlert.claimBannerTitle")}>
          {t("bookingWidget.slotAlert.claimBannerBody")}
        </Alert>
      )}

      {state === "guest-details" && data.selectedSlot && data.selectedDate && (
        <GuestDetailsForm
          slot={data.selectedSlot}
          hold={data.hold}
          date={data.selectedDate}
          partySize={data.partySize}
          isLoading={data.confirmLoading}
          error={data.confirmError}
          onSubmit={actions.confirmReservation}
          onBack={() =>
            retreatBookingHistory(
              lastTableChoiceRef.current ? "table-choice" : "time-slot",
              leaveGuestDetails
            )
          }
          venueSlug={venueSlug}
          api={api}
          initialDetails={data.guestDetails}
          onDetailsChange={actions.setGuestDetails}
          venueTimezone={venueTimezone}
          requireEmail={data.venueConfig?.settings.requireEmail}
          requirePhone={data.venueConfig?.settings.requirePhone}
        />
      )}

      {state === "payment" &&
        effectivePaymentConfig &&
        data.hold &&
        venueSlug &&
        stripePublishableKey && (
          <PaymentStep
            api={api}
            depositConfig={effectivePaymentConfig}
            partySize={data.partySize}
            holdId={data.hold.id}
            guest={{
              name: data.guestDetails.name,
              email: data.guestDetails.email,
              phone: data.guestDetails.phone,
            }}
            venueSlug={venueSlug}
            stripePublishableKey={stripePublishableKey}
            onSuccess={actions.handleDepositSuccess}
            onHoldExtended={actions.handleHoldExtended}
            existingClientSecret={
              data.paymentIntentSecret?.holdId === data.hold.id
                ? data.paymentIntentSecret.clientSecret
                : null
            }
            existingIntentType={
              data.paymentIntentSecret?.holdId === data.hold.id
                ? (data.paymentIntentSecret.intentType ?? null)
                : null
            }
            onIntentCreated={actions.setPaymentIntentSecret}
            onBack={() => retreatBookingHistory("guest-details", actions.goToGuestDetails)}
            onCancel={() => rewindBookingHistoryToStart(actions.goToDateParty)}
            finalizing={data.confirmLoading}
            finalizeError={data.confirmError}
          />
        )}

      {state === "confirmation" && data.reservation && (
        <ConfirmationView
          reservation={data.reservation}
          depositAmountCents={
            data.depositPaymentIntentId && effectivePaymentConfig
              ? quoteDeposit(effectivePaymentConfig, data.partySize)
              : null
          }
          upgradeFeeCents={effectivePaymentConfig?.upgradeFeeCents ?? null}
          depositCurrency={effectivePaymentConfig?.currency ?? null}
          cancellationPolicySummary={cancellationPolicySummary}
          onNewBooking={actions.resetFlow}
          cancellationUrl={
            cancellationUrl ??
            (data.manageToken ? manageReservationUrl(data.manageToken) : undefined)
          }
          manageToken={data.manageToken ?? undefined}
          venueConfig={data.venueConfig}
          venueTimezone={venueTimezone}
          revalidating={data.confirmationRevalidating}
          preferredTime={data.preferredTime}
          candidateSlots={data.slots}
        />
      )}

      {state === "waitlist-join" && venueSlug && data.selectedDate && (
        <WaitlistJoinView
          requestedDate={data.selectedDate}
          partySize={data.partySize}
          estimatedWaitMinutes={defaultWaitMinutes}
          venueSlug={venueSlug}
          venueId={venueId}
          venueTimezone={venueTimezone}
          api={api}
          onJoined={actions.handleWaitlistJoined}
          onSlotAlertCreated={actions.handleSlotAlertCreated}
          smsEnabled={data.venueConfig?.smsEnabled === true}
          onBack={() => retreatBookingHistory("time-slot", actions.goToTimeSlot)}
        />
      )}

      {state === "slot-alert-join" && venueSlug && data.selectedDate && (
        <WaitlistJoinView
          requestedDate={data.selectedDate}
          partySize={data.partySize}
          venueSlug={venueSlug}
          venueId={venueId}
          venueTimezone={venueTimezone}
          api={api}
          onJoined={actions.handleWaitlistJoined}
          onSlotAlertCreated={actions.handleSlotAlertCreated}
          smsEnabled={data.venueConfig?.smsEnabled === true}
          onBack={() => retreatBookingHistory("time-slot", actions.goToTimeSlot)}
        />
      )}

      {state === "slot-alert-confirmation" && data.slotAlertResult && (
        <EmptyState
          illustration="booking"
          heading={t("bookingWidget.slotAlert.confirmedHeading")}
          description={t("bookingWidget.slotAlert.confirmedDetail", {
            date: format.formatLongDate(data.slotAlertResult.date),
            window: formatSlotAlertWindow(
              data.slotAlertResult.windowStartMin,
              data.slotAlertResult.windowEndMin,
              t,
              format.formatLocalTime
            ),
          })}
          action={
            <div className={styles.slotAlertConfirmActions}>
              {venueSlug && data.slotAlertResult.manageToken && (
                <a
                  className={styles.slotAlertManageLink}
                  href={manageSlotAlertUrl(venueSlug, data.slotAlertResult.manageToken)}
                >
                  {t("bookingWidget.slotAlert.manageLink")}
                </a>
              )}
              <Button variant="primary" type="button" onClick={actions.resetFlow}>
                {t("bookingWidget.slotAlert.browseOtherDates")}
              </Button>
            </div>
          }
        />
      )}

      {state === "waitlist-confirmation" && data.waitlistResult && venueSlug && (
        <LiveWaitlistConfirmation
          api={api}
          venueSlug={venueSlug}
          joined={data.waitlistResult}
          smsEnabled={data.venueConfig?.smsEnabled === true}
          onNewBooking={actions.resetFlow}
        />
      )}

      {state === "time-waitlist-join" &&
        venueSlug &&
        data.selectedDate &&
        data.selectedWaitlistSlot && (
          <TimeWaitlistJoinView
            requestedDate={data.selectedDate}
            slot={data.selectedWaitlistSlot}
            partySize={data.partySize}
            venueSlug={venueSlug}
            venueTimezone={venueTimezone}
            api={api}
            onJoined={actions.handleTimeWaitlistJoined}
            smsEnabled={data.venueConfig?.smsEnabled === true}
            onBack={() => retreatBookingHistory("time-slot", actions.goToTimeSlot)}
          />
        )}

      {state === "time-waitlist-status" && data.timeWaitlistResult && venueSlug && (
        <TimeWaitlistStatusView
          api={api}
          venueSlug={venueSlug}
          joined={data.timeWaitlistResult}
          startTime={data.selectedWaitlistSlot?.start}
          venueTimezone={venueTimezone}
          smsEnabled={data.venueConfig?.smsEnabled === true}
          onClaim={actions.claimTimeWaitlist}
          claiming={data.waitlistClaimLoading}
          claimError={data.waitlistClaimError}
          onNewBooking={actions.resetFlow}
        />
      )}
    </div>
  );
}
