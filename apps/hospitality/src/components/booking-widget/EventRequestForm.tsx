import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Heading,
  Input,
  Select,
  Text,
  TextArea,
} from "@mattbutlerengineering/rialto";
import {
  EVENT_REQUEST_BUDGET_BANDS,
  EVENT_REQUEST_GUEST_EMAIL_MAX_LENGTH,
  EVENT_REQUEST_GUEST_NAME_MAX_LENGTH,
  EVENT_REQUEST_GUEST_PHONE_MAX_LENGTH,
  EVENT_REQUEST_NOTES_MAX_LENGTH,
  EVENT_REQUEST_OCCASION_MAX_LENGTH,
  eventEndMinute,
  isValidGuestPhone,
} from "@mbe/types/schemas";
import type { EventRequestBody } from "@mbe/types/schemas";
import { describeGuestApiError } from "../../lib/describe-api-error.js";
import type { BookingWidgetApiClient } from "./PaymentStep.js";
import { isValidGuestEmail } from "./guest-email.js";
import styles from "./EventRequestForm.module.css";

export interface EventRequestFormProps {
  api: BookingWidgetApiClient;
  venueSlug: string;
  partySize: number;
  /** The venue's maximum, named in the intro so the guest sees why they are here. */
  maxPartySize: number;
  /** The date picked in the selector, if any; the guest can still change it here. */
  date: string | null;
  /** Today at the venue, `YYYY-MM-DD`: nothing earlier can be requested. */
  today: string;
}

type FieldKey =
  "name" | "email" | "date" | "partySize" | "phone" | "notes" | "startTime" | "endTime";
type FieldErrors = Partial<Record<FieldKey, string>>;
type Phase = "editing" | "sending" | "sent";

/** Mirrors `EventRequestBodySchema.partySize` max in @mbe/types. */
const MAX_EVENT_PARTY_SIZE = 10_000;

/** Server body field name to the form field it belongs under. */
const SERVER_FIELD: Readonly<Record<string, FieldKey>> = {
  guestName: "name",
  guestEmail: "email",
  requestedDate: "date",
  partySize: "partySize",
  guestPhone: "phone",
  notes: "notes",
  startTime: "startTime",
  endTime: "endTime",
};

function serverFieldNames(error: unknown): string[] {
  const errors = (error as { problemDetails?: { errors?: unknown } } | null)?.problemDetails
    ?.errors;
  return typeof errors === "object" && errors !== null ? Object.keys(errors) : [];
}

export function EventRequestForm({
  api,
  venueSlug,
  partySize,
  maxPartySize,
  date,
  today,
}: EventRequestFormProps) {
  const { t, i18n } = useTranslation();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [partySizeDraft, setPartySizeDraft] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [dateInput, setDateInput] = useState<string | null>(null);
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [occasion, setOccasion] = useState("");
  const [budgetBand, setBudgetBand] = useState("");
  const [notes, setNotes] = useState("");
  const [phase, setPhase] = useState<Phase>("editing");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const partySizeRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const startTimeRef = useRef<HTMLInputElement>(null);
  const endTimeRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);

  const requestedDate = dateInput ?? date ?? "";
  // Follows the selector's size until the guest types their own here.
  const partySizeInput = partySizeDraft ?? String(partySize);
  const minPartySize = maxPartySize + 1;
  const enteredPartySize = /^\d+$/.test(partySizeInput.trim()) ? Number(partySizeInput) : NaN;

  const validate = useCallback((): FieldErrors => {
    const trimmedEmail = email.trim();
    const trimmedPhone = phone.trim();
    const partySizeOk =
      enteredPartySize >= minPartySize && enteredPartySize <= MAX_EVENT_PARTY_SIZE;
    const trimmedStart = startTime.trim();
    const trimmedEnd = endTime.trim();
    return {
      ...(partySizeOk
        ? {}
        : {
            partySize: t("bookingWidget.eventRequest.partySizeInvalid", {
              min: minPartySize,
              max: MAX_EVENT_PARTY_SIZE,
            }),
          }),
      ...(name.trim() === "" ? { name: t("bookingWidget.eventRequest.nameRequired") } : {}),
      ...(trimmedEmail === ""
        ? { email: t("bookingWidget.eventRequest.emailRequired") }
        : !isValidGuestEmail(trimmedEmail)
          ? { email: t("bookingWidget.eventRequest.emailInvalid") }
          : {}),
      ...(trimmedPhone !== "" && !isValidGuestPhone(trimmedPhone)
        ? { phone: t("bookingWidget.eventRequest.phoneInvalid") }
        : {}),
      ...(requestedDate === ""
        ? { date: t("bookingWidget.eventRequest.dateRequired") }
        : requestedDate < today
          ? { date: t("bookingWidget.eventRequest.datePast") }
          : {}),
      ...(trimmedEnd !== "" && trimmedStart === ""
        ? { startTime: t("bookingWidget.eventRequest.startTimeRequired") }
        : {}),
      ...(trimmedStart !== "" &&
      trimmedEnd !== "" &&
      eventEndMinute(trimmedStart, trimmedEnd) === null
        ? { endTime: t("bookingWidget.eventRequest.endTimeAfterStart") }
        : {}),
    };
  }, [
    name,
    email,
    phone,
    requestedDate,
    today,
    enteredPartySize,
    minPartySize,
    startTime,
    endTime,
    t,
  ]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (submittingRef.current || phase === "sending") return;
      const errors = validate();
      setFieldErrors(errors);
      setSubmitError(null);
      if (errors.name) return nameRef.current?.focus();
      if (errors.email) return emailRef.current?.focus();
      if (errors.partySize) return partySizeRef.current?.focus();
      if (errors.phone) return phoneRef.current?.focus();
      if (errors.date) return dateRef.current?.focus();
      if (errors.startTime) return startTimeRef.current?.focus();
      if (errors.endTime) return endTimeRef.current?.focus();

      const body: EventRequestBody = {
        guestName: name.trim(),
        guestEmail: email.trim(),
        partySize: enteredPartySize,
        requestedDate,
        ...(startTime.trim() ? { startTime: startTime.trim() } : {}),
        ...(endTime.trim() ? { endTime: endTime.trim() } : {}),
        ...(phone.trim() ? { guestPhone: phone.trim() } : {}),
        ...(occasion.trim() ? { occasion: occasion.trim() } : {}),
        ...(budgetBand
          ? { budgetBand: budgetBand as (typeof EVENT_REQUEST_BUDGET_BANDS)[number] }
          : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        locale: i18n.language,
      };
      submittingRef.current = true;
      setPhase("sending");
      try {
        await api.publicVenue.requestEvent(venueSlug, body);
        setSentTo(body.guestEmail);
        setPhase("sent");
      } catch (err) {
        setPhase("editing");
        const described = describeGuestApiError(err, t);
        if (described.category === "rateLimited") {
          setSubmitError(t("bookingWidget.eventRequest.rateLimited"));
          return;
        }
        const serverErrors: FieldErrors = {};
        for (const field of serverFieldNames(err)) {
          const key = SERVER_FIELD[field];
          if (key === "name") serverErrors.name = t("bookingWidget.eventRequest.nameRequired");
          if (key === "email") serverErrors.email = t("bookingWidget.eventRequest.emailInvalid");
          // The input only yields real dates, so a refused one has passed at the venue.
          if (key === "date") serverErrors.date = t("bookingWidget.eventRequest.datePast");
          if (key === "partySize") {
            serverErrors.partySize = t("bookingWidget.eventRequest.partySizeInvalid", {
              min: minPartySize,
              max: MAX_EVENT_PARTY_SIZE,
            });
          }
          if (key === "phone") serverErrors.phone = t("bookingWidget.eventRequest.phoneInvalid");
          if (key === "notes") serverErrors.notes = t("bookingWidget.eventRequest.notesInvalid");
          if (key === "startTime") {
            serverErrors.startTime = t("bookingWidget.eventRequest.startTimeRequired");
          }
          if (key === "endTime") {
            serverErrors.endTime = t("bookingWidget.eventRequest.endTimeAfterStart");
          }
        }
        setFieldErrors(serverErrors);
        if (Object.keys(serverErrors).length === 0) {
          setSubmitError(t("bookingWidget.eventRequest.failed"));
        }
      } finally {
        submittingRef.current = false;
      }
    },
    [
      phase,
      validate,
      name,
      email,
      enteredPartySize,
      minPartySize,
      requestedDate,
      startTime,
      endTime,
      phone,
      occasion,
      budgetBand,
      notes,
      api,
      venueSlug,
      t,
      i18n.language,
    ]
  );

  const budgetOptions = EVENT_REQUEST_BUDGET_BANDS.map((band) => ({
    value: band,
    label: t(`bookingWidget.eventRequest.budgetBands.${band}`),
  }));

  return (
    <div className={styles.container}>
      {/* Always mounted so the sent text is announced when it appears. */}
      <div role="status" aria-live="polite" className={styles.status}>
        {phase === "sent" && (
          <>
            <Heading level={3} size={5}>
              {t("bookingWidget.eventRequest.successHeading")}
            </Heading>
            <Text>{t("bookingWidget.eventRequest.successBody", { email: sentTo })}</Text>
          </>
        )}
      </div>

      {phase !== "sent" && (
        <>
          <Heading level={3} size={5}>
            {t("bookingWidget.eventRequest.heading")}
          </Heading>
          <Text className={styles.intro}>
            {t("bookingWidget.eventRequest.intro", { max: maxPartySize })}
          </Text>

          {submitError && (
            <Alert variant="error" title={t("alertTitle.eventRequestFailed")}>
              {submitError}
            </Alert>
          )}

          <form noValidate onSubmit={handleSubmit} className={styles.form}>
            <Input
              ref={nameRef}
              label={t("bookingWidget.eventRequest.name")}
              required
              error={Boolean(fieldErrors.name)}
              hint={fieldErrors.name}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              maxLength={EVENT_REQUEST_GUEST_NAME_MAX_LENGTH}
            />
            <Input
              ref={emailRef}
              label={t("bookingWidget.eventRequest.email")}
              required
              type="email"
              error={Boolean(fieldErrors.email)}
              hint={fieldErrors.email}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              maxLength={EVENT_REQUEST_GUEST_EMAIL_MAX_LENGTH}
            />
            <Input
              ref={partySizeRef}
              label={t("bookingWidget.eventRequest.partySize")}
              required
              type="number"
              inputMode="numeric"
              min={minPartySize}
              max={MAX_EVENT_PARTY_SIZE}
              error={Boolean(fieldErrors.partySize)}
              hint={fieldErrors.partySize}
              value={partySizeInput}
              onChange={(e) => setPartySizeDraft(e.target.value)}
            />
            <Input
              ref={phoneRef}
              label={t("bookingWidget.eventRequest.phone")}
              type="tel"
              error={Boolean(fieldErrors.phone)}
              hint={fieldErrors.phone}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              autoComplete="tel"
              maxLength={EVENT_REQUEST_GUEST_PHONE_MAX_LENGTH}
            />
            <Input
              ref={dateRef}
              label={t("bookingWidget.eventRequest.date")}
              required
              type="date"
              min={today}
              error={Boolean(fieldErrors.date)}
              hint={fieldErrors.date}
              value={requestedDate}
              onChange={(e) => setDateInput(e.target.value)}
            />
            <div className={styles.timeRow}>
              <Input
                ref={startTimeRef}
                label={t("bookingWidget.eventRequest.startTime")}
                type="time"
                error={Boolean(fieldErrors.startTime)}
                hint={fieldErrors.startTime}
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
              <Input
                ref={endTimeRef}
                label={t("bookingWidget.eventRequest.endTime")}
                type="time"
                error={Boolean(fieldErrors.endTime)}
                hint={fieldErrors.endTime}
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>
            <Input
              label={t("bookingWidget.eventRequest.occasion")}
              placeholder={t("bookingWidget.eventRequest.occasionPlaceholder")}
              value={occasion}
              onChange={(e) => setOccasion(e.target.value)}
              maxLength={EVENT_REQUEST_OCCASION_MAX_LENGTH}
            />
            <Select
              label={t("bookingWidget.eventRequest.budget")}
              placeholder={t("bookingWidget.eventRequest.budgetPlaceholder")}
              options={budgetOptions}
              value={budgetBand}
              onChange={setBudgetBand}
            />
            <TextArea
              label={t("bookingWidget.eventRequest.notes")}
              rows={3}
              error={Boolean(fieldErrors.notes)}
              hint={fieldErrors.notes}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={EVENT_REQUEST_NOTES_MAX_LENGTH}
            />
            <Button
              variant="primary"
              type="submit"
              isLoading={phase === "sending"}
              loadingText={t("bookingWidget.eventRequest.submitting")}
            >
              {t("bookingWidget.eventRequest.submit")}
            </Button>
          </form>
        </>
      )}
    </div>
  );
}
