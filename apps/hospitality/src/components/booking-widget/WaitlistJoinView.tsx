import { useState, useCallback, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  GUEST_NAME_MAX_LENGTH,
  GUEST_PHONE_MAX_LENGTH,
  SLOT_ALERT_GUEST_EMAIL_MAX_LENGTH,
  isValidGuestPhone,
  type PublicOpenHours,
  type SlotAlertResponse,
} from "@mbe/types";
import {
  Button,
  Input,
  Alert,
  Text,
  Heading,
  Checkbox,
  Select,
} from "@mattbutlerengineering/rialto";
import { ApiClientError } from "@mbe/api-client";
import { describeGuestApiError } from "../../lib/describe-api-error.js";
import { manageSlotAlertUrl } from "../../lib/host-brand.js";
import { isValidGuestEmail } from "./guest-email.js";
import { useTranslation } from "react-i18next";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { useNow } from "../../hooks/useNow.js";
import { venueDate } from "../../utils/service-day.js";
import type { BookingWidgetApiClient } from "./PaymentStep.js";
import styles from "./WaitlistJoinView.module.css";

export interface WaitlistJoinedResult {
  statusToken: string;
  position: number;
  estimatedWaitMinutes: number | null;
}

export interface WaitlistJoinViewProps {
  /** Date-only string (YYYY-MM-DD) the guest searched. No time slot is known on the waitlist path. */
  requestedDate: string;
  partySize: number;
  /** Server-supplied estimate; omitted when none is known (never invent one). */
  estimatedWaitMinutes?: number;
  venueSlug: string;
  venueId: string;
  /** Venue IANA timezone so future-date detection matches the venue's calendar day (#12877). */
  venueTimezone?: string;
  api: BookingWidgetApiClient;
  onJoined: (result: WaitlistJoinedResult) => void;
  /** Called when a future-date SlotAlert subscription succeeds (#12877). */
  onSlotAlertCreated?: (result: SlotAlertResponse) => void;
  /** False or missing means the deployment cannot text, so a slot alert needs an email (#14089). */
  smsEnabled?: boolean;
  onBack: () => void;
}

const SLOT_ALERT_WINDOWS = [
  { id: "day", startMin: 0, endMin: 17 * 60, labelKey: "bookingWidget.slotAlert.windowDay" },
  {
    id: "early",
    startMin: 17 * 60,
    endMin: 19 * 60,
    labelKey: "bookingWidget.slotAlert.windowEarly",
  },
  {
    id: "prime",
    startMin: 19 * 60,
    endMin: 21 * 60,
    labelKey: "bookingWidget.slotAlert.windowPrime",
  },
  {
    id: "late",
    startMin: 21 * 60,
    endMin: 23 * 60,
    labelKey: "bookingWidget.slotAlert.windowLate",
  },
  { id: "any", startMin: 17 * 60, endMin: 23 * 60, labelKey: "bookingWidget.slotAlert.windowAny" },
  { id: "allDay", startMin: 0, endMin: 24 * 60, labelKey: "bookingWidget.slotAlert.windowAllDay" },
] as const;

type SlotAlertWindowId = (typeof SLOT_ALERT_WINDOWS)[number]["id"];

/** The windows a table could open in, given that day's hours; all of them when hours are unknown. */
function windowsFor(hours: PublicOpenHours["windows"] | undefined) {
  if (!hours || hours.length === 0) return [...SLOT_ALERT_WINDOWS];
  const open = SLOT_ALERT_WINDOWS.filter((w) =>
    hours.some((h) => h.from < w.endMin && h.to > w.startMin)
  );
  if (open.length === 0) return [...SLOT_ALERT_WINDOWS];
  const has = (id: SlotAlertWindowId) => open.some((w) => w.id === id);
  const evenings = (["early", "prime", "late"] as const).filter(has).length;
  // Only "any time" reaches a table after 11 PM, and past midnight (#14638).
  const lateNight = hours.some((h) => h.to > 23 * 60);
  // A wider window is otherwise a choice of its own only when it covers more than one of the others.
  return open.filter(
    (w) =>
      !(w.id === "any" && evenings < 2) &&
      !(w.id === "allDay" && !lateNight && !(has("day") && has("any")))
  );
}

type SlotAlertWindowLabelKey = (typeof SLOT_ALERT_WINDOWS)[number]["labelKey"];

export function formatSlotAlertWindow(
  windowStartMin: number,
  windowEndMin: number,
  t: (key: SlotAlertWindowLabelKey) => string,
  formatLocalTime: (hhmm: string) => string
): string {
  const preset = SLOT_ALERT_WINDOWS.find(
    (w) => w.startMin === windowStartMin && w.endMin === windowEndMin
  );
  if (preset) return t(preset.labelKey);
  // A window may end at 1440, which is midnight.
  const formatMin = (min: number) =>
    formatLocalTime(`${Math.floor(min / 60) % 24}:${String(min % 60).padStart(2, "0")}`);
  return `${formatMin(windowStartMin)} – ${formatMin(windowEndMin)}`;
}

export function WaitlistJoinView({
  requestedDate,
  partySize,
  estimatedWaitMinutes,
  venueSlug,
  venueId,
  venueTimezone,
  api,
  onJoined,
  onSlotAlertCreated,
  smsEnabled = false,
  onBack,
}: WaitlistJoinViewProps) {
  const { t, i18n } = useTranslation();
  const format = useVenueFormat({ ianaTimezone: venueTimezone ?? "", currencyCode: "USD" });
  const now = useNow();
  // #12877 P0 fix: future dates must NEVER enroll a guest into tonight's walk-in WaitlistEntry
  // queue. Switch to date-specific SlotAlert ("Notify me if a table opens") when requestedDate
  // is after today in the venue's timezone.
  const isFutureDate = requestedDate > venueDate(now, venueTimezone);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [windowId, setWindowId] = useState<SlotAlertWindowId | null>(null);
  const [notificationConsent, setNotificationConsent] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const consentRef = useRef<HTMLDivElement>(null);
  const submittingRef = useRef(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [createdAlert, setCreatedAlert] = useState<SlotAlertResponse | null>(null);

  const formattedDate = format.formatLongDate(requestedDate);

  const { data: openHours } = useQuery({
    queryKey: ["publicVenueOpenHours", venueSlug, requestedDate],
    queryFn: async () => {
      const days = await api.availability.getOpenHours(venueSlug, {
        from: requestedDate,
        to: requestedDate,
      });
      return days.find((day) => day.date === requestedDate)?.windows ?? [];
    },
    enabled: isFutureDate,
    retry: false,
  });
  const windowOptions = windowsFor(openHours);
  const chosenWindow =
    windowOptions.find((w) => w.id === windowId) ??
    // Picked before the hours arrived: stay as wide as the day allows.
    windowOptions.find((w) => windowId === "allDay" && w.id === "any") ??
    windowOptions.find((w) => w.id === "prime") ??
    windowOptions[0]!;

  // Walk-in waitlist validation (today only)
  const nameError =
    submitAttempted && name.trim().length === 0 ? t("bookingWidget.waitlist.nameRequired") : null;
  const walkInPhoneError = !submitAttempted
    ? null
    : phone.trim().length === 0
      ? t(
          smsEnabled
            ? "bookingWidget.waitlist.phoneRequired"
            : "bookingWidget.waitlist.phoneRequiredNoSms"
        )
      : !isValidGuestPhone(phone)
        ? t("bookingWidget.waitlist.invalidPhone")
        : null;
  const walkInEmailError =
    submitAttempted && email.trim().length > 0 && !isValidGuestEmail(email.trim())
      ? t("bookingWidget.waitlist.invalidEmail")
      : null;

  // Future-date SlotAlert validation (email or phone required)
  const trimmedEmail = email.trim();
  const trimmedPhone = phone.trim();
  const hasAnyContact = smsEnabled
    ? trimmedEmail.length > 0 || trimmedPhone.length > 0
    : trimmedEmail.length > 0;
  const alertEmailError = !submitAttempted
    ? null
    : !hasAnyContact
      ? t(
          smsEnabled
            ? "bookingWidget.slotAlert.contactRequired"
            : "bookingWidget.slotAlert.emailRequired"
        )
      : trimmedEmail.length > 0 && !isValidGuestEmail(trimmedEmail)
        ? t("bookingWidget.slotAlert.invalidEmail")
        : null;
  const alertPhoneError =
    submitAttempted && trimmedPhone.length > 0 && !isValidGuestPhone(trimmedPhone)
      ? t("bookingWidget.waitlist.invalidPhone")
      : null;
  const alertConsentError =
    submitAttempted && !notificationConsent ? t("bookingWidget.slotAlert.consentRequired") : null;

  const handleWalkInSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (submittingRef.current) return;
      setSubmitAttempted(true);
      setSubmitError(null);

      if (name.trim().length === 0) {
        nameRef.current?.focus();
        return;
      }
      if (!isValidGuestPhone(phone)) {
        phoneRef.current?.focus();
        return;
      }
      const cleanEmail = email.trim();
      if (cleanEmail && !isValidGuestEmail(cleanEmail)) {
        emailRef.current?.focus();
        return;
      }

      submittingRef.current = true;
      setIsLoading(true);
      try {
        const result = await api.publicVenue.joinWaitlist(venueSlug, {
          venueId,
          partySize,
          guestName: name.trim(),
          guestPhone: phone.trim(),
          ...(cleanEmail ? { guestEmail: cleanEmail } : {}),
          locale: i18n.language,
        });
        onJoined(result);
      } catch (err) {
        setSubmitError(
          err instanceof ApiClientError && err.statusCode === 409
            ? t("bookingWidget.waitlist.closed")
            : describeGuestApiError(err, t).detail
        );
      } finally {
        submittingRef.current = false;
        setIsLoading(false);
      }
    },
    [name, phone, email, venueId, venueSlug, partySize, api, onJoined, t, i18n.language]
  );

  const handleSlotAlertSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setSubmitAttempted(true);
    setSubmitError(null);

    if (name.trim().length === 0) {
      nameRef.current?.focus();
      return;
    }
    const cleanEmail = email.trim();
    const cleanPhone = phone.trim();
    if (!cleanEmail && (!smsEnabled || !cleanPhone)) {
      emailRef.current?.focus();
      return;
    }
    if (cleanEmail && !isValidGuestEmail(cleanEmail)) {
      emailRef.current?.focus();
      return;
    }
    if (cleanPhone && !isValidGuestPhone(cleanPhone)) {
      phoneRef.current?.focus();
      return;
    }
    if (!notificationConsent) {
      consentRef.current?.querySelector("input")?.focus();
      return;
    }

    submittingRef.current = true;
    setIsLoading(true);
    try {
      const result = await api.publicVenue.createSlotAlert(venueSlug, {
        date: requestedDate,
        windowStartMin: chosenWindow.startMin,
        windowEndMin: chosenWindow.endMin,
        partySize,
        guestName: name.trim(),
        notificationConsentAt: new Date().toISOString(),
        ...(cleanEmail ? { guestEmail: cleanEmail } : {}),
        ...(cleanPhone ? { guestPhone: cleanPhone } : {}),
        locale: i18n.language,
      });
      if (onSlotAlertCreated) {
        onSlotAlertCreated(result);
      } else {
        setCreatedAlert(result);
      }
    } catch (err) {
      setSubmitError(describeGuestApiError(err, t).detail);
    } finally {
      submittingRef.current = false;
      setIsLoading(false);
    }
  };

  if (isFutureDate && createdAlert) {
    const windowLabel = formatSlotAlertWindow(
      createdAlert.windowStartMin,
      createdAlert.windowEndMin,
      t,
      format.formatLocalTime
    );
    return (
      <div className={styles.container}>
        <div className={styles.noAvailability}>
          <Heading level={3} size={5} className={styles.noAvailabilityHeading}>
            {t("bookingWidget.slotAlert.confirmedHeading")}
          </Heading>
          <Text className={styles.noAvailabilityDetail}>
            {t("bookingWidget.slotAlert.confirmedDetail", {
              date: formattedDate,
              window: windowLabel,
            })}
          </Text>
          <Text className={styles.noAvailabilityDetail}>
            {t("bookingWidget.slotAlert.noGuaranteeNote")}
          </Text>
        </div>
        {createdAlert.manageToken && (
          <a
            className={styles.manageLink}
            href={manageSlotAlertUrl(venueSlug, createdAlert.manageToken)}
          >
            {t("bookingWidget.slotAlert.manageLink")}
          </a>
        )}
        <Button variant="primary" type="button" onClick={onBack}>
          {t("bookingWidget.slotAlert.browseOtherDates")}
        </Button>
      </div>
    );
  }

  if (isFutureDate) {
    return (
      <div className={styles.container}>
        <div className={styles.topBar}>
          <Button variant="ghost" size="sm" onClick={onBack} type="button">
            {t("bookingWidget.back")}
          </Button>
        </div>

        <div className={styles.noAvailability}>
          <Heading level={3} size={5} className={styles.noAvailabilityHeading}>
            {t("bookingWidget.slotAlert.heading")}
          </Heading>
          <Text className={styles.noAvailabilityDetail}>
            {t("bookingWidget.waitlist.noTablesDetail", { date: formattedDate, count: partySize })}
          </Text>
          <Text className={styles.noAvailabilityDetail}>
            {t("bookingWidget.slotAlert.noGuaranteeNote")}
          </Text>
        </div>

        {submitError && (
          <Alert variant="error" title={t("bookingWidget.slotAlert.failedTitle")}>
            {submitError}
          </Alert>
        )}

        <form noValidate onSubmit={handleSlotAlertSubmit} className={styles.form}>
          <Text className={styles.formHeading}>
            {t("bookingWidget.slotAlert.prompt", { date: formattedDate })}
          </Text>

          <Select
            label={t("bookingWidget.slotAlert.windowLabel")}
            value={chosenWindow.id}
            onChange={(value) => setWindowId(value as SlotAlertWindowId)}
            options={windowOptions.map((option) => ({
              value: option.id,
              label: t(option.labelKey),
            }))}
          />

          <Input
            ref={nameRef}
            label={t("bookingWidget.waitlist.name")}
            required
            error={Boolean(nameError)}
            hint={nameError ?? undefined}
            maxLength={GUEST_NAME_MAX_LENGTH}
            value={name}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
            placeholder={t("bookingWidget.waitlist.namePlaceholder")}
            autoComplete="name"
          />

          <Input
            ref={emailRef}
            label={t("bookingWidget.slotAlert.email")}
            type="email"
            autoComplete="email"
            maxLength={SLOT_ALERT_GUEST_EMAIL_MAX_LENGTH}
            value={email}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEmail(e.target.value)}
            placeholder={t("bookingWidget.slotAlert.emailPlaceholder")}
            error={Boolean(alertEmailError)}
            hint={
              alertEmailError ??
              t(
                smsEnabled
                  ? "bookingWidget.slotAlert.contactHint"
                  : "bookingWidget.slotAlert.emailRequiredHint"
              )
            }
          />

          <Input
            ref={phoneRef}
            label={t("bookingWidget.slotAlert.phoneOptional")}
            type="tel"
            autoComplete="tel"
            maxLength={GUEST_PHONE_MAX_LENGTH}
            value={phone}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPhone(e.target.value)}
            placeholder={t("bookingWidget.waitlist.phonePlaceholder")}
            error={Boolean(alertPhoneError)}
            hint={alertPhoneError ?? undefined}
          />

          <div ref={consentRef} className={styles.consentField}>
            <Checkbox
              label={t("bookingWidget.slotAlert.consentLabel")}
              description={t("bookingWidget.slotAlert.consentDescription")}
              checked={notificationConsent}
              onCheckedChange={setNotificationConsent}
              required
              error={alertConsentError ?? undefined}
            />
          </div>

          <Button
            variant="primary"
            type="submit"
            isLoading={isLoading}
            loadingText={t("bookingWidget.slotAlert.submitting")}
          >
            {t("bookingWidget.slotAlert.submit")}
          </Button>
        </form>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <div className={styles.topBar}>
        <Button variant="ghost" size="sm" onClick={onBack} type="button">
          {t("bookingWidget.back")}
        </Button>
      </div>

      <div className={styles.noAvailability}>
        <Heading level={3} size={5} className={styles.noAvailabilityHeading}>
          {t("bookingWidget.waitlist.noTablesHeading")}
        </Heading>
        <Text className={styles.noAvailabilityDetail}>
          {t("bookingWidget.waitlist.noTablesDetail", { date: formattedDate, count: partySize })}
        </Text>
        {estimatedWaitMinutes != null && (
          <Text className={styles.waitEstimate}>
            {t("bookingWidget.estimatedWait", { minutes: estimatedWaitMinutes })}
          </Text>
        )}
      </div>

      {submitError && (
        <Alert variant="error" title={t("alertTitle.waitlistJoinFailed")}>
          {submitError}
        </Alert>
      )}

      <form noValidate onSubmit={handleWalkInSubmit} className={styles.form}>
        <Text className={styles.formHeading}>{t("bookingWidget.waitlist.joinPrompt")}</Text>

        <Input
          ref={nameRef}
          label={t("bookingWidget.waitlist.name")}
          required
          error={Boolean(nameError)}
          hint={nameError ?? undefined}
          maxLength={GUEST_NAME_MAX_LENGTH}
          value={name}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
          placeholder={t("bookingWidget.waitlist.namePlaceholder")}
          autoComplete="name"
        />

        <Input
          ref={phoneRef}
          label={t("bookingWidget.waitlist.phone")}
          required
          type="tel"
          autoComplete="tel"
          maxLength={GUEST_PHONE_MAX_LENGTH}
          value={phone}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPhone(e.target.value)}
          placeholder={t("bookingWidget.waitlist.phonePlaceholder")}
          error={Boolean(walkInPhoneError)}
          hint={
            walkInPhoneError ??
            t(
              smsEnabled
                ? "bookingWidget.waitlist.phoneHint"
                : "bookingWidget.waitlist.phoneHintNoSms"
            )
          }
        />

        <Input
          ref={emailRef}
          label={t("bookingWidget.waitlist.emailOptional")}
          type="email"
          autoComplete="email"
          maxLength={SLOT_ALERT_GUEST_EMAIL_MAX_LENGTH}
          value={email}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEmail(e.target.value)}
          placeholder={t("bookingWidget.waitlist.emailPlaceholder")}
          error={Boolean(walkInEmailError)}
          hint={walkInEmailError ?? t("bookingWidget.waitlist.emailHint")}
        />

        <Button
          variant="primary"
          type="submit"
          isLoading={isLoading}
          loadingText={t("bookingWidget.waitlist.joining")}
        >
          {t("bookingWidget.waitlist.join")}
        </Button>
      </form>
    </div>
  );
}
