import { useGuestUsualTable } from "../../hooks/useGuestUsualTable.js";
import { useState, useCallback, useEffect, useId, useMemo, useRef } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Button, Dialog, Input, Select, Stack, Text } from "@mattbutlerengineering/rialto";
import { estimateDuration, suggestTables } from "@mbe/availability";
import type {
  Guest,
  Occasion,
  Reservation,
  SeatingPreference,
  Table,
  TableCombination,
  WalkInRequest,
} from "@mbe/types";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { LiveStatus } from "../LiveStatus.js";
import { GuestLookup } from "../crm/GuestLookup.js";
import { GuestHistoryStrip } from "../crm/GuestHistoryStrip.js";
import { pickAnnouncement } from "../crm/guest-lookup-rows.js";
import { UNLESS_COVERED, useFocusAfter } from "../../hooks/useFocusAfter.js";
import { useStatusMessage } from "../../hooks/useStatusMessage.js";
import { describeBookingError, type ApiErrorDescription } from "../../lib/describe-api-error.js";
import { isPausedPlace, placesThatFit } from "../../utils/seating.js";
import { isOtherPartySizeInvalid, parseOtherPartySize } from "../../utils/party-size.js";
import { OccasionSeatingFields } from "../reservations/OccasionSeatingFields.js";
import { useApiClient } from "../../hooks/useApiClient.js";
import { FilledField } from "../form-chat/FilledField.js";
import { FormChatPanel } from "../form-chat/FormChatPanel.js";
import { FormChatToggle } from "../form-chat/FormChatToggle.js";
import chatStyles from "../form-chat/FormChatPanel.module.css";
import { useFormChat } from "../form-chat/useFormChat.js";
import { useFormOffer } from "../form-chat/useFormOffer.js";
import { createWalkInChatAdapter } from "./walk-in-chat-adapter.js";
import { TableSuggestionList } from "../seating/TableSuggestionList.js";
import { toSuggestBookings } from "../seating/suggestion-reason.js";
import { useUnsavedChanges } from "../../hooks/useUnsavedChanges.js";
import styles from "./WalkInDialog.module.css";

interface WalkInDialogProps {
  tables: Table[];
  /** The venue's table joins, offered after the single tables. */
  combinations?: readonly TableCombination[];
  venueId: string;
  /** Today's reservations for booking-fit and section-balance table suggestions. */
  reservations?: readonly Reservation[];
  /** Tables staff paused right now: never suggested or preselected, still there to pick (#14413). */
  pausedTableIds?: ReadonlySet<string>;
  /** How long a party of this size seated at `start` stays; the standard lengths when not given. */
  stayMinutes?: (start: Date, partySize: number) => number;
  /** Rejects on failure — the dialog owns showing it (architecture § Dialog contracts). */
  onConfirm: (data: WalkInRequest) => Promise<void>;
  onClose: () => void;
}

interface WalkInFormData {
  guestName: string;
}

const PARTY_SIZE_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8];

const NONE_PAUSED: ReadonlySet<string> = new Set();
const NO_COMBINATIONS: readonly TableCombination[] = [];
const standardStay = (_start: Date, partySize: number) => estimateDuration(partySize);

/** The id of the first table or join that fits and has nothing paused. */
function findBestPlace(
  tables: Table[],
  combinations: readonly TableCombination[],
  partySize: number,
  pausedTableIds: ReadonlySet<string>
): string {
  const places = placesThatFit(tables, combinations, partySize);
  return places.find((place) => !isPausedPlace(place, pausedTableIds))?.id ?? "";
}

/**
 * Seat a walk-up in under five taps (ux.md Screen 3). The dialog owns its failure and nothing
 * else: a rejected `onConfirm` becomes an `ErrorRetryBanner` above the actions, the button returns
 * to rest, the values stay, and focus lands where the retry is — Seat now, or the Table control
 * when the server says the form is the problem. Focus return on close is the page's
 * (`useFocusAfter`, captured at event time), so there is no restore code here.
 */
export function WalkInDialog({
  tables,
  combinations = NO_COMBINATIONS,
  venueId,
  reservations,
  pausedTableIds = NONE_PAUSED,
  stayMinutes = standardStay,
  onConfirm,
  onClose,
}: WalkInDialogProps) {
  const { t } = useTranslation();
  const api = useApiClient();
  // Snapshot of dialog open instant so suggestion ranking stays pure across renders.
  const [openedAt] = useState(() => new Date());
  // Guests the chat's validation resolved, so its commit can hand the same one to `handlePick`.
  const [chatGuestCache] = useState(() => new Map<string, Guest>());
  const [partySize, setPartySize] = useState(2);
  const [otherPartySize, setOtherPartySize] = useState("");
  // `chosen.id` is a table's id or a join's. `byHost` tells a pick from the dialog's own choice.
  const [chosen, setChosen] = useState(() => {
    const bookings = toSuggestBookings(reservations);
    const id =
      suggestTables({
        tables,
        partySize: 2,
        at: openedAt,
        durationMinutes: stayMinutes(openedAt, 2),
        bookings,
        blockedTableIds: pausedTableIds,
        limit: 1,
      })[0]?.tableId ?? findBestPlace(tables, combinations, 2, pausedTableIds);
    return { id, byHost: false };
  });
  const setTableId = (id: string) => setChosen({ id, byHost: true });
  const [occasion, setOccasion] = useState<Occasion>("none");
  const [seatingPreference, setSeatingPreference] = useState<SeatingPreference>("no_preference");
  const [isLoading, setIsLoading] = useState(false);
  const [failure, setFailure] = useState<ApiErrorDescription | null>(null);
  // The picked returning guest. Nothing here gates seating: no pick, no `guestId`, same payload
  // as before the lookup existed.
  const [pickedGuest, setPickedGuest] = useState<Guest | null>(null);
  const { status, announce } = useStatusMessage();

  const pressedRef = useRef<HTMLButtonElement>(null);
  const otherSizeRef = useRef<HTMLInputElement>(null);
  const tableFieldRef = useRef<HTMLDivElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const submittingRef = useRef(false);
  const noTableCaptionId = useId();
  const formId = useId();
  const { focusAfter } = useFocusAfter();

  // Declared after the Dialog (a child) so its effect runs after the trap: initial focus is the pressed party-size control,
  // not the trap's first focusable. StrictMode re-runs both effects in the same order.
  useEffect(() => {
    pressedRef.current?.focus();
  }, []);
  // A save in flight can only be left when it ends: closing now would hide a failure.
  const dismiss = () => {
    if (!isLoading) onClose();
  };

  const { register, handleSubmit, setValue, setFocus, watch } = useForm<WalkInFormData>({
    defaultValues: { guestName: "" },
  });
  const guestName = watch("guestName");

  const handlePick = (guest: Guest) => {
    setValue("guestName", guest.name);
    setPickedGuest(guest);
    announce(pickAnnouncement("linked", guest));
  };

  const handleClear = () => {
    setPickedGuest(null);
    // The typed name stays; selecting it makes "type a different name" a single keystroke.
    setFocus("guestName", { shouldSelect: true });
    // ux.md § Copy — the clear sentence. No caption on this surface: there are no contact fields
    // below the strip for one to describe.
    announce(t("timeline.walkInDialog.guestCleared"));
  };

  const places = placesThatFit(tables, combinations, partySize);
  const noTableFits = places.length === 0;
  // The Table control goes with the last table that fits: keep focus in the dialog.
  useEffect(() => {
    if (!noTableFits || document.activeElement !== document.body) return;
    (pressedRef.current ?? otherSizeRef.current)?.focus();
  }, [noTableFits]);
  const otherSizeInvalid = isOtherPartySizeInvalid(otherPartySize);

  const suggestBookings = useMemo(() => toSuggestBookings(reservations), [reservations]);
  const usualTableId = useGuestUsualTable(venueId, pickedGuest?.id);
  const suggestions = useMemo(
    () =>
      suggestTables({
        tables,
        partySize,
        at: openedAt,
        durationMinutes: stayMinutes(openedAt, partySize),
        bookings: suggestBookings,
        blockedTableIds: pausedTableIds,
        preference: { seatingPreference, preferredTableId: usualTableId },
      }),
    [
      tables,
      partySize,
      openedAt,
      stayMinutes,
      suggestBookings,
      pausedTableIds,
      seatingPreference,
      usualTableId,
    ]
  );

  const chosenPlace = places.find(({ id }) => id === chosen.id);
  // A join the dialog chose itself is dropped once one of its tables is paused.
  const chosenTableId =
    !chosen.byHost && chosenPlace?.combinationId && isPausedPlace(chosenPlace, pausedTableIds)
      ? ""
      : chosen.id;
  // The chosen table was taken meanwhile: ask again rather than swap it without a word.
  const takenTable =
    chosenTableId && !chosenPlace
      ? [...tables, ...combinations].find(({ id }) => id === chosenTableId)
      : undefined;
  // Nothing chosen yet: take the best table as soon as one is free to suggest.
  const tableId = takenTable
    ? ""
    : chosenTableId ||
      (suggestions[0]?.tableId ?? findBestPlace(tables, combinations, partySize, pausedTableIds));
  // `tableId` is also empty when every table that fits is paused, until the host picks one.
  const allPaused = !noTableFits && places.every((place) => isPausedPlace(place, pausedTableIds));
  const seatHint =
    !tableId && (noTableFits || allPaused || takenTable) ? noTableCaptionId : undefined;

  const tableOptions = places.map(({ id, name, seats }) => ({
    value: id,
    label: t("timeline.walkInDialog.tableOption", { name, capacity: seats }),
  }));

  const handlePartySizeChange = useCallback(
    (size: number) => {
      setPartySize(size);
      const top = suggestTables({
        tables,
        partySize: size,
        at: openedAt,
        durationMinutes: stayMinutes(openedAt, size),
        bookings: suggestBookings,
        blockedTableIds: pausedTableIds,
        preference: { seatingPreference, preferredTableId: usualTableId },
        limit: 1,
      })[0];
      const id = top?.tableId ?? findBestPlace(tables, combinations, size, pausedTableIds);
      setChosen({ id, byHost: false });
    },
    [
      tables,
      combinations,
      openedAt,
      stayMinutes,
      suggestBookings,
      pausedTableIds,
      seatingPreference,
      usualTableId,
    ]
  );

  const chatAdapter = createWalkInChatAdapter({
    tables,
    combinations,
    draft: {
      guestId: pickedGuest?.id ?? "",
      guestName,
      partySize: String(partySize),
      tableId,
      occasion,
      seatingPreference,
    },
    api,
    guestCache: chatGuestCache,
    t,
    setGuestName: (name) => setValue("guestName", name, { shouldDirty: true }),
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

  const onFormSubmit = async (data: WalkInFormData) => {
    // Seat now is disabled while `tableId` is empty.
    const place = places.find(({ id }) => id === tableId);
    if (!place || submittingRef.current) return;
    submittingRef.current = true;

    setIsLoading(true);
    setFailure(null);
    try {
      await onConfirm({
        partySize,
        tableId: place.tableIds[0],
        ...(place.combinationId ? { combinationId: place.combinationId } : {}),
        venueId,
        guestName: data.guestName.trim() || undefined,
        ...(pickedGuest ? { guestId: pickedGuest.id } : {}),
        ...(occasion !== "none" ? { occasion } : {}),
        ...(seatingPreference !== "no_preference" ? { seatingPreference } : {}),
      });
    } catch (err) {
      const description = describeBookingError(err);
      setFailure(description);
      // Retry is the same button. When the server says the form is the problem (409/422),
      // the Table control is where the Host edits.
      const tableControl =
        description.recovery === "edit"
          ? tableFieldRef.current?.querySelector<HTMLElement>('[role="combobox"]')
          : null;
      const element = tableControl ?? submitRef.current;
      if (element) focusAfter({ kind: "element", element }, UNLESS_COVERED);
    } finally {
      submittingRef.current = false;
      setIsLoading(false);
    }
  };

  const hasUnsavedChanges = useUnsavedChanges({
    guestName,
    // Only a pick counts: the dialog chooses a table by itself.
    table: chosen.byHost ? chosen.id : undefined,
    partySize,
    otherPartySize,
    occasion,
    seatingPreference,
  });

  return (
    <Dialog
      open
      // The page places focus after Seat now and `onClose` (`useFocusAfter`); an unmount without
      // either is not covered. The Dialog's own restore lands a frame later: on the toolbar button
      // before a slow block renders, or out of the palette.
      returnFocus={false}
      onClose={dismiss}
      hasUnsavedChanges={hasUnsavedChanges && !isLoading}
      title={t("timeline.walkInDialog.title")}
      footer={
        <>
          <Button variant="secondary" type="button" onClick={dismiss} disabled={isLoading}>
            {t("timeline.walkInDialog.cancel")}
          </Button>
          <Button
            ref={submitRef}
            variant="primary"
            type="submit"
            form={formId}
            isLoading={isLoading}
            disabled={!tableId || otherSizeInvalid}
            aria-describedby={seatHint}
            loadingText={t("timeline.walkInDialog.seating")}
          >
            {t("timeline.walkInDialog.seatNow")}
          </Button>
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
              tables={[
                ...tables.filter((table) => table.isActive),
                // Joins too, so the chat can name one.
                ...combinations
                  .filter((join) => join.isActive)
                  .map(({ id, name, maxSeats }) => ({ id, name, capacity: maxSeats })),
              ]}
            />
          </div>
        )}
        {/* Bound at event time, not render time: onFormSubmit reads refs, which the React
            Compiler only allows from a handler (react-hooks/refs). */}
        <form id={formId} noValidate onSubmit={(e) => handleSubmit(onFormSubmit)(e)}>
          <Stack gap="lg">
            <div className={styles.header}>
              <FormChatToggle chat={chat} />
            </div>
            {offerNote && (
              <Text role="status" variant="caption" color="secondary">
                {offerNote}
              </Text>
            )}

            <Stack gap="md">
              <FilledField
                filled={filled("partySize")}
                label={t("timeline.walkInDialog.partySize")}
              >
                <Text
                  variant="label"
                  color="secondary"
                  id="walkin-party-size-label"
                  style={{ marginBottom: "var(--rialto-space-xs)" }}
                >
                  {t("timeline.walkInDialog.partySize")}
                </Text>
                <div
                  className={styles.partySizeRow}
                  role="group"
                  aria-labelledby="walkin-party-size-label"
                >
                  {PARTY_SIZE_OPTIONS.map((size) => (
                    <Button
                      key={size}
                      ref={partySize === size ? pressedRef : undefined}
                      variant={partySize === size ? "primary" : "secondary"}
                      size="md"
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
                    ref={otherSizeRef}
                    aria-label={t("timeline.walkInDialog.partySizeOther")}
                    placeholder={t("timeline.walkInDialog.partySizeOther")}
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

              <FilledField
                filled={filled("guestId") || filled("guestName")}
                label={t("timeline.walkInDialog.guestLabel")}
              >
                <GuestLookup
                  venueId={venueId}
                  label={t("timeline.walkInDialog.guestLabel")}
                  hint={t("timeline.walkInDialog.guestHint")}
                  placeholder={t("timeline.walkInDialog.guestPlaceholder")}
                  query={guestName}
                  picked={pickedGuest}
                  onPick={handlePick}
                  onClear={handleClear}
                  announce={announce}
                  disabled={isLoading}
                  {...register("guestName")}
                />
              </FilledField>
              {pickedGuest && (
                <GuestHistoryStrip guest={pickedGuest} mode="linked" onClear={handleClear} />
              )}

              {noTableFits ? (
                <Text variant="caption" color="secondary" id={noTableCaptionId}>
                  {t("timeline.walkInDialog.nothingFree", { size: partySize })}
                </Text>
              ) : (
                <>
                  <FilledField filled={filled("tableId")} label={t("timeline.walkInDialog.table")}>
                    <Select
                      ref={tableFieldRef}
                      label={t("timeline.walkInDialog.table")}
                      value={tableId}
                      onChange={setTableId}
                      disabled={isLoading}
                      options={tableOptions}
                    />
                  </FilledField>
                  {!tableId && (allPaused || takenTable) && (
                    <Text variant="caption" color="secondary" id={noTableCaptionId}>
                      {allPaused
                        ? t("timeline.walkInDialog.allPaused")
                        : t("hostStand.seat.taken", { table: takenTable?.name })}
                    </Text>
                  )}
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

            {failure && (
              <ErrorRetryBanner
                title={t("timeline.walkInDialog.failed")}
                error={failure.detail}
                details={failure.raw}
              />
            )}
          </Stack>
        </form>
      </div>
      <LiveStatus status={status} />
    </Dialog>
  );
}
