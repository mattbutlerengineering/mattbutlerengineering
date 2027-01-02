import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { useCallback, useMemo, useRef, useState, useReducer, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { z } from "zod";
import type { CreateReservationRequest, Reservation, Table } from "@mbe/types";
import { useUrlParams } from "../hooks/use-url-params.js";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Select,
  Skeleton,
  SkeletonGroup,
  Text,
} from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import { useReservationDisplay } from "../hooks/useReservationDisplay.js";
import { useTables } from "../hooks/useTables.js";
import { useLiveAvailability } from "../hooks/useLiveAvailability.js";
import { useStaffTonight } from "../hooks/useStaffTonight.js";
import { useCreateReservation } from "../hooks/useReservations.js";
import { SETTLE_AFTER_RESTORE, useFocusAfter } from "../hooks/useFocusAfter.js";
import { useStatusMessage } from "../hooks/useStatusMessage.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { NewReservationDialog } from "../components/reservations/NewReservationDialog.js";
import { ReservationCardList } from "../components/reservations/ReservationCardList.js";
import { useViewport } from "../hooks/useViewport.js";
import { STATUS_BADGE_VARIANT, formatReservationTime } from "../utils/reservation-display.js";
import {
  parseReservationsIntent,
  stripReservationsIntent,
  SELECTED_PARAM,
} from "../utils/timeline-intent.js";
import { VisitBadge } from "../components/reservations/VisitBadge.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { OfflineBanner } from "../components/OfflineBanner.js";
import { KpiStat } from "../components/KpiStat.js";
import { LiveStatus } from "../components/LiveStatus.js";
import { PageBody } from "../components/PageBody";
import { PageHeader } from "../components/PageHeader";
import { deviceDate } from "../utils/service-day.js";
import { ChipBeside } from "../resource-identity/ChipBeside.js";
import { identityProps } from "../resource-identity/identity-props.js";
import { dayTotals, groupForService } from "../utils/reservation-service-groups.js";
import styles from "./ReservationsPage.module.css";

/* ── URL filter schema ──────────────────────── */

const STATUS_FILTERS = [
  "all",
  "CONFIRMED",
  "PENDING",
  "CANCELLED",
  "NO_SHOW",
  "COMPLETED",
] as const;

const reservationsFilterSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(STATUS_FILTERS).default("all"),
});

/* ── Status filter segments ────────────────── */

/* ── Loading rows ───────────────────────────── */

const SKELETON_ROW_COUNT = 5;

/** ux.md Screen 8 loading: five text rows in the table region, one `role=status` sentence. */
function ReservationsLoadingRows() {
  const { t } = useTranslation();
  return (
    <div className={styles.loading} role="status" aria-busy="true">
      <Text as="span" className={styles.srOnly}>
        {t("reservations.loading")}
      </Text>
      <SkeletonGroup>
        {Array.from({ length: SKELETON_ROW_COUNT }, (_, index) => (
          <Skeleton key={index} variant="text" width="100%" />
        ))}
      </SkeletonGroup>
    </div>
  );
}

/* ── Table name resolution (#4986 — never surface a raw tbl_ id) ────────────── */

/**
 * A reservation's embedded `table` relation wins; falling back to the
 * venue's tables query by id covers the (common) shape where the list
 * endpoint doesn't hydrate the relation. Never falls through to the raw
 * `tableId` — that's the recognition failure this resolver exists to fix.
 * A party on joined tables names each of them, its own first.
 */
function resolveTableName(
  reservation: Reservation,
  tablesById: Map<string, Table>,
  t: TFunction
): string {
  const joinedIds = (reservation.combinedTableIds ?? []).filter((id) => id !== reservation.tableId);
  const names = [
    reservation.table?.name ?? tablesById.get(reservation.tableId)?.name,
    ...joinedIds.map((id) => tablesById.get(id)?.name),
  ].filter(Boolean);
  return names.join(" + ") || t("reservations.tableUnavailable");
}

/* ── Relative time formatter ────────────────── */

function formatRelativeTime(date: Date, t: TFunction): string {
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (seconds < 5) return t("reservations.relative.justNow");
  if (seconds < 60) return t("reservations.relative.seconds", { n: seconds });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t("reservations.relative.minutes", { n: minutes });
  const hours = Math.floor(minutes / 60);
  return t("reservations.relative.hours", { n: hours });
}

/**
 * Self-ticking leaf: owns the 5s re-render so the page (and its table rows) don't re-render
 * just to refresh the "Updated Xs ago" text (same pattern as NowLineScroller in TimelineGrid).
 */
function UpdatedAgo({ lastUpdated }: { lastUpdated: Date }) {
  const { t } = useTranslation();
  const [, forceDisplayTick] = useReducer((c: number) => c + 1, 0);

  useEffect(() => {
    const id = setInterval(forceDisplayTick, 5_000);
    return () => clearInterval(id);
  }, [lastUpdated]);

  return (
    <div className={styles.statusBar}>
      <Text variant="caption" color="secondary">
        {t("reservations.updated", { when: formatRelativeTime(lastUpdated, t) })}
      </Text>
    </div>
  );
}

/* ── Main component ─────────────────────────── */

export function ReservationsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const fmt = useVenueFormat();
  const { selectedVenueId } = useVenue();
  // "Today" is the service running now (00:30 Friday is still Thursday's); the device date only
  // stands in until the venue's config has loaded.
  const tonight = useStaffTonight(selectedVenueId);
  useLiveAvailability();
  const [deviceToday] = useState(() => deviceDate(new Date()));
  const defaultDate = tonight.serviceDate ?? deviceToday;
  const defaults = useMemo(() => ({ date: defaultDate, status: "all" as const }), [defaultDate]);
  const { params, setParam } = useUrlParams(reservationsFilterSchema, defaults);
  const selectedDate = params.date;
  const statusFilter = params.status;
  const [searchQuery, setSearchQuery] = useState("");
  const [showNewReservationDialog, setShowNewReservationDialog] = useState(false);
  // ⌘K "New Reservation" lands here as `?new=true` (architecture § Amendment 2026-09-04): the
  // intent is derived on render — no state, no effect — and stripped when the dialog closes.
  const [searchParams, setSearchParams] = useSearchParams();
  const intent = parseReservationsIntent(searchParams);
  const newReservationButtonRef = useRef<HTMLButtonElement>(null);
  const { status, announce } = useStatusMessage();
  const { focusAfter } = useFocusAfter();

  const {
    data,
    reservations,
    stats,
    filteredData: filteredReservations,
    isLoading,
    error: queryError,
    refetch,
    isFromCache,
    lastSyncedAt,
  } = useReservationDisplay({
    date: selectedDate,
    venueId: selectedVenueId ?? undefined,
    statusFilter,
    searchQuery,
  });

  const {
    data: tables,
    error: tablesError,
    refetch: refetchTables,
  } = useTables({
    venueId: selectedVenueId ?? undefined,
    enabled: !!selectedVenueId,
  });
  const tablesById = useMemo(
    () => new Map((tables ?? []).map((table) => [table.id, table])),
    [tables]
  );
  const tablesFailure = tablesError ? describeApiError(tablesError) : null;
  // The dialog needs the tables, so asking for it is also another try at reading them (#14665).
  const openNewReservation = () => {
    setShowNewReservationDialog(true);
    if (tablesError && !tables) void refetchTables();
  };
  const { mutateAsync: createReservation } = useCreateReservation();
  const isPhone = useViewport() === "phone";
  const tableNameFor = useCallback(
    (reservation: Reservation) => resolveTableName(reservation, tablesById, t),
    [tablesById, t]
  );
  const viewOnTimeline = useCallback(
    (reservation: Reservation) =>
      navigate(`/timeline?date=${reservation.date}&${SELECTED_PARAM}=${reservation.id}`),
    [navigate]
  );

  const errorDescription = queryError ? describeApiError(queryError) : null;
  const dateLabel = fmt.formatServiceDate(selectedDate);

  const handleRetry = useCallback(async () => {
    const result = await refetch();
    if (result.error) return;
    announce(t("reservations.loaded", { date: dateLabel }));
    focusAfter({ kind: "pageHeading" });
  }, [refetch, announce, focusAfter, dateLabel, t]);

  const closeNewReservationDialog = useCallback(() => {
    setShowNewReservationDialog(false);
    setSearchParams((prev) => stripReservationsIntent(prev), { replace: true });
  }, [setSearchParams]);

  const handleCreateReservation = async (reservationData: CreateReservationRequest) => {
    await createReservation(reservationData);
    closeNewReservationDialog();
    focusAfter({ kind: "pageHeading" }, SETTLE_AFTER_RESTORE);
  };

  const handleCloseNewReservation = () => {
    const openedFromUrl = intent.newReservation;
    closeNewReservationDialog();
    // A URL-opened dialog captured `body` as the element to restore, so its own restore would
    // drop focus; land it where a click-open would have — the New reservation button (ux.md
    // Decision (d)). A click-opened dialog keeps its own restore.
    if (openedFromUrl && newReservationButtonRef.current) {
      focusAfter({ kind: "element", element: newReservationButtonRef.current });
    }
  };

  const lastUpdated = useMemo(
    () => (lastSyncedAt === undefined ? null : new Date(lastSyncedAt)),
    [lastSyncedAt]
  );

  const showLoading = isLoading && (data === undefined || data.length === 0);
  const loaded = !isLoading && !errorDescription;
  // KPIs are honest about not knowing: "—" (spoken "unavailable") until data lands, never 0.
  const kpisUnknown = showLoading || errorDescription !== null;
  const kpi = (value: number) => (kpisUnknown ? null : value);
  const dayIsEmpty = loaded && reservations.length === 0;
  // The book as a host reads it: arrivals in time order, by the hour, with the parties that will
  // not sit set apart at the end. Cards and table share the one order.
  const groups = useMemo(
    () => groupForService(filteredReservations, fmt.timeZone),
    [filteredReservations, fmt.timeZone]
  );
  const ordered = useMemo(
    () => [...groups.hours.flatMap((hour) => hour.reservations), ...groups.inactive],
    [groups]
  );
  const covers = useMemo(() => dayTotals(reservations).covers, [reservations]);
  // The status menu carries each status's count, so a phone (which drops the three status
  // cards) still sees where the night's parties are before it filters.
  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>([["all", reservations.length]]);
    for (const reservation of reservations) {
      counts.set(reservation.status, (counts.get(reservation.status) ?? 0) + 1);
    }
    return counts;
  }, [reservations]);
  const COLUMN_COUNT = 7;

  const renderRow = (reservation: Reservation) => (
    <tr key={reservation.id} {...identityProps("reservation")}>
      <td className={`${styles.td} ${styles.tdTime}`}>
        <Text as="span" className={`${styles.timeStamp} ${styles.timeStart}`}>
          {formatReservationTime(reservation.startTime, fmt.locale, fmt.timeZone)} -
        </Text>{" "}
        <Text as="span" className={`${styles.timeStamp} ${styles.timeEnd}`}>
          {formatReservationTime(reservation.endTime, fmt.locale, fmt.timeZone)}
        </Text>
      </td>
      <td className={`${styles.td} ${styles.tdGuest}`}>
        <ChipBeside resource="guest">
          <Text variant="body" color="primary" className={styles.guestName}>
            {reservation.guestName ?? t("reservations.guestFallback")}
          </Text>
        </ChipBeside>
        {reservation.guestEmail && (
          <Text variant="caption" color="secondary" className={styles.guestEmail}>
            {reservation.guestEmail}
          </Text>
        )}
        <VisitBadge reservation={reservation} />
      </td>
      <td className={`${styles.td} ${styles.tdParty}`}>{reservation.partySize}</td>
      <td className={`${styles.td} ${styles.tdTable}`}>
        <ChipBeside resource="table">{tableNameFor(reservation)}</ChipBeside>
      </td>
      <td className={styles.td}>
        <Badge variant={STATUS_BADGE_VARIANT[reservation.status]}>
          {t(`reservations.status.${reservation.status}`)}
        </Badge>
      </td>
      <td className={styles.tdMuted}>{reservation.notes || "-"}</td>
      <td className={styles.td}>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => viewOnTimeline(reservation)}
          aria-label={t("reservations.viewAria", {
            name: reservation.guestName ?? t("reservations.guestFallback"),
          })}
        >
          {t("reservations.view")}
        </Button>
      </td>
    </tr>
  );

  return (
    <div className={styles.container}>
      <PageHeader
        title={t("reservations.title")}
        description={t("reservations.description")}
        aside={
          <Button
            ref={newReservationButtonRef}
            variant="primary"
            className={styles.newReservation}
            onClick={openNewReservation}
            disabled={!selectedVenueId}
          >
            {t("reservations.newReservation")}
          </Button>
        }
      />
      <LiveStatus status={status} />

      <PageBody data-testid="primary-content">
        {isFromCache && <OfflineBanner lastSyncedAt={lastSyncedAt} />}
        {lastUpdated && <UpdatedAgo lastUpdated={lastUpdated} />}

        <div className={styles.statsRow}>
          <div className={styles.lead}>
            <KpiStat label={t("reservations.kpi.covers")} value={kpi(covers)} size="md" />
          </div>
          <KpiStat label={t("reservations.kpi.total")} value={kpi(stats.total)} />
          <div className={styles.statusStat}>
            <KpiStat label={t("reservations.kpi.confirmed")} value={kpi(stats.confirmed)} />
          </div>
          <div className={styles.statusStat}>
            <KpiStat label={t("reservations.kpi.pending")} value={kpi(stats.pending)} />
          </div>
          <div className={styles.statusStat}>
            <KpiStat label={t("reservations.kpi.cancelled")} value={kpi(stats.cancelled)} />
          </div>
        </div>

        <div className={styles.toolbar}>
          <Input
            className={styles.search}
            aria-label={t("reservations.search.label")}
            placeholder={t("reservations.search.placeholder")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {/* A menu, not a segmented row: six statuses do not fit beside the search field, and the
              ones past the edge of a row are easy to miss. */}
          <Select
            aria-label={t("reservations.filterStatus")}
            options={STATUS_FILTERS.map((status) => ({
              value: status,
              label: kpisUnknown
                ? t(`reservations.filter.${status}`)
                : t("reservations.filter.withCount", {
                    label: t(`reservations.filter.${status}`),
                    count: statusCounts.get(status) ?? 0,
                  }),
            }))}
            value={statusFilter}
            onChange={(value) => {
              setParam("status", value as typeof params.status);
            }}
          />
          <Input
            aria-label={t("reservations.filterDate")}
            type="date"
            value={selectedDate}
            onChange={(e) => {
              setParam("date", e.target.value);
            }}
          />
        </div>

        {tablesFailure && (
          <ErrorRetryBanner
            title={t("alertTitle.tablesLoadFailed")}
            error={tablesFailure.detail}
            details={tablesFailure.raw}
            onRetry={() => void refetchTables()}
          />
        )}

        {errorDescription && (
          <ErrorRetryBanner
            title={t("reservations.loadFailed")}
            error={errorDescription.detail}
            details={errorDescription.raw}
            onRetry={handleRetry}
          />
        )}

        {showLoading && <ReservationsLoadingRows />}

        {loaded && (
          <Text className={styles.srOnly} aria-live="polite" role="status">
            {t("reservations.shown", { count: filteredReservations.length })}
          </Text>
        )}

        {dayIsEmpty && (
          <EmptyState
            illustration="reservations"
            variant="flat"
            heading={t("reservations.emptyDay.heading", { date: dateLabel })}
            description={t("reservations.emptyDay.description")}
            action={
              <Button variant="secondary" onClick={openNewReservation} disabled={!selectedVenueId}>
                {t("reservations.newReservation")}
              </Button>
            }
          />
        )}

        {loaded && !dayIsEmpty && filteredReservations.length === 0 && (
          <EmptyState
            illustration="reservations"
            heading={t("reservations.none.heading")}
            description={
              searchQuery.trim()
                ? t("reservations.none.matching", { query: searchQuery.trim() })
                : t(`reservations.none.forStatus.${statusFilter}`, { date: dateLabel })
            }
            kind="no-results"
            announce
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setSearchQuery("");
                  setParam("status", "all");
                }}
              >
                {t("reservations.none.clear")}
              </Button>
            }
          />
        )}

        {loaded && filteredReservations.length > 0 && isPhone && (
          <ReservationCardList
            reservations={ordered}
            tableNameFor={tableNameFor}
            onView={viewOnTimeline}
          />
        )}

        {loaded && filteredReservations.length > 0 && !isPhone && (
          <Card>
            <div className={styles.tableWrapper}>
              {/* eslint-disable mbe-local/prefer-rialto-components -- HTML table elements are correct here; Rialto Table has a different API */}
              <table className={styles.table}>
                <thead className={styles.thead}>
                  <tr>
                    <th className={styles.th}>{t("reservations.col.time")}</th>
                    <th className={styles.th}>{t("reservations.col.guest")}</th>
                    <th className={styles.th}>{t("reservations.col.partySize")}</th>
                    <th className={styles.th}>{t("reservations.col.table")}</th>
                    <th className={styles.th}>{t("reservations.col.status")}</th>
                    <th className={styles.th}>{t("reservations.col.notes")}</th>
                    <th className={styles.th}>{t("reservations.col.actions")}</th>
                  </tr>
                </thead>
                {groups.hours.map((hour) => (
                  <tbody key={hour.key} className={styles.tbody}>
                    <tr className={styles.groupRow}>
                      <th scope="rowgroup" colSpan={COLUMN_COUNT} className={styles.groupHead}>
                        <Text as="span" className={styles.groupHour}>
                          {fmt.formatInstant(hour.startTime, { hour: "numeric" })}
                        </Text>{" "}
                        <Text as="span" className={styles.groupMeta}>
                          {t("reservations.group.summary", {
                            parties: t("reservations.group.parties", {
                              count: hour.reservations.length,
                            }),
                            covers: t("reservations.group.covers", { count: hour.covers }),
                          })}
                        </Text>
                      </th>
                    </tr>
                    {hour.reservations.map(renderRow)}
                  </tbody>
                ))}
                {groups.inactive.length > 0 && (
                  <tbody className={`${styles.tbody} ${styles.inactive}`}>
                    <tr className={styles.groupRow}>
                      <th scope="rowgroup" colSpan={COLUMN_COUNT} className={styles.groupHead}>
                        {t("reservations.group.inactive", { count: groups.inactive.length })}
                      </th>
                    </tr>
                    {groups.inactive.map(renderRow)}
                  </tbody>
                )}
              </table>
              {/* eslint-enable mbe-local/prefer-rialto-components */}
            </div>
          </Card>
        )}
      </PageBody>

      {/* The dialog seeds its table from `tables` once, at mount — a URL-open must not race the query. */}
      {(intent.newReservation || showNewReservationDialog) && selectedVenueId && tables && (
        <NewReservationDialog
          tables={tables}
          venueId={selectedVenueId}
          defaultDate={selectedDate}
          followServiceDay={!searchParams.has("date")}
          onConfirm={handleCreateReservation}
          onClose={handleCloseNewReservation}
        />
      )}
    </div>
  );
}
