import { useState, useCallback, useEffect, useId, useRef } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Button, Select, Stack, Text, Heading } from "@mattbutlerengineering/rialto";
import { useEscapeKey, useFocusTrap } from "@mattbutlerengineering/rialto/hooks";
import type { Guest, Occasion, SeatingPreference, Table, WalkInRequest } from "@mbe/types";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { LiveStatus } from "../LiveStatus.js";
import { GuestLookup } from "../crm/GuestLookup.js";
import { GuestHistoryStrip } from "../crm/GuestHistoryStrip.js";
import { pickAnnouncement } from "../crm/guest-lookup-rows.js";
import { UNLESS_COVERED, useFocusAfter } from "../../hooks/useFocusAfter.js";
import { useStatusMessage } from "../../hooks/useStatusMessage.js";
import { describeApiError, type ApiErrorDescription } from "../../lib/describe-api-error.js";
import { tablesThatFit } from "../../utils/seating.js";
import { OccasionSeatingFields } from "../reservations/OccasionSeatingFields.js";
import { useApiClient } from "../../hooks/useApiClient.js";
import { FilledField } from "../form-chat/FilledField.js";
import { FormChatPanel } from "../form-chat/FormChatPanel.js";
import { FormChatToggle } from "../form-chat/FormChatToggle.js";
import { useFormChat } from "../form-chat/useFormChat.js";
import { createWalkInChatAdapter } from "./walk-in-chat-adapter.js";
import styles from "./WalkInDialog.module.css";

interface WalkInDialogProps {
  tables: Table[];
  venueId: string;
  /** Rejects on failure — the dialog owns showing it (architecture § Dialog contracts). */
  onConfirm: (data: WalkInRequest) => Promise<void>;
  onClose: () => void;
}

interface WalkInFormData {
  guestName: string;
}

const PARTY_SIZE_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8];

function findBestTable(tables: Table[], partySize: number): string {
  return tablesThatFit(tables, partySize)[0]?.id ?? "";
}

/**
 * Seat a walk-up in under five taps (ux.md Screen 3). The dialog owns its failure and nothing
 * else: a rejected `onConfirm` becomes an `ErrorRetryBanner` above the actions, the button returns
 * to rest, the values stay, and focus lands where the retry is — Seat now, or the Table control
 * when the server says the form is the problem. Focus return on close is the page's
 * (`useFocusAfter`, captured at event time), so there is no restore code here.
 */
export function WalkInDialog({ tables, venueId, onConfirm, onClose }: WalkInDialogProps) {
  const { t } = useTranslation();
  const api = useApiClient();
  // Guests the chat's validation resolved, so its commit can hand the same one to `handlePick`.
  const [chatGuestCache] = useState(() => new Map<string, Guest>());
  const [partySize, setPartySize] = useState(2);
  const [tableId, setTableId] = useState<string>(() => findBestTable(tables, 2));
  const [occasion, setOccasion] = useState<Occasion>("none");
  const [seatingPreference, setSeatingPreference] = useState<SeatingPreference>("no_preference");
  const [isLoading, setIsLoading] = useState(false);
  const [failure, setFailure] = useState<ApiErrorDescription | null>(null);
  // The picked returning guest. Nothing here gates seating: no pick, no `guestId`, same payload
  // as before the lookup existed.
  const [pickedGuest, setPickedGuest] = useState<Guest | null>(null);
  const { status, announce } = useStatusMessage();

  const panelRef = useRef<HTMLDivElement>(null);
  const pressedRef = useRef<HTMLButtonElement>(null);
  const tableFieldRef = useRef<HTMLDivElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const noTableCaptionId = useId();
  const { focusAfter } = useFocusAfter();

  useFocusTrap(panelRef, true);
  // Declared after the trap so it runs after it: initial focus is the pressed party-size control,
  // not the trap's first focusable. StrictMode re-runs both effects in the same order.
  useEffect(() => {
    pressedRef.current?.focus();
  }, []);
  // A save in flight can only be left when it ends: closing now would hide a failure.
  const dismiss = () => {
    if (!isLoading) onClose();
  };
  useEscapeKey(dismiss, true);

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

  const availableTables = tablesThatFit(tables, partySize);
  const noTableFits = availableTables.length === 0;

  const tableOptions = availableTables.map((table) => ({
    value: table.id,
    label: t("timeline.walkInDialog.tableOption", { name: table.name, capacity: table.capacity }),
  }));

  const handlePartySizeChange = useCallback(
    (size: number) => {
      setPartySize(size);
      setTableId(findBestTable(tables, size));
    },
    [tables]
  );

  const chatAdapter = createWalkInChatAdapter({
    tables,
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
  const filled = chat.marks.isFilled;
  const showChat = chat.open || chat.asideReason !== undefined;

  const onFormSubmit = async (data: WalkInFormData) => {
    // Invariant: `tableId` is empty exactly when no table fits, and Seat now is disabled then.
    if (!tableId) return;

    setIsLoading(true);
    setFailure(null);
    try {
      await onConfirm({
        partySize,
        tableId,
        venueId,
        guestName: data.guestName.trim() || undefined,
        ...(pickedGuest ? { guestId: pickedGuest.id } : {}),
        ...(occasion !== "none" ? { occasion } : {}),
        ...(seatingPreference !== "no_preference" ? { seatingPreference } : {}),
      });
    } catch (err) {
      const description = describeApiError(err);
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
      setIsLoading(false);
    }
  };

  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) dismiss();
  };

  return (
    // Escape is handled globally via useEscapeKey; this backdrop click is a
    // pointer-only affordance equivalent to the Cancel button already in the dialog.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
    <div className={styles.overlay} onClick={handleOverlayClick}>
      <div
        ref={panelRef}
        className={chat.open ? `${styles.dialog} ${styles.dialogWithChat}` : styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="walkin-dialog-title"
      >
        {showChat && (
          <div className={styles.chatColumn}>
            <FormChatPanel
              chat={chat}
              adapter={chatAdapter}
              venueId={venueId}
              tables={tables.filter((table) => table.isActive)}
            />
          </div>
        )}
        {/* Bound at event time, not render time: onFormSubmit reads refs, which the React
            Compiler only allows from a handler (react-hooks/refs). */}
        <form noValidate onSubmit={(e) => handleSubmit(onFormSubmit)(e)}>
          <Stack gap="lg">
            <div className={styles.header}>
              <Heading id="walkin-dialog-title">{t("timeline.walkInDialog.title")}</Heading>
              <FormChatToggle chat={chat} />
            </div>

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
                      onClick={() => handlePartySizeChange(size)}
                      disabled={isLoading}
                      aria-pressed={partySize === size}
                    >
                      {size}
                    </Button>
                  ))}
                </div>
              </FilledField>

              {noTableFits ? (
                <Text variant="caption" color="secondary" id={noTableCaptionId}>
                  {t("timeline.walkInDialog.nothingFree", { size: partySize })}
                </Text>
              ) : (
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
              )}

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

              <FilledField
                filled={filled("occasion") || filled("seatingPreference")}
                label={t("reservations.occasion.label")}
              >
                <OccasionSeatingFields
                  occasion={occasion}
                  seatingPreference={seatingPreference}
                  onOccasionChange={setOccasion}
                  onSeatingPreferenceChange={setSeatingPreference}
                  disabled={isLoading}
                />
              </FilledField>
            </Stack>

            {failure && (
              <ErrorRetryBanner
                title={t("timeline.walkInDialog.failed")}
                error={failure.detail}
                details={failure.raw}
              />
            )}

            <div className={styles.actions}>
              <Button variant="secondary" type="button" onClick={onClose} disabled={isLoading}>
                {t("timeline.walkInDialog.cancel")}
              </Button>
              <Button
                ref={submitRef}
                variant="primary"
                type="submit"
                isLoading={isLoading}
                disabled={noTableFits}
                aria-describedby={noTableFits ? noTableCaptionId : undefined}
                loadingText={t("timeline.walkInDialog.seating")}
              >
                {t("timeline.walkInDialog.seatNow")}
              </Button>
            </div>
          </Stack>
        </form>
        <LiveStatus status={status} />
      </div>
    </div>
  );
}
