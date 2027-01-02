import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ApiClientError } from "@mbe/api-client";
import type { ClaimSlotAlertResponse, SlotAlertStatusView } from "@mbe/types";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Heading,
  Stack,
  Text,
} from "@mattbutlerengineering/rialto";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { describeGuestApiError } from "../../lib/describe-api-error.js";
import { arrivalDate } from "../../utils/service-day.js";
import { mayLoadLater } from "../error-page/load-failure.js";
import { appUrl } from "../../lib/host-brand.js";
import { formatSlotAlertWindow } from "./WaitlistJoinView.js";
import type { BookingWidgetApiClient } from "./PaymentStep.js";
import { ConfirmButton } from "../ConfirmButton.js";
import styles from "./SlotAlertManageView.module.css";

export interface SlotAlertManageViewProps {
  api: BookingWidgetApiClient;
  venueSlug: string | null;
  manageToken: string | null;
  claimToken?: string | null;
  venueTimezone?: string;
  onClaimed?: (claim: ClaimSlotAlertResponse) => void;
}

/** An offer lasts 15 minutes, so a page left open must notice it soon. */
const POLL_MS = 30_000;

type LoadErrorKind = "invalid" | "error";

class ManageSlotAlertLoadError extends Error {
  constructor(
    message: string,
    public readonly kind: LoadErrorKind
  ) {
    super(message);
    this.name = "ManageSlotAlertLoadError";
  }
}

type ClaimOutcome =
  { kind: "already_claimed" } | { kind: "expired" } | { kind: "error"; message: string };

function bookingSearchUrl(venueSlug: string | null): string | null {
  if (!venueSlug) return null;
  return appUrl(`/book/${encodeURIComponent(venueSlug)}`);
}

function statusHeadingKey(alert: SlotAlertStatusView) {
  if (alert.status === "CANCELLED") {
    return alert.declinedAt
      ? ("bookingWidget.slotAlert.manage.declinedHeading" as const)
      : ("bookingWidget.slotAlert.manage.cancelledHeading" as const);
  }
  switch (alert.status) {
    case "WAITING":
      return "bookingWidget.slotAlert.manage.waitingHeading" as const;
    case "NOTIFIED":
      return "bookingWidget.slotAlert.manage.notifiedHeading" as const;
    case "CLAIMED":
      return "bookingWidget.slotAlert.manage.claimedHeading" as const;
    case "EXPIRED":
      return "bookingWidget.slotAlert.manage.expiredHeading" as const;
  }
}

function statusBodyKey(alert: SlotAlertStatusView) {
  if (alert.status === "CANCELLED") {
    return alert.declinedAt
      ? ("bookingWidget.slotAlert.manage.declinedBody" as const)
      : ("bookingWidget.slotAlert.manage.cancelledBody" as const);
  }
  switch (alert.status) {
    case "WAITING":
      return "bookingWidget.slotAlert.manage.waitingBody" as const;
    case "NOTIFIED":
      return "bookingWidget.slotAlert.manage.notifiedBody" as const;
    case "CLAIMED":
      return "bookingWidget.slotAlert.manage.claimedBody" as const;
    case "EXPIRED":
      return "bookingWidget.slotAlert.manage.expiredBody" as const;
  }
}

export function SlotAlertManageView({
  api,
  venueSlug,
  manageToken,
  claimToken = null,
  venueTimezone,
  onClaimed,
}: SlotAlertManageViewProps) {
  const { t } = useTranslation();
  const format = useVenueFormat({ ianaTimezone: venueTimezone ?? "", currencyCode: "USD" });
  const [updatedAlert, setUpdatedAlert] = useState<SlotAlertStatusView | null>(null);
  const [busyAction, setBusyAction] = useState<"cancel" | "decline" | "claim" | null>(null);
  const [actionError, setActionError] = useState<{ title: string; detail: string } | null>(null);
  const [claimOutcome, setClaimOutcome] = useState<ClaimOutcome | null>(null);

  const searchHref = bookingSearchUrl(venueSlug);

  const { data, isPending, error, refetch } = useQuery({
    queryKey: ["slotAlertStatus", venueSlug, manageToken],
    queryFn: async (): Promise<SlotAlertStatusView> => {
      try {
        return await api.publicVenue.slotAlertStatus(venueSlug!, manageToken!);
      } catch (err) {
        if (!mayLoadLater(err)) {
          throw new ManageSlotAlertLoadError("Invalid link", "invalid");
        }
        throw new ManageSlotAlertLoadError("Unable to load", "error");
      }
    },
    // A link the server calls over stays over: a later read that fails in passing would hide that.
    enabled: (query) =>
      Boolean(venueSlug && manageToken) &&
      !(
        query.state.error instanceof ManageSlotAlertLoadError &&
        query.state.error.kind === "invalid"
      ),
    refetchInterval: (query) => {
      const status = (updatedAlert ?? query.state.data)?.status;
      return status === "WAITING" || status === "NOTIFIED" ? POLL_MS : false;
    },
    retry: false,
  });

  const currentAlert = updatedAlert ?? data ?? null;

  const handleCancel = useCallback(async () => {
    if (!venueSlug || !manageToken || busyAction) return;
    setBusyAction("cancel");
    setActionError(null);
    try {
      const next = await api.publicVenue.cancelSlotAlert(venueSlug, manageToken);
      setUpdatedAlert(next);
    } catch (err) {
      if (err instanceof ApiClientError && (err.statusCode === 409 || err.statusCode === 410)) {
        setActionError({
          title: t("bookingWidget.slotAlert.manage.cancelFailedTitle"),
          detail: t("bookingWidget.slotAlert.manage.actionUnavailableBody"),
        });
      } else {
        setActionError({
          title: t("bookingWidget.slotAlert.manage.cancelFailedTitle"),
          detail: describeGuestApiError(err, t).detail,
        });
      }
    } finally {
      setBusyAction(null);
    }
  }, [api, venueSlug, manageToken, busyAction, t]);

  const handleDecline = useCallback(async () => {
    if (!venueSlug || !manageToken || busyAction) return;
    setBusyAction("decline");
    setActionError(null);
    try {
      const next = await api.publicVenue.declineSlotAlert(venueSlug, manageToken);
      setUpdatedAlert(next);
    } catch (err) {
      if (err instanceof ApiClientError && (err.statusCode === 409 || err.statusCode === 410)) {
        setActionError({
          title: t("bookingWidget.slotAlert.manage.declineFailedTitle"),
          detail: t("bookingWidget.slotAlert.manage.actionUnavailableBody"),
        });
      } else {
        setActionError({
          title: t("bookingWidget.slotAlert.manage.declineFailedTitle"),
          detail: describeGuestApiError(err, t).detail,
        });
      }
    } finally {
      setBusyAction(null);
    }
  }, [api, venueSlug, manageToken, busyAction, t]);

  const handleClaim = useCallback(async () => {
    if (!venueSlug || !claimToken || busyAction) return;
    setBusyAction("claim");
    setActionError(null);
    setClaimOutcome(null);
    try {
      const claim = await api.publicVenue.claimSlotAlert(venueSlug, claimToken);
      if (onClaimed) {
        onClaimed(claim);
      } else {
        setUpdatedAlert((prev) => (prev ? { ...prev, status: "CLAIMED" } : prev));
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 409) {
        setClaimOutcome({ kind: "already_claimed" });
      } else if (
        err instanceof ApiClientError &&
        (err.statusCode === 410 || err.statusCode === 404)
      ) {
        setClaimOutcome({ kind: "expired" });
      } else {
        setClaimOutcome({ kind: "error", message: describeGuestApiError(err, t).detail });
      }
    } finally {
      setBusyAction(null);
    }
  }, [api, venueSlug, claimToken, busyAction, onClaimed, t]);

  const searchLink = searchHref ? (
    <a className={styles.searchLink} href={searchHref}>
      {t("bookingWidget.slotAlert.manage.returnToSearch")}
    </a>
  ) : undefined;

  if (!venueSlug || !manageToken) {
    return (
      <div className={styles.container}>
        <EmptyState
          illustration="booking"
          variant="elevated"
          headingLevel={1}
          heading={t("bookingWidget.slotAlert.manage.invalidHeading")}
          description={t("bookingWidget.slotAlert.manage.invalidDescription")}
          action={searchLink}
        />
      </div>
    );
  }

  if (isPending) {
    return (
      <div className={styles.container}>
        <Heading level={1}>{t("bookingWidget.slotAlert.manage.loading")}</Heading>
      </div>
    );
  }

  const kind: LoadErrorKind | null =
    error instanceof ManageSlotAlertLoadError ? error.kind : currentAlert ? null : "invalid";
  // A refresh that fails for now leaves the offer, and its claim button, on the page.
  if (!currentAlert || kind === "invalid") {
    if (kind === "error") {
      return (
        <div className={styles.container}>
          <EmptyState
            illustration="booking"
            variant="elevated"
            headingLevel={1}
            heading={t("bookingWidget.slotAlert.manage.errorHeading")}
            description={t("bookingWidget.slotAlert.manage.errorDescription")}
            action={
              <Button variant="primary" onClick={() => void refetch()}>
                {t("errorBanner.retry")}
              </Button>
            }
          />
        </div>
      );
    }
    return (
      <div className={styles.container}>
        <EmptyState
          illustration="booking"
          variant="elevated"
          headingLevel={1}
          heading={t("bookingWidget.slotAlert.manage.invalidHeading")}
          description={t("bookingWidget.slotAlert.manage.invalidDescription")}
          action={searchLink}
        />
      </div>
    );
  }

  const windowLabel = formatSlotAlertWindow(
    currentAlert.windowStartMin,
    currentAlert.windowEndMin,
    t,
    format.formatLocalTime
  );
  const offerEnded = claimOutcome?.kind === "already_claimed" || claimOutcome?.kind === "expired";
  const isWaiting = currentAlert.status === "WAITING";
  const isNotified = currentAlert.status === "NOTIFIED" && !offerEnded;
  // Without the venue's zone this would read on the device's clock, a wrong time to turn up at.
  const offeredStart = isNotified && venueTimezone ? currentAlert.offeredStartTime : null;
  const formattedDate = format.formatLongDate(
    offeredStart ? arrivalDate(currentAlert.date, offeredStart, venueTimezone) : currentAlert.date
  );
  const isTerminal =
    currentAlert.status === "CANCELLED" ||
    currentAlert.status === "CLAIMED" ||
    currentAlert.status === "EXPIRED" ||
    offerEnded;

  return (
    <div className={styles.container}>
      <Card>
        <Stack gap="md">
          <Heading level={1} size={3}>
            {claimOutcome?.kind === "already_claimed"
              ? t("bookingWidget.slotAlert.manage.alreadyClaimedTitle")
              : claimOutcome?.kind === "expired"
                ? t("bookingWidget.slotAlert.manage.offerExpiredTitle")
                : t(statusHeadingKey(currentAlert))}
          </Heading>
          {/* A refused claim is explained in the warning below. */}
          {!offerEnded && (
            <Text variant="body" color="secondary">
              {t(statusBodyKey(currentAlert))}
            </Text>
          )}
          {isNotified && !claimToken && (
            <Text variant="body">{t("bookingWidget.slotAlert.manage.notifiedClaimHint")}</Text>
          )}

          {isWaiting && (
            <Text variant="caption" color="secondary">
              {t("bookingWidget.slotAlert.noGuaranteeNote")}
            </Text>
          )}

          <div className={styles.detailsList}>
            <div className={styles.detailRow}>
              <Text variant="body" color="secondary">
                {t("bookingWidget.slotAlert.manage.dateLabel")}
              </Text>
              <Text variant="body">{formattedDate}</Text>
            </div>
            {offeredStart && (
              <div className={styles.detailRow}>
                <Text variant="body" color="secondary">
                  {t("bookingWidget.slotAlert.manage.offeredTimeLabel")}
                </Text>
                <Text variant="body">{format.formatTime(offeredStart)}</Text>
              </div>
            )}
            <div className={styles.detailRow}>
              <Text variant="body" color="secondary">
                {t("bookingWidget.slotAlert.manage.windowLabel")}
              </Text>
              <Text variant="body">{windowLabel}</Text>
            </div>
            <div className={styles.detailRow}>
              <Text variant="body" color="secondary">
                {t("bookingWidget.slotAlert.manage.partySizeLabel")}
              </Text>
              <Text variant="body">
                {t("bookingWidget.guests", { count: currentAlert.partySize })}
              </Text>
            </div>
            {isNotified && currentAlert.expiresAt && (
              <div className={styles.detailRow}>
                <Text variant="body" color="secondary">
                  {t("bookingWidget.slotAlert.manage.expiresLabel")}
                </Text>
                <Text variant="body">{format.formatTime(currentAlert.expiresAt)}</Text>
              </div>
            )}
          </div>
        </Stack>
      </Card>

      {claimOutcome?.kind === "already_claimed" && (
        <Alert variant="warning" title={t("bookingWidget.slotAlert.claimFailedTitle")}>
          {t("bookingWidget.slotAlert.manage.alreadyClaimedBody")}
        </Alert>
      )}

      {claimOutcome?.kind === "expired" && (
        <Alert variant="warning" title={t("bookingWidget.slotAlert.claimFailedTitle")}>
          {t("bookingWidget.slotAlert.manage.offerExpiredBody")}
        </Alert>
      )}

      {claimOutcome?.kind === "error" && (
        <Alert variant="error" title={t("bookingWidget.slotAlert.claimFailedTitle")}>
          {claimOutcome.message}
        </Alert>
      )}

      {actionError && (
        <Alert variant="error" title={actionError.title}>
          {actionError.detail}
        </Alert>
      )}

      <div className={styles.actions}>
        {isNotified && claimToken && (
          <Button
            variant="primary"
            onClick={() => void handleClaim()}
            disabled={busyAction !== null}
            isLoading={busyAction === "claim"}
            loadingText={t("bookingWidget.slotAlert.manage.claiming")}
          >
            {t("bookingWidget.slotAlert.manage.claimAction")}
          </Button>
        )}

        {isNotified && (
          <ConfirmButton
            variant="secondary"
            ask={{
              title: t("bookingWidget.slotAlert.manage.declineAsk.title"),
              description: t("bookingWidget.slotAlert.manage.declineAsk.description"),
              confirmLabel: t("bookingWidget.slotAlert.manage.declineAsk.confirm"),
              keepLabel: t("bookingWidget.slotAlert.manage.declineAsk.keep"),
            }}
            onConfirm={() => void handleDecline()}
            disabled={busyAction !== null}
            isLoading={busyAction === "decline"}
            loadingText={t("bookingWidget.slotAlert.manage.declining")}
          >
            {t("bookingWidget.slotAlert.manage.declineAction")}
          </ConfirmButton>
        )}

        {isWaiting && (
          <ConfirmButton
            variant="secondary"
            ask={{
              title: t("bookingWidget.slotAlert.manage.cancelAsk.title"),
              description: t("bookingWidget.slotAlert.manage.cancelAsk.description"),
              confirmLabel: t("bookingWidget.slotAlert.manage.cancelAsk.confirm"),
              keepLabel: t("bookingWidget.slotAlert.manage.cancelAsk.keep"),
            }}
            onConfirm={() => void handleCancel()}
            disabled={busyAction !== null}
            isLoading={busyAction === "cancel"}
            loadingText={t("bookingWidget.slotAlert.manage.cancelling")}
          >
            {t("bookingWidget.slotAlert.manage.cancelAction")}
          </ConfirmButton>
        )}

        {isTerminal && searchLink}
        {!isTerminal && searchHref && (
          <a className={styles.secondaryLink} href={searchHref}>
            {t("bookingWidget.slotAlert.manage.returnToSearch")}
          </a>
        )}
      </div>
    </div>
  );
}
