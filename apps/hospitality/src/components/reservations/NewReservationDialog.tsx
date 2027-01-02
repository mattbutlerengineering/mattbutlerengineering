import { useReservations } from "../../hooks/useReservations.js";
import { useGuestUsualTable } from "../../hooks/useGuestUsualTable.js";
import { useState, useCallback, useEffect, useId, useMemo, useRef } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Button, Dialog, Input, Select, Stack, Text } from "@mattbutlerengineering/rialto";
import { suggestTables } from "@mbe/availability";
import { isValidGuestPhone, partyFitsTable } from "@mbe/types";
import type {
  CreateReservationRequest,
  Guest,
  Occasion,
  SeatingPreference,
  Table,
} from "@mbe/types";
import { describeBookingError } from "../../lib/describe-api-error.js";
import { isValidGuestEmail } from "../booking-widget/guest-email.js";
import { useStatusMessage } from "../../hooks/useStatusMessage.js";
import { LiveStatus } from "../LiveStatus.js";
import { GuestLookup } from "../crm/GuestLookup.js";
import { GuestHistoryStrip } from "../crm/GuestHistoryStrip.js";
import { pickAnnouncement } from "../crm/guest-lookup-rows.js";
import { applyClear, applyPick, type PrefillSnapshot } from "../crm/guest-prefill.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { serviceDayCalendarDate, serviceDayStartInstant } from "../../utils/service-day-start.js";
import { isOtherPartySizeInvalid, parseOtherPartySize } from "../../utils/party-size.js";
import { useStaffBookingCheck } from "../../hooks/useStaffBookingCheck.js";
import { useOpenTimes } from "../../hooks/useOpenTimes.js";
import { useStaffTonight } from "../../hooks/useStaffTonight.js";
import { stayMinutesAt } from "../../utils/stay-minutes.js";
import { closedTableIdsAt } from "../../utils/tonight-blocks.js";
import { useOptionalVenue } from "../../contexts/venue-context-object.js";
import { useApiClient } from "../../hooks/useApiClient.js";
import { FilledField } from "../form-chat/FilledField.js";
import { FormChatPanel } from "../form-chat/FormChatPanel.js";
import { FormChatToggle } from "../form-chat/FormChatToggle.js";
import chatStyles from "../form-chat/FormChatPanel.module.css";
import { useFormChat } from "../form-chat/useFormChat.js";
import { useFormOffer } from "../form-chat/useFormOffer.js";
import { createNewReservationChatAdapter } from "./new-reservation-chat-adapter.js";
import { OccasionSeatingFields } from "./OccasionSeatingFields.js";
import { OpenTimesStrip } from "./OpenTimesStrip.js";
import { StaffCheckNotice } from "./StaffCheckNotice.js";
import { TableSuggestionList } from "../seating/TableSuggestionList.js";
import { toSuggestBookings } from "../seating/suggestion-reason.js";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges.js";
import styles from "./NewReservationDialog.module.css";

interface NewReservationDialogProps {
  tables: Table[];
  venueId: string;
  defaultDate: string;
  /**
   * `defaultDate` is only a stand-in for the current service day: once the venue's config says
   * which day that is, an untouched date field moves to it. False when the date was chosen.
   */
  followServiceDay?: boolean;
  onConfirm: (data: CreateReservationRequest) => Promise<void>;
  onClose: () => void;
}

interface NewReservationFormData {
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  date: string;
  startTime: string;
}

const PARTY_SIZE_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8];

/** The picked guest plus what the contact fields held before prefill, so Clear can restore them. */
interface GuestLink {
  guest: Guest;
  snapshot: PrefillSnapshot;
}

const NO_BLOCKED: ReadonlySet<string> = new Set();

function findBestTable(tables: Table[], partySize: number): string {
  const eligible = tables
    .filter((t) => t.isActive && partyFitsTable(t, partySize))
    .sort((a, b) => a.capacity - b.capacity);
  return eligible[0]?.id ?? "";
}

export function NewReservationDialog({
  tables,
  venueId,
  defaultDate,
  followServiceDay = false,
  onConfirm,
  onClose,
}: NewReservationDialogProps) {
  const { t } = useTranslation();
  const { timeZone, formatCalendarDate, formatLocalTime } = useVenueFormat();
  const api = useApiClient();
  const [openedAt] = useState(() => new Date());
  // Guests the chat's validation resolved, so its commit can hand the same one to `handlePick`.
  const [chatGuestCache] = useState(() => new Map<string, Guest>());
  const [partySize, setPartySize] = useState(2);
  const [otherPartySize, setOtherPartySize] = useState("");
  // `byHost` tells a pick from the dialog's own choice.
  const [{ id: tableId, byHost: tablePicked }, setChosenTable] = useState(() => ({
    id: findBestTable(tables, 2),
    byHost: false,
  }));
  const setTableId = useCallback((id: string) => setChosenTable({ id, byHost: true }), []);
  const [occasion, setOccasion] = useState<Occasion>("none");
  const [seatingPreference, setSeatingPreference] = useState<SeatingPreference>("no_preference");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<GuestLink | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const { status, announce } = useStatusMessage();

  const formRef = useRef<HTMLFormElement>(null);
  const tableFieldRef = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  const formId = useId();

  // A save in flight can only be left when it ends: closing now would hide a failure.
  const dismiss = () => {
    if (!isLoading) onClose();
  };

  const {
    register,
    handleSubmit,
    getValues,
    setValue,
    setFocus,
    watch,
    formState: { errors, dirtyFields },
  } = useForm<NewReservationFormData>({
    defaultValues: {
      guestName: "",
      guestEmail: "",
      guestPhone: "",
      date: defaultDate,
      startTime: "",
    },
  });

  const guestName = watch("guestName");
  // Watched so the chat's draft (and its marks) follow a hand edit to these two as well.
  const guestEmailValue = watch("guestEmail");
  const guestPhoneValue = watch("guestPhone");
  const date = watch("date");
  const startTime = watch("startTime");

  const tonight = useStaffTonight(venueId);
  const venueSettings = useOptionalVenue()?.selectedVenue?.settings ?? null;

  // The dialog can mount before the config loads, prefilled with the calendar date. Move an
  // untouched date field to the service day once known, once, so 00:45 does not book next night.
  const followedRef = useRef(false);
  const serviceDate = tonight.serviceDate;
  const dateIsDirty = dirtyFields.date === true;
  useEffect(() => {
    if (!followServiceDay || !serviceDate || followedRef.current) return;
    followedRef.current = true;
    if (!dateIsDirty) setValue("date", serviceDate);
  }, [followServiceDay, serviceDate, dateIsDirty, setValue]);

  // The booking's real window on the venue clock; null until date and time are both entered.
  // `date` is the service day, so an after-midnight time sits on the next calendar date.
  // It lasts as long as an online booking would: the turn times of its service (#14816).
  const { bookingWindow, stayMinutes } = useMemo(() => {
    const rules = { config: tonight.config, settings: venueSettings, timeZone };
    const unknown = { bookingWindow: null, stayMinutes: stayMinutesAt(rules, openedAt, partySize) };
    if (!date || !startTime) return unknown;
    const start = serviceDayStartInstant(tonight.config, timeZone, date, startTime);
    if (Number.isNaN(start.getTime())) return unknown;
    const stayMinutes = stayMinutesAt(rules, start, partySize);
    const end = new Date(start.getTime() + stayMinutes * 60_000);
    return {
      bookingWindow: { start: start.toISOString(), end: end.toISOString() },
      stayMinutes,
    };
  }, [date, startTime, timeZone, tonight.config, venueSettings, partySize, openedAt]);

  const handlePick = (guest: Guest) => {
    setValue("guestName", guest.name);
    const { next, snapshot } = applyPick(
      { guestEmail: getValues("guestEmail"), guestPhone: getValues("guestPhone") },
      { email: guest.email, phone: guest.phone }
    );
    setValue("guestEmail", next.guestEmail);
    setValue("guestPhone", next.guestPhone);
    setLink({ guest, snapshot });
    announce(pickAnnouncement("linked", guest, t));
  };

  const handleClear = () => {
    if (!link) return;
    const restored = applyClear(
      { guestEmail: getValues("guestEmail"), guestPhone: getValues("guestPhone") },
      link.snapshot
    );
    setValue("guestEmail", restored.guestEmail);
    setValue("guestPhone", restored.guestPhone);
    setLink(null);
    setFocus("guestName", { shouldSelect: true });
    announce(t("newReservation.guestCleared"));
  };

  const availableTables = tables
    .filter((table) => table.isActive && partyFitsTable(table, partySize))
    .sort((a, b) => a.capacity - b.capacity);

  // What the booking will land on when an after-midnight time puts it past the service day.
  const calendarDate = startTime
    ? serviceDayCalendarDate(tonight.config, timeZone, date, startTime)
    : date;
  const calendarHint =
    date && startTime && calendarDate !== date
      ? t("newReservation.calendarHint", {
          when: `${formatCalendarDate(calendarDate, { weekday: "short", day: "numeric", month: "short" })}, ${formatLocalTime(startTime)}`,
        })
      : null;

  const check = useStaffBookingCheck({
    venueId,
    window: bookingWindow,
    partySize,
    selectedTableId: tableId,
  });
  const openTimes = useOpenTimes({ venueId, date, partySize });
  const isHardBlocked = check.verdict?.kind === "hard";
  const needsOverride = check.verdict?.kind === "soft";
  const trimmedReason = overrideReason.trim();

  // Closed tables come from the config the app already holds, never a per-table check.
  const blockedIds = useMemo(() => {
    const match = /^(\d{2}):(\d{2})$/.exec(startTime);
    if (!tonight.config || !date || !match) return NO_BLOCKED;
    const nextDay = calendarDate === date ? 0 : 24 * 60;
    const minute = Number(match[1]) * 60 + Number(match[2]) + nextDay;
    const endMinute = minute + stayMinutes;
    return closedTableIdsAt(tonight.config, timeZone, tables, date, minute, endMinute);
  }, [tonight.config, timeZone, tables, date, startTime, calendarDate, stayMinutes]);
  const isTableBlocked = blockedIds.has(tableId);

  // The dialog's own date, not the page's: suggestions must see that day's bookings.
  const { data: reservations } = useReservations({
    venueId,
    date,
    enabled: Boolean(venueId && date),
  });
  const suggestBookings = useMemo(
    () => (bookingWindow && reservations ? toSuggestBookings(reservations) : []),
    [bookingWindow, reservations]
  );
  const usualTableId = useGuestUsualTable(venueId, link?.guest.id);
  const suggestions = useMemo(
    () =>
      // Until the day's bookings are in, every table would look free.
      reservations
        ? suggestTables({
            tables,
            partySize,
            at: bookingWindow ? new Date(bookingWindow.start) : openedAt,
            durationMinutes: stayMinutes,
            bookings: suggestBookings,
            blockedTableIds: blockedIds,
            requireAvailableStatus: false,
            preference: { seatingPreference, preferredTableId: usualTableId },
          })
        : [],
    [
      reservations,
      tables,
      partySize,
      bookingWindow,
      stayMinutes,
      openedAt,
      suggestBookings,
      blockedIds,
      seatingPreference,
      usualTableId,
    ]
  );

  const tableOptions = availableTables.map((table) => ({
    value: table.id,
    label: t(
      blockedIds.has(table.id) ? "newReservation.tableOptionBlocked" : "newReservation.tableOption",
      { name: table.name, capacity: table.capacity }
    ),
    disabled: blockedIds.has(table.id),
  }));

  const handlePartySizeChange = useCallback(
    (size: number) => {
      setPartySize(size);
      setChosenTable({ id: findBestTable(tables, size), byHost: false });
    },
    [tables]
  );

  const chatAdapter = createNewReservationChatAdapter({
    venueId,
    timeZone,
    tables,
    draft: {
      guestId: link?.guest.id ?? "",
      guestName,
      guestEmail: guestEmailValue,
      guestPhone: guestPhoneValue,
      partySize: String(partySize),
      date,
      startTime,
      tableId,
      occasion,
      seatingPreference,
    },
    api,
    guestCache: chatGuestCache,
    t,
    formatCalendarDate,
    formatLocalTime,
    setFormValue: (name, value) => setValue(name, value, { shouldDirty: true }),
    handlePartySizeChange,
    setTableId,
    setOccasion,
    setSeatingPreference,
    handlePick,
  });
  const chat = useFormChat(chatAdapter, venueId);
  const offerNote = useFormOffer(chatAdapter, chat);
  const filled = chat.marks.isFilled;
  const showChat = chat.open || chat.asideReason !== undefined;

  const onFormSubmit = async (data: NewReservationFormData) => {
    if (submittingRef.current) return;
    if (!tableId) {
      setError(t("newReservation.selectTable"));
      return;
    }

    const guestEmail = data.guestEmail.trim();
    const guestPhone = data.guestPhone.trim();
    if (!guestEmail && !guestPhone) {
      setError(t("newReservation.needContact"));
      return;
    }
    // The server rejects a malformed address (same CreateReservationBodySchema check as the
    // guest booking widget's isValidGuestEmail) — catch it here instead of a generic 400 (#9996).
    if (guestEmail && !isValidGuestEmail(guestEmail)) {
      setError(t("newReservation.emailInvalid"));
      return;
    }
    // Same gap as the email check above, for phone (#9996-shaped: catch it here
    // instead of a silently undeliverable confirmation/cancellation SMS).
    if (guestPhone && !isValidGuestPhone(guestPhone)) {
      setError(t("newReservation.phoneInvalid"));
      return;
    }

    if (isHardBlocked || isTableBlocked) return;
    if (needsOverride && !trimmedReason) {
      setError(t("newReservation.check.reasonLabel"));
      return;
    }

    // The picked date is the service day and the time the venue's wall clock; a time after
    // midnight of a past-midnight service is on the next calendar date. The API takes UTC.
    const startDate = serviceDayStartInstant(tonight.config, timeZone, data.date, data.startTime);
    const endDate = new Date(startDate.getTime() + stayMinutes * 60_000);

    submittingRef.current = true;
    setIsLoading(true);
    setError(null);
    try {
      await onConfirm({
        date: data.date,
        startTime: startDate.toISOString(),
        endTime: endDate.toISOString(),
        partySize,
        tableId,
        venueId,
        guestName: data.guestName.trim(),
        guestEmail: guestEmail || undefined,
        guestPhone: guestPhone || undefined,
        // Only a picked guest links the booking; an ignored lookup leaves today's payload as is.
        ...(link ? { guestId: link.guest.id } : {}),
        ...(occasion !== "none" ? { occasion } : {}),
        ...(seatingPreference !== "no_preference" ? { seatingPreference } : {}),
        ...(needsOverride ? { override: { reason: trimmedReason } } : {}),
      });
    } catch (err) {
      setError(describeBookingError(err).detail);
      setIsLoading(false);
    } finally {
      submittingRef.current = false;
    }
  };

  const validationError =
    errors.guestName?.message ?? errors.date?.message ?? errors.startTime?.message ?? error;
  const otherSizeInvalid = isOtherPartySizeInvalid(otherPartySize);

  const cancelButton = (
    <Button variant="secondary" type="button" onClick={dismiss} disabled={isLoading}>
      {t("newReservation.cancel")}
    </Button>
  );
  const submitButton = (
    <Button
      variant="primary"
      type="submit"
      form={formId}
      isLoading={isLoading}
      disabled={
        availableTables.length === 0 ||
        isHardBlocked ||
        isTableBlocked ||
        otherSizeInvalid ||
        (needsOverride && !trimmedReason)
      }
      loadingText={t("newReservation.creating")}
    >
      {needsOverride ? t("newReservation.check.bookWithOverride") : t("newReservation.create")}
    </Button>
  );

  const hasUnsavedChanges = useUnsavedChanges({
    guestName,
    guestEmailValue,
    guestPhoneValue,
    startTime,
    table: tablePicked ? tableId : undefined,
    // The date moves by itself once the service day is known.
    date: dirtyFields.date ? date : undefined,
    partySize,
    otherPartySize,
    occasion,
    seatingPreference,
    overrideReason,
  });

  return (
    <Dialog
      open
      onClose={dismiss}
      hasUnsavedChanges={hasUnsavedChanges && !isLoading}
      title={t("newReservation.title")}
      footer={
        <>
          {cancelButton}
          {submitButton}
        </>
      }
    >
      <div className={chat.open ? `${styles.body} ${styles.withChat}` : styles.body}>
        {showChat && (
          <div className={chat.open ? chatStyles.column : undefined}>
            <FormChatPanel
              chat={chat}
              adapter={chatAdapter}
              venueId={venueId}
              tables={tables.filter((table) => table.isActive)}
            />
          </div>
        )}
        <form id={formId} ref={formRef} noValidate onSubmit={handleSubmit(onFormSubmit)}>
          <Stack gap="lg">
            <div className={styles.header}>
              <FormChatToggle chat={chat} />
            </div>
            {offerNote && (
              <Text role="status" variant="caption" color="secondary">
                {offerNote}
              </Text>
            )}

            {validationError && (
              <div role="alert" aria-live="assertive" className={styles.errorBanner}>
                {validationError}
              </div>
            )}

            <Stack gap="md">
              <FilledField
                filled={filled("guestId") || filled("guestName")}
                label={t("newReservation.guestName")}
              >
                <GuestLookup
                  venueId={venueId}
                  label={t("newReservation.guestName")}
                  hint={t("newReservation.nameHint")}
                  placeholder={t("newReservation.namePlaceholder")}
                  query={guestName}
                  picked={link?.guest ?? null}
                  onPick={handlePick}
                  onClear={handleClear}
                  announce={announce}
                  disabled={isLoading}
                  {...register("guestName", { required: t("newReservation.nameRequired") })}
                />
              </FilledField>
              {link && (
                <GuestHistoryStrip
                  guest={link.guest}
                  mode="linked"
                  caption={t("newReservation.linkOnlyCaption")}
                  onClear={handleClear}
                />
              )}

              <div className={styles.fieldRow}>
                <FilledField filled={filled("guestEmail")} label={t("newReservation.email")}>
                  <Input
                    label={t("newReservation.email")}
                    type="email"
                    placeholder={t("newReservation.emailPlaceholder")}
                    disabled={isLoading}
                    {...register("guestEmail")}
                  />
                </FilledField>
                <FilledField filled={filled("guestPhone")} label={t("newReservation.phone")}>
                  <Input
                    label={t("newReservation.phone")}
                    type="tel"
                    placeholder={t("newReservation.phonePlaceholder")}
                    disabled={isLoading}
                    {...register("guestPhone")}
                  />
                </FilledField>
              </div>

              <div className={styles.fieldRow}>
                <FilledField filled={filled("date")} label={t("newReservation.date")}>
                  <Input
                    label={t("newReservation.date")}
                    type="date"
                    disabled={isLoading}
                    {...register("date", { required: t("newReservation.dateRequired") })}
                  />
                </FilledField>
                <FilledField filled={filled("startTime")} label={t("newReservation.startTime")}>
                  <Input
                    label={t("newReservation.startTime")}
                    type="time"
                    disabled={isLoading}
                    {...register("startTime", { required: t("newReservation.startTimeRequired") })}
                  />
                </FilledField>
              </div>

              {calendarHint && (
                <Text color="secondary" data-testid="calendar-date-hint">
                  {calendarHint}
                </Text>
              )}

              <OpenTimesStrip
                slots={openTimes.data ?? []}
                partySize={partySize}
                selectedTime={startTime}
                onPick={(hhmm) => setValue("startTime", hhmm, { shouldValidate: true })}
                disabled={isLoading}
              />
              <StaffCheckNotice
                check={check}
                reason={overrideReason}
                onReasonChange={setOverrideReason}
                disabled={isLoading}
                onPickAnotherTime={() =>
                  formRef.current?.querySelector<HTMLElement>('input[name="startTime"]')?.focus()
                }
                onPickAnotherTable={() =>
                  tableFieldRef.current
                    ?.querySelector<HTMLElement>("button, select, [tabindex], input")
                    ?.focus()
                }
              />

              <FilledField filled={filled("partySize")} label={t("newReservation.partySize")}>
                <Text
                  variant="label"
                  color="secondary"
                  style={{ marginBottom: "var(--rialto-space-xs)" }}
                >
                  {t("newReservation.partySize")}
                </Text>
                <div className={styles.partySizeRow}>
                  {PARTY_SIZE_OPTIONS.map((size) => (
                    <Button
                      key={size}
                      variant={partySize === size ? "primary" : "secondary"}
                      size="sm"
                      type="button"
                      onClick={() => {
                        setOtherPartySize("");
                        handlePartySizeChange(size);
                      }}
                      disabled={isLoading}
                      aria-pressed={partySize === size}
                    >
                      {size}
                    </Button>
                  ))}
                  <Input
                    type="number"
                    min={1}
                    inputMode="numeric"
                    aria-label={t("newReservation.partySizeOther")}
                    placeholder={t("newReservation.partySizeOther")}
                    value={otherPartySize}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setOtherPartySize(raw);
                      if (raw === "") {
                        handlePartySizeChange(2);
                        return;
                      }
                      const parsed = parseOtherPartySize(raw);
                      if (parsed !== null) {
                        handlePartySizeChange(parsed);
                      }
                    }}
                    disabled={isLoading}
                    className={styles.partySizeOther}
                  />
                </div>
              </FilledField>

              {availableTables.length === 0 ? (
                <Text color="secondary">{t("newReservation.noTables", { size: partySize })}</Text>
              ) : (
                <>
                  <FilledField filled={filled("tableId")} label={t("newReservation.table")}>
                    <div ref={tableFieldRef}>
                      <Select
                        label={t("newReservation.table")}
                        value={tableId}
                        onChange={setTableId}
                        disabled={isLoading}
                        options={tableOptions}
                      />
                    </div>
                  </FilledField>
                  <TableSuggestionList
                    suggestions={suggestions}
                    tables={tables}
                    selectedTableId={tableId}
                    disabled={isLoading}
                    onSelect={(chosen) => setTableId(chosen.id)}
                  />
                </>
              )}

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
            </Stack>
          </Stack>
        </form>
      </div>
      <LiveStatus status={status} />
    </Dialog>
  );
}
