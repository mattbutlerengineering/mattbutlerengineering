import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type {
  PresenceMarker,
  Reservation,
  Table,
  TableDisplayStatus,
  WaitlistEntry,
} from "@mbe/types";
import { EmptyState, Skeleton, SkeletonGroup, Text, useToast } from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import { useFloorPlans } from "../hooks/useFloorPlans.js";
import { useTables } from "../hooks/useTables.js";
import { useWaitlist } from "../hooks/useWaitlist.js";
import { useReservations } from "../hooks/useReservations.js";
import { useSSEStatus, useTableStatuses } from "../hooks/useSSESync.js";
import { usePresence } from "../hooks/usePresence.js";
import { useStatusMessage } from "../hooks/useStatusMessage.js";
import { useSeatWaitlistEntry, type SeatOutcome } from "../hooks/useSeatWaitlistEntry.js";
import { useSeatReservation, type SeatReservationOutcome } from "../hooks/useSeatReservation.js";
import { SETTLE_AFTER_RESTORE, useFocusAfter } from "../hooks/useFocusAfter.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { venueDate } from "../utils/service-day.js";
import { PageHeader } from "../components/PageHeader";
import { PageBody } from "../components/PageBody.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner";
import { OfflineBanner } from "../components/OfflineBanner.js";
import { LiveStatus } from "../components/LiveStatus.js";
import { presenceName } from "../components/floor-plan/PresenceOverlay.js";
import { FloorPlanCanvas } from "../components/floor-plan";
import { HostStandPanel } from "../components/host-stand/HostStandPanel.js";
import { SeatDialog } from "../components/host-stand/SeatDialog.js";
import { useSeatDrag, type SeatDragCancelReason } from "../components/host-stand/useSeatDrag.js";
import { usePickUpPlace, type PickUpEvent } from "../components/host-stand/usePickUpPlace.js";
import styles from "./HostStandPage.module.css";

const MINUTE_MS = 60_000;
/** The same person seating at the same table shows a toast at most this often. */
const SEATING_TOAST_WINDOW_MS = 10_000;
/** A seated table keeps its optimistic look this long, by which time the live feed has caught up. */
const OPTIMISTIC_HOLD_MS = 5_000;

/** Wall clock that re-renders once a minute. */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), MINUTE_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function tableLabel(table: Table): string {
  return table.tableNumber || table.name;
}

const WAITLIST_TEST_ID = "host-stand-waitlist";
const rowTestId = (entryId: string) => `host-stand-waitlist-row-${entryId}`;

/** What the host is about to confirm: a waiting party at a table, or an arrival at its own table. */
type Pending =
  | { kind: "waitlist"; entry: WaitlistEntry; table: Table }
  | { kind: "arrival"; reservation: Reservation; table: Table };

/**
 * Host Stand: one service view with the live floor plan centre stage and the waitlist and
 * next arrivals docked beside it. Seats by drag, by "Seat at…" or by keyboard pick-up.
 */
export function HostStandPage() {
  const { t } = useTranslation();
  const { selectedVenueId } = useVenue();
  const fmt = useVenueFormat();
  const now = useMinuteClock();
  const today = venueDate(now, fmt.timeZone);
  const enabled = !!selectedVenueId;
  const venueId = selectedVenueId ?? "";

  const plans = useFloorPlans({ venueId: selectedVenueId, enabled });
  const tables = useTables({ venueId: selectedVenueId ?? undefined, enabled });
  const waitlist = useWaitlist({ venueId });
  const reservations = useReservations({ venueId, date: today, enabled });
  const { statuses, isStale } = useTableStatuses();
  const { isConnected } = useSSEStatus();
  const { toast } = useToast();
  const { status: liveStatus, announce } = useStatusMessage();
  const lastToastAt = useRef(new Map<string, number>());

  // "Maya is seating T12": always spoken once in the page's live region; the toast is
  // rate-limited per person per table. A table that is not on this plan says nothing.
  const tablesRef = useRef<readonly Table[]>([]);
  const venueTables = tables.data;
  useEffect(() => {
    tablesRef.current = venueTables ?? [];
  }, [venueTables]);
  const onSeating = useCallback(
    (marker: PresenceMarker, tableId: string) => {
      const target = tablesRef.current.find((candidate) => candidate.id === tableId);
      if (!target) return;
      const text = t("presence.seating", {
        name: presenceName(t, marker),
        table: tableLabel(target),
      });
      announce(text);
      const key = `${marker.userId}:${tableId}`;
      const now = Date.now();
      const last = lastToastAt.current.get(key);
      if (last !== undefined && now - last < SEATING_TOAST_WINDOW_MS) return;
      lastToastAt.current.set(key, now);
      toast({ title: text });
    },
    [t, announce, toast]
  );
  const { presence, setFocus } = usePresence({ venueId: selectedVenueId, onSeating });
  const handleTableFocus = useCallback(
    (tableId: string | null) =>
      setFocus(tableId ? { kind: "table", id: tableId } : null, "viewing"),
    [setFocus]
  );

  // ── Seat by drag ───────────────────────────────────────────────────────────
  const plan = plans.data?.find((p) => p.isActive);
  const planTables = useMemo(
    () => (tables.data ?? []).filter((table) => table.floorPlanId === plan?.id),
    [tables.data, plan?.id]
  );
  const { seat } = useSeatWaitlistEntry();
  const { seat: seatReservation } = useSeatReservation();
  const { focusAfter } = useFocusAfter();
  const [pending, setPending] = useState<Pending | null>(null);
  const [isSeating, setIsSeating] = useState(false);
  const [optimistic, setOptimistic] = useState<ReadonlySet<string>>(new Set());

  const setOptimisticSeated = useCallback((tableId: string, seated: boolean) => {
    setOptimistic((current) => {
      const next = new Set(current);
      if (seated) next.add(tableId);
      else next.delete(tableId);
      return next;
    });
  }, []);

  const tell = useCallback(
    (text: string) => {
      announce(text);
      toast({ title: text });
    },
    [announce, toast]
  );

  const handleDragCancel = useCallback(
    (reason: SeatDragCancelReason, entry: WaitlistEntry) => {
      const size = entry.partySize;
      const name = entry.guestName;
      if (reason === "no-table-fits") tell(t("hostStand.seat.noTableFits", { size }));
      else if (reason === "not-a-table") tell(t("hostStand.seat.notATable", { name }));
      else tell(t("hostStand.seat.notAFit", { name, size }));
    },
    [t, tell]
  );
  const handleDrop = useCallback((entry: WaitlistEntry, table: Table) => {
    setPending({ kind: "waitlist", entry, table });
  }, []);
  const seatDrag = useSeatDrag({
    tables: planTables,
    onDrop: handleDrop,
    onCancel: handleDragCancel,
  });

  // Keyboard pick-up: the same outcomes as a drag, spoken through the one live region.
  const handlePickEvent = useCallback(
    (event: PickUpEvent) => {
      const name = event.entry.guestName;
      const size = event.entry.partySize;
      switch (event.type) {
        case "picked-up":
          announce(t("hostStand.pick.up", { name, size }));
          break;
        case "no-table-fits":
          tell(t("hostStand.seat.noTableFits", { size }));
          break;
        case "focused":
          announce(
            t("hostStand.pick.table", {
              table: tableLabel(event.table),
              capacity: event.table.capacity,
            })
          );
          break;
        case "place":
          setPending({ kind: "waitlist", entry: event.entry, table: event.table });
          break;
        case "cancelled":
          announce(t("hostStand.pick.cancelled", { name }));
          focusAfter({ kind: "testId", testId: rowTestId(event.entry.id) });
          break;
        case "entry-gone":
          tell(t("hostStand.seat.alreadySeated", { name }));
          focusAfter({ kind: "firstIn", testId: WAITLIST_TEST_ID });
          break;
        case "table-taken":
          tell(t("hostStand.seat.taken", { table: tableLabel(event.table) }));
          focusAfter({ kind: "testId", testId: rowTestId(event.entry.id) });
          break;
      }
    },
    [t, announce, tell, focusAfter]
  );
  const waitingEntries = useMemo(
    () => (waitlist.data ?? []).filter((e) => e.status === "waiting" || e.status === "notified"),
    [waitlist.data]
  );
  const pickUp = usePickUpPlace({
    tables: planTables,
    waiting: waitingEntries,
    onEvent: handlePickEvent,
  });
  const handlePickKey = useCallback(
    (action: "next" | "prev" | "choose" | "cancel") => {
      if (action === "next") pickUp.move(1);
      else if (action === "prev") pickUp.move(-1);
      else if (action === "choose") pickUp.choose();
      else pickUp.cancel();
    },
    [pickUp]
  );

  const seatArrival = useCallback(
    (reservation: Reservation, table: Table) => setPending({ kind: "arrival", reservation, table }),
    []
  );

  const confirmArrival = async ({ reservation, table }: Extract<Pending, { kind: "arrival" }>) => {
    if (isSeating) return;
    const name = reservation.guestName ?? t("hostStand.panel.unnamed");
    const label = tableLabel(table);
    setIsSeating(true);
    setOptimisticSeated(table.id, true);
    const outcome: SeatReservationOutcome = await seatReservation(reservation, table);
    if (outcome.kind === "in-flight") return;
    setIsSeating(false);
    setPending(null);
    if (outcome.kind === "seated") {
      tell(t("waitlist.announce.seated", { name, table: label }));
      setTimeout(() => setOptimisticSeated(table.id, false), OPTIMISTIC_HOLD_MS);
      focusAfter({ kind: "firstIn", testId: "host-stand-arrivals" }, SETTLE_AFTER_RESTORE);
      return;
    }
    setOptimisticSeated(table.id, false);
    if (outcome.kind === "table-unavailable") tell(t("hostStand.seat.taken", { table: label }));
    else if (outcome.kind === "already-seated") tell(t("hostStand.seat.alreadySeated", { name }));
    else if (outcome.kind === "not-seatable") tell(t("hostStand.arrival.notSeatable", { name }));
    else tell(t("hostStand.seat.failed", { name }));
    void Promise.all([tables.refetch(), reservations.refetch()]);
  };

  const closePending = () => {
    if (pending?.kind === "waitlist") {
      focusAfter({ kind: "testId", testId: rowTestId(pending.entry.id) }, SETTLE_AFTER_RESTORE);
    }
    setPending(null);
  };

  const handleConfirmSeat = async () => {
    if (pending?.kind === "arrival") {
      await confirmArrival(pending);
      return;
    }
    if (!pending || isSeating) return;
    const { entry, table } = pending;
    const label = tableLabel(table);
    setIsSeating(true);
    setOptimisticSeated(table.id, true);
    const outcome: SeatOutcome = await seat({
      entryId: entry.id,
      guestName: entry.guestName,
      partySize: entry.partySize,
      tableId: table.id,
      venueId,
    });
    if (outcome.kind === "in-flight") return;
    setIsSeating(false);
    setPending(null);
    if (outcome.kind === "seated") {
      tell(t("waitlist.announce.seated", { name: entry.guestName, table: label }));
      setTimeout(() => setOptimisticSeated(table.id, false), OPTIMISTIC_HOLD_MS);
      // The seated row leaves the list: land on the party now first in line.
      focusAfter({ kind: "firstIn", testId: WAITLIST_TEST_ID }, SETTLE_AFTER_RESTORE);
      return;
    }
    setOptimisticSeated(table.id, false);
    if (outcome.kind === "table-unavailable") tell(t("hostStand.seat.taken", { table: label }));
    else if (outcome.kind === "already-seated")
      tell(t("hostStand.seat.alreadySeated", { name: entry.guestName }));
    else tell(t("hostStand.seat.failed", { name: entry.guestName }));
    void Promise.all([tables.refetch(), waitlist.refetch()]);
  };

  const displayStatuses = useMemo(() => {
    if (optimistic.size === 0) return statuses;
    const next = new Map<string, TableDisplayStatus>(statuses);
    for (const id of optimistic) next.set(id, "seated");
    return next;
  }, [statuses, optimistic]);

  const queries = [plans, tables, waitlist, reservations];
  const failed = queries.find((q) => q.error);
  const loading = queries.some((q) => q.isLoading && q.data === undefined);

  const header = (
    <PageHeader
      title={t("hostStand.title")}
      description={t("hostStand.description")}
      aside={
        <Text variant="label" color="primary" data-testid="host-stand-clock">
          {fmt.formatInstant(now, { hour: "numeric", minute: "2-digit" })}
        </Text>
      }
    />
  );

  if (loading) {
    return (
      <>
        {header}
        <PageBody>
          <div data-testid="host-stand-loading">
            <SkeletonGroup>
              <Skeleton variant="card" width="100%" height={320} />
              <Skeleton variant="card" width="100%" height={120} />
            </SkeletonGroup>
          </div>
        </PageBody>
      </>
    );
  }

  return (
    <>
      {header}
      <LiveStatus status={liveStatus} />
      <PageBody>
        {(reservations.isFromCache || !isConnected) && (
          <OfflineBanner lastSyncedAt={reservations.lastSyncedAt} />
        )}
        {failed?.error && (
          <ErrorRetryBanner
            title={t("hostStand.loadFailed")}
            error={describeApiError(failed.error).detail}
            details={describeApiError(failed.error).raw}
            onRetry={() => void Promise.all(queries.map((q) => q.refetch()))}
          />
        )}
        <div className={styles.layout}>
          <div className={styles.plan}>
            {plan && planTables.length > 0 ? (
              <FloorPlanCanvas
                floorPlan={plan}
                tables={planTables}
                onTableMove={noop}
                onTableSelect={noop}
                selectedTableId={null}
                readOnly
                tableStatuses={displayStatuses}
                dragCandidateTableIds={seatDrag.candidateIds ?? pickUp.candidateIds}
                onTableDrop={seatDrag.drop}
                pickFocusTableId={pickUp.focusedTableId}
                onPickKey={pickUp.held ? handlePickKey : undefined}
                presence={presence}
                onTableFocus={handleTableFocus}
                isStale={isStale}
                sections={[]}
                walls={plan.layoutJson.walls}
              />
            ) : (
              <EmptyState
                heading={t("hostStand.noPlan.heading")}
                description={t("hostStand.noPlan.description")}
                action={
                  <Link to="/floor-plans" className={styles.link}>
                    {t("hostStand.noPlan.action")}
                  </Link>
                }
              />
            )}
          </div>
          <HostStandPanel
            now={now}
            waitlist={waitlist.data ?? []}
            reservations={reservations.data ?? []}
            onSeatDragStart={(entry, pointer) => seatDrag.start(entry, pointer)}
            seatTables={planTables}
            onSeatAt={handleDrop}
            onPickUp={pickUp.pickUp}
            heldEntryId={pickUp.held?.entry.id ?? null}
            venueTables={tables.data ?? []}
            onSeatArrival={seatArrival}
          />
        </div>
      </PageBody>
      {seatDrag.drag && (
        <div
          className={styles.dragGhost}
          style={{ left: seatDrag.drag.x, top: seatDrag.drag.y }}
          aria-hidden="true"
          data-testid="seat-drag-ghost"
        >
          <Text color="primary">{seatDrag.drag.entry.guestName}</Text>
        </div>
      )}
      {pending && (
        <SeatDialog
          entry={
            pending.kind === "waitlist"
              ? pending.entry
              : {
                  guestName: pending.reservation.guestName ?? t("hostStand.panel.unnamed"),
                  partySize: pending.reservation.partySize,
                }
          }
          table={pending.table}
          isSeating={isSeating}
          isStale={isStale}
          onConfirm={() => void handleConfirmSeat()}
          onClose={closePending}
        />
      )}
    </>
  );
}

function noop() {}
