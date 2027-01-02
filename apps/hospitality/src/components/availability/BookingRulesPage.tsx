import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Input, Stack, Text } from "@mattbutlerengineering/rialto";
import { useVenue } from "../../contexts/VenueContext.js";
import { useBookingRulesUndo } from "../../hooks/useBookingRulesUndo.js";
import { useUpdateVenue } from "../../hooks/useVenues.js";
import { useFocusAfter } from "../../hooks/useFocusAfter.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { PageBody } from "../PageBody.js";
import { PageHeader } from "../PageHeader.js";
import { FilledField } from "../form-chat/FilledField.js";
import { FormChatPanel } from "../form-chat/FormChatPanel.js";
import { FormChatToggle } from "../form-chat/FormChatToggle.js";
import { useFormChat } from "../form-chat/useFormChat.js";
import layoutStyles from "../form-chat/FormChatPageLayout.module.css";
import chatStyles from "../form-chat/FormChatPanel.module.css";
import { createBookingRulesChatAdapter } from "./booking-rules-chat-adapter.js";
import {
  invalidBookingRules,
  toBookingRulesForm,
  UNSET_BOOKING_LENGTH,
  UNSET_LARGEST_PARTY,
  bookingRulesPatch,
  type BookingRulesField,
  type BookingRulesForm,
} from "./booking-rules.js";
import { useDraftGuard } from "./use-draft-guard.js";
import { ContactRulesCard } from "./ContactRulesCard.js";
import { DepositPolicyCard } from "./DepositPolicyCard.js";
import styles from "./ScheduleFormParts.module.css";

export interface BookingRulesPageProps {
  /** Leaves the page's address. With an unsaved change the leave guard asks first. */
  readonly onClose: () => void;
}

/**
 * Availability → Booking rules: how far ahead guests can book, the least notice they must give,
 * the largest party that can book online and how long a booking lasts. Onboarding asked once; this is where a Manager
 * changes them afterwards. An empty field means "not set" and says what then applies.
 *
 * A save offers Undo for 10 seconds (`useBookingRulesUndo`); nothing here reaches History.
 */
export function BookingRulesPage({ onClose }: BookingRulesPageProps) {
  const { t } = useTranslation();
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);
  const { selectedVenue, selectedVenueId } = useVenue();
  const update = useUpdateVenue();
  const offerUndo = useBookingRulesUndo();
  // What the form is compared with: the stored rules on open, then the rules last saved.
  const [saved, setSaved] = useState(() => toBookingRulesForm(selectedVenue?.settings));
  const [form, setForm] = useState<BookingRulesForm>(saved);
  const [failure, setFailure] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [depositDirty, setDepositDirty] = useState(false);
  const [contactDirty, setContactDirty] = useState(false);
  const savingRef = useRef(false);

  const [seededVenueId, setSeededVenueId] = useState(selectedVenueId);
  if (selectedVenueId !== seededVenueId) {
    const next = toBookingRulesForm(selectedVenue?.settings);
    setSeededVenueId(selectedVenueId);
    setSaved(next);
    setForm(next);
    setFailure(null);
    setLeaving(false);
    setDepositDirty(false);
    setContactDirty(false);
  }
  const invalid = invalidBookingRules(form);
  const chatAdapter = createBookingRulesChatAdapter({ form, t, setForm });
  const chat = useFormChat(chatAdapter, selectedVenueId);
  const showChat = chat.available && chat.open && selectedVenueId !== null;
  // The page widens to hold the chat beside the form.
  const width = showChat ? "full" : "form";
  const rulesDirty = (Object.keys(form) as BookingRulesField[]).some((k) => form[k] !== saved[k]);
  const cardDirty = depositDirty || contactDirty;
  const dirty = rulesDirty || cardDirty;

  /** Saves the draft and offers Undo; false when nothing was saved, with the reason shown. */
  const save = async (): Promise<boolean> => {
    if (!selectedVenueId || invalid.length > 0 || savingRef.current) return false;
    savingRef.current = true;
    setFailure(null);
    // The values this save replaces, which Undo puts back.
    const previous = toBookingRulesForm(selectedVenue?.settings);
    try {
      await update.mutateAsync({
        venueId: selectedVenueId,
        data: { settingsPatch: bookingRulesPatch(selectedVenue?.settings, form) },
      });
    } catch (error) {
      setFailure(describeApiError(error).detail);
      return false;
    } finally {
      savingRef.current = false;
    }
    offerUndo({ venueId: selectedVenueId, previous });
    return true;
  };

  // Save is offered only while the draft can be saved: a refused save would close the prompt with
  // nothing saved and nothing said.
  const guard = useDraftGuard({
    dirty,
    title: t("availabilitySchedules.discard.title"),
    onSave: rulesDirty && !cardDirty && invalid.length === 0 ? save : undefined,
  });

  const saveAndClose = async () => {
    if (!(await save())) return;
    setSaved(form);
    setLeaving(true);
  };
  // After the commit that made the draft clean, so the leave guard has stood down by then.
  useEffect(() => {
    if (leaving) onClose();
  }, [leaving, onClose]);

  const field = (key: BookingRulesField, label: string, placeholder: string, hint: string) => {
    // A window with no cap is its own problem, not a range error.
    const invalidKey =
      key === "pacingCovers" && form.pacingCovers.trim() === "" ? "pacingNeedsCap" : key;
    return (
      <FilledField filled={chat.marks.isFilled(key)} label={label}>
        <Input
          type="number"
          inputMode="numeric"
          label={label}
          value={form[key]}
          placeholder={placeholder}
          error={invalid.includes(key)}
          hint={invalid.includes(key) ? t(`availability.bookingRules.invalid.${invalidKey}`) : hint}
          showOptional
          onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        />
      </FilledField>
    );
  };

  return (
    <>
      <PageHeader
        title={t("availability.bookingRules.title")}
        description={t("availability.bookingRules.description")}
        aside={chat.available ? <FormChatToggle chat={chat} /> : undefined}
        asideBesideTitle
        width={width}
      />
      <PageBody width={width} data-testid="booking-rules-page">
        <div className={showChat ? layoutStyles.twoColumn : undefined}>
          {selectedVenueId !== null && (
            <div className={showChat ? chatStyles.column : undefined}>
              <FormChatPanel
                chat={chat}
                adapter={chatAdapter}
                venueId={selectedVenueId}
                tables={[]}
              />
            </div>
          )}
          <Stack gap="md">
            {failure && (
              <Alert variant="error" title={t("availability.bookingRules.saveError")}>
                {failure}
              </Alert>
            )}
            {field(
              "daysAhead",
              t("availability.bookingRules.daysAhead"),
              t("availability.bookingRules.noLimit"),
              t("availability.bookingRules.daysAheadHint")
            )}
            {field(
              "noticeHours",
              t("availability.bookingRules.noticeHours"),
              t("availability.bookingRules.noNotice"),
              t("availability.bookingRules.noticeHoursHint")
            )}
            {field(
              "largestParty",
              t("availability.bookingRules.largestParty"),
              t("availability.bookingRules.partyDefault", { count: UNSET_LARGEST_PARTY }),
              t("availability.bookingRules.largestPartyHint")
            )}
            {field(
              "bookingLength",
              t("availability.bookingRules.bookingLength"),
              String(UNSET_BOOKING_LENGTH),
              t("availability.bookingRules.bookingLengthHint")
            )}
            {field(
              "pacingCovers",
              t("availability.bookingRules.pacingCovers"),
              t("availability.bookingRules.noLimit"),
              t("availability.bookingRules.pacingCoversHint")
            )}
            {field(
              "pacingMinutes",
              t("availability.bookingRules.pacingMinutes"),
              t("availability.bookingRules.pacingMinutesDefault"),
              t("availability.bookingRules.pacingMinutesHint")
            )}
            <Text variant="caption" color="secondary">
              {t("availabilityHub.bookingRules.notInHistory")}
            </Text>
          </Stack>
        </div>
        <div className={styles.footer}>
          <Button variant="secondary" onClick={onClose}>
            {t("availabilitySchedules.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={!rulesDirty || invalid.length > 0}
            isLoading={update.isPending}
            onClick={() => void saveAndClose()}
          >
            {t("availabilitySchedules.save")}
          </Button>
        </div>
        <ContactRulesCard key={`contact-${selectedVenueId}`} onDirtyChange={setContactDirty} />
        <DepositPolicyCard key={selectedVenueId ?? "none"} onDirtyChange={setDepositDirty} />
      </PageBody>
      {/* After the page, so its prompt opens above it. */}
      {guard.element}
    </>
  );
}
