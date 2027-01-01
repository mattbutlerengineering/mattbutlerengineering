import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Select,
  Stack,
  Text,
  type SelectOption,
} from "@mattbutlerengineering/rialto";
import { ApiClientError } from "@mbe/api-client";
import type {
  ManagedTimeUpgradeSummary,
  ReservationStatus,
  ReservationTimeUpgradeAuthorization,
  TimeSlot,
  TimeUpgradeEligibility,
} from "@mbe/types";
import { usePublicApiClient } from "../../hooks/usePublicApiClient.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import {
  computeEffectiveCutoffIso,
  computeTargetTimeCandidates,
  resolveNotificationChannelKey,
} from "./time-upgrade-slots.js";
import { ConfirmButton } from "../ConfirmButton.js";
import styles from "./TimeUpgradeCard.module.css";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

export interface TimeUpgradeCardProps {
  /** Guest manage token used for authorized time-upgrade API calls. */
  token: string;
  reservation: {
    id: string;
    date: string;
    startTime: string;
    endTime: string;
    partySize: number;
    status: ReservationStatus;
  };
  /** Venue IANA timezone used to render times and resolve exact target instants. */
  ianaTimezone: string;
  /** Venue currency code for formatting hooks. */
  currencyCode?: string;
  /** Latest summary from `GET /public/v1/reservations/manage` when already loaded. */
  summary?: ManagedTimeUpgradeSummary | null;
  /** Server eligibility from `GET /public/v1/reservations/manage` when already loaded. */
  eligibility?: TimeUpgradeEligibility | null;
  /**
   * When true and eligibility/summary were not provided by the parent (e.g.
   * BookingWidget confirmation step), fetches `GET /public/v1/reservations/manage`
   * using `token`. Callers should only enable this when `timeUpgradesEnabled === true`.
   */
  fetchOnMount?: boolean;
  /** Optional preferred venue-local time (`HH:mm`) from the booking search (#13119). */
  preferredTime?: string | null;
  /** Optional search result slots to include as earlier target choices. */
  candidateSlots?: readonly TimeSlot[];
  /** Suppresses the moved notice when a venue closure cancelled/rebooked the booking. */
  hasVenueCancellation?: boolean;
  /** Shows a "No thanks" control that dismisses the optional opt-in without calling the API. */
  showDecline?: boolean;
  /** Called after enroll, withdraw, or a 409 race so the parent refreshes authoritative state. */
  onRefresh?: () => Promise<unknown> | void;
  /** Current clock override for deterministic tests or ticking pages. */
  now?: Date;
}

type FeedbackKey =
  | "timeUpgrades.guest.enrollConflictActive"
  | "timeUpgrades.guest.enrollConflictDisabled"
  | "timeUpgrades.guest.enrollConflictChanged"
  | "timeUpgrades.guest.enrollError"
  | "timeUpgrades.guest.withdrawError"
  | "timeUpgrades.guest.raceMoved"
  | "timeUpgrades.guest.raceExpired"
  | "timeUpgrades.guest.raceConflict";

type FeedbackMessage = {
  readonly variant: "error" | "warning" | "info";
  readonly key: FeedbackKey;
};

function readProblemCode(error: unknown): string | null {
  if (!(error instanceof ApiClientError)) return null;
  const code = (error.problemDetails as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

function isConflictError(error: unknown): boolean {
  return error instanceof ApiClientError && error.statusCode === 409;
}

/**
 * Shared guest UI for reservation time-upgrade opt-in, review, withdrawal, and
 * status disclosure (#13120). Reused on both `ConfirmationView` and
 * `ManageReservationPage`.
 */
export function TimeUpgradeCard({
  token,
  reservation,
  ianaTimezone,
  currencyCode = "USD",
  summary: summaryProp = null,
  eligibility: eligibilityProp = null,
  fetchOnMount = false,
  preferredTime = null,
  candidateSlots,
  hasVenueCancellation = false,
  showDecline = false,
  onRefresh,
  now,
}: TimeUpgradeCardProps) {
  const { t } = useTranslation();
  const api = usePublicApiClient({ baseUrl: API_BASE });
  const headingId = useId();
  const format = useVenueFormat({ ianaTimezone, currencyCode });

  const [fetched, setFetched] = useState<{
    token: string;
    summary: ManagedTimeUpgradeSummary | null;
    eligibility: TimeUpgradeEligibility | null;
  } | null>(null);
  const [loadedAuth, setLoadedAuth] = useState<{
    token: string;
    auth: ReservationTimeUpgradeAuthorization | null;
  } | null>(null);
  const [localOverride, setLocalOverride] = useState<{
    token: string;
    status: "active" | "withdrawn";
    targetStartTime?: string;
    originalStartTime?: string;
    expiresAt?: string;
  } | null>(null);
  const [selectedTargetIso, setSelectedTargetIso] = useState("");
  const [optedIn, setOptedIn] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [busy, setBusy] = useState<"enroll" | "withdraw" | null>(null);
  const [feedback, setFeedback] = useState<FeedbackMessage | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const liveTokenRef = useRef(token);
  const apiRef = useRef(api.reservations);
  const [mountNow] = useState(() => new Date());
  const currentNow = now ?? mountNow;

  useEffect(() => {
    apiRef.current = api.reservations;
  }, [api.reservations]);

  useEffect(() => {
    liveTokenRef.current = token;
    return () => {
      liveTokenRef.current = "";
    };
  }, [token]);

  // Confirmation step does not carry eligibility in the create response; fetch via manage token.
  useEffect(() => {
    if (!fetchOnMount) return;
    let active = true;
    apiRef.current
      .manageReservation(token)
      .then((data) => {
        if (!active) return;
        setFetched({
          token,
          summary: data.timeUpgrade ?? null,
          eligibility: data.timeUpgradeEligibility ?? null,
        });
      })
      .catch(() => {
        // Optional post-booking offer: keep the confirmation untouched if lookup fails.
      });
    return () => {
      active = false;
    };
  }, [fetchOnMount, token]);

  // An opt-in is tied to the start time it was made for. Once the booking has another one, that
  // opt-in is over and what it said no longer describes the booking.
  const bookedFor = Date.parse(reservation.startTime);
  const isForThisTime = (start: string | undefined) =>
    start === undefined || Date.parse(start) === bookedFor;
  const currentOverride = isForThisTime(localOverride?.originalStartTime) ? localOverride : null;
  const latestSummary = fetched?.token === token ? fetched.summary : summaryProp;
  // A used upgrade describes the time it moved the booking to.
  const describedTime =
    latestSummary?.status === "moved"
      ? latestSummary.targetStartTime
      : latestSummary?.originalStartTime;
  const summary = isForThisTime(describedTime) ? latestSummary : null;
  const eligibility = fetched?.token === token ? fetched.eligibility : eligibilityProp;
  const activeAuth =
    loadedAuth?.token === token && isForThisTime(loadedAuth.auth?.originalStartTime)
      ? loadedAuth.auth
      : null;

  const effectiveStatus = useMemo<ManagedTimeUpgradeSummary["status"] | null>(() => {
    if (currentOverride?.token === token) return currentOverride.status;
    return summary?.status ?? null;
  }, [currentOverride, summary?.status, token]);

  const cutoffIsoForReview =
    currentOverride?.token === token && currentOverride.expiresAt
      ? currentOverride.expiresAt
      : (activeAuth?.expiresAt ??
        eligibility?.cutoffAt ??
        (summary?.targetStartTime
          ? computeEffectiveCutoffIso(undefined, summary.targetStartTime, summary.originalStartTime)
          : null));

  const isActivePastCutoff =
    effectiveStatus === "active" &&
    (eligibility?.reason === "CUTOFF_PASSED" ||
      (cutoffIsoForReview !== null && Date.parse(cutoffIsoForReview) <= currentNow.getTime()));

  // Load full active authorization (id + version + expiresAt) only when status is active and not expired.
  useEffect(() => {
    if (summary?.status !== "active" || isActivePastCutoff) return;
    let active = true;
    apiRef.current
      .getManagedTimeUpgrade(token)
      .then((view) => {
        if (!active) return;
        setLoadedAuth({ token, auth: view.active });
      })
      .catch(() => {
        // Keep the active summary visible; retry happens on withdraw.
      });
    return () => {
      active = false;
    };
  }, [isActivePastCutoff, summary?.status, token]);

  const candidates = useMemo(
    () =>
      computeTargetTimeCandidates({
        serviceDate: reservation.date,
        originalStartTime: reservation.startTime,
        ianaTimezone,
        cutoffAt: eligibility?.cutoffAt,
        preferredTime,
        candidateSlots,
        now: currentNow,
      }),
    [
      candidateSlots,
      currentNow,
      eligibility?.cutoffAt,
      ianaTimezone,
      preferredTime,
      reservation.date,
      reservation.startTime,
    ]
  );

  // Pre-select the guest's explicit earlier search preference in the dropdown
  // while ALWAYS keeping the opt-in checkbox unchecked.
  const effectiveSelectedTargetIso = useMemo(() => {
    if (selectedTargetIso && candidates.some((c) => c.iso === selectedTargetIso)) {
      return selectedTargetIso;
    }
    if (preferredTime) {
      const match = candidates.find((c) => c.localTime === preferredTime);
      if (match) return match.iso;
    }
    return "";
  }, [candidates, preferredTime, selectedTargetIso]);

  const selectedCandidate = useMemo(
    () => candidates.find((c) => c.iso === effectiveSelectedTargetIso) ?? null,
    [candidates, effectiveSelectedTargetIso]
  );

  const selectOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: t("timeUpgrades.guest.targetTimePlaceholder") },
      ...candidates.map((candidate) => ({
        value: candidate.iso,
        label: format.formatTime(candidate.iso),
      })),
    ],
    [candidates, format, t]
  );

  const formatCutoff = (iso: string) =>
    format.formatInstant(iso, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });

  const displayStatus: ManagedTimeUpgradeSummary["status"] | null = isActivePastCutoff
    ? "expired"
    : effectiveStatus;

  const canEnroll =
    !declined &&
    reservation.status === "CONFIRMED" &&
    !hasVenueCancellation &&
    eligibility?.eligible === true &&
    (displayStatus === null || displayStatus === "withdrawn");

  // Preserve existing moved-notice guards (#13124): hide if cancelled or closure-handled.
  if (displayStatus === "moved" && (reservation.status === "CANCELLED" || hasVenueCancellation)) {
    return null;
  }

  // Hide completely when there is nothing to show (disabled, ineligible, or loading on confirmation).
  if (displayStatus === null && !canEnroll && !feedback) {
    return null;
  }

  // Wait for confirmation lookup before showing anything.
  if (fetchOnMount && fetched?.token !== token) {
    return null;
  }

  // Hide completely when ineligible/disabled and there is no historical summary or alert.
  if (
    !canEnroll &&
    displayStatus !== "active" &&
    displayStatus !== "withdrawn" &&
    displayStatus !== "expired" &&
    displayStatus !== "moved" &&
    !feedback
  ) {
    return null;
  }

  const channelText = t(resolveNotificationChannelKey(eligibility?.notificationChannels ?? []));
  const originalTimeLabel = format.formatTime(
    currentOverride?.token === token && currentOverride.originalStartTime
      ? currentOverride.originalStartTime
      : (summary?.originalStartTime ?? reservation.startTime)
  );
  const targetTimeLabel =
    currentOverride?.token === token && currentOverride.targetStartTime
      ? format.formatTime(currentOverride.targetStartTime)
      : summary?.targetStartTime
        ? format.formatTime(summary.targetStartTime)
        : selectedCandidate
          ? format.formatTime(selectedCandidate.iso)
          : null;
  const durationMinutes = Math.max(
    15,
    Math.round((Date.parse(reservation.endTime) - Date.parse(reservation.startTime)) / 60_000)
  );

  const refreshAuthoritativeState = async () => {
    await onRefresh?.();
    if (liveTokenRef.current !== token) return;
    try {
      const view = await api.reservations.getManagedTimeUpgrade(token);
      if (liveTokenRef.current === token) {
        setLoadedAuth({ token, auth: view.active });
      }
    } catch (refreshError) {
      if (
        refreshError instanceof ApiClientError &&
        refreshError.statusCode === 404 &&
        liveTokenRef.current === token
      ) {
        setLoadedAuth({ token, auth: null });
      }
    }
  };

  const handleEnroll = async () => {
    if (!selectedCandidate || !optedIn || busy) return;
    setBusy("enroll");
    setFeedback(null);
    setAnnouncement(null);
    try {
      const targetEndIso = new Date(
        Date.parse(selectedCandidate.iso) + durationMinutes * 60_000
      ).toISOString();
      const created = await api.reservations.createManagedTimeUpgrade(token, {
        explicitOptIn: true,
        serviceDate: reservation.date,
        originalStartTime: new Date(reservation.startTime).toISOString(),
        targetStartTime: selectedCandidate.iso,
        targetEndTime: targetEndIso,
        targetLocalTime: selectedCandidate.localTime,
        partySize: reservation.partySize,
        durationMinutes,
        expiresAt: selectedCandidate.expiresAt,
      });
      if (liveTokenRef.current !== token) return;
      setLoadedAuth({ token, auth: created });
      setLocalOverride({
        token,
        status: "active",
        originalStartTime: created.originalStartTime,
        targetStartTime: created.targetStartTime,
        expiresAt: created.expiresAt,
      });
      setOptedIn(false);
      setAnnouncement(
        t("timeUpgrades.guest.enrolledAnnouncement", {
          target: format.formatTime(created.targetStartTime),
        })
      );
      await onRefresh?.();
    } catch (err) {
      if (liveTokenRef.current !== token) return;
      if (isConflictError(err)) {
        const code = readProblemCode(err);
        const key =
          code === "TIME_UPGRADE_ALREADY_ACTIVE"
            ? "timeUpgrades.guest.enrollConflictActive"
            : code === "TIME_UPGRADES_DISABLED"
              ? "timeUpgrades.guest.enrollConflictDisabled"
              : "timeUpgrades.guest.enrollConflictChanged";
        setFeedback({ variant: "warning", key });
        await refreshAuthoritativeState();
      } else {
        setFeedback({ variant: "error", key: "timeUpgrades.guest.enrollError" });
      }
    } finally {
      if (liveTokenRef.current === token) setBusy(null);
    }
  };

  const handleWithdraw = async () => {
    if (busy) return;
    setBusy("withdraw");
    setFeedback(null);
    setAnnouncement(null);
    try {
      let auth = activeAuth;
      if (!auth) {
        const view = await api.reservations.getManagedTimeUpgrade(token);
        auth = view.active;
        if (liveTokenRef.current === token) {
          setLoadedAuth({ token, auth });
        }
      }
      if (!auth) {
        setFeedback({ variant: "warning", key: "timeUpgrades.guest.raceConflict" });
        await refreshAuthoritativeState();
        return;
      }
      const revoked = await api.reservations.revokeManagedTimeUpgrade(token, auth.id, {
        expectedVersion: auth.version,
      });
      if (liveTokenRef.current !== token) return;
      setLoadedAuth({ token, auth: null });
      setLocalOverride({
        token,
        status: "withdrawn",
        originalStartTime: revoked.originalStartTime,
        targetStartTime: revoked.targetStartTime,
      });
      setOptedIn(false);
      setAnnouncement(
        t("timeUpgrades.guest.withdrawnAnnouncement", {
          original: format.formatTime(revoked.originalStartTime),
        })
      );
      await onRefresh?.();
    } catch (err) {
      if (liveTokenRef.current !== token) return;
      if (isConflictError(err)) {
        const code = readProblemCode(err);
        const key =
          code === "TIME_UPGRADE_ALREADY_CONSUMED"
            ? "timeUpgrades.guest.raceMoved"
            : code === "TIME_UPGRADE_ALREADY_EXPIRED"
              ? "timeUpgrades.guest.raceExpired"
              : "timeUpgrades.guest.raceConflict";
        setLocalOverride(null);
        setFeedback({ variant: "warning", key });
        await refreshAuthoritativeState();
      } else {
        setFeedback({ variant: "error", key: "timeUpgrades.guest.withdrawError" });
      }
    } finally {
      if (liveTokenRef.current === token) setBusy(null);
    }
  };

  const statusBadge =
    displayStatus === "active" ? (
      <Badge variant="accent" data-testid="time-upgrade-status-badge">
        {t("timeUpgrades.guest.statusActive")}
      </Badge>
    ) : displayStatus === "withdrawn" ? (
      <Badge variant="neutral" data-testid="time-upgrade-status-badge">
        {t("timeUpgrades.guest.statusWithdrawn")}
      </Badge>
    ) : displayStatus === "expired" ? (
      <Badge variant="warning" data-testid="time-upgrade-status-badge">
        {t("timeUpgrades.guest.statusExpired")}
      </Badge>
    ) : displayStatus === "moved" ? (
      <Badge variant="success" data-testid="time-upgrade-status-badge">
        {t("timeUpgrades.guest.statusMoved")}
      </Badge>
    ) : null;

  const cardTestId = displayStatus === "moved" ? "manage-time-upgrade-notice" : "time-upgrade-card";

  const optInCutoffDisplay = selectedCandidate
    ? formatCutoff(selectedCandidate.expiresAt)
    : eligibility?.cutoffAt
      ? formatCutoff(eligibility.cutoffAt)
      : null;

  return (
    <Card role="region" aria-labelledby={headingId} data-testid={cardTestId}>
      <Stack gap="md" className={styles.cardInset}>
        <div className={styles.header}>
          <Text as="h2" id={headingId} variant="label" className={styles.heading}>
            {displayStatus === "moved"
              ? t("timeUpgrades.guest.movedTitle")
              : displayStatus === "active"
                ? t("timeUpgrades.guest.activeTitle")
                : displayStatus === "withdrawn"
                  ? t("timeUpgrades.guest.withdrawnTitle")
                  : displayStatus === "expired"
                    ? t("timeUpgrades.guest.expiredTitle")
                    : t("timeUpgrades.guest.optInTitle")}
          </Text>
          {statusBadge}
        </div>

        {feedback && (
          <Alert
            variant={feedback.variant}
            title={t(
              feedback.variant === "error"
                ? "timeUpgrades.guest.feedbackErrorTitle"
                : "timeUpgrades.guest.feedbackWarningTitle"
            )}
          >
            {t(feedback.key)}
          </Alert>
        )}

        {displayStatus === "moved" && summary && (
          <Text variant="body" color="secondary">
            {t("timeUpgrades.guest.movedDescription", {
              original: format.formatTime(summary.originalStartTime),
              current: format.formatTime(reservation.startTime),
            })}
          </Text>
        )}

        {displayStatus === "active" && (
          <Stack gap="sm">
            {targetTimeLabel && (
              <Text variant="body" color="secondary">
                {t("timeUpgrades.guest.activeDescription", {
                  target: targetTimeLabel,
                  original: originalTimeLabel,
                })}
              </Text>
            )}
            <dl className={styles.summaryList}>
              <div className={styles.summaryRow}>
                <Text as="dt" variant="caption" color="secondary">
                  {t("timeUpgrades.guest.currentTimeLabel")}
                </Text>
                <Text as="dd" variant="caption" className={styles.summaryValue}>
                  {originalTimeLabel}
                </Text>
              </div>
              {targetTimeLabel && (
                <div className={styles.summaryRow}>
                  <Text as="dt" variant="caption" color="secondary">
                    {t("timeUpgrades.guest.targetTimeSummaryLabel")}
                  </Text>
                  <Text as="dd" variant="caption" className={styles.summaryValue}>
                    {targetTimeLabel}
                  </Text>
                </div>
              )}
              {cutoffIsoForReview && (
                <div className={styles.summaryRow}>
                  <Text as="dt" variant="caption" color="secondary">
                    {t("timeUpgrades.guest.cutoffLabel")}
                  </Text>
                  <Text as="dd" variant="caption" className={styles.summaryValue}>
                    {formatCutoff(cutoffIsoForReview)}
                  </Text>
                </div>
              )}
              <div className={styles.summaryRow}>
                <Text as="dt" variant="caption" color="secondary">
                  {t("timeUpgrades.guest.automaticEffectLabel")}
                </Text>
                <Text as="dd" variant="caption" className={styles.summaryValue}>
                  {t("timeUpgrades.guest.automaticEffectValue")}
                </Text>
              </div>
              <div className={styles.summaryRow}>
                <Text as="dt" variant="caption" color="secondary">
                  {t("timeUpgrades.guest.notificationLabel")}
                </Text>
                <Text as="dd" variant="caption" className={styles.summaryValue}>
                  {channelText}
                </Text>
              </div>
            </dl>
            <div className={styles.actions}>
              <ConfirmButton
                variant="secondary"
                className={styles.touchTarget}
                disabled={busy !== null}
                ask={{
                  title: t("timeUpgrades.guest.withdrawAsk.title"),
                  description: t("timeUpgrades.guest.withdrawAsk.description"),
                  confirmLabel: t("timeUpgrades.guest.withdrawAsk.confirm"),
                  keepLabel: t("timeUpgrades.guest.withdrawAsk.keep"),
                }}
                onConfirm={() => void handleWithdraw()}
                isLoading={busy === "withdraw"}
                loadingText={t("timeUpgrades.guest.withdrawing")}
              >
                {t("timeUpgrades.guest.withdrawAction")}
              </ConfirmButton>
            </div>
          </Stack>
        )}

        {displayStatus === "withdrawn" && (
          <Text variant="body" color="secondary">
            {t("timeUpgrades.guest.withdrawnDescription", {
              original: originalTimeLabel,
            })}
          </Text>
        )}

        {displayStatus === "expired" && (
          <Text variant="body" color="secondary">
            {t("timeUpgrades.guest.expiredDescription", {
              original: originalTimeLabel,
            })}
          </Text>
        )}

        {canEnroll && (
          <Stack gap="sm">
            {displayStatus === null && (
              <Text variant="body" color="secondary">
                {t("timeUpgrades.guest.optInDescription")}
              </Text>
            )}

            {candidates.length === 0 ? (
              <Text variant="caption" color="secondary">
                {t("timeUpgrades.guest.noEarlierTimes")}
              </Text>
            ) : (
              <>
                <Select
                  label={t("timeUpgrades.guest.targetTimeLabel")}
                  options={selectOptions}
                  value={effectiveSelectedTargetIso}
                  onChange={(value) => {
                    setSelectedTargetIso(value);
                    setOptedIn(false);
                    setFeedback(null);
                  }}
                />

                <dl className={styles.summaryList}>
                  <div className={styles.summaryRow}>
                    <Text as="dt" variant="caption" color="secondary">
                      {t("timeUpgrades.guest.currentTimeLabel")}
                    </Text>
                    <Text as="dd" variant="caption" className={styles.summaryValue}>
                      {format.formatTime(reservation.startTime)}
                    </Text>
                  </div>
                  {selectedCandidate && (
                    <div className={styles.summaryRow}>
                      <Text as="dt" variant="caption" color="secondary">
                        {t("timeUpgrades.guest.targetTimeSummaryLabel")}
                      </Text>
                      <Text as="dd" variant="caption" className={styles.summaryValue}>
                        {format.formatTime(selectedCandidate.iso)}
                      </Text>
                    </div>
                  )}
                  {optInCutoffDisplay && (
                    <div className={styles.summaryRow}>
                      <Text as="dt" variant="caption" color="secondary">
                        {t("timeUpgrades.guest.cutoffLabel")}
                      </Text>
                      <Text as="dd" variant="caption" className={styles.summaryValue}>
                        {optInCutoffDisplay}
                      </Text>
                    </div>
                  )}
                  <div className={styles.summaryRow}>
                    <Text as="dt" variant="caption" color="secondary">
                      {t("timeUpgrades.guest.automaticEffectLabel")}
                    </Text>
                    <Text as="dd" variant="caption" className={styles.summaryValue}>
                      {t("timeUpgrades.guest.automaticEffectValue")}
                    </Text>
                  </div>
                  <div className={styles.summaryRow}>
                    <Text as="dt" variant="caption" color="secondary">
                      {t("timeUpgrades.guest.notificationLabel")}
                    </Text>
                    <Text as="dd" variant="caption" className={styles.summaryValue}>
                      {channelText}
                    </Text>
                  </div>
                </dl>

                <Text variant="caption" color="secondary" className={styles.terms}>
                  {t("timeUpgrades.guest.terms")}
                </Text>

                <Checkbox
                  className={styles.touchTarget}
                  checked={optedIn}
                  disabled={!selectedCandidate || busy !== null}
                  onCheckedChange={(checked) => setOptedIn(checked)}
                  label={
                    selectedCandidate && optInCutoffDisplay
                      ? t("timeUpgrades.guest.optInCheckbox", {
                          target: format.formatTime(selectedCandidate.iso),
                          cutoff: optInCutoffDisplay,
                        })
                      : t("timeUpgrades.guest.optInCheckboxPending")
                  }
                />

                <div className={styles.actions}>
                  <Button
                    variant="primary"
                    className={styles.touchTarget}
                    disabled={!selectedCandidate || !optedIn || busy !== null}
                    onClick={() => void handleEnroll()}
                    isLoading={busy === "enroll"}
                    loadingText={t("timeUpgrades.guest.enrolling")}
                  >
                    {t("timeUpgrades.guest.enrollAction")}
                  </Button>
                  {showDecline && (
                    <Button
                      variant="ghost"
                      className={styles.touchTarget}
                      disabled={busy !== null}
                      onClick={() => setDeclined(true)}
                    >
                      {t("timeUpgrades.guest.declineAction")}
                    </Button>
                  )}
                </div>
              </>
            )}
          </Stack>
        )}

        <div role="status">{announcement}</div>
      </Stack>
    </Card>
  );
}
