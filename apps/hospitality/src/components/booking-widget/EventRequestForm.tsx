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
import { EVENT_REQUEST_BUDGET_BANDS } from "@mbe/types/schemas";
import type { EventRequestBody } from "@mbe/types/schemas";
import { describeApiError } from "../../lib/describe-api-error.js";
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
}

type FieldKey = "name" | "email" | "date";
type FieldErrors = Partial<Record<FieldKey, string>>;
type Phase = "editing" | "sending" | "sent";

/** Server body field name to the form field it belongs under. */
const SERVER_FIELD: Readonly<Record<string, FieldKey>> = {
  guestName: "name",
  guestEmail: "email",
  requestedDate: "date",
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
}: EventRequestFormProps) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [dateInput, setDateInput] = useState<string | null>(null);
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

  const requestedDate = dateInput ?? date ?? "";

  const validate = useCallback((): FieldErrors => {
    const trimmedEmail = email.trim();
    return {
      ...(name.trim() === "" ? { name: t("bookingWidget.eventRequest.nameRequired") } : {}),
      ...(trimmedEmail === ""
        ? { email: t("bookingWidget.eventRequest.emailRequired") }
        : !isValidGuestEmail(trimmedEmail)
          ? { email: t("bookingWidget.eventRequest.emailInvalid") }
          : {}),
      ...(requestedDate === "" ? { date: t("bookingWidget.eventRequest.dateRequired") } : {}),
    };
  }, [name, email, requestedDate, t]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (phase === "sending") return;
      const errors = validate();
      setFieldErrors(errors);
      setSubmitError(null);
      if (errors.name) return nameRef.current?.focus();
      if (errors.email) return emailRef.current?.focus();
      if (errors.date) return dateRef.current?.focus();

      const body: EventRequestBody = {
        guestName: name.trim(),
        guestEmail: email.trim(),
        partySize,
        requestedDate,
        ...(phone.trim() ? { guestPhone: phone.trim() } : {}),
        ...(occasion.trim() ? { occasion: occasion.trim() } : {}),
        ...(budgetBand
          ? { budgetBand: budgetBand as (typeof EVENT_REQUEST_BUDGET_BANDS)[number] }
          : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      };
      setPhase("sending");
      try {
        await api.publicVenue.requestEvent(venueSlug, body);
        setSentTo(body.guestEmail);
        setPhase("sent");
      } catch (err) {
        setPhase("editing");
        const described = describeApiError(err, t);
        if (described.category === "rateLimited") {
          setSubmitError(t("bookingWidget.eventRequest.rateLimited"));
          return;
        }
        const serverErrors: FieldErrors = {};
        for (const field of serverFieldNames(err)) {
          const key = SERVER_FIELD[field];
          if (key === "name") serverErrors.name = t("bookingWidget.eventRequest.nameRequired");
          if (key === "email") serverErrors.email = t("bookingWidget.eventRequest.emailInvalid");
          if (key === "date") serverErrors.date = t("bookingWidget.eventRequest.dateRequired");
        }
        setFieldErrors(serverErrors);
        if (Object.keys(serverErrors).length === 0) {
          setSubmitError(t("bookingWidget.eventRequest.failed"));
        }
      }
    },
    [
      phase,
      validate,
      name,
      email,
      partySize,
      requestedDate,
      phone,
      occasion,
      budgetBand,
      notes,
      api,
      venueSlug,
      t,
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
          <Text className={styles.partySize}>
            {t("bookingWidget.eventRequest.partySize", { count: partySize })}
          </Text>

          {submitError && <Alert variant="error">{submitError}</Alert>}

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
            />
            <Input
              label={t("bookingWidget.eventRequest.phone")}
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              autoComplete="tel"
            />
            <Input
              ref={dateRef}
              label={t("bookingWidget.eventRequest.date")}
              required
              type="date"
              error={Boolean(fieldErrors.date)}
              hint={fieldErrors.date}
              value={requestedDate}
              onChange={(e) => setDateInput(e.target.value)}
            />
            <Input
              label={t("bookingWidget.eventRequest.occasion")}
              placeholder={t("bookingWidget.eventRequest.occasionPlaceholder")}
              value={occasion}
              onChange={(e) => setOccasion(e.target.value)}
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
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            <Button variant="primary" type="submit" disabled={phase === "sending"}>
              {phase === "sending"
                ? t("bookingWidget.eventRequest.submitting")
                : t("bookingWidget.eventRequest.submit")}
            </Button>
          </form>
        </>
      )}
    </div>
  );
}
