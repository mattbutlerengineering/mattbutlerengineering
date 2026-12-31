import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { unsentRefundFee } from "@mbe/cancellation-policy";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { useTranslation } from "react-i18next";
import { useUrlParams } from "../hooks/use-url-params.js";
import { useNow } from "../hooks/useNow.js";
import { inGuestSignalWindow } from "../utils/guest-signal.js";
import { arrivalDate, venueDate } from "../utils/service-day.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { Stack, Text, Card, Button, EmptyState, Badge } from "@mattbutlerengineering/rialto";
import {
  ApiClientError,
  type ManagedReservation,
  type ManageReservationData,
} from "@mbe/api-client";
import { usePublicApiClient } from "../hooks/usePublicApiClient.js";
import { useDocumentTitle } from "../hooks/useDocumentTitle.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { PageHeader } from "../components/PageHeader.js";
import { ChangeBookingDialog } from "../components/manage-reservation/ChangeBookingDialog.js";
import { GroupRecognitionCard } from "../components/manage-reservation/GroupRecognitionCard.js";
import { NightOfCard } from "../components/manage-reservation/NightOfCard.js";
import { VenueLocation } from "../components/manage-reservation/VenueLocation.js";
import { GuestAssistantCard } from "../components/manage-reservation/GuestAssistantCard.js";
import { PartyInviteCard } from "../components/manage-reservation/PartyInviteCard.js";
import { TimeUpgradeCard } from "../components/manage-reservation/TimeUpgradeCard.js";
import { VenueCancelledCard } from "../components/manage-reservation/VenueCancelledCard.js";
import { CancelReservationDialog } from "../components/timeline/CancelReservationDialog.js";
import {
  evaluateCancellationQuote,
  withQuotedFeeNote,
  unsentRefundQuote,
  keptDepositQuote,
} from "../hooks/useCancellationQuote.js";
import { useVenuePolicy } from "../hooks/useVenuePolicy.js";
import { buildReservationIcs, downloadIcsFile } from "../utils/ics.js";
import { manageReservationUrl } from "../lib/host-brand.js";
import { buildGoogleCalendarUrl, buildOutlookCalendarUrl } from "../utils/calendarLinks.js";
import { specialRequestsText } from "../utils/reservation-display.js";
import {
  WidgetLocaleScope,
  WidgetLocalePicker,
  VenueThemeScope,
} from "../components/booking-widget/index.js";
import { ErrorPage } from "../components/error-page/ErrorPage.js";
import { isBusyError } from "../components/error-page/is-busy-error.js";
import styles from "./ManageReservationPage.module.css";

/** How often the night-of clock re-reads the time (countdown, day rollover, signal window). */
const NIGHT_OF_TICK_MS = 15_000;

const API_BASE = import.meta.env.VITE_API_URL ?? "";

/** The ticket's status badge tone, by reservation status. */
const STATUS_BADGE: Partial<Record<string, "success" | "warning" | "neutral">> = {
  CONFIRMED: "success",
  PENDING: "warning",
};

const CHANGE_TRIGGER_TEST_ID = "manage-change-booking";

/** Reservation statuses a guest can still self-service cancel. */
const CANCELLABLE_STATUSES = new Set(["PENDING", "CONFIRMED"]);

// Custom error type to distinguish expired vs invalid
class ManageTokenError extends Error {
  constructor(
    message: string,
    public readonly type: "invalid" | "expired" | "busy" | "error"
  ) {
    super(message);
    this.name = "ManageTokenError";
  }
}

/* ── URL param schema ───────────────────────── */

const manageParamsSchema = z.object({
  token: z.string().default(""),
  /** A rebook offer's id (its start instant), from the one-tap links in a closure message. */
  rebook: z.string().default(""),
});

const MANAGE_DEFAULTS = manageParamsSchema.parse({});

/**
 * Guest-facing error surface: tells the guest what to do next in their own terms. It never links to
 * the vendor site (#9951) — the manage link carries only a token, so there is no venue page to route to.
 */
function DeadEndRescue({
  heading,
  description,
  action,
}: {
  heading: string;
  description: string;
  action?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <main>
      <Stack align="center" justify="center" style={{ minHeight: "100vh", padding: "2rem" }}>
        <EmptyState
          variant="elevated"
          headingLevel={1}
          heading={heading}
          description={description}
          action={action}
        />
        <div className={styles.supportLine}>
          <Text variant="caption" color="secondary">
            {t("manageReservation.supportLine")}
          </Text>
        </div>
      </Stack>
    </main>
  );
}

function isLinkOver(error: unknown): boolean {
  return (
    error instanceof ManageTokenError && (error.type === "expired" || error.type === "invalid")
  );
}

/** Same guest locale scope as the booking page, so a choice made there carries here. */
export function ManageReservationPage() {
  return (
    <WidgetLocaleScope>
      <ManageReservationPageContent />
    </WidgetLocaleScope>
  );
}

function ManageReservationPageContent() {
  const { t } = useTranslation();
  const { params, setParam } = useUrlParams(manageParamsSchema, MANAGE_DEFAULTS);
  const token = params.token || null;
  const publicApiClient = usePublicApiClient({ baseUrl: API_BASE, maxRetries: 3 });
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [showChangeDialog, setShowChangeDialog] = useState(false);
  const [announcement, setAnnouncement] = useState<"changed" | "cancelled" | null>(null);
  const specialRequestsId = useId();
  const detailsHeadingId = useId();

  const queryClient = useQueryClient();
  const queryKey = ["manageReservation", token];
  const { data, isLoading, error, refetch } = useQuery({
    queryKey,
    queryFn: async (): Promise<ManageReservationData> => {
      try {
        return await publicApiClient.reservations.manageReservation(token!);
      } catch (err) {
        if (err instanceof ApiClientError) {
          if (isBusyError(err)) throw new ManageTokenError("Too busy", "busy");
          if (err.statusCode === 410) throw new ManageTokenError("Link expired", "expired");
          // Any other client error (400/401/403/404) means the token itself is bad; a
          // server error or network failure (caught below) is transient, not a dead link.
          if (err.statusCode < 500) throw new ManageTokenError("Invalid link", "invalid");
        }
        throw new ManageTokenError("Something went wrong", "error");
      }
    },
    // A link the server calls over stays over: a later read that fails in passing would hide that.
    enabled: (query) => !!token && !isLinkOver(query.state.error),
    retry: false,
    // Phones keep this page open for days, while the venue may move or cancel the booking.
    refetchOnWindowFocus: true,
  });

  // A guest can be charged a late/no-show fee on self-service cancel (server:
  // reservation-cancellation.ts evaluates one whenever the manage-token route's
  // initiator isn't "staff" — which, reached by manage token rather than a staff
  // session, it never is here) — quote it before they confirm. Reads
  // `useVenuePolicy` directly rather than through `useCancellationQuote`, which works out
  // whether the signed-in staff member pays a fee.
  const {
    policy: cancellationPolicy,
    cancellationTerms,
    currencyCode,
    theme: venueTheme,
    isLoading: isPolicyLoading,
    isUnknown: isPolicyUnknown,
    refetch: refetchPolicy,
  } = useVenuePolicy(data?.venue?.slug);

  const format = useVenueFormat({
    ianaTimezone: data?.venue?.ianaTimezone ?? "",
    currencyCode: (data?.deposit?.currency ?? currencyCode ?? "USD").toUpperCase(),
  });
  const terms = cancellationPolicy ?? cancellationTerms;
  // A fee is only ever kept from a deposit, so a guest who paid none is quoted none (#14305).
  // The server moves money only for a held or applied one, so no other status quotes it (#15356).
  // An applied deposit refunded in full has nothing left to keep either (#15360).
  const liveDeposit =
    data?.deposit &&
    (data.deposit.status === "held" ||
      (data.deposit.status === "applied" &&
        (data.deposit.postCaptureRefundCents ?? 0) < data.deposit.amountCents))
      ? data.deposit
      : null;
  // Once the party has sat, a deposit put towards the meal stays there, so nothing is quoted either.
  const isKeptForMeal = data?.partyCame === true && data.deposit?.status === "applied";
  const effectiveCancellationPolicy =
    liveDeposit?.amountCents != null && terms && !isKeptForMeal
      ? {
          depositAmountCents: liveDeposit.amountCents,
          freeCancellationHours: terms.freeCancellationHours,
          lateCancellationFeePercent: terms.lateCancellationFeePercent,
          noShowFeePercent: terms.noShowFeePercent,
        }
      : null;
  const retriedQuote = unsentRefundQuote(
    data?.deposit,
    (data?.deposit?.currency ?? currencyCode)?.toLowerCase()
  );
  const policyQuote = data?.reservation
    ? evaluateCancellationQuote(
        effectiveCancellationPolicy,
        new Date(data.reservation.startTime),
        (data.deposit?.currency ?? currencyCode)?.toLowerCase() ?? "usd",
        undefined,
        // The server charges no fee to a party that sat down, as for a staff cancel (#15086).
        data.partyCame ? "staff" : "guest",
        liveDeposit?.postCaptureRefundCents ?? 0
      )
    : null;
  const keptQuote = keptDepositQuote(
    data?.deposit,
    (data?.deposit?.currency ?? currencyCode)?.toLowerCase()
  );
  const cancellationQuote = retriedQuote ?? keptQuote ?? policyQuote;

  // Ticks so the night-of layout switches at venue midnight and the signal window opens and closes.
  const now = useNow(NIGHT_OF_TICK_MS);

  // The default title (before the reservation resolves, or on an invalid/expired link)
  // distinguishes this guest surface from a staff-sounding "Dashboard" tab (#4973).
  useDocumentTitle(
    data?.venue
      ? t("manageReservation.venueDocumentTitle", { venue: data.venue.name })
      : t("manageReservation.documentTitle")
  );

  // Both dialogs leave focus return to this page (see WalkInDialog): every close path restores it.
  const { focusAfter } = useFocusAfter();
  const changeTriggerRef = useRef<HTMLButtonElement>(null);
  const cancelTriggerRef = useRef<HTMLButtonElement>(null);
  const returnFocusTo = (trigger: HTMLButtonElement | null) => {
    if (trigger) focusAfter({ kind: "element", element: trigger });
  };

  // The night-of layout flip remounts Change/Cancel at a different tree position (#14099), which
  // drops focus to <body>. A callback ref's detach call (node === null) fires while the outgoing
  // node is still attached, so it is the one place we can learn the old node had focus before
  // React removes it; the effect below then carries that focus to wherever the ref re-attaches.
  const lastFocusedActionRef = useRef<"change" | "cancel" | null>(null);
  const setChangeTriggerRef = useCallback((node: HTMLButtonElement | null) => {
    if (node === null && changeTriggerRef.current === document.activeElement) {
      lastFocusedActionRef.current = "change";
    }
    changeTriggerRef.current = node;
  }, []);
  const setCancelTriggerRef = useCallback((node: HTMLButtonElement | null) => {
    if (node === null && cancelTriggerRef.current === document.activeElement) {
      lastFocusedActionRef.current = "cancel";
    }
    cancelTriggerRef.current = node;
  }, []);
  useEffect(() => {
    if (lastFocusedActionRef.current === "change") changeTriggerRef.current?.focus();
    else if (lastFocusedActionRef.current === "cancel") cancelTriggerRef.current?.focus();
    lastFocusedActionRef.current = null;
  });

  /** What the server just saved shows whatever the reload after it answers (#14653). */
  const showSaved = (saved: Partial<ManagedReservation>) =>
    queryClient.setQueryData<ManageReservationData>(queryKey, (prev) =>
      prev ? { ...prev, reservation: { ...prev.reservation, ...saved } } : prev
    );

  const handleCancelConfirm = async (reason: string, note: string): Promise<void> => {
    try {
      await publicApiClient.reservations.cancelManaged(token!, {
        cancellationReason: reason,
        cancellationNote: withQuotedFeeNote(note, cancellationQuote),
      });
    } catch (error) {
      // The client replays a DELETE whose answer was lost and the server refuses the repeat,
      // so the booking itself says whether the cancel happened (#15493). Read outside the
      // query, which would pause while offline and leave the dialog waiting.
      const latest = await publicApiClient.reservations.manageReservation(token!).catch(() => null);
      if (latest?.reservation.status !== "CANCELLED") throw error;
    }
    showSaved({ status: "CANCELLED" });
    await refetch();
    setShowCancelDialog(false);
    setAnnouncement("cancelled");
    // The Cancel control is gone once the reservation is cancelled; the heading is the anchor.
    focusAfter({ kind: "pageHeading" });
  };

  const handleChanged = async (changed: ManagedReservation): Promise<void> => {
    showSaved(changed);
    setShowChangeDialog(false);
    returnFocusTo(changeTriggerRef.current);
    await refetch();
    setAnnouncement("changed");
    // The change can move the booking onto (or off) tonight, which remounts the actions in the
    // night-of layout; find the Change button again once the refetched booking has rendered.
    // Only when the guest has not moved on during the reload: then the old button still holds focus,
    // or focus fell to <body> when the layout remounted it.
    const active = document.activeElement;
    if (!active || active === document.body || active === changeTriggerRef.current) {
      focusAfter({ kind: "testId", testId: CHANGE_TRIGGER_TEST_ID });
    }
  };

  // No token in URL
  if (!token) {
    return (
      <DeadEndRescue
        heading={t("manageReservation.noLinkHeading")}
        description={t("manageReservation.noLinkDescription")}
      />
    );
  }

  if (isLoading) {
    return (
      <main>
        <Stack align="center" justify="center" style={{ minHeight: "100vh", padding: "2rem" }}>
          <PageHeader title={t("manageReservation.loading")} />
        </Stack>
      </main>
    );
  }

  // Same entry id as the confirmation page's, so without the link this one would remove it (#14779).
  const calendarOptions = { cancellationUrl: manageReservationUrl(token) };

  const errorType = error instanceof ManageTokenError ? error.type : "invalid";
  // A reload that failed in passing leaves the booking, and any open dialog, on screen (#14653).
  const reloadFailed = Boolean(error) && (errorType === "busy" || errorType === "error");
  if (!data || (error && !reloadFailed)) {
    if (errorType === "busy") {
      return (
        <main>
          <ErrorPage
            kind="busy"
            action={<Button onClick={() => void refetch()}>{t("errorPage.busy.action")}</Button>}
          />
        </main>
      );
    }

    if (errorType === "error") {
      return (
        <DeadEndRescue
          heading={t("manageReservation.errorHeading")}
          description={t("manageReservation.errorDescription")}
          action={<Button onClick={() => void refetch()}>{t("errorBanner.retry")}</Button>}
        />
      );
    }

    return (
      <DeadEndRescue
        heading={t(
          errorType === "expired"
            ? "manageReservation.expiredHeading"
            : "manageReservation.invalidHeading"
        )}
        description={t(
          errorType === "expired"
            ? "manageReservation.expiredDescription"
            : "manageReservation.invalidDescription"
        )}
      />
    );
  }

  const { reservation, venue, deposit } = data;
  const formattedDate = format.formatLongDateWithYear(
    arrivalDate(reservation.date, reservation.startTime, venue?.ianaTimezone)
  );
  const formattedStart = format.formatTime(reservation.startTime);
  const formattedEnd = format.formatTime(reservation.endTime);
  const depositAmountLabel = deposit ? format.formatMoney(deposit.amountCents) : null;
  const depositStatusLabel = deposit
    ? deposit.upgradeFeeChargedCents
      ? t("manageReservation.deposit.status.upgradeFeeCharged", {
          charged: format.formatMoney(deposit.upgradeFeeChargedCents),
        })
      : deposit.status === "partial_refunded" && deposit.refundAmountCents != null
        ? // Until the booking is cancelled the refund is still being retried, not returned (#15399).
          t(
            CANCELLABLE_STATUSES.has(reservation.status) && unsentRefundFee(deposit)
              ? "manageReservation.deposit.status.partial_refundedUnsent"
              : "manageReservation.deposit.status.partial_refundedWithAmount",
            { refunded: format.formatMoney(deposit.refundAmountCents) }
          )
        : t(`manageReservation.deposit.status.${deposit.status}`)
    : null;
  const isOpen = CANCELLABLE_STATUSES.has(reservation.status);
  // Staff may not have closed the booking yet; the server refuses both actions past its end.
  const isOver = isOpen && new Date(reservation.endTime).getTime() <= now.getTime();
  const canCancel = isOpen && !isOver;
  const requests = specialRequestsText(reservation.notes);
  const cutoffHours = venue?.modificationCutoffHours ?? null;
  const pastCutoff =
    cutoffHours !== null &&
    new Date(reservation.startTime).getTime() - now.getTime() < cutoffHours * 3_600_000;
  const canChange = canCancel && venue !== null && !pastCutoff;
  // ADR-029: `reservation.date` is the service day; "today" is read on the venue's clock, never
  // the browser's. Only a confirmed booking can send night-of signals, so only it gets the layout.
  // Around midnight the layout also stays for as long as signals are open: a 23:45 table is still
  // being waited for at 00:05 (#14410).
  const venueToday = venue !== null ? venueDate(now, venue.ianaTimezone) : null;
  const isNightOf =
    venue !== null &&
    reservation.status === "CONFIRMED" &&
    (venueToday === reservation.date ||
      venueToday === venueDate(new Date(reservation.startTime), venue.ianaTimezone) ||
      inGuestSignalWindow(reservation.startTime, now));

  const actions = (
    <div className={styles.ticketActions}>
      {canChange && (
        <Button
          ref={setChangeTriggerRef}
          variant="secondary"
          data-testid={CHANGE_TRIGGER_TEST_ID}
          onClick={() => setShowChangeDialog(true)}
        >
          {t("manageReservation.change.action")}
        </Button>
      )}
      {venue?.phone && (
        <a className={styles.callLink} href={`tel:${venue.phone}`}>
          {t("manageReservation.call", { venue: venue.name })}
        </a>
      )}
      {canCancel && venue !== null && pastCutoff && (
        <Text variant="caption" color="secondary" align="center" className={styles.fullRow}>
          {t("manageReservation.change.cutoff", {
            hours: cutoffHours,
            venue: venue.name,
          })}
        </Text>
      )}
      {/* When the venue cancelled, its own card above has the guest's next step. */}
      {(isOver || (reservation.status === "CANCELLED" && !data.venueCancellation)) && venue && (
        <a className={styles.callLink} href={`${import.meta.env.BASE_URL}book/${venue.slug}`}>
          {t("manageReservation.bookAgain")}
        </a>
      )}
      {isOver && (
        <Text variant="caption" color="secondary" align="center" className={styles.fullRow}>
          {t("manageReservation.over")}
        </Text>
      )}
      {canCancel ? (
        <Button
          ref={setCancelTriggerRef}
          variant="ghost"
          className={styles.fullRow}
          disabled={isPolicyLoading}
          isLoading={isPolicyLoading}
          onClick={() => {
            if (isPolicyUnknown) refetchPolicy();
            setShowCancelDialog(true);
          }}
        >
          {t("manageReservation.cancel")}
        </Button>
      ) : (
        reservation.status === "CANCELLED" &&
        !data.venueCancellation && (
          <Text variant="caption" color="secondary" align="center" className={styles.fullRow}>
            {t("manageReservation.cancelled")}
          </Text>
        )
      )}
    </div>
  );

  return (
    <VenueThemeScope theme={venueTheme}>
      <main>
        <Stack align="center" className={styles.page}>
          <Stack gap="lg" style={{ maxWidth: 600, width: "100%" }}>
            <WidgetLocalePicker />
            <PageHeader title={venue ? venue.name : t("manageReservation.fallbackTitle")} />

            {reloadFailed && (
              <ErrorRetryBanner
                title={t("manageReservation.staleTitle")}
                error={t("manageReservation.staleBody")}
                onRetry={() => void refetch()}
              />
            )}

            {venue && data.venueCancellation && (
              <VenueCancelledCard
                key={`venue-cancelled-${token}`}
                venue={venue}
                token={token}
                cancellation={data.venueCancellation}
                format={format}
                preferredOfferId={params.rebook}
                onRefresh={refetch}
                onRebooked={(newToken) => setParam("token", newToken)}
              />
            )}

            {token && (
              <TimeUpgradeCard
                key={`time-upgrade-${token}`}
                token={token}
                reservation={reservation}
                ianaTimezone={venue?.ianaTimezone ?? ""}
                currencyCode={(deposit?.currency ?? currencyCode ?? "USD").toUpperCase()}
                summary={data.timeUpgrade ?? null}
                eligibility={data.timeUpgradeEligibility ?? null}
                hasVenueCancellation={Boolean(data.venueCancellation)}
                onRefresh={refetch}
                now={now}
              />
            )}

            {isNightOf && venue && (
              <NightOfCard
                key={`night-of-${token}`}
                token={token}
                reservation={reservation}
                venue={venue}
                initialSignals={data.guestSignals ?? { late: 0, arrived: 0 }}
                now={now}
                formatTime={format.formatTime}
              />
            )}

            {!isNightOf && (
              <Card role="region" aria-labelledby={detailsHeadingId} data-testid="manage-ticket">
                <Stack gap="lg" className={styles.cardInset}>
                  <Text as="h2" id={detailsHeadingId} variant="label" color="secondary">
                    {t("manageReservation.detailsTitle")}
                  </Text>
                  <Stack gap="xs">
                    <Badge
                      className={styles.statusBadge}
                      variant={STATUS_BADGE[reservation.status] ?? "neutral"}
                      dot
                    >
                      {t(`manageReservation.status.${reservation.status}`)}
                    </Badge>
                    <Text variant="display" data-testid="manage-ticket-date">
                      {formattedDate}
                    </Text>
                    <Text variant="body" className={styles.ticketTime}>
                      {t("manageReservation.timeRange", {
                        start: formattedStart,
                        end: formattedEnd,
                      })}
                    </Text>
                  </Stack>
                  <dl className={styles.ticketFacts}>
                    <div>
                      <Text as="dt" variant="caption" color="secondary">
                        {t("manageReservation.partySize")}
                      </Text>
                      <Text as="dd" variant="body">
                        {t("bookingWidget.guests", { count: reservation.partySize })}
                      </Text>
                    </div>
                    <div>
                      <Text as="dt" variant="caption" color="secondary">
                        {t("manageReservation.guest")}
                      </Text>
                      <Text as="dd" variant="body" className={styles.guestName}>
                        {reservation.guestName}
                      </Text>
                    </div>
                  </dl>
                  {venue?.address && reservation.status !== "CANCELLED" && (
                    <VenueLocation venueName={venue.name} address={venue.address} />
                  )}
                  {actions}
                </Stack>
              </Card>
            )}

            {isNightOf && actions}

            {deposit && depositAmountLabel && depositStatusLabel && (
              <Card data-testid="manage-deposit-status">
                <Stack gap="sm" className={styles.cardInset}>
                  <Text as="h2" variant="label">
                    {t("manageReservation.deposit.title")}
                  </Text>
                  <Stack direction="row" justify="between">
                    <Text variant="body" color="secondary">
                      {t("manageReservation.deposit.amount")}
                    </Text>
                    <Text variant="body">{depositAmountLabel}</Text>
                  </Stack>
                  <Stack direction="row" justify="between">
                    <Text variant="body" color="secondary">
                      {t("manageReservation.deposit.statusLabel")}
                    </Text>
                    <Text variant="body">{depositStatusLabel}</Text>
                  </Stack>
                </Stack>
              </Card>
            )}

            {requests !== null && (
              <Card role="group" aria-labelledby={specialRequestsId}>
                <Stack gap="md" className={styles.cardInset}>
                  <Text as="h2" id={specialRequestsId} variant="label" color="secondary">
                    {t("bookingWidget.specialRequests.label")}
                  </Text>
                  <Stack gap="sm">
                    <Text variant="body" color="secondary">
                      {t("bookingWidget.specialRequests.acknowledgement")}
                    </Text>
                    <Text
                      variant="body"
                      dir="auto"
                      data-testid="special-requests-words"
                      className={styles.requestsText}
                    >
                      {requests}
                    </Text>
                  </Stack>
                </Stack>
              </Card>
            )}

            {venue && !isNightOf && reservation.status !== "CANCELLED" && (
              <Card>
                <Stack gap="md" className={styles.cardInset}>
                  <Text as="h2" variant="label">
                    {t("bookingWidget.calendar.title")}
                  </Text>
                  <div className={styles.calendarActions}>
                    <Button
                      variant="secondary"
                      onClick={() =>
                        downloadIcsFile(
                          buildReservationIcs(reservation, venue, t, calendarOptions),
                          `reservation-${reservation.id.slice(-8)}.ics`
                        )
                      }
                    >
                      {t("bookingWidget.calendar.appleOrOther")}
                    </Button>
                    <a
                      className={styles.calendarLink}
                      href={buildGoogleCalendarUrl(reservation, venue, t, calendarOptions)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t("bookingWidget.calendar.google")}
                    </a>
                    <a
                      className={styles.calendarLink}
                      href={buildOutlookCalendarUrl(reservation, venue, t, calendarOptions)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t("bookingWidget.calendar.outlook")}
                    </a>
                  </div>
                </Stack>
              </Card>
            )}

            {canCancel && <PartyInviteCard key={`party-invite-${token}`} token={token} />}

            <GroupRecognitionCard key={`group-recognition-${token}`} token={token} />

            {canCancel && (
              <GuestAssistantCard
                key={`guest-assistant-${token}`}
                token={token}
                ianaTimezone={venue?.ianaTimezone ?? ""}
                currencyCode={(deposit?.currency ?? currencyCode ?? "USD").toUpperCase()}
              />
            )}
          </Stack>

          <div role="status">
            {announcement === "changed"
              ? t("manageReservation.change.success")
              : announcement === "cancelled"
                ? t("manageReservation.cancelled")
                : null}
          </div>

          {showChangeDialog && venue && (
            <ChangeBookingDialog
              token={token}
              venue={venue}
              reservation={reservation}
              onChanged={(changed) => void handleChanged(changed)}
              onClose={() => {
                setShowChangeDialog(false);
                returnFocusTo(changeTriggerRef.current);
              }}
            />
          )}

          {showCancelDialog && (
            <CancelReservationDialog
              reservationId={reservation.id}
              guestName={reservation.guestName}
              variant="guest"
              onConfirm={handleCancelConfirm}
              onClose={() => {
                setShowCancelDialog(false);
                returnFocusTo(cancelTriggerRef.current);
              }}
              quote={cancellationQuote}
              isFeeUnknown={isPolicyUnknown && (liveDeposit?.amountCents ?? 0) > 0}
            />
          )}
        </Stack>
      </main>
    </VenueThemeScope>
  );
}
