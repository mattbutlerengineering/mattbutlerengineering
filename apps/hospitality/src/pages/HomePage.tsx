import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { useCallback, useRef, useState } from "react";
import type { TFunction } from "i18next";
import type { Venue } from "@mbe/types";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { useAuth } from "@mbe/auth/react";
import { Button, NeonSign, Skeleton, SkeletonGroup, useToast } from "@mattbutlerengineering/rialto";
import { PageBody } from "../components/PageBody";
import { PageHeader } from "../components/PageHeader";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner";
import { describeApiError } from "../lib/describe-api-error.js";
import {
  ReservationList,
  ActivityFeed,
  LapsingGuestsWidget,
  DepositExposureWidget,
  OwedRefundsCard,
  ChannelAttributionWidget,
  StatRow,
  TurnedAwayHeatmap,
  AddSeatingWhatIf,
} from "../components/dashboard";
import { useVenue } from "../contexts/VenueContext.js";
import { useUpdateVenue } from "../hooks/useVenues.js";
import { useVenueTeam } from "../hooks/useVenueTeam.js";
import { useDashboardStatsQuery } from "../hooks/useDashboardStatsQuery.js";
import { useLapsingGuests, useSendWinBack } from "../hooks/useGuests.js";
import { useLostDemand } from "../hooks/useLostDemand.js";
import { useBookingChannels } from "../hooks/useBookingChannels.js";
import { useIsHost } from "../hooks/useIsManager.js";
import { useNow } from "../hooks/useNow.js";
import { useLiveAvailability } from "../hooks/useLiveAvailability.js";
import { useStaffTonight } from "../hooks/useStaffTonight.js";
import { useSSEStatus, useSSEEventFeed } from "../hooks/useSSESync.js";
import { deriveVenueOpenState, openStateOnDay } from "../utils/venueOpenState.js";
import { formatVenueOpenLabel } from "../utils/venueOpenLabel.js";
import styles from "./HomePage.module.css";
import { availabilityPath } from "../components/availability/availability-address.js";

/** Statuses where the server's own `detail` says exactly what happened: the cooldown (409) and a send it refused or could not make (424). */
/** Presence snapshots arrive every few seconds; they are not activity and must not evict real rows. */
const HOME_FEED_IGNORED_EVENTS = [
  "presence:changed",
  "waitlist:changed",
  "floor-plan:changed",
  "availability:changed",
] as const;

const WIN_BACK_REASON_STATUSES: ReadonlySet<number> = new Set([409, 424]);

type WinBackReasonKey =
  | "home.winBackGuestBooked"
  | "home.winBackSentRecently"
  | "home.winBackTriedRecently"
  | "home.winBackRejected"
  | "home.winBackUnavailable";

/** The server's reasons for not sending, each with its own sentence. */
const WIN_BACK_REFUSALS = new Map<unknown, WinBackReasonKey>([
  ["guest-booked", "home.winBackGuestBooked"],
  ["win-back-sent-recently", "home.winBackSentRecently"],
  ["win-back-tried-recently", "home.winBackTriedRecently"],
  ["win-back-rejected", "home.winBackRejected"],
  ["win-back-unavailable", "home.winBackUnavailable"],
]);

/** 4xx answers that do NOT prove the server finished with the request (a timeout, a rate limit). */
const WIN_BACK_UNSURE_CLIENT_STATUSES: ReadonlySet<number> = new Set([408, 429]);

/**
 * Why a win-back send did not go out, for the Host. Only a definite refusal (a 4xx) may say the
 * message was not sent: the server's own sentence for the cooldown and for a refused send, the
 * house sentence for any other 4xx. Everything else (a 5xx, a timeout, no answer) can follow a
 * send that went through, so it only says the outcome could not be confirmed.
 */
function describeWinBackFailure(
  error: unknown,
  name: string,
  t: TFunction
): { title: string; detail: string } {
  const { statusCode, problemDetails } = (error ?? {}) as {
    statusCode?: unknown;
    problemDetails?: { code?: unknown; detail?: unknown };
  };
  const status = typeof statusCode === "number" ? statusCode : null;
  const notSent = t("home.winBackFailed", { name });
  const reason = WIN_BACK_REFUSALS.get(problemDetails?.code);
  if (reason) return { title: notSent, detail: t(reason) };
  const serverDetail =
    typeof problemDetails?.detail === "string" ? problemDetails.detail.trim() : "";
  if (status !== null && WIN_BACK_REASON_STATUSES.has(status) && serverDetail) {
    return { title: notSent, detail: serverDetail };
  }
  if (
    status !== null &&
    status >= 400 &&
    status <= 499 &&
    !WIN_BACK_UNSURE_CLIENT_STATUSES.has(status)
  ) {
    return { title: notSent, detail: describeApiError(error).detail };
  }
  return {
    title: t("home.winBackUnconfirmed", { name }),
    detail: t("home.winBackUnconfirmedDetail"),
  };
}

function StatsLoading() {
  return (
    <SkeletonGroup className={styles.skeletonStats}>
      {Array.from({ length: 4 }, (_, i) => (
        <Skeleton key={i} className={styles.skeletonStat} />
      ))}
    </SkeletonGroup>
  );
}

type WinBackFailure =
  | { readonly kind: "unreachable"; readonly name: string }
  | { readonly kind: "error"; readonly name: string; readonly error: unknown };

/** The lapsing guests, their win-back buttons and the automatic send. Mount with a venue key, so nothing said about one venue shows at another. */
function LapsingGuestsSection({ venue }: { readonly venue: Venue | null }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const venueId = venue?.id ?? null;
  const updateVenue = useUpdateVenue();
  const venueTeam = useVenueTeam({ venueId });
  const { data: guests, error: loadError, refetch } = useLapsingGuests(venueId);
  const loadFailure = loadError ? describeApiError(loadError) : null;
  const sendWinBack = useSendWinBack();
  const [autoWinBackError, setAutoWinBackError] = useState<string | null>(null);
  /** Why each guest's last win-back did not go out. By guest: two sends can be on their way at once. */
  const [failures, setFailures] = useState<ReadonlyMap<string, WinBackFailure>>(() => new Map());
  const sendingRef = useRef(new Set<string>());

  const report = (guestId: string, failure: WinBackFailure | null) =>
    setFailures((previous) => {
      const next = new Map(previous);
      if (failure) next.set(guestId, failure);
      else next.delete(guestId);
      return next;
    });

  const handleSend = (guestId: string) => {
    // A second click while the first is on its way would be refused although the message went out.
    if (sendingRef.current.has(guestId)) return;
    sendingRef.current.add(guestId);
    report(guestId, null);
    const name = guests?.find((g) => g.guestId === guestId)?.name ?? "";
    void sendWinBack
      .mutateAsync(guestId)
      .then(
        ({ sent }) => {
          if (sent) toast({ title: t("home.winBackSent", { name }), variant: "success" });
          else report(guestId, { kind: "unreachable", name });
        },
        (error: unknown) => report(guestId, { kind: "error", name, error })
      )
      .finally(() => sendingRef.current.delete(guestId));
  };

  const handleToggleAuto = async (enabled: boolean) => {
    if (!venueId) return;
    setAutoWinBackError(null);
    try {
      await updateVenue.mutateAsync({ venueId, data: { autoWinBackEnabled: enabled } });
      toast({ title: t("home.lapsing.autoWinBackSaved"), variant: "success" });
    } catch (err) {
      setAutoWinBackError(describeApiError(err).detail);
    }
  };

  return (
    <>
      {loadFailure && (
        <ErrorRetryBanner
          title={t("home.lapsingLoadFailed")}
          error={loadFailure.detail}
          details={loadFailure.raw}
          onRetry={refetch}
        />
      )}
      {/* A failed refetch keeps the guests already read: show them beside the banner. */}
      {(guests || !loadFailure) && (
        <LapsingGuestsWidget
          guests={guests ?? []}
          onSendWinBack={handleSend}
          autoWinBackEnabled={Boolean(venue?.settings?.autoWinBackEnabled)}
          autoWinBackSaving={updateVenue.isPending}
          autoWinBackError={autoWinBackError}
          onToggleAutoWinBack={
            venueTeam.data?.viewerRole === "manager"
              ? (enabled) => void handleToggleAuto(enabled)
              : undefined
          }
        />
      )}
      {[...failures].map(([guestId, failure]) => {
        const { title, detail } =
          failure.kind === "unreachable"
            ? {
                title: t("home.winBackFailed", { name: failure.name }),
                detail: t("home.winBackUnreachable"),
              }
            : describeWinBackFailure(failure.error, failure.name, t);
        return <ErrorRetryBanner key={guestId} title={title} error={detail} />;
      })}
    </>
  );
}

export function HomePage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { reservations, stats, isLoading, error, failedReads, refetch } = useDashboardStatsQuery();
  const loadFailure = error ? describeApiError(error) : null;
  // A failed refetch keeps the last good reservations: show them beside the banner; hide only when there is nothing real to show.
  const showData = !loadFailure || reservations.length > 0;
  const { isConnected } = useSSEStatus();
  const feedEvents = useSSEEventFeed({ maxItems: 5, ignore: HOME_FEED_IGNORED_EVENTS });
  const { selectedVenue, selectedVenueId } = useVenue();
  const fmt = useVenueFormat();
  const {
    data: lostDemand,
    error: lostDemandError,
    refetch: refetchLostDemand,
  } = useLostDemand(selectedVenueId ? { venueId: selectedVenueId } : undefined);
  const lostDemandFailure = lostDemandError ? describeApiError(lostDemandError) : null;
  const {
    data: bookingChannels,
    error: channelsError,
    refetch: refetchChannels,
  } = useBookingChannels(selectedVenueId ? { venueId: selectedVenueId } : undefined);
  const channelsFailure = channelsError ? describeApiError(channelsError) : null;
  const isHost = useIsHost();
  const now = useNow();
  // Render-time derivation on the venue's own clock; `null` means "no sign".
  const weeklyState = selectedVenue
    ? deriveVenueOpenState({
        operatingHours: selectedVenue.operatingHours,
        ianaTimezone: selectedVenue.ianaTimezone,
        now,
      })
    : null;
  const { summary: tonight } = useStaffTonight(selectedVenueId);
  useLiveAvailability();
  const openState = openStateOnDay({
    weekly: weeklyState,
    day: tonight,
    now,
    ianaTimezone: selectedVenue?.ianaTimezone,
  });

  const handleRetry = useCallback(() => {
    refetch();
  }, [refetch]);

  return (
    <>
      <PageHeader
        title={t("home.title")}
        description={user?.name ? t("home.welcomeNamed", { name: user.name }) : t("home.welcome")}
        aside={
          <>
            {openState && (
              <NeonSign
                state={openState.state}
                aria-label={formatVenueOpenLabel(openState, fmt.formatLocalTime, t)}
              />
            )}
            <Button variant="primary" onClick={() => navigate("/timeline?walkin=true")}>
              {t("home.actions.walkIn")}
            </Button>
          </>
        }
      />

      <PageBody data-testid="primary-content">
        {loadFailure && (
          <ErrorRetryBanner
            title={t("home.loadFailed")}
            error={loadFailure.detail}
            details={loadFailure.raw}
            onRetry={handleRetry}
          />
        )}

        {failedReads.map(({ read, error: readError, retry }) => {
          const { detail, raw } = describeApiError(readError);
          return (
            <ErrorRetryBanner
              key={read}
              title={t(read === "waitlist" ? "waitlist.loadFailed" : "home.depositsLoadFailed")}
              error={detail}
              details={raw}
              onRetry={retry}
            />
          );
        })}

        {isLoading ? <StatsLoading /> : showData && <StatRow stats={stats} />}

        <div className={styles.actionsRow}>
          {!isHost && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate(availabilityPath({ view: "floorPlans" }))}
            >
              {t("home.actions.floorPlan")}
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={() => navigate("/guests")}>
            {t("home.actions.guestLookup")}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => navigate("/booking-widget")}>
            {t("home.actions.bookingWidget")}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => navigate("/activity")}>
            {t("home.actions.activityLog")}
          </Button>
        </div>

        <div className={styles.contentGrid}>
          {showData && <ReservationList reservations={reservations} isLoading={isLoading} />}
          <ActivityFeed events={feedEvents} isConnected={isConnected} />
        </div>

        <div className={styles.dashboardWidgets}>
          <OwedRefundsCard venueId={selectedVenueId} />
          <LapsingGuestsSection key={selectedVenueId} venue={selectedVenue} />
          {!isLoading &&
            showData &&
            stats.depositAtRiskCount !== null &&
            stats.noShowExposureCents !== null && (
              <DepositExposureWidget
                depositAtRiskCount={stats.depositAtRiskCount}
                noShowExposureCents={stats.noShowExposureCents}
                currency={fmt.currency}
              />
            )}
          {channelsFailure ? (
            <ErrorRetryBanner
              title={t("home.channels.loadFailed")}
              error={channelsFailure.detail}
              details={channelsFailure.raw}
              onRetry={refetchChannels}
            />
          ) : (
            bookingChannels && <ChannelAttributionWidget bySource={bookingChannels.bySource} />
          )}
          <div className={styles.fullWidth}>
            {lostDemandFailure ? (
              <ErrorRetryBanner
                title={t("home.turnedAway.loadFailed")}
                error={lostDemandFailure.detail}
                details={lostDemandFailure.raw}
                onRetry={refetchLostDemand}
              />
            ) : (
              <>
                <TurnedAwayHeatmap demand={lostDemand} />
                <AddSeatingWhatIf venueId={selectedVenueId} demand={lostDemand} />
              </>
            )}
          </div>
        </div>
      </PageBody>
    </>
  );
}
