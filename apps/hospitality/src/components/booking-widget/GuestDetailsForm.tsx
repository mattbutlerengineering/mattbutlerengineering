import { useState, useEffect, useCallback, useId, useReducer, useRef } from "react";
import { useForm } from "react-hook-form";
import {
  GUEST_EMAIL_MAX_LENGTH,
  GUEST_NAME_MAX_LENGTH,
  GUEST_NOTES_MAX_LENGTH,
  GUEST_PHONE_MAX_LENGTH,
  isValidGuestPhone,
  type Occasion,
  type SeatingPreference,
  type TimeSlot,
  type ReservationHold,
} from "@mbe/types";
import {
  Input,
  Select,
  TextArea,
  Button,
  Alert,
  Text,
  Banner,
  Badge,
} from "@mattbutlerengineering/rialto";
import { fieldHintId } from "@mattbutlerengineering/rialto/hooks";
import { useTranslation } from "react-i18next";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { useGuestRecognition } from "../../hooks/useGuestRecognition.js";
import type { BookingWidgetApiClient } from "./PaymentStep.js";
import { isValidGuestEmail } from "./guest-email.js";
import styles from "./GuestDetailsForm.module.css";

export interface GuestDetails {
  name: string;
  email: string;
  phone: string;
  notes: string;
  occasion?: Occasion;
  seatingPreference?: SeatingPreference;
}

const OCCASION_VALUES: readonly Occasion[] = [
  "none",
  "birthday",
  "anniversary",
  "date_night",
  "business",
  "other",
];

const SEATING_PREFERENCE_VALUES: readonly SeatingPreference[] = [
  "no_preference",
  "booth",
  "patio",
  "bar",
  "window",
  "quiet",
];

function normalizedOccasion(value: Occasion): Occasion | undefined {
  return value === "none" ? undefined : value;
}

function normalizedSeatingPreference(value: SeatingPreference): SeatingPreference | undefined {
  return value === "no_preference" ? undefined : value;
}

export interface GuestDetailsFormProps {
  slot: TimeSlot;
  hold: ReservationHold | null;
  date: string;
  partySize: number;
  isLoading: boolean;
  error: string | null;
  onSubmit: (details: GuestDetails) => void;
  onBack?: () => void;
  venueSlug?: string;
  api: BookingWidgetApiClient;
  /**
   * Seeds the form fields on mount — e.g. what the guest already typed
   * before a hold expired and bounced them back to the time-slot step.
   * Omit for a blank form.
   */
  initialDetails?: GuestDetails;
  /**
   * Fired on every field edit so the caller can lift the details into
   * longer-lived state (survives this component unmounting on hold expiry).
   */
  onDetailsChange?: (details: GuestDetails) => void;
  /** IANA timezone to display the reservation summary time in; falls back to device-local (#4976). */
  venueTimezone?: string;
  /** The venue's required contact details (#13792). With neither, either one will do. */
  requireEmail?: boolean;
  requirePhone?: boolean;
  /**
   * The venue already has this guest on record (#13902): ask only for the required details it
   * lacks, and never for a name.
   */
  onlyMissing?: boolean;
}

/** "m:ss" left on the hold, or null once it has expired. */
function computeHoldTimeRemaining(hold: ReservationHold): string | null {
  const expiresAt = new Date(hold.expiresAt);
  const now = new Date();
  const diffMs = expiresAt.getTime() - now.getTime();
  if (diffMs <= 0) return null;
  const minutes = Math.floor(diffMs / 60000);
  const seconds = Math.floor((diffMs % 60000) / 1000);
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

/** Time left on a hold at which screen readers hear a single warning. */
const HOLD_WARNING_MS = 2 * 60_000;

/**
 * The hold threshold the guest is past, if any. Only these crossings are
 * announced; the per-second countdown is visual only, so a screen reader does
 * not talk over the form for the whole hold (#9996).
 */
function computeHoldThreshold(hold: ReservationHold): "warning" | "expired" | null {
  const diffMs = new Date(hold.expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return "expired";
  if (diffMs <= HOLD_WARNING_MS) return "warning";
  return null;
}

export function GuestDetailsForm({
  slot,
  hold,
  date,
  partySize,
  isLoading,
  error,
  onSubmit,
  onBack,
  venueSlug,
  api,
  initialDetails,
  onDetailsChange,
  venueTimezone,
  requireEmail = false,
  requirePhone = false,
  onlyMissing = false,
}: GuestDetailsFormProps) {
  const [nameInput, setNameInput] = useState(initialDetails?.name ?? "");
  const [email, setEmail] = useState(initialDetails?.email ?? "");
  const [phoneInput, setPhoneInput] = useState(initialDetails?.phone ?? "");
  const [notes, setNotes] = useState(initialDetails?.notes ?? "");
  const [occasion, setOccasion] = useState<Occasion>(initialDetails?.occasion ?? "none");
  const [seatingPreference, setSeatingPreference] = useState<SeatingPreference>(
    initialDetails?.seatingPreference ?? "no_preference"
  );
  const [nameEdited, setNameEdited] = useState(Boolean(initialDetails?.name));
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [emailBlurred, setEmailBlurred] = useState(false);
  const [phoneBlurred, setPhoneBlurred] = useState(false);
  const emailId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  // Force re-render every second so the hold countdown stays current
  const [, forceRender] = useReducer((c: number) => c + 1, 0);

  // useForm for noValidate pattern; handleSubmit not used because
  // recognition auto-fill requires render-time derivation of name
  useForm<GuestDetails>();

  const { result: recognition, recognize } = useGuestRecognition({
    venueSlug,
    api,
  });

  useEffect(() => {
    if (!hold) return;
    const interval = setInterval(forceRender, 1000);
    return () => clearInterval(interval);
  }, [hold]);

  // Render-time derivation: use recognition data only until user edits the field
  const name = nameEdited || !recognition?.firstName ? nameInput : recognition.firstName;
  const phone = phoneInput;

  const { t } = useTranslation();
  const format = useVenueFormat({ ianaTimezone: venueTimezone ?? "", currencyCode: "USD" });
  const holdTimeRemaining = hold
    ? (computeHoldTimeRemaining(hold) ?? t("bookingWidget.details.holdExpired"))
    : null;
  const holdThreshold = hold ? computeHoldThreshold(hold) : null;
  const holdAnnouncement =
    holdThreshold === "expired"
      ? t("bookingWidget.details.holdAnnounceExpired")
      : holdThreshold === "warning"
        ? t("bookingWidget.details.holdAnnounceTwoMinutes")
        : "";

  // Lift the current fields up to the caller (`useBookingFlow`'s reducer
  // state) on every edit, so they survive this form unmounting on hold
  // expiry. `patch` overrides the field that just changed; the others come
  // from the latest render's values.
  const notifyDetailsChange = useCallback(
    (patch: Partial<GuestDetails>) => {
      const nextOccasion = "occasion" in patch ? patch.occasion : normalizedOccasion(occasion);
      const nextSeating =
        "seatingPreference" in patch
          ? patch.seatingPreference
          : normalizedSeatingPreference(seatingPreference);
      onDetailsChange?.({
        name,
        email,
        phone,
        notes,
        ...patch,
        ...(nextOccasion ? { occasion: nextOccasion } : {}),
        ...(nextSeating ? { seatingPreference: nextSeating } : {}),
      });
    },
    [name, email, phone, notes, occasion, seatingPreference, onDetailsChange]
  );

  const formattedDate = format.formatLongDate(date);
  const formattedTime = format.formatTime(slot.time);

  // Errors show only after a submit attempt, then track the fields live.
  // Whitespace-only stays the "name required" error. A name past the public
  // API cap (the same `GUEST_NAME_MAX_LENGTH` on hold confirm and reservation
  // create) is a separate error. `maxLength` stops typing past the cap; this
  // check still rejects a restored draft that is already too long.
  const nameMissing = name.trim().length === 0;
  const nameTooLong = name.length > GUEST_NAME_MAX_LENGTH;
  const nameError = submitAttempted && (nameMissing || nameTooLong);
  // The address is validated and sent trimmed: the API rejects surrounding
  // whitespace, and a whitespace-only email means no email.
  const trimmedEmail = email.trim();
  const trimmedPhone = phone.trim();
  const eitherContact = !requireEmail && !requirePhone;
  const noContact = trimmedEmail.length === 0 && trimmedPhone.length === 0;
  const contactError = submitAttempted && eitherContact && noContact;
  const emailMissing = requireEmail && trimmedEmail.length === 0;
  const phoneMissing = requirePhone && trimmedPhone.length === 0;
  const emailRequiredError = submitAttempted && emailMissing;
  const phoneRequiredError = submitAttempted && phoneMissing;
  // A malformed address is flagged once the guest leaves the field (or
  // submits), never mid-keystroke, and clears as soon as it is fixed.
  const emailMalformed = trimmedEmail.length > 0 && !isValidGuestEmail(trimmedEmail);
  const emailFormatError = (emailBlurred || submitAttempted) && emailMalformed;
  const emailHint = contactError
    ? t("bookingWidget.details.contactHint")
    : emailRequiredError
      ? t("bookingWidget.details.emailRequired")
      : emailFormatError
        ? t("bookingWidget.details.emailInvalid")
        : undefined;
  // Same timing as the email check above.
  const phoneMalformed = trimmedPhone.length > 0 && !isValidGuestPhone(trimmedPhone);
  const phoneFormatError = (phoneBlurred || submitAttempted) && phoneMalformed;

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      setSubmitAttempted(true);
      if (!onlyMissing && (name.trim().length === 0 || name.length > GUEST_NAME_MAX_LENGTH)) {
        nameRef.current?.focus();
        return;
      }
      if ((eitherContact && noContact) || emailMissing || emailMalformed) {
        emailRef.current?.focus();
        return;
      }
      if (phoneMissing || phoneMalformed) {
        phoneRef.current?.focus();
        return;
      }
      const chosenOccasion = normalizedOccasion(occasion);
      const chosenSeating = normalizedSeatingPreference(seatingPreference);
      onSubmit({
        name,
        email: trimmedEmail,
        phone: trimmedPhone,
        notes,
        ...(chosenOccasion ? { occasion: chosenOccasion } : {}),
        ...(chosenSeating ? { seatingPreference: chosenSeating } : {}),
      });
    },
    [
      name,
      trimmedEmail,
      trimmedPhone,
      notes,
      occasion,
      seatingPreference,
      eitherContact,
      noContact,
      emailMissing,
      phoneMissing,
      emailMalformed,
      phoneMalformed,
      onSubmit,
      onlyMissing,
    ]
  );

  const handleEmailBlur = useCallback(
    (e: React.FocusEvent<HTMLInputElement>) => {
      setEmailBlurred(true);
      // The server rejects a malformed address, so asking it to recognize one
      // only produces a 400.
      const value = e.target.value.trim();
      if (isValidGuestEmail(value)) recognize(value);
    },
    [recognize]
  );

  return (
    <div className={styles.container}>
      {(onBack || (hold && holdTimeRemaining)) && (
        <div className={styles.topBar}>
          {onBack && (
            <Button variant="ghost" size="sm" onClick={onBack} type="button">
              {t("bookingWidget.back")}
            </Button>
          )}
          {hold && holdTimeRemaining && (
            <div className={styles.holdTimer}>
              {t("bookingWidget.details.holdExpires", { time: holdTimeRemaining })}
            </div>
          )}
        </div>
      )}
      {/* Always mounted while a hold exists so its text changes are announced;
          it changes only at the warning and expiry thresholds. */}
      {hold && (
        <div className={styles.holdAnnouncer} role="status" aria-live="polite">
          {holdAnnouncement}
        </div>
      )}

      {/* Reservation summary */}
      <div className={styles.summaryCard}>
        <Text className={styles.summaryTitle}>{t("bookingWidget.details.summaryTitle")}</Text>
        <div className={styles.summaryDetails}>
          <Text>{formattedDate}</Text>
          <Text>{formattedTime}</Text>
          <Text>{t("bookingWidget.guests", { count: partySize })}</Text>
        </div>
      </div>

      {error && (
        <Alert variant="error" title={t("alertTitle.bookingConfirmFailed")}>
          {error}
        </Alert>
      )}

      {recognition && (
        <Banner variant="accent">
          {t("bookingWidget.details.welcomeBack", {
            name: recognition.firstName,
            count: recognition.visitCount,
            ordinal: true,
          })}
          {recognition.hasPreferences && (
            <Badge variant="success" size="sm">
              {t("bookingWidget.details.preferencesOnFile")}
            </Badge>
          )}
        </Banner>
      )}

      <form noValidate onSubmit={handleSubmit} className={styles.form}>
        {!onlyMissing && (
          <Input
            ref={nameRef}
            label={t("bookingWidget.details.name")}
            required
            error={nameError}
            hint={
              !nameError
                ? undefined
                : nameMissing
                  ? t("bookingWidget.details.nameRequired")
                  : t("bookingWidget.details.nameTooLong", { max: GUEST_NAME_MAX_LENGTH })
            }
            maxLength={GUEST_NAME_MAX_LENGTH}
            value={name}
            onChange={(e) => {
              setNameInput(e.target.value);
              setNameEdited(true);
              notifyDetailsChange({ name: e.target.value });
            }}
            placeholder={t("bookingWidget.details.namePlaceholder")}
            autoComplete="name"
          />
        )}

        {/* The either-email-or-phone guidance is stated once: on Email while it
            is the error (Phone's invalid state then points at that text),
            otherwise on Phone. */}
        {(!onlyMissing || requireEmail) && (
          <Input
            ref={emailRef}
            id={emailId}
            label={t("bookingWidget.details.email")}
            required={requireEmail}
            error={contactError || emailRequiredError || emailFormatError}
            hint={emailHint}
            type="email"
            autoComplete="email"
            maxLength={GUEST_EMAIL_MAX_LENGTH}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              notifyDetailsChange({ email: e.target.value });
            }}
            onBlur={handleEmailBlur}
            placeholder={t("bookingWidget.details.emailPlaceholder")}
          />
        )}

        {(!onlyMissing || requirePhone) && (
          <Input
            ref={phoneRef}
            label={t("bookingWidget.details.phone")}
            required={requirePhone}
            error={contactError || phoneRequiredError || phoneFormatError}
            hint={
              contactError
                ? undefined
                : phoneRequiredError
                  ? t("bookingWidget.details.phoneRequired")
                  : phoneFormatError
                    ? t("bookingWidget.details.phoneInvalid")
                    : eitherContact
                      ? t("bookingWidget.details.contactHint")
                      : undefined
            }
            // fieldHintId is the id rialto's useField gives the hint region. Spread only
            // in the error state: rialto applies rest props after its own
            // wiring, so even an undefined value would drop Phone's own hint.
            {...(contactError ? { "aria-describedby": fieldHintId(emailId) } : {})}
            type="tel"
            autoComplete="tel"
            maxLength={GUEST_PHONE_MAX_LENGTH}
            value={phone}
            onChange={(e) => {
              setPhoneInput(e.target.value);
              notifyDetailsChange({ phone: e.target.value });
            }}
            onBlur={() => setPhoneBlurred(true)}
            placeholder={t("bookingWidget.details.phonePlaceholder")}
          />
        )}

        <Select
          label={t("reservations.occasion.label")}
          showOptional
          value={occasion}
          options={OCCASION_VALUES.map((value) => ({
            value,
            label: t(`reservations.occasion.${value}`),
          }))}
          onChange={(value) => {
            const next = value as Occasion;
            setOccasion(next);
            notifyDetailsChange({ occasion: normalizedOccasion(next) });
          }}
        />

        <Select
          label={t("reservations.seating.label")}
          showOptional
          value={seatingPreference}
          options={SEATING_PREFERENCE_VALUES.map((value) => ({
            value,
            label: t(`reservations.seating.${value}`),
          }))}
          onChange={(value) => {
            const next = value as SeatingPreference;
            setSeatingPreference(next);
            notifyDetailsChange({ seatingPreference: normalizedSeatingPreference(next) });
          }}
        />

        <TextArea
          label={t("bookingWidget.specialRequests.label")}
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value);
            notifyDetailsChange({ notes: e.target.value });
          }}
          rows={3}
          maxLength={GUEST_NOTES_MAX_LENGTH}
          placeholder={t("bookingWidget.details.requestsPlaceholder")}
        />

        <Button variant="primary" type="submit" disabled={isLoading}>
          {isLoading ? t("bookingWidget.details.confirming") : t("bookingWidget.details.complete")}
        </Button>
      </form>
    </div>
  );
}
