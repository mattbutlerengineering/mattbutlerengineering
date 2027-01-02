import type { Opening } from "@mbe/types";
import { GoldenHour } from "../components/golden-hour/golden-hour.js";
import { useDepositByReservation } from "../hooks/useDeposits.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { usePublishChatFocus } from "../hooks/useChatFocus.js";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { z } from "zod";
import { useUrlParams } from "../hooks/use-url-params.js";
import {
  Button,
  Card,
  Drawer,
  EmptyState,
  Heading,
  IconButton,
  Text,
  useToast,
} from "@mattbutlerengineering/rialto";
import type {
  AutopilotMove,
  Reservation,
  TableStatus,
  UpdateReservationRequest,
  WalkInRequest,
} from "@mbe/types";
import {
  ReservationSheet,
  TimelineGrid,
  TimelineMobileView,
  TimelineSkeleton,
} from "../components/timeline";
import { AutopilotPanel } from "../components/timeline/AutopilotPanel.js";
import { TimelineClosureNotice } from "../components/timeline/TimelineClosureNotice.js";
import { TimeUpgradeStatusBar } from "../components/timeline/TimeUpgradeStatusBar.js";
import { CancelReservationDialog } from "../components/timeline/CancelReservationDialog";
import { MarkNoShowDialog } from "../components/timeline/MarkNoShowDialog.js";
import { EditReservationDrawer } from "../components/timeline/EditReservationDrawer";
import { TimelineTonight } from "../components/availability/TimelineTonight";
import { WalkInDialog } from "../components/timeline/WalkInDialog";
import { ReservationDetails } from "../components/timeline/ReservationDetails.js";
import { tableStatusInline } from "../components/timeline/table-status-menu.js";
import { useSeatFlights } from "../components/timeline/seat-guest.js";
import { SHEET_BLOCK_SIZE, reservationSheetSize } from "../components/timeline/sheet-size.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { KpiStat } from "../components/KpiStat.js";
import { LiveStatus } from "../components/LiveStatus.js";
import { OfflineBanner } from "../components/OfflineBanner.js";
import { PageBody } from "../components/PageBody";
import { PageHeader } from "../components/PageHeader";
import { useKeepAwake } from "../hooks/useKeepAwake.js";
import { KeepAwake } from "../components/KeepAwake.js";
import { useVenue } from "../contexts/VenueContext.js";
import { useSSEStatus } from "../hooks/useSSESync.js";
import { useGuest } from "../hooks/useGuests.js";
import { useGuestSignalBadges } from "../hooks/useGuestSignalBadges.js";
import { useTimelineData } from "../hooks/useTimelineData.js";
import { useTableCombinations } from "../hooks/useTableCombinations.js";
import { useApproveAutopilotMove } from "../hooks/useApproveAutopilotMove.js";
import { useStayMinutes } from "../hooks/useStayMinutes.js";
import { useTonightAutopilot } from "../hooks/useTonightAutopilot.js";
import {
  useCancellationQuote,
  unsentRefundQuote,
  keptDepositQuote,
} from "../hooks/useCancellationQuote.js";
import { SETTLE_AFTER_RESTORE, UNLESS_COVERED, useFocusAfter } from "../hooks/useFocusAfter.js";
import { useIsHost } from "../hooks/useIsManager.js";
import { useNow } from "../hooks/useNow.js";
import { useLiveAvailability } from "../hooks/useLiveAvailability.js";
import { useStaffTonight } from "../hooks/useStaffTonight.js";
import { useAvailabilityConfig } from "../hooks/useAvailability.js";
import { useSectionNames } from "../hooks/useSectionNames.js";
import { useStatusMessage } from "../hooks/useStatusMessage.js";
import { useViewport } from "../hooks/useViewport.js";
import { describeApiError, type ApiErrorDescription } from "../lib/describe-api-error.js";
import { formatLongDateWithYear, formatServiceDate } from "../utils/format.js";
import { deviceDate } from "../utils/service-day.js";
import { usePausedTableIds } from "../hooks/usePausedTableIds.js";
import { seatedReservationIds } from "../utils/seated.js";
import {
  REHEARSAL_PARAM,
  parseTimelineIntent,
  stripTimelineIntent,
} from "../utils/timeline-intent.js";
import {
  DETAILS_SIDEBAR_TEST_ID,
  DETAILS_SURFACE_TEST_ID,
  blockTarget,
  captureOpener,
  returnFocusTarget,
  seatedFocusTarget,
  useBlockAfterRestore,
  useCloseHoldingFocus,
  useDetailsSurface,
  useOnChange,
  walkInFocusTarget,
  type SurfaceState,
} from "./timeline-focus.js";
import {
  cancelledSentence,
  loadedSentence,
  noShowSentence,
  notAppliedSentence,
  seatNotFinishedSentence,
  savedSentence,
  seatedSentence,
  walkInSentence,
} from "./timeline-sentences.js";
import { RehearsalTimelinePage } from "./RehearsalTimelinePage.js";
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from "./timeline-icons.js";
import { useTableStatusUndo } from "../hooks/useTableStatusUndo.js";
import styles from "./TimelinePage.module.css";
import { availabilityPath } from "../components/availability/availability-address.js";

/** Longer than the 4 s default: this reports something the Host did not see happen. */
const LATE_FAILURE_TOAST_MS = 8000;

/* ── URL filter schema ──────────────────────── */

const timelineFilterSchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .default(deviceDate(new Date())),
});

const TIMELINE_DEFAULTS = timelineFilterSchema.parse({});

/** A status change the API refused — the banner's Retry re-sends exactly this transition. */
interface TableStatusFailure {
  readonly tableId: string;
  readonly next: TableStatus;
  readonly error: ApiErrorDescription;
}

/* ── Page ───────────────────────────────────── */

/**
 * The Timeline orchestrator (architecture § `pages/TimelinePage.tsx`): selection by id, the URL
 * intent read on render, the load axis and the mutation axis kept apart. Dialogs and the detail
 * surfaces own their own failures (they reject); this page owns outcomes — the selection, the one
 * `role=status` sentence and the focus target that follow a success.
 */
function LiveTimelinePage() {
  const { t } = useTranslation();
  const { selectedVenueId, selectedVenue } = useVenue();
  // Floor plans are managers' pages, so a host is told whom to ask instead.
  const isHost = useIsHost();
  const fmt = useVenueFormat();
  const { isConnected } = useSSEStatus();
  const viewport = useViewport();
  const now = useNow();
  const { status, announce } = useStatusMessage();
  const { focusAfter } = useFocusAfter();
  const { toast } = useToast();
  const closeHoldingFocus = useCloseHoldingFocus();
  const blockAfterRestore = useBlockAfterRestore();

  const { params, setParam } = useUrlParams(timelineFilterSchema, TIMELINE_DEFAULTS);
  // The Walk-in controls elsewhere (⌘K, Dashboard) and the Waitlist hand-off land here as
  // `?walkin=true` / `?selected=<id>`: derived on render, stripped on every close or success.
  const [searchParams, setSearchParams] = useSearchParams();
  const intent = parseTimelineIntent(searchParams);
  // "Today" is the service day, which trails the calendar date after midnight; the device date
  // only stands in until the venue's config has loaded.
  const tonight = useStaffTonight(selectedVenueId);
  useLiveAvailability();
  const todayStr = tonight.serviceDate ?? deviceDate(now);
  const selectedDate = searchParams.has("date") ? params.date : todayStr;
  // For use after an `await` (same pattern as `surfaceRef`, timeline-focus.ts): a walk-in save in
  // flight when browser Back changes the day must judge the day the response lands on, not the
  // day at submit, captured only once in `handleWalkIn`'s closure (#11038).
  const selectedDateRef = useRef(selectedDate);
  useLayoutEffect(() => {
    selectedDateRef.current = selectedDate;
  });

  const [selectedIdState, setSelectedIdState] = useState<string | null>(null);
  // The tablet sheet's More ▾, keyed by reservation so a new selection opens collapsed.
  const [sheetExpandedFor, setSheetExpandedFor] = useState<string | null>(null);
  const selectedId = intent.selectedId ?? selectedIdState;
  // The chat reads the open reservation from here: the URL drops it on purpose (#7933).
  usePublishChatFocus(selectedId ? { kind: "reservation", id: selectedId } : undefined);
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [showNoShowDialog, setShowNoShowDialog] = useState(false);
  const [showEditDrawer, setShowEditDrawer] = useState(false);
  const [showWalkInDialog, setShowWalkInDialog] = useState(false);
  const [pendingTableId, setPendingTableId] = useState<string | null>(null);
  const [tableStatusFailure, setTableStatusFailure] = useState<TableStatusFailure | null>(null);
  const keepAwake = useKeepAwake();
  const walkInButtonRef = useRef<HTMLButtonElement>(null);
  // Captured at event time (architecture § Decisions): the Edit button that opened the drawer.
  const editOpenerRef = useRef<HTMLElement | null>(null);
  // Captured at event time, same pattern: whichever control opened the Walk-in dialog (the
  // header button or the quiet-night CTA — #5272) is where every dismissal path restores focus.
  const walkInOpenerRef = useRef<HTMLElement | null>(null);
  // Set just before any close this page itself drives (`closeWalkInDialog`), so the fallback below
  // knows not to run for those — they already sent their own `focusAfter` (#11038).
  const walkInFocusHandledRef = useRef(false);
  // The details-surface button that opened Cancel / Mark No-Show (#8017), captured at event time.
  const confirmDialogOpenerRef = useRef<HTMLElement | null>(null);
  const walkInCaptionId = useId();

  const {
    reservations,
    tables,
    isLoading,
    fetchError,
    stats,
    isFromCache,
    lastSyncedAt,
    refetch,
    seatGuest,
    cancelReservation,
    updateReservation,
    markNoShow,
    createWalkIn,
    updateTableStatus,
  } = useTimelineData({ venueId: selectedVenueId ?? undefined, date: selectedDate });
  const { data: availabilityConfig } = useAvailabilityConfig({ venueId: selectedVenueId ?? null });
  const { data: combinations } = useTableCombinations({ venueId: selectedVenueId });
  const stayMinutes = useStayMinutes();

  // Derived from the id so the panel is never stale after a refetch.
  const selectedReservation = useMemo(
    () => (selectedId ? (reservations.find((r) => r.id === selectedId) ?? null) : null),
    [reservations, selectedId]
  );
  // The sheet's height depends on the guest's notes, and the grid keeps clear of the sheet.
  const { data: selectedGuest } = useGuest(selectedReservation?.guestId);
  const openPartyId = selectedReservation?.id ?? null;
  const seatFlights = useSeatFlights(openPartyId);
  // A dialog belongs to the party it was opened for: when that party stops being the one on the
  // surface (Seat now, a venue switch, gone from the list), so does the dialog (#8031).
  const [dialogEpoch, setDialogEpoch] = useState(0);
  useOnChange(openPartyId, () => {
    setDialogEpoch((epoch) => epoch + 1);
    setShowCancelDialog(false);
    setShowNoShowDialog(false);
    setShowEditDrawer(false);
  });
  const nothingLoaded = fetchError !== null && tables.length === 0;
  // Without tables the dialog would say nothing is free (#14687); it opens once Retry loads them.
  const walkInDialogOpen =
    (intent.walkIn || showWalkInDialog) && !isLoading && !nothingLoaded && !!selectedVenueId;
  // A loading refetch or a venue switch can flip `walkInDialogOpen` false without either of the
  // dialog's own close paths running — neither `onClose` nor Seat now's `onConfirm`. Its own
  // `returnFocus={false}` means nothing restores focus then, so this falls back to the Walk-in
  // button once such an unmount goes unhandled (#11038).
  useEffect(() => {
    if (!walkInDialogOpen) return;
    walkInFocusHandledRef.current = false;
    // Captured now, not read from the ref inside the cleanup: the header button stays mounted
    // for the page's whole lifetime, so this is the same element either way.
    const button = walkInButtonRef.current;
    return () => {
      if (walkInFocusHandledRef.current) return;
      if (button) focusAfter({ kind: "element", element: button }, UNLESS_COVERED);
    };
  }, [walkInDialogOpen, focusAfter]);
  const editDrawerOpen = (intent.edit || showEditDrawer) && selectedReservation !== null;
  const { surfaceViewport, sheetReservation, surfaceRef } = useDetailsSurface({
    dialogEpoch,
    viewport,
    selectedId,
    selectedReservation,
    dialogOpen:
      walkInDialogOpen ||
      (selectedReservation !== null && (showCancelDialog || showNoShowDialog || editDrawerOpen)),
  });
  const sheetExpanded = selectedReservation !== null && sheetExpandedFor === selectedReservation.id;
  const toggleSheetExpanded = () =>
    setSheetExpandedFor(sheetExpanded ? null : (selectedReservation?.id ?? null));
  const seatedIds = useMemo(
    () => seatedReservationIds(reservations, tables, now),
    [reservations, tables, now]
  );

  const guestSignalBadges = useGuestSignalBadges(reservations, seatedIds, now);

  // Derive the cancellation quote (fee + label) from the venue policy and the
  // selected reservation's time — one source for both the dialog display and
  // the executed cancel mutation.
  // An event's deposit covers all its tables, so the venue policy says nothing about one of them.
  const isEventTable = selectedReservation?.source === "event_proposal";
  const {
    data: heldDeposit,
    isLoading: depositLoading,
    error: depositError,
  } = useDepositByReservation(selectedReservation?.id);
  const alreadyRefundedCents = heldDeposit?.postCaptureRefundCents ?? 0;
  const heldDepositCents =
    heldDeposit &&
    (heldDeposit.status === "held" || heldDeposit.status === "applied") &&
    alreadyRefundedCents < heldDeposit.amountCents
      ? heldDeposit.amountCents
      : null;
  const {
    quote: policyQuote,
    isLoading: policyLoading,
    isUnknown: policyUnknown,
  } = useCancellationQuote({
    slug: selectedVenue?.slug,
    reservationTime: selectedReservation ? new Date(selectedReservation.startTime) : undefined,
    partySize: selectedReservation?.partySize,
    currency: selectedVenue?.currencyCode?.toLowerCase(),
    guestEmail: selectedReservation?.guestEmail,
    depositAmountCents: heldDepositCents ?? undefined,
    alreadyRefundedCents,
  });
  // The refund is of the deposit this booking holds: no deposit, no money wording (#15003).
  const hasFee = !isEventTable && !depositLoading && heldDepositCents !== null;
  // A late fee already decided is sent whatever the policy says, so it replaces the policy quote.
  const retriedQuote = isEventTable
    ? null
    : unsentRefundQuote(heldDeposit, selectedVenue?.currencyCode?.toLowerCase());
  const keptQuote = isEventTable
    ? null
    : keptDepositQuote(heldDeposit, selectedVenue?.currencyCode?.toLowerCase());
  const cancellationQuote = retriedQuote ?? keptQuote ?? (hasFee ? policyQuote : null);
  const eventDepositLabel =
    isEventTable && heldDepositCents !== null ? fmt.formatMoney(heldDepositCents) : null;

  const tableName = (tableId: string): string | undefined =>
    tables.find((table) => table.id === tableId)?.name;

  /* ── URL intent ── */

  const stripIntent = useCallback(() => {
    setSearchParams((prev) => stripTimelineIntent(prev), { replace: true });
  }, [setSearchParams]);

  const selectReservation = useCallback(
    (reservation: Reservation) => {
      setSelectedIdState(reservation.id);
      if (intent.selectedId) stripIntent();
    },
    [intent.selectedId, stripIntent]
  );

  // Only when the URL carries `selected`. A late response calls this from the render that sent it,
  // whose `setSearchParams` would write back that render's URL, dropping a walk-in opened since.
  const clearSelection = () => {
    setSelectedIdState(null);
    setSheetExpandedFor(null);
    if (intent.selectedId) stripIntent();
  };

  // Closing the surface itself (Escape, backdrop, Close). The Drawer restores focus to what held it
  // when it opened, but one opened by Seat now or `?selected=` captured nothing live, and the
  // sidebar's Close button unmounts: focus would fall to <body>. Asking for the block covers those;
  // a live opener's restore frame runs after this and still wins. This party's seat in flight holds
  // the surface open, because the surface is where its failure shows.
  const closeDetails = () => {
    if (openPartyId && seatFlights.seating(openPartyId)) return;
    clearSelection();
    if (selectedReservation) {
      focusAfter(blockTarget(selectedReservation.id));
      // The Drawer's own restore frame, after Seat now, goes to the previous party's block (#8046).
      blockAfterRestore(selectedReservation.id);
    }
  };

  const openConfirmDialog = (open: (shown: boolean) => void, clicked?: HTMLElement) => {
    confirmDialogOpenerRef.current = captureOpener(clicked);
    open(true);
  };

  // Keep and Escape leave the details surface open, so focus returns to the button that opened the
  // dialog. Only when that button is gone does focus fall back (the block, on desktop).
  const dismissConfirmDialog = (close: (shown: boolean) => void, reservation: Reservation) => {
    close(false);
    const target = returnFocusTarget(
      surfaceRef.current,
      confirmDialogOpenerRef.current,
      blockTarget(reservation.id)
    );
    if (target) focusAfter(target);
  };

  const closeWalkInDialog = () => {
    walkInFocusHandledRef.current = true;
    setShowWalkInDialog(false);
    stripIntent();
  };

  const openWalkInDialog = (clicked?: HTMLElement) => {
    walkInOpenerRef.current = captureOpener(clicked);
    setShowWalkInDialog(true);
  };

  // A URL-opened dialog has no opener to restore; land focus where a click-open would have — the
  // Walk-in button (ux.md Decision (d)). A click-opened dialog restores its own captured opener —
  // the header button or the quiet-night CTA (#5272). Under an open modal surface the toolbar is
  // out of reach, so focus stays inside the surface instead (#8021).
  const walkInReturnTarget = (surface: SurfaceState) => {
    const button = walkInButtonRef.current;
    return returnFocusTarget(
      surface,
      intent.walkIn ? null : walkInOpenerRef.current,
      button ? { kind: "element", element: button } : null
    );
  };

  // Escape, Cancel and overlay-click all route through this one `onClose`.
  const handleWalkInClose = () => {
    closeWalkInDialog();
    const target = walkInReturnTarget(surfaceRef.current);
    if (target) focusAfter(target);
  };

  /* ── Day navigation ── */

  const shiftDay = (days: number) => {
    const shifted = new Date(`${selectedDate}T00:00:00`);
    shifted.setDate(shifted.getDate() + days);
    setParam("date", deviceDate(shifted));
  };

  const handlePreviousDay = () => shiftDay(-1);
  const handleNextDay = () => shiftDay(1);
  const handleToday = () => setParam("date", todayStr);
  const handleRehearse = () =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set(REHEARSAL_PARAM, "true");
      return next;
    });

  /* ── Load axis ── */

  const handleRetry = async () => {
    try {
      await refetch();
    } catch {
      // `fetchError` re-renders the banner or empty state; focus stays on Retry (ux.md Flow 2).
      return;
    }
    announce(loadedSentence(selectedDate, todayStr, fmt.locale, t));
    focusAfter({ kind: "pageHeading" });
  };

  /* ── Mutation axis: the dialogs reject on failure, so only success reaches here ── */

  const reportLateFailure = (title: string) =>
    toast({ title, variant: "error", duration: LATE_FAILURE_TOAST_MS });

  // A dialog shows its own failure, while it is still there. Once its party has left the surface it
  // is gone, even if that party is back, so this page says which party the failure was for.
  const sendFromDialog = async <T,>(
    reservation: Reservation,
    send: () => Promise<T>
  ): Promise<T> => {
    const { dialogEpoch: sentAt } = surfaceRef.current;
    try {
      return await send();
    } catch (err) {
      if (surfaceRef.current.dialogEpoch !== sentAt) {
        reportLateFailure(notAppliedSentence(reservation, t));
      }
      throw err;
    }
  };

  const handleSeat = async (reservation: Reservation) => {
    try {
      await seatGuest(reservation);
    } catch (err) {
      // The surface shows a seat's failure, whenever this party is on it.
      if (surfaceRef.current.openId !== reservation.id) {
        reportLateFailure(seatNotFinishedSentence(reservation, t));
      }
      throw err;
    }
    announce(seatedSentence(reservation, tableName(reservation.tableId), t));
    const target = seatedFocusTarget(surfaceRef.current, reservation.id);
    if (target) focusAfter(target, UNLESS_COVERED);
  };

  // A terminal outcome closes the surface it was for. By now the surface may be another party's,
  // and that one is not this response's to close.
  const closeAfterOutcome = (close: (shown: boolean) => void, reservationId: string) => {
    if (surfaceRef.current.openId !== reservationId) return;
    closeHoldingFocus(() => {
      close(false);
      clearSelection();
    });
    focusAfter(blockTarget(reservationId), UNLESS_COVERED);
    // Not covered: the Drawer's own restore frame, after Seat now, goes to the previous party's
    // block, and a focus inside a dialog opened since is not a block, so it stays (#8098).
    blockAfterRestore(reservationId);
  };

  const handleCancel = async (reason: string, note: string) => {
    if (!selectedReservation) return;
    const { id } = selectedReservation;
    await sendFromDialog(selectedReservation, () =>
      cancelReservation(id, { reason, note, quote: cancellationQuote })
    );
    announce(cancelledSentence(selectedReservation, t));
    closeAfterOutcome(setShowCancelDialog, selectedReservation.id);
  };

  // The backend's NO_SHOW transition (recordNoShow, services/reservations) captures any held
  // deposit as a no-show fee via the same Stripe capture plumbing deposits already use, and may
  // return a `warning` when something non-fatal needs staff attention (e.g. the deposit was still
  // pending, or was written off as uncollectable — #5719 M2). Rejects on failure; MarkNoShowDialog
  // owns showing it.
  const handleMarkNoShow = async (despiteSeating: boolean) => {
    if (!selectedReservation) return;
    const { id } = selectedReservation;
    const { warning } = await sendFromDialog(selectedReservation, () =>
      markNoShow(id, despiteSeating)
    );
    const sentence = noShowSentence(selectedReservation, t);
    announce(warning ? t("timeline.announce.withWarning", { sentence, warning }) : sentence);
    closeAfterOutcome(setShowNoShowDialog, selectedReservation.id);
  };

  const openEditDrawer = (clicked: HTMLElement) => {
    // The Edit Drawer restores focus to `activeElement` a frame after it closes, so that has to be
    // the button even when the click did not focus it, or the restore lands behind the surface.
    clicked.focus();
    editOpenerRef.current = clicked;
    setShowEditDrawer(true);
  };

  const handleEdit = async (id: string, data: UpdateReservationRequest) => {
    if (!selectedReservation) return;
    const sentAt = surfaceRef.current.dialogEpoch;
    const { reservation: updated, warningCode } = await sendFromDialog(selectedReservation, () =>
      updateReservation(id, data)
    );
    announce(savedSentence(updated, t));
    if (warningCode === "DEPOSIT_WOULD_EXPIRE") {
      toast({
        title: t(
          updated.guestName
            ? "timeline.depositWouldExpire.titleNamed"
            : "timeline.depositWouldExpire.title",
          {
            name: updated.guestName,
            date: fmt.formatInstant(updated.startTime, { day: "numeric", month: "long" }),
          }
        ),
        description: t("timeline.depositWouldExpire.description"),
        // Stays until dismissed: nothing else on the page says it.
        duration: 0,
      });
    }
    if (surfaceRef.current.dialogEpoch !== sentAt) return;
    closeHoldingFocus(() => {
      setShowEditDrawer(false);
      if (intent.edit) {
        setSelectedIdState(id);
        stripIntent();
      }
    });
    const target = returnFocusTarget(surfaceRef.current, editOpenerRef.current, blockTarget(id));
    if (target) focusAfter(target, UNLESS_COVERED);
  };

  const handleWalkIn = async (data: WalkInRequest) => {
    const created = await createWalkIn(data);
    setSelectedIdState(created.id);
    closeWalkInDialog();
    const join = combinations?.find(({ id }) => id === data.combinationId);
    const seatedAt = join?.name ?? tableName(created.tableId) ?? created.table?.name;
    announce(walkInSentence(created, seatedAt, t));
    // A walk-in is dated today: on another day neither its block nor its surface ever renders.
    // Selecting it closes any open surface — and a phone/tablet surface is a Drawer, whose own
    // close schedules its own restore frame to whatever opened it, racing this one (#11038, same
    // as the same-day branch below). `selectedDateRef`, not `selectedDate`: browser Back mid-save
    // can change the viewed day before this response lands, and it's that day this judges (#11038).
    if (created.date !== selectedDateRef.current) {
      const back = walkInReturnTarget({ ...surfaceRef.current, modal: false, changingForm: false });
      if (back) focusAfter(back, { ...UNLESS_COVERED, ...SETTLE_AFTER_RESTORE });
      return;
    }
    // The new reservation opens in the details surface on phone and tablet; the block is behind it.
    focusAfter(walkInFocusTarget(viewport, created.id), {
      ...UNLESS_COVERED,
      ...SETTLE_AFTER_RESTORE,
    });
  };

  const offerStatusUndo = useTableStatusUndo();
  const handleTableStatusChange = async (tableId: string, next: TableStatus) => {
    setTableStatusFailure(null);
    setPendingTableId(tableId);
    try {
      const change = await updateTableStatus(tableId, next);
      const name = tableName(tableId) ?? t("timeline.announce.aTable");
      const message = t("timeline.announce.tableNow", {
        table: name,
        status: tableStatusInline(next, t, fmt.locale),
      });
      offerStatusUndo({ id: tableId, name }, message, change);
      announce(message);
    } catch (err) {
      setTableStatusFailure({ tableId, next, error: describeApiError(err) });
    } finally {
      // The trigger is disabled while pending; focus lands in the commit that re-enables it.
      setPendingTableId(null);
      focusAfter({ kind: "testId", testId: `table-status-${tableId}` }, UNLESS_COVERED);
    }
  };

  /* ── Render facts ── */

  const formattedDate = formatLongDateWithYear(selectedDate, fmt.locale);
  const isToday = selectedDate === todayStr;
  const autopilot = useTonightAutopilot(selectedVenueId, selectedDate, isToday);
  const {
    approve: approveAutopilotMove,
    pendingMoveId: approvingMoveId,
    failure: approveFailure,
  } = useApproveAutopilotMove(selectedVenueId, selectedDate, autopilot.holdWaitlistEntry);
  // The panel unmounts when dismissed for the night, so focus moves to the grid it sat above.
  function handleDismissAutopilotMove(moveId: string) {
    autopilot.dismissMove(moveId);
    // The last suggestion takes the panel with it; otherwise the panel keeps focus itself.
    if (autopilot.moves.length === 1) focusAfter({ kind: "testId", testId: "timeline-grid" });
  }
  async function handleApproveAutopilotMove(move: AutopilotMove) {
    const wasLast = autopilot.moves.length === 1;
    const outcome = await approveAutopilotMove(move);
    // As with dismiss: the last move takes the panel with it, so focus goes to the grid.
    if (outcome !== "failed" && wasLast) focusAfter({ kind: "testId", testId: "timeline-grid" });
    return outcome;
  }
  function handleDismissAutopilotNight() {
    autopilot.dismissNight();
    focusAfter({ kind: "testId", testId: "timeline-grid" });
  }

  const loadFailure = fetchError ? describeApiError(fetchError) : null;
  const pausedTableIds = usePausedTableIds(tonight, tables, now);

  const showLoadBanner = loadFailure !== null && !nothingLoaded;
  // "—" until the numbers are real (ux.md Screen 2): never 0 before data, never 0 after a failure.
  const statsReady = !isLoading && fetchError === null;
  const kpi = (value: number): number | null => (statsReady ? value : null);
  const walkInDisabled = nothingLoaded;
  // An empty book is only a quiet night when the fetch succeeded (ux.md Screen 7).
  const quietNight = reservations.length === 0 && fetchError === null;

  const sectionNames = useSectionNames(selectedVenueId ?? null);

  const detailSurface = selectedReservation && (
    <ReservationDetails
      reservation={selectedReservation}
      tables={tables}
      sectionNames={sectionNames}
      seated={seatedIds.has(selectedReservation.id)}
      now={now}
      onEdit={openEditDrawer}
      onSeat={() => handleSeat(selectedReservation)}
      seatFlights={seatFlights}
      onCancel={(opener) => openConfirmDialog(setShowCancelDialog, opener)}
      onMarkNoShow={(opener) => openConfirmDialog(setShowNoShowDialog, opener)}
    />
  );

  function renderGridArea(openings?: Opening[]) {
    if (isLoading) return <TimelineSkeleton />;
    if (nothingLoaded && loadFailure) {
      return (
        <EmptyState
          illustration="error"
          kind="error"
          variant="flat"
          heading={t("timeline.page.loadFailedHeading")}
          description={loadFailure.detail}
          action={
            <Button variant="secondary" size="md" onClick={handleRetry}>
              {t("timeline.page.retry")}
            </Button>
          }
        />
      );
    }
    if (tables.length === 0) {
      return (
        <EmptyState
          illustration={isHost ? "permission" : "timeline"}
          kind={isHost ? "no-permission" : "first-use"}
          variant="flat"
          heading={t("timeline.page.noTablesHeading")}
          description={isHost ? t("floorPlan.askManager") : t("timeline.page.noTablesDescription")}
          action={
            isHost ? undefined : (
              <Link to={availabilityPath({ view: "floorPlans" })} className={styles.emptyStateLink}>
                {t("timeline.page.floorPlans")}
              </Link>
            )
          }
        />
      );
    }
    if (viewport === "phone") {
      return (
        <TimelineMobileView
          reservations={reservations}
          tables={tables}
          onReservationClick={selectReservation}
          selectedReservationId={selectedId}
          seatedIds={seatedIds}
        />
      );
    }
    return (
      <TimelineGrid
        tables={tables}
        reservations={reservations}
        date={selectedDate}
        onReservationClick={selectReservation}
        selectedReservationId={selectedId ?? undefined}
        onTableStatusChange={handleTableStatusChange}
        seatedIds={seatedIds}
        guestSignalBadges={guestSignalBadges}
        pendingTableId={pendingTableId}
        openings={openings}
        ghosts={autopilot.moves}
        bottomInset={
          viewport === "tablet" && selectedReservation
            ? SHEET_BLOCK_SIZE[
                reservationSheetSize(selectedReservation, sheetExpanded, selectedGuest)
              ]
            : undefined
        }
        emptyNight={
          quietNight
            ? {
                variant: isToday ? "today" : "otherDate",
                dateLabel: formatServiceDate(selectedDate, fmt.locale),
                onWalkIn: () => openWalkInDialog(),
                onToday: handleToday,
                onRehearse: handleRehearse,
              }
            : null
        }
      />
    );
  }

  const totals = [
    [t("timeline.page.kpiReservations"), kpi(stats.total)],
    [t("timeline.page.kpiCovers"), kpi(stats.totalCovers)],
    [t("timeline.status.confirmed"), kpi(stats.confirmed)],
    [t("timeline.status.pending"), kpi(stats.pending)],
  ] as const;

  return (
    <div className={styles.root}>
      <PageHeader
        title={t("timeline.page.title")}
        description={t("timeline.page.description")}
        aside={
          <>
            <TimelineTonight selectedDate={selectedDate} />
            {walkInDisabled && (
              <Text as="span" id={walkInCaptionId} variant="caption" color="secondary">
                {t("timeline.page.walkInDisabled")}
              </Text>
            )}
            <Button
              ref={walkInButtonRef}
              variant="primary"
              size="md"
              onClick={(event) => openWalkInDialog(event.currentTarget)}
              className={styles.walkInButton}
              disabled={walkInDisabled}
              aria-describedby={walkInDisabled ? walkInCaptionId : undefined}
            >
              {t("timeline.page.walkIn")}
            </Button>
            <KeepAwake {...keepAwake} />
          </>
        }
      />

      <LiveStatus status={status} />

      <PageBody layout="fill">
        {/* Date navigation */}
        <div className={styles.dateNav} data-testid="date-navigation">
          <div className={styles.dateNavLeft}>
            <IconButton
              icon={<ChevronLeftIcon />}
              aria-label={t("timeline.page.previousDay")}
              variant="ghost"
              size="md"
              onClick={handlePreviousDay}
              className={styles.navButton}
            />
            <div className={styles.dateLabel}>{formattedDate}</div>
            <IconButton
              icon={<ChevronRightIcon />}
              aria-label={t("timeline.page.nextDay")}
              variant="ghost"
              size="md"
              onClick={handleNextDay}
              className={styles.navButton}
            />
            {!isToday && (
              <Button
                variant="secondary"
                size="md"
                onClick={handleToday}
                className={styles.todayButton}
              >
                {t("timeline.page.today")}
              </Button>
            )}
          </div>

          {/* Stats */}
          <div className={styles.statsRow} data-testid="timeline-stats">
            {/* Live indicator */}
            <div className={styles.liveIndicator}>
              <Text
                className={`${styles.liveDot} ${isConnected ? styles.liveDotConnected : styles.liveDotOffline}`}
              />
              <Text className={isConnected ? styles.liveTextConnected : styles.liveTextOffline}>
                {isConnected ? t("timeline.page.live") : t("timeline.page.offline")}
              </Text>
            </div>
            {viewport === "phone" ? (
              <>
                <div aria-hidden={statsReady ? undefined : true}>
                  <Text variant="caption" color="secondary">
                    {totals.map(([label, value]) => `${label} ${value ?? "—"}`).join(" · ")}
                  </Text>
                </div>
                {!statsReady && (
                  <Text variant="caption" className={styles.srOnly}>
                    {totals.map(([label]) => t("kpi.unavailable", { label })).join(" · ")}
                  </Text>
                )}
              </>
            ) : (
              totals.map(([label, value]) => <KpiStat key={label} label={label} value={value} />)
            )}
          </div>
        </div>

        {(isFromCache || !isConnected) && <OfflineBanner lastSyncedAt={lastSyncedAt} />}

        {/* Main content */}
        <div className={styles.content} data-testid="primary-content">
          {/* Timeline */}
          <div className={styles.timelineArea}>
            {showLoadBanner && loadFailure && (
              <ErrorRetryBanner
                title={t("timeline.page.loadBanner")}
                error={loadFailure.detail}
                details={loadFailure.raw}
                onRetry={handleRetry}
              />
            )}
            {tableStatusFailure && (
              <ErrorRetryBanner
                title={t("timeline.page.tableStatusBanner")}
                error={tableStatusFailure.error.detail}
                details={tableStatusFailure.error.raw}
                onRetry={() =>
                  void handleTableStatusChange(tableStatusFailure.tableId, tableStatusFailure.next)
                }
              />
            )}
            {approveFailure && (
              <ErrorRetryBanner title={approveFailure.title} error={approveFailure.detail} />
            )}
            <AutopilotPanel
              moves={autopilot.moves}
              approvingMoveId={approvingMoveId}
              onApproveMove={handleApproveAutopilotMove}
              onDismissMove={handleDismissAutopilotMove}
              onDismissNight={handleDismissAutopilotNight}
            />
            <TimelineClosureNotice venueId={selectedVenueId ?? null} date={selectedDate} />
            <TimeUpgradeStatusBar
              venueId={selectedVenueId ?? null}
              date={selectedDate}
              tables={tables}
              reservations={reservations}
              onSelectReservation={(reservationId) => {
                const target = reservations.find((r) => r.id === reservationId);
                if (target) selectReservation(target);
              }}
            />
            {selectedVenue?.settings?.goldenHourExperiences?.length ? (
              <GoldenHour
                key={selectedVenue.id}
                venue={selectedVenue}
                date={selectedDate}
                renderGrid={renderGridArea}
              />
            ) : (
              renderGridArea()
            )}
          </div>

          {/* Desktop (≥ 1025 px): the detail sidebar */}
          {surfaceViewport === "desktop" && selectedReservation && (
            <Card
              className={styles.sidebar}
              variant="elevated"
              data-testid={DETAILS_SIDEBAR_TEST_ID}
            >
              <div className={styles.sidebarHeader}>
                <Heading level={2} size={6}>
                  {t("timeline.page.detailsTitle")}
                </Heading>
                <IconButton
                  icon={<CloseIcon />}
                  aria-label={t("timeline.page.closeDetails")}
                  variant="ghost"
                  size="md"
                  onClick={closeDetails}
                  className={styles.closeButton}
                />
              </div>
              {detailSurface}
            </Card>
          )}
        </div>
      </PageBody>

      {/* Inert with nothing selected: a Drawer on its way out holds no focus and takes no keys. */}
      <div
        data-testid={DETAILS_SURFACE_TEST_ID}
        className={styles.detailsSurface}
        inert={selectedReservation === null}
      >
        {/* Tablet (768–1024 px): the bottom sheet */}
        {surfaceViewport === "tablet" && sheetReservation && (
          <ReservationSheet
            reservation={sheetReservation}
            tables={tables}
            sectionNames={sectionNames}
            seated={seatedIds.has(sheetReservation.id)}
            now={now}
            open={selectedReservation !== null}
            onClose={closeDetails}
            onSeat={() => handleSeat(sheetReservation)}
            seatFlights={seatFlights}
            onEdit={openEditDrawer}
            onCancel={(opener) => openConfirmDialog(setShowCancelDialog, opener)}
            onMarkNoShow={(opener) => openConfirmDialog(setShowNoShowDialog, opener)}
            expanded={sheetExpanded}
            onToggleExpanded={toggleSheetExpanded}
          />
        )}

        {/* Phone (< 768 px): the right drawer */}
        {surfaceViewport === "phone" && (
          <Drawer
            side="right"
            size="default"
            open={selectedReservation !== null}
            onClose={closeDetails}
            title={t("timeline.page.detailsTitle")}
          >
            {detailSurface}
          </Drawer>
        )}
      </div>

      {/* Dialogs — each rejects on failure and owns its own banner */}
      {showCancelDialog && selectedReservation && (
        <CancelReservationDialog
          reservationId={selectedReservation.id}
          guestName={selectedReservation.guestName}
          onConfirm={handleCancel}
          onClose={() => dismissConfirmDialog(setShowCancelDialog, selectedReservation)}
          quote={cancellationQuote}
          isFeeUnknown={hasFee ? policyUnknown && !policyLoading : !heldDeposit && !!depositError}
          isFeeLoading={depositLoading || (hasFee && policyLoading)}
          isEventTable={isEventTable}
          eventDepositLabel={eventDepositLabel}
        />
      )}
      {showNoShowDialog && selectedReservation && (
        <MarkNoShowDialog
          guestName={selectedReservation.guestName}
          onConfirm={handleMarkNoShow}
          onClose={() => dismissConfirmDialog(setShowNoShowDialog, selectedReservation)}
        />
      )}
      {editDrawerOpen && selectedReservation && (
        <EditReservationDrawer
          reservation={selectedReservation}
          tables={tables}
          config={availabilityConfig?.config ?? null}
          onSave={handleEdit}
          onClose={() => {
            setShowEditDrawer(false);
            if (intent.edit) stripIntent();
          }}
        />
      )}
      {walkInDialogOpen && selectedVenueId && (
        <WalkInDialog
          combinations={combinations}
          tables={tables}
          venueId={selectedVenueId}
          reservations={reservations}
          pausedTableIds={pausedTableIds}
          stayMinutes={stayMinutes}
          onConfirm={handleWalkIn}
          onClose={handleWalkInClose}
        />
      )}
    </div>
  );
}

export function TimelinePage() {
  const [searchParams] = useSearchParams();
  return searchParams.get(REHEARSAL_PARAM) === "true" ? (
    <RehearsalTimelinePage />
  ) : (
    <LiveTimelinePage />
  );
}
