import { GoldenHour } from "../components/golden-hour/golden-hour.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useTableCombinations } from "../hooks/useTableCombinations.js";
import { placeOfTable, type SeatingPlace } from "../utils/seating.js";
import { useTranslation } from "react-i18next";
import type { PresenceMarker, Reservation, Table, TableStatus, WaitlistEntry } from "@mbe/types";
import { stayMinutesAt } from "../utils/stay-minutes.js";
import { suggestTables } from "@mbe/availability";
import {
  Button,
  EmptyState,
  Skeleton,
  SkeletonGroup,
  Text,
  useToast,
} from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import { useFloorPlanSections, useFloorPlans } from "../hooks/useFloorPlans.js";
import { useTables, useUpdateTableStatus } from "../hooks/useTables.js";
import { useClearUndo } from "../hooks/useClearUndo.js";
import { useWaitlist } from "../hooks/useWaitlist.js";
import { useReservations } from "../hooks/useReservations.js";
import { liveFloorStatuses } from "../utils/floor-statuses.js";
import { useSSEStatus, useTableStatuses } from "../hooks/useSSESync.js";
import { usePresence } from "../hooks/usePresence.js";
import { usePublishChatFocus } from "../hooks/useChatFocus.js";
import type { ChatFocus } from "../constants/chatPageContext.js";
import { useStatusMessage } from "../hooks/useStatusMessage.js";
import { useSeatWaitlistEntry, type SeatOutcome } from "../hooks/useSeatWaitlistEntry.js";
import { useSeatReservation } from "../hooks/useSeatReservation.js";
import { SETTLE_AFTER_RESTORE, useFocusAfter } from "../hooks/useFocusAfter.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { useViewport } from "../hooks/useViewport.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { useIsHost } from "../hooks/useIsManager.js";
import { useLiveAvailability } from "../hooks/useLiveAvailability.js";
import { useStaffTonight } from "../hooks/useStaffTonight.js";
import { venueDate } from "../utils/service-day.js";
import { usePausedTableIds } from "../hooks/usePausedTableIds.js";
import { useKeepAwake } from "../hooks/useKeepAwake.js";
import { PageHeader } from "../components/PageHeader";
import { KeepAwake } from "../components/KeepAwake.js";
import { PageBody } from "../components/PageBody.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner";
import { OfflineBanner } from "../components/OfflineBanner.js";
import { LiveStatus } from "../components/LiveStatus.js";
import { presenceName } from "../components/floor-plan/PresenceOverlay.js";
import { FloorPlanCanvas } from "../components/floor-plan";
import { ARRIVAL_WINDOW_MS, HostStandPanel } from "../components/host-stand/HostStandPanel.js";
import { HostStandTableList } from "../components/host-stand/HostStandTableList.js";
import { TimeUpgradeNoticesAlert } from "../components/host-stand/TimeUpgradeNoticesAlert.js";
import { SeatDialog } from "../components/host-stand/SeatDialog.js";
import { TableActionDrawer } from "../components/host-stand/TableActionDrawer.js";
import { usePickUpPlace, type PickUpEvent } from "../components/host-stand/usePickUpPlace.js";
import { useSeatDrag, type SeatDragCancelReason } from "../components/host-stand/useSeatDrag.js";
import { useTextGuest, type NotifyOutcome } from "../components/host-stand/useTextGuest.js";
import { TableSuggestionList } from "../components/seating/TableSuggestionList.js";
import {
  formatSuggestionReason,
  toSuggestBookings,
} from "../components/seating/suggestion-reason.js";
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

const TABLE_STATUS_KEYS = {
  AVAILABLE: "floorPlan.tableStatus.available",
  OCCUPIED: "floorPlan.tableStatus.occupied",
  DIRTY: "floorPlan.tableStatus.dirty",
  READY: "floorPlan.tableStatus.ready",
} as const satisfies Record<TableStatus, string>;

function tableLabel(table: Pick<Table, "name"> & Partial<Pick<Table, "tableNumber">>): string {
  return table.tableNumber || table.name;
}

/**
 * The booking a table is in use for, or the next one due: once the table is free, a party that has
 * left it, or whose booking is over, is no longer shown.
 */
function activeReservationForTable(
  reservations: readonly Reservation[] | undefined,
  { id: tableId, status, updatedAt }: Pick<Table, "id" | "status" | "updatedAt">,
  now: Date
): Reservation | null {
  if (!reservations) return null;
  const active = reservations.filter(
    (r) =>
      (r.tableId === tableId || r.combinedTableIds?.includes(tableId)) &&
      (r.status === "CONFIRMED" || r.status === "PENDING")
  );
  const nearest = (bookings: readonly Reservation[], to: number): Reservation | null =>
    [...bookings].sort(
      (a, b) => Math.abs(Date.parse(a.startTime) - to) - Math.abs(Date.parse(b.startTime) - to)
    )[0] ?? null;

  const nowMs = now.getTime();
  // An occupied table belongs to the party its history names, else to the booking that starts
  // nearest to when it was taken.
  if (status === "OCCUPIED") {
    const known = active.find((r) => r.seatedTableIds?.includes(tableId));
    if (known) return known;
    const takenAt = Date.parse(updatedAt);
    if (Number.isNaN(takenAt)) return nearest(active, nowMs);
    return nearest(
      active.filter((r) => !(Date.parse(r.endTime) <= takenAt)),
      takenAt
    );
  }

  const expected = active.filter(
    (r) => !r.leftTableIds?.includes(tableId) && !(Date.parse(r.endTime) < nowMs)
  );
  const underway = expected.filter((r) => Date.parse(r.startTime) <= nowMs);
  return nearest(underway.length > 0 ? underway : expected, nowMs);
}

/**
 * Host Stand: one service view with the live floor plan centre stage and the waitlist and
 * next arrivals docked beside it. Read-only in this piece.
 */
export function HostStandPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const onPhone = useViewport() === "phone";
  const keepAwake = useKeepAwake();
  const { selectedVenueId, selectedVenue } = useVenue();
  // Floor plans are managers' pages, so a host is told whom to ask instead.
  const isHost = useIsHost();
  const fmt = useVenueFormat();
  const now = useMinuteClock();
  // The service day trails the calendar date after midnight; the calendar date stands in until
  // the venue's hours have loaded.
  const tonight = useStaffTonight(selectedVenueId);
  useLiveAvailability();
  const { serviceDate } = tonight;
  const today = serviceDate ?? venueDate(now, fmt.timeZone);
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

  // ── Seat by drag ───────────────────────────────────────────────────────────
  const plan = plans.data?.find((p) => p.isActive);
  const planSections = useFloorPlanSections({
    venueId: plan?.venueId,
    floorPlanId: plan?.id,
  });
  const sectionZones = useMemo(() => {
    const rows = new Map((planSections.data ?? []).map((row) => [row.id, row]));
    return (plan?.layoutJson.sections ?? []).flatMap((rect) => {
      const row = rows.get(rect.id);
      if (!row) return [];
      return [
        { ...rect, name: row.name, color: row.color, floorMaterial: row.floorMaterial ?? null },
      ];
    });
  }, [plan?.layoutJson.sections, planSections.data]);
  const sectionNameById = useMemo(
    () => new Map((planSections.data ?? []).map((row) => [row.id, row.name])),
    [planSections.data]
  );
  const planTables = useMemo(
    () => (tables.data ?? []).filter((table) => table.floorPlanId === plan?.id),
    [tables.data, plan?.id]
  );
  const pausedTableIds = usePausedTableIds(tonight, planTables, now);
  const updateTableStatus = useUpdateTableStatus();
  const offerClearUndo = useClearUndo();
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [tableStatusError, setTableStatusError] = useState<string | null>(null);
  const [updatingTableStatus, setUpdatingTableStatus] = useState<TableStatus | null>(null);
  const selectedTable = useMemo(
    () =>
      selectedTableId
        ? (planTables.find((candidate) => candidate.id === selectedTableId) ?? null)
        : null,
    [planTables, selectedTableId]
  );
  const selectedTableReservation = useMemo(
    () => (selectedTable ? activeReservationForTable(reservations.data, selectedTable, now) : null),
    [selectedTable, reservations.data, now]
  );
  // A joined party keeps its own tables: seat it at the one its booking names (#14365).
  const seatableTable =
    selectedTable?.status === "AVAILABLE" &&
    selectedTableReservation &&
    Date.parse(selectedTableReservation.startTime) <= now.getTime() + ARRIVAL_WINDOW_MS
      ? (tables.data ?? []).find(
          (table) => table.id === selectedTableReservation.tableId && table.status === "AVAILABLE"
        )
      : undefined;
  const { seat } = useSeatWaitlistEntry();
  const { text } = useTextGuest();
  const { seat: seatReservation } = useSeatReservation();
  const { focusAfter } = useFocusAfter();
  const [pending, setPending] = useState<{ entry: WaitlistEntry; place: SeatingPlace } | null>(
    null
  );
  const [pendingArrival, setPendingArrival] = useState<{
    reservation: Reservation;
    table: Table;
  } | null>(null);
  const seatingTableId = pending?.place.tableIds[0] ?? pendingArrival?.table.id ?? null;
  const hoveredTableIdRef = useRef<string | null>(null);
  const wasSeatingRef = useRef(false);
  const handleTableFocus = useCallback(
    (tableId: string | null) => {
      hoveredTableIdRef.current = tableId;
      if (seatingTableId !== null) return;
      setFocus(tableId ? { kind: "table", id: tableId } : null, "viewing");
    },
    [seatingTableId, setFocus]
  );
  useEffect(() => {
    if (seatingTableId !== null) {
      wasSeatingRef.current = true;
      setFocus({ kind: "table", id: seatingTableId }, "seating");
    } else if (wasSeatingRef.current) {
      wasSeatingRef.current = false;
      const hovered = hoveredTableIdRef.current;
      setFocus(hovered ? { kind: "table", id: hovered } : null, "viewing");
    }
  }, [seatingTableId, setFocus]);
  const [isSeating, setIsSeating] = useState(false);
  const [optimistic, setOptimistic] = useState<ReadonlySet<string>>(new Set());
  const [selectedParty, setSelectedParty] = useState<{
    kind: "waitlist" | "arrival";
    id: string;
  } | null>(null);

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

  const handleTableSelect = useCallback((tableId: string | null) => {
    setTableStatusError(null);
    setSelectedTableId(tableId);
  }, []);

  const handleTableStatusChange = useCallback(
    async (targetTable: Table, targetStatus: TableStatus) => {
      if (updatingTableStatus) return;
      setUpdatingTableStatus(targetStatus);
      setTableStatusError(null);
      let markedReady = false;
      try {
        if (targetTable.status === "DIRTY" && targetStatus === "AVAILABLE") {
          await updateTableStatus.mutateAsync({ tableId: targetTable.id, status: "READY" });
          markedReady = true;
          await updateTableStatus.mutateAsync({ tableId: targetTable.id, status: "AVAILABLE" });
        } else {
          const { undo } = await updateTableStatus.mutateAsync({
            tableId: targetTable.id,
            status: targetStatus,
          });
          if (undo) {
            offerClearUndo(targetTable.id, tableLabel(targetTable), undo);
            return;
          }
        }
        tell(
          t("hostStand.tableDrawer.statusUpdated", {
            table: tableLabel(targetTable),
            status: t(TABLE_STATUS_KEYS[targetStatus]),
          })
        );
      } catch (err) {
        const { detail } = describeApiError(err);
        setTableStatusError(
          markedReady
            ? t("hostStand.tableDrawer.onlyMarkedReady", { table: tableLabel(targetTable), detail })
            : detail
        );
      } finally {
        setUpdatingTableStatus(null);
      }
    },
    [updatingTableStatus, updateTableStatus, offerClearUndo, tell, t]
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
  const { data: combinations } = useTableCombinations({ venueId: selectedVenueId });
  const handleDrop = useCallback((entry: WaitlistEntry, place: SeatingPlace) => {
    setPending({ entry, place });
  }, []);
  const seatDrag = useSeatDrag({
    tables: planTables,
    combinations,
    pausedTableIds,
    onDrop: handleDrop,
    onCancel: handleDragCancel,
  });

  // Keyboard pick-up: every outcome goes through the page's one live region.
  const waiting = useMemo(
    () =>
      (waitlist.data ?? [])
        .filter((e) => e.status === "waiting" || e.status === "notified")
        .sort((a, b) => a.position - b.position),
    [waitlist.data]
  );
  const focusRow = useCallback(
    (entryId: string) =>
      focusAfter({ kind: "testId", testId: `waitlist-row-${entryId}` }, SETTLE_AFTER_RESTORE),
    [focusAfter]
  );
  const focusWaitlist = useCallback(
    () => focusAfter({ kind: "firstIn", testId: "host-stand-waitlist" }, SETTLE_AFTER_RESTORE),
    [focusAfter]
  );
  const handlePickEvent = useCallback(
    (event: PickUpEvent) => {
      const name = event.entry.guestName;
      switch (event.kind) {
        case "picked-up":
          announce(t("hostStand.pickUp.pickedUp", { name, size: event.entry.partySize }));
          return;
        case "candidate":
          announce(
            t("hostStand.pickUp.candidate", {
              table: tableLabel(event.place),
              capacity: event.place.seats,
            })
          );
          return;
        case "cancelled":
          announce(t("hostStand.pickUp.cancelled", { name }));
          focusRow(event.entry.id);
          return;
        case "choose-first":
          announce(t("hostStand.pickUp.chooseFirst"));
          return;
        case "no-table-fits":
          announce(t("hostStand.seat.noTableFits", { size: event.entry.partySize }));
          return;
        case "entry-gone":
          announce(t("hostStand.seat.alreadySeated", { name }));
          focusWaitlist();
          return;
        case "table-taken":
          announce(t("hostStand.seat.taken", { table: tableLabel(event.place) }));
          focusRow(event.entry.id);
      }
    },
    [t, announce, focusRow, focusWaitlist]
  );
  const pick = usePickUpPlace({
    tables: planTables,
    combinations,
    pausedTableIds,
    entries: waiting,
    onEvent: handlePickEvent,
    onPlace: handleDrop,
  });
  const handleCandidateKey = useCallback(
    (action: "next" | "prev" | "place" | "cancel") => {
      if (action === "next") pick.move(1);
      else if (action === "prev") pick.move(-1);
      else if (action === "place") pick.place();
      else pick.cancel();
    },
    [pick]
  );

  const closeSeatDialog = () => {
    if (pending) focusRow(pending.entry.id);
    setPending(null);
  };

  const handleConfirmArrival = async () => {
    if (!pendingArrival || isSeating) return;
    const { reservation, table: chosen } = pendingArrival;
    // The table as the live list has it now, not as it was when the dialog opened.
    const current = (tables.data ?? []).find((candidate) => candidate.id === chosen.id);
    const label = tableLabel(chosen);
    const name = reservation.guestName ?? t("hostStand.panel.unnamed");
    setIsSeating(true);
    setOptimisticSeated(chosen.id, true);
    const outcome = await seatReservation(reservation, current ?? chosen);
    if (outcome.kind === "in-flight") return;
    setIsSeating(false);
    setPendingArrival(null);
    if (outcome.kind === "seated") {
      tell(t("waitlist.announce.seated", { name, table: label }));
      setTimeout(() => setOptimisticSeated(chosen.id, false), OPTIMISTIC_HOLD_MS);
      return;
    }
    setOptimisticSeated(chosen.id, false);
    if (outcome.kind === "table-unavailable") tell(t("hostStand.seat.taken", { table: label }));
    else if (outcome.kind === "already-seated") tell(t("hostStand.seat.alreadySeated", { name }));
    else if (outcome.kind === "not-seatable") tell(t("hostStand.arrival.notSeatable", { name }));
    else tell(t("hostStand.seat.failed", { name }));
  };

  const handleConfirmSeat = async () => {
    if (!pending || isSeating) return;
    const { entry, place } = pending;
    const label = tableLabel(place);
    const hold = (seated: boolean) =>
      place.tableIds.forEach((id) => setOptimisticSeated(id, seated));
    setIsSeating(true);
    hold(true);
    const outcome: SeatOutcome = await seat({
      entryId: entry.id,
      guestName: entry.guestName,
      partySize: entry.partySize,
      tableId: place.tableIds[0],
      combinationId: place.combinationId,
      venueId,
    });
    if (outcome.kind === "in-flight") return;
    setIsSeating(false);
    setPending(null);
    focusWaitlist();
    if (outcome.kind === "seated") {
      tell(t("waitlist.announce.seated", { name: entry.guestName, table: label }));
      setTimeout(() => hold(false), OPTIMISTIC_HOLD_MS);
      return;
    }
    hold(false);
    if (outcome.kind === "table-unavailable") tell(t("hostStand.seat.taken", { table: label }));
    else if (outcome.kind === "already-seated")
      tell(t("hostStand.seat.alreadySeated", { name: entry.guestName }));
    else tell(t("hostStand.seat.failed", { name: entry.guestName }));
    void Promise.all([tables.refetch(), waitlist.refetch()]);
  };

  // The dialog texts the live row, not the snapshot taken at drop time: another host may have
  // texted, seated or cancelled this party since.
  const pendingId = pending?.entry.id;
  const liveEntry = pending
    ? (waitlist.data?.find((candidate) => candidate.id === pendingId) ?? pending.entry)
    : null;

  const handleTextFirst = async (): Promise<NotifyOutcome> => {
    if (!liveEntry) return { kind: "gone" };
    const name = liveEntry.guestName;
    const outcome = await text(liveEntry);
    if (outcome.kind === "sent")
      tell(
        outcome.channel === "email"
          ? t("hostStand.text.announce.sentEmail", { name })
          : t("hostStand.text.announce.sent", { name })
      );
    else if (outcome.kind === "already-texted")
      tell(t("hostStand.text.announce.alreadyTexted", { name }));
    else if (outcome.kind === "gone") tell(t("hostStand.text.announce.gone", { name }));
    else if (outcome.kind === "failed") {
      tell(
        outcome.reason
          ? t("hostStand.text.failed", { name, detail: outcome.detail })
          : t("hostStand.text.announce.failed", { name })
      );
    }
    if (outcome.kind === "already-texted" || outcome.kind === "gone") void waitlist.refetch();
    return outcome;
  };

  const displayStatuses = useMemo(() => {
    // The lists are kept while the feed is down, so colours hold offline too (#4216).
    const next = liveFloorStatuses(planTables, reservations.data, now, statuses);
    for (const id of optimistic) next.set(id, "seated");
    return next;
  }, [statuses, planTables, reservations.data, now, optimistic]);

  const activeParty = useMemo(() => {
    if (seatDrag.drag) return { kind: "waitlist" as const, entry: seatDrag.drag.entry };
    if (pick.picked) return { kind: "waitlist" as const, entry: pick.picked.entry };
    if (selectedParty?.kind === "waitlist") {
      const found = waiting.find((e) => e.id === selectedParty.id);
      if (found) return { kind: "waitlist" as const, entry: found };
    }
    if (selectedParty?.kind === "arrival") {
      const found = (reservations.data ?? []).find(
        (r) => r.id === selectedParty.id && (r.status === "CONFIRMED" || r.status === "PENDING")
      );
      if (found) return { kind: "arrival" as const, reservation: found };
    }
    if (waiting[0]) return { kind: "waitlist" as const, entry: waiting[0] };
    return null;
  }, [seatDrag.drag, pick.picked, selectedParty, waiting, reservations.data]);

  const activePartyId = activeParty
    ? activeParty.kind === "waitlist"
      ? activeParty.entry.id
      : activeParty.reservation.id
    : undefined;

  // Publish active Host Stand table / waitlist entry / arrival focus for the chat ContextChip (#12944).
  const chatFocus = useMemo((): ChatFocus | undefined => {
    const focusedTable = pending?.place ?? pendingArrival?.table ?? selectedTable;
    if (focusedTable) {
      return {
        kind: "table",
        id: "tableIds" in focusedTable ? focusedTable.tableIds[0] : focusedTable.id,
        label: t("chat.context.tableLabel", { name: tableLabel(focusedTable) }),
      };
    }
    if (selectedParty?.kind === "waitlist") {
      const entry = waiting.find((e) => e.id === selectedParty.id);
      if (entry) return { kind: "waitlistEntry", id: entry.id, label: entry.guestName };
    }
    if (selectedParty?.kind === "arrival") {
      const res = (reservations.data ?? []).find((r) => r.id === selectedParty.id);
      if (res) {
        return {
          kind: "reservation",
          id: res.id,
          label: res.guestName ?? undefined,
        };
      }
    }
    return undefined;
  }, [
    pending?.place,
    pendingArrival?.table,
    selectedTable,
    selectedParty,
    waiting,
    reservations.data,
    t,
  ]);
  usePublishChatFocus(chatFocus);

  const suggestions = useMemo(() => {
    if (!activeParty || planTables.length === 0) return [];
    const partySize =
      activeParty.kind === "waitlist"
        ? activeParty.entry.partySize
        : activeParty.reservation.partySize;
    const bookings = toSuggestBookings(
      reservations.data,
      activeParty.kind === "arrival" ? activeParty.reservation.id : undefined
    );
    return suggestTables({
      tables: planTables,
      partySize,
      at: now,
      durationMinutes: stayMinutesAt(
        { config: tonight.config, settings: selectedVenue?.settings, timeZone: fmt.timeZone },
        now,
        partySize
      ),
      bookings,
      blockedTableIds: pausedTableIds,
      preference:
        activeParty.kind === "arrival"
          ? {
              bookedTableId: activeParty.reservation.tableId,
              seatingPreference: activeParty.reservation.seatingPreference,
            }
          : undefined,
    });
  }, [
    activeParty,
    planTables,
    reservations.data,
    now,
    pausedTableIds,
    tonight.config,
    selectedVenue?.settings,
    fmt.timeZone,
  ]);

  const floorPlanSuggestions = useMemo(
    () =>
      suggestions.map((s) => ({
        tableId: s.tableId,
        rank: s.rank,
        reason: formatSuggestionReason(t, s, i18n.language),
      })),
    [suggestions, t, i18n.language]
  );

  const suggestionHeading = activeParty
    ? t("suggestedTable.forParty", {
        name:
          activeParty.kind === "waitlist"
            ? activeParty.entry.guestName
            : (activeParty.reservation.guestName ?? t("hostStand.panel.unnamed")),
        size:
          activeParty.kind === "waitlist"
            ? activeParty.entry.partySize
            : activeParty.reservation.partySize,
      })
    : undefined;

  const handleSelectSuggestion = (chosen: Table) => {
    if (!activeParty) return;
    if (activeParty.kind === "waitlist") handleDrop(activeParty.entry, placeOfTable(chosen));
    else setPendingArrival({ reservation: activeParty.reservation, table: chosen });
  };

  const queries = [plans, tables, waitlist, reservations];
  const failed = queries.find((q) => q.error);
  // Until both are read, "no table fits" would be a guess.
  const tablesKnown = plans.data !== undefined && tables.data !== undefined;
  const loading = queries.some((q) => q.isLoading && q.data === undefined);

  // On a phone the switch sits beside the list button; the header has it only when there is no list.
  const showsTableList = onPhone && Boolean(plan) && planTables.length > 0;
  const header = (
    <PageHeader
      title={t("hostStand.title")}
      description={t("hostStand.description")}
      asideBesideTitle
      aside={
        <div className={styles.headerActions}>
          <Text variant="label" color="primary" data-testid="host-stand-clock">
            {fmt.formatInstant(now, { hour: "numeric", minute: "2-digit" })}
          </Text>
          {!showsTableList && !(onPhone && loading) && <KeepAwake {...keepAwake} />}
          <Button variant="primary" onClick={() => navigate("/timeline?walkin=true")}>
            {t("timeline.page.walkIn")}
          </Button>
        </div>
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
        {selectedVenue?.settings?.goldenHourExperiences && (
          <GoldenHour key={selectedVenue.id} venue={selectedVenue} date={today} now={now} />
        )}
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
        <TimeUpgradeNoticesAlert
          venueId={selectedVenueId}
          date={today}
          reservations={reservations.data}
        />
        <div className={styles.layout}>
          <div className={styles.plan}>
            {plan && planTables.length > 0 ? (
              <>
                <TableSuggestionList
                  suggestions={suggestions}
                  tables={planTables}
                  heading={suggestionHeading}
                  formatTableLabel={tableLabel}
                  onSelect={handleSelectSuggestion}
                />
                {showsTableList && (
                  <HostStandTableList
                    tables={planTables}
                    statuses={displayStatuses}
                    onSelect={handleTableSelect}
                    aside={<KeepAwake {...keepAwake} />}
                  />
                )}
                <FloorPlanCanvas
                  floorPlan={plan}
                  tables={planTables}
                  onTableMove={noop}
                  onTableSelect={handleTableSelect}
                  selectedTableId={selectedTableId}
                  readOnly
                  tableStatuses={displayStatuses}
                  dragCandidateTableIds={seatDrag.candidateIds ?? pick.candidateIds}
                  focusTableId={pick.focusedTableId}
                  onCandidateKey={pick.picked ? handleCandidateKey : undefined}
                  onTableDrop={seatDrag.drop}
                  presence={presence}
                  onTableFocus={handleTableFocus}
                  isStale={isStale}
                  sections={sectionZones}
                  walls={plan.layoutJson.walls}
                  suggestedTables={floorPlanSuggestions}
                />
              </>
            ) : (
              plans.data &&
              tables.data && (
                <EmptyState
                  heading={t("hostStand.noPlan.heading")}
                  description={
                    isHost ? t("floorPlan.askManager") : t("hostStand.noPlan.description")
                  }
                  action={
                    isHost ? undefined : (
                      <Link to="/floor-plans" className={styles.link}>
                        {t("hostStand.noPlan.action")}
                      </Link>
                    )
                  }
                />
              )
            )}
          </div>
          <HostStandPanel
            now={now}
            waitlist={waitlist.data}
            reservations={reservations.data}
            onSeatDragStart={
              tablesKnown ? (entry, pointer) => seatDrag.start(entry, pointer) : undefined
            }
            tables={planTables}
            combinations={combinations}
            onSeatAt={tablesKnown ? handleDrop : undefined}
            onPickUp={tablesKnown ? pick.pickUp : undefined}
            pickedEntryId={pick.pickedEntryId}
            selectedPartyId={activePartyId}
            onSelectParty={setSelectedParty}
            onSeatArrival={(reservation, table) =>
              table && setPendingArrival({ reservation, table })
            }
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
          entry={liveEntry ?? pending.entry}
          table={pending.place}
          isSeating={isSeating}
          isStale={isStale}
          onConfirm={() => void handleConfirmSeat()}
          onTextFirst={handleTextFirst}
          onClose={closeSeatDialog}
        />
      )}
      {pendingArrival && (
        <SeatDialog
          entry={{
            guestName: pendingArrival.reservation.guestName ?? t("hostStand.panel.unnamed"),
            partySize: pendingArrival.reservation.partySize,
          }}
          reservation={pendingArrival.reservation}
          table={pendingArrival.table}
          isSeating={isSeating}
          isStale={isStale}
          onConfirm={() => void handleConfirmArrival()}
          onClose={() => setPendingArrival(null)}
        />
      )}
      {selectedTable && (
        <TableActionDrawer
          table={selectedTable}
          sectionName={
            selectedTable.sectionId ? sectionNameById.get(selectedTable.sectionId) : null
          }
          reservation={selectedTableReservation}
          updatingTo={updatingTableStatus}
          error={tableStatusError}
          formatTime={fmt.formatTime}
          onStatusChange={handleTableStatusChange}
          {...(selectedTableReservation && seatableTable
            ? {
                onSeatGuest: () => {
                  handleTableSelect(null);
                  setPendingArrival({
                    reservation: selectedTableReservation,
                    table: seatableTable,
                  });
                },
              }
            : {})}
          onClose={() => handleTableSelect(null)}
        />
      )}
    </>
  );
}

function noop() {}
