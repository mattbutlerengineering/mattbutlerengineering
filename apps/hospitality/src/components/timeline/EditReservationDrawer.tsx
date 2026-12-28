import { useState, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useForm } from "react-hook-form";
import {
  Drawer,
  Button,
  Input,
  Select,
  TextArea,
  Stack,
  Divider,
  Text,
} from "@mattbutlerengineering/rialto";
import type {
  AvailabilityConfig,
  Occasion,
  Reservation,
  SeatingPreference,
  Table,
  UpdateReservationRequest,
} from "@mbe/types";
import { partyFitsTable } from "@mbe/types";
import { eventEndMinute } from "@mbe/types/schemas";
import { OccasionSeatingFields } from "../reservations/OccasionSeatingFields.js";
import { GuestCard } from "../crm/GuestCard.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { UNLESS_COVERED, useFocusAfter } from "../../hooks/useFocusAfter.js";
import { describeApiError, type ApiErrorDescription } from "../../lib/describe-api-error.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { venueWallTimeToInstant, wallTimeInputValue } from "../../utils/venue-wall-time.js";
import { serviceDayCalendarDate } from "../../utils/service-day-start.js";
import { addDays, venueDate } from "../../utils/service-day.js";
import { FilledField } from "../form-chat/FilledField.js";
import drawerLayout from "../form-chat/FormChatDrawerLayout.module.css";
import { FormChatPanel } from "../form-chat/FormChatPanel.js";
import { FormChatToggle } from "../form-chat/FormChatToggle.js";
import { useFormChat } from "../form-chat/useFormChat.js";
import { useFormOffer } from "../form-chat/useFormOffer.js";
import { createEditReservationChatAdapter } from "./edit-reservation-chat-adapter.js";
import { endForStart, endTimeError, partySizeError } from "./edit-reservation-rules.js";
import {
  dateOptions,
  offeredTableIds,
  partySizeFlags,
  slotPartySizes,
  startTimeOptions,
} from "./edit-slot-options.js";
import { useEditDates } from "./useEditDates.js";
import { useEditSlots } from "./useEditSlots.js";
import styles from "./EditReservationDrawer.module.css";

interface EditReservationDrawerProps {
  reservation: Reservation;
  tables: Table[];
  /** The venue config, to place an after-midnight time on its next calendar date; optional. */
  config?: AvailabilityConfig | null;
  /** Rejects on failure — the drawer owns showing it (architecture § Dialog contracts). */
  onSave: (id: string, data: UpdateReservationRequest) => Promise<void>;
  onClose: () => void;
}

interface EditReservationFormData {
  date: string;
  startTime: string;
  endTime: string;
  partySize: string;
  notes: string;
}

/**
 * The drawer owns its failure and nothing else: a rejected `onSave` becomes an `ErrorRetryBanner`
 * above the actions, Save Changes returns to rest, the edited values stay, and focus lands back on
 * Save Changes — pressing again is the retry. Form validation keeps its own line.
 */
export function EditReservationDrawer({
  reservation: latestReservation,
  tables,
  config,
  onSave,
  onClose,
}: EditReservationDrawerProps) {
  const { timeZone, formatLocalTime, formatLongDate } = useVenueFormat();
  const { t } = useTranslation();
  // The booking as it was when the drawer opened. A refresh meanwhile must not make a field nobody
  // touched here look edited, and send the old value back.
  const [reservation] = useState(latestReservation);
  const originalDate = reservation.date.split("T")[0]!;
  const originalStart = wallTimeInputValue(reservation.startTime, timeZone);
  const originalEnd = wallTimeInputValue(reservation.endTime, timeZone);
  const [tableId, setTableId] = useState(reservation.tableId);
  const [occasion, setOccasion] = useState<Occasion>(reservation.occasion ?? "none");
  const [seatingPreference, setSeatingPreference] = useState<SeatingPreference>(
    reservation.seatingPreference ?? "no_preference"
  );
  const [isLoading, setIsLoading] = useState(false);
  const [failure, setFailure] = useState<ApiErrorDescription | null>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const submittingRef = useRef(false);
  const tableFieldRef = useRef<HTMLDivElement>(null);
  const startFieldRef = useRef<HTMLDivElement>(null);
  const { focusAfter } = useFocusAfter();

  const {
    register,
    handleSubmit,
    formState: { errors },
    watch,
    setValue,
  } = useForm<EditReservationFormData>({
    defaultValues: {
      date: originalDate,
      startTime: originalStart,
      endTime: originalEnd,
      partySize: String(reservation.partySize),
      notes: reservation.notes ?? "",
    },
  });

  // Moving the start moves the end with it, until someone sets the end themselves (#14344).
  const endChosen = useRef(false);
  const endFor = (start: string): string | undefined =>
    !start || endChosen.current
      ? undefined
      : endForStart(start, { start: originalStart, end: originalEnd });
  const moveEndWith = (start: string) => {
    const end = endFor(start);
    if (end) setValue("endTime", end, { shouldDirty: true });
  };

  const activeTables = tables.filter((table) => table.isActive);

  // Watched together so the chat's draft (and its marks) follow a hand edit to any of them.
  const [watchedDate, watchedStartTime, watchedEndTime, watchedPartySize, watchedNotes] = watch([
    "date",
    "startTime",
    "endTime",
    "partySize",
    "notes",
  ]);

  // The reservation can carry no venue (older rows); its tables always do.
  const venueId = reservation.venueId ?? tables[0]?.venueId;
  // Dates the engine would accept (open, in the booking window); the reservation's own date stays
  // selectable. Until it answers, or if it fails, a plain date input stands in.
  const dates = useEditDates(
    venueId,
    venueDate(new Date(), timeZone),
    watchedPartySize,
    reservation.id
  );
  const serviceDate = watchedDate || originalDate;
  // The selected date stays listed even if a party-size change took its availability away.
  const dateChoices = dates ? dateOptions(dates, originalDate, serviceDate) : null;
  const keepsOwnBooking = serviceDate === originalDate;
  const startDateOf = (start: string): string =>
    serviceDayCalendarDate(config, timeZone, serviceDate, start);
  const ranOvernight =
    venueDate(new Date(reservation.endTime), timeZone) >
    venueDate(new Date(reservation.startTime), timeZone);
  // The calendar date `end` falls on. The lookup is inclusive of the closing minute: a reservation
  // may legitimately end exactly when the venue closes, unlike a new seating, which can't start
  // exactly then. It knows only the venue's hours, and a private event can run past them, so one
  // that already ended the next morning goes on doing so (#14423).
  const endDateOf = (start: string, end: string): string => {
    const startDate = startDateOf(start);
    const placed = serviceDayCalendarDate(config, timeZone, serviceDate, end, {
      inclusiveClose: true,
    });
    return placed === startDate && ranOvernight && end < start && eventEndMinute(start, end)
      ? addDays(startDate, 1)
      : placed;
  };
  // True when `end` only falls on the service's next calendar day (a past-midnight seating,
  // ADR-029), so an end that reads earlier than the start on the clock is still after it.
  const isEndNextDay = (start: string, end: string): boolean =>
    endDateOf(start, end) !== startDateOf(start);
  // Start times and tables the availability engine would accept now; the reservation's own start
  // and, while the start is unchanged, its own table stay selectable, but only on its own date.
  // The server still decides.
  const slots = useEditSlots(venueId, serviceDate, watchedPartySize, reservation.id);
  const startOptions = slots
    ? startTimeOptions(slots, timeZone, keepsOwnBooking ? reservation.startTime : null)
    : null;
  // A start the engine no longer lists (a new date) is cleared with a note, never kept silently.
  const startCleared = !!startOptions && !startOptions.includes(watchedStartTime);
  const selectedStartTime = startCleared ? "" : watchedStartTime;
  // The engine lists only tables that take the party, so it cannot say whether the booking's own
  // table is free when it is too small for it; the server does on save (#14523).
  const ownTable = activeTables.find((table) => table.id === reservation.tableId);
  const ownTableUnlisted =
    !!ownTable &&
    watchedPartySize === String(reservation.partySize) &&
    !partyFitsTable(ownTable, reservation.partySize);
  const offeredTables = slots
    ? offeredTableIds(
        slots,
        timeZone,
        selectedStartTime,
        ownTableUnlisted || (keepsOwnBooking && selectedStartTime === originalStart)
          ? reservation.tableId
          : null
      )
    : null;
  const tableOptions = activeTables
    .filter((table) => !offeredTables || offeredTables.has(table.id))
    .map((table) => ({
      value: table.id,
      label: t("timeline.edit.tableOption", { name: table.name, capacity: table.capacity }),
    }));
  // A table that stopped being offered is cleared with a note, never kept silently.
  const clearedTable =
    offeredTables && !offeredTables.has(tableId)
      ? activeTables.find((table) => table.id === tableId)
      : undefined;
  const selectedTableId = clearedTable ? "" : tableId;

  // A size outside what the chosen time or table takes is warned about, never blocked or changed
  // (the server decides on save). No answer from the engine means no warning at all. The slot's
  // bounds are its extremes, so a size inside them can still be refused.
  const typedSize = /^\d+$/.test(watchedPartySize) ? parseInt(watchedPartySize, 10) : 0;
  const sizeFlags = slots
    ? partySizeFlags({
        size: typedSize > 0 ? typedSize : null,
        bounds: slotPartySizes(slots, timeZone, selectedStartTime),
        table: activeTables.find((table) => table.id === selectedTableId) ?? null,
        own: {
          slot:
            typedSize === reservation.partySize &&
            keepsOwnBooking &&
            selectedStartTime === originalStart,
          table: typedSize === reservation.partySize && selectedTableId === reservation.tableId,
        },
      })
    : [];
  const sizeNote = sizeFlags
    .map((flag) =>
      flag.kind === "slot"
        ? t("timeline.edit.partySizeOutsideSlot", { min: flag.min, max: flag.max })
        : t("timeline.edit.partySizeOutsideTable", {
            name: flag.name,
            min: flag.min,
            max: flag.max,
          })
    )
    .join(" ");

  const chatAdapter = createEditReservationChatAdapter({
    tables: activeTables,
    draft: {
      startTime: selectedStartTime,
      endTime: watchedEndTime,
      partySize: watchedPartySize,
      tableId: selectedTableId,
      notes: watchedNotes,
      occasion,
      seatingPreference,
    },
    t,
    formatLocalTime,
    isEndNextDay,
    endFor,
    setFormValue: (name, value) => {
      setValue(name, value, { shouldDirty: true });
      if (name === "startTime") moveEndWith(value);
      if (name === "endTime") endChosen.current = true;
    },
    setTableId,
    setOccasion,
    setSeatingPreference,
  });
  const chat = useFormChat(chatAdapter, venueId);
  const offerNote = useFormOffer(chatAdapter, chat);
  const filled = chat.marks.isFilled;
  const showChat = chat.open || chat.asideReason !== undefined;

  const onFormSubmit = async (data: EditReservationFormData) => {
    if (submittingRef.current) return;
    // The note beside a cleared field may be off-screen: take the user to it.
    const blocked = !selectedStartTime ? startFieldRef : !selectedTableId ? tableFieldRef : null;
    if (blocked) {
      blocked.current?.querySelector<HTMLElement>('[role="combobox"], input')?.focus();
      return;
    }
    const parsedPartySize = parseInt(data.partySize, 10);

    // A past-midnight seating's calendar date is the day after its service day (ADR-029); start
    // and end can each land on a different one, so each gets its own lookup.
    const startDate = startDateOf(selectedStartTime);
    const endDate = endDateOf(selectedStartTime, data.endTime);
    // Only what changed is sent. The server reads a date, time or table as a move, which runs the
    // booking checks again, ends the guest's earlier-time request and, for a table, undoes a join.
    const notes = data.notes.trim();
    const dateChanged = serviceDate !== originalDate;
    const startChanged = selectedStartTime !== originalStart;
    const endChanged = data.endTime !== originalEnd;
    const payload: UpdateReservationRequest = {
      ...(dateChanged ? { date: serviceDate } : {}),
      // Both ends together, so the saved stay is always the one shown here.
      ...(dateChanged || startChanged || endChanged
        ? {
            startTime:
              dateChanged || startChanged
                ? venueWallTimeToInstant(startDate, selectedStartTime, timeZone).toISOString()
                : reservation.startTime,
            endTime:
              dateChanged || endChanged
                ? venueWallTimeToInstant(endDate, data.endTime, timeZone).toISOString()
                : reservation.endTime,
          }
        : {}),
      ...(parsedPartySize !== reservation.partySize ? { partySize: parsedPartySize } : {}),
      ...(selectedTableId !== reservation.tableId ? { tableId: selectedTableId } : {}),
      // Empty text clears a saved note.
      ...(notes !== (reservation.notes ?? "") ? { notes } : {}),
      ...(occasion !== (reservation.occasion ?? "none") ? { occasion } : {}),
      ...(seatingPreference !== (reservation.seatingPreference ?? "no_preference")
        ? { seatingPreference }
        : {}),
    };

    submittingRef.current = true;
    setIsLoading(true);
    setFailure(null);
    try {
      await onSave(reservation.id, payload);
    } catch (err) {
      setFailure(describeApiError(err));
      if (saveRef.current)
        focusAfter({ kind: "element", element: saveRef.current }, UNLESS_COVERED);
    } finally {
      submittingRef.current = false;
      setIsLoading(false);
    }
  };

  // A save in flight can only be left when it ends: closing now would hide a failure.
  const dismiss = () => {
    if (!isLoading) onClose();
  };

  return (
    <Drawer
      open={true}
      onClose={dismiss}
      title={t("timeline.edit.title")}
      size={chat.open ? "wide" : "default"}
    >
      <div
        data-testid="edit-reservation-drawer"
        className={chat.open ? drawerLayout.twoColumn : undefined}
      >
        {/* The chat sits outside the <form>: its Send button must not submit (save) the edit. */}
        {chat.available && (
          <div className={styles.chatBlock}>
            <div className={styles.chatToggleRow}>
              <FormChatToggle chat={chat} />
            </div>
            {showChat && (
              <FormChatPanel
                chat={chat}
                adapter={chatAdapter}
                venueId={venueId ?? ""}
                tables={activeTables}
                date={serviceDate}
              />
            )}
            {offerNote && (
              <Text variant="caption" color="secondary" role="status">
                {offerNote}
              </Text>
            )}
          </div>
        )}
        <form noValidate onSubmit={handleSubmit(onFormSubmit)}>
          <Stack gap="lg" style={{ padding: "var(--rialto-space-md)" }}>
            {reservation.guestId && (
              <>
                <GuestCard guestId={reservation.guestId} />
                <Divider />
              </>
            )}

            <Stack gap="md">
              {dateChoices ? (
                <Select
                  label={t("timeline.edit.date")}
                  value={serviceDate}
                  onChange={(value) => setValue("date", value, { shouldDirty: true })}
                  disabled={isLoading}
                  options={dateChoices.map((value) => ({
                    value,
                    label: formatLongDate(value),
                  }))}
                />
              ) : (
                <Input
                  label={t("timeline.edit.date")}
                  type="date"
                  disabled={isLoading}
                  error={!!errors.date}
                  hint={errors.date?.message}
                  {...register("date", { required: t("timeline.edit.dateRequired") })}
                />
              )}
              <div className={styles.fieldRow}>
                <div ref={startFieldRef} style={{ flex: 1 }}>
                  <FilledField filled={filled("startTime")} label={t("timeline.edit.startTime")}>
                    {startOptions ? (
                      <Select
                        label={t("timeline.edit.startTime")}
                        value={selectedStartTime}
                        onChange={(value) => {
                          setValue("startTime", value, { shouldDirty: true });
                          moveEndWith(value);
                        }}
                        disabled={isLoading}
                        error={startCleared}
                        hint={startCleared ? t("timeline.edit.startUnavailable") : undefined}
                        options={startOptions.map((value) => ({
                          value,
                          label: formatLocalTime(value),
                        }))}
                      />
                    ) : (
                      <Input
                        label={t("timeline.edit.startTime")}
                        type="time"
                        disabled={isLoading}
                        error={!!errors.startTime}
                        hint={errors.startTime?.message}
                        {...register("startTime", {
                          required: t("timeline.edit.timesRequired"),
                          onChange: (e: { target: { value: string } }) =>
                            moveEndWith(e.target.value),
                        })}
                      />
                    )}
                  </FilledField>
                </div>
                <div style={{ flex: 1 }}>
                  <FilledField filled={filled("endTime")} label={t("timeline.edit.endTime")}>
                    <Input
                      label={t("timeline.edit.endTime")}
                      type="time"
                      disabled={isLoading}
                      error={!!errors.endTime}
                      hint={errors.endTime?.message}
                      {...register("endTime", {
                        required: t("timeline.edit.timesRequired"),
                        onChange: () => {
                          endChosen.current = true;
                        },
                        validate: (value) =>
                          endTimeError(
                            watchedStartTime,
                            value,
                            t,
                            isEndNextDay(watchedStartTime, value)
                          ),
                      })}
                    />
                  </FilledField>
                </div>
              </div>

              <FilledField filled={filled("partySize")} label={t("timeline.edit.partySize")}>
                <Input
                  label={t("timeline.edit.partySize")}
                  type="number"
                  min={1}
                  disabled={isLoading}
                  error={!!errors.partySize}
                  hint={errors.partySize?.message ?? (sizeNote || undefined)}
                  {...register("partySize", {
                    validate: (value) => partySizeError(value, t),
                  })}
                />
                {/* Mounted from the first render so the note is announced when it appears. */}
                <div role="status" data-testid="party-size-note" className={styles.visuallyHidden}>
                  {sizeNote}
                </div>
              </FilledField>

              <div ref={tableFieldRef}>
                <FilledField filled={filled("tableId")} label={t("timeline.edit.assignTable")}>
                  <Select
                    label={t("timeline.edit.assignTable")}
                    value={selectedTableId}
                    onChange={setTableId}
                    disabled={isLoading}
                    options={tableOptions}
                    error={!!clearedTable}
                    hint={
                      clearedTable
                        ? t("timeline.edit.tableUnavailable", { name: clearedTable.name })
                        : undefined
                    }
                  />
                </FilledField>
              </div>

              <OccasionSeatingFields
                occasion={occasion}
                seatingPreference={seatingPreference}
                onOccasionChange={setOccasion}
                onSeatingPreferenceChange={setSeatingPreference}
                disabled={isLoading}
                filled={{
                  occasion: filled("occasion"),
                  seatingPreference: filled("seatingPreference"),
                }}
              />

              <FilledField filled={filled("notes")} label={t("timeline.edit.notes")}>
                <TextArea
                  label={t("timeline.edit.notes")}
                  rows={4}
                  disabled={isLoading}
                  {...register("notes")}
                />
              </FilledField>
            </Stack>

            {failure && (
              <ErrorRetryBanner
                title={t("timeline.edit.failed")}
                error={failure.detail}
                details={failure.raw}
              />
            )}

            <div className={styles.drawerActions}>
              <Button
                variant="secondary"
                type="button"
                onClick={onClose}
                disabled={isLoading}
                className={styles.fullWidth}
              >
                {t("timeline.edit.cancel")}
              </Button>
              <Button
                ref={saveRef}
                variant="primary"
                type="submit"
                isLoading={isLoading}
                loadingText={t("timeline.edit.saving")}
                className={styles.fullWidth}
              >
                {t("timeline.edit.save")}
              </Button>
            </div>
          </Stack>
        </form>
      </div>
    </Drawer>
  );
}
