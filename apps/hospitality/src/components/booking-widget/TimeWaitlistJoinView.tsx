import { useState, useCallback, useRef } from "react";
import {
  isValidGuestPhone,
  TIME_WAITLIST_GUEST_NAME_MAX_LENGTH,
  TIME_WAITLIST_GUEST_PHONE_MAX_LENGTH,
  type TimeWaitlistEligibleSlot,
  type TimeWaitlistJoinResult,
} from "@mbe/types";
import { Button, Input, Alert, Text, Heading } from "@mattbutlerengineering/rialto";
import { useTranslation } from "react-i18next";
import { describeWaitlistJoinRefusal } from "./time-waitlist-refusal.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { arrivalDate } from "../../utils/service-day.js";
import type { BookingWidgetApiClient } from "./PaymentStep.js";
import styles from "./WaitlistJoinView.module.css";

export interface TimeWaitlistJoinViewProps {
  requestedDate: string;
  slot: TimeWaitlistEligibleSlot;
  partySize: number;
  venueSlug: string;
  venueTimezone?: string;
  api: BookingWidgetApiClient;
  onJoined: (result: TimeWaitlistJoinResult) => void;
  /** False means the deployment cannot text, so this phone-only waitlist cannot notify anyone. */
  smsEnabled?: boolean;
  onBack: () => void;
}

export function TimeWaitlistJoinView({
  requestedDate,
  slot,
  partySize,
  venueSlug,
  venueTimezone,
  api,
  onJoined,
  smsEnabled = true,
  onBack,
}: TimeWaitlistJoinViewProps) {
  const { t, i18n } = useTranslation();
  const format = useVenueFormat({ ianaTimezone: venueTimezone ?? "", currencyCode: "USD" });
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const nameError =
    submitAttempted && name.trim().length === 0 ? t("bookingWidget.waitlist.nameRequired") : null;
  const phoneError = !submitAttempted
    ? null
    : phone.trim().length === 0
      ? t("bookingWidget.waitlist.phoneRequired")
      : !isValidGuestPhone(phone)
        ? t("bookingWidget.waitlist.invalidPhone")
        : null;

  const handleSubmit = useCallback(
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

      submittingRef.current = true;
      setIsLoading(true);
      try {
        const result = await api.publicVenue.joinTimeWaitlist(venueSlug, {
          serviceDate: requestedDate,
          requestedTime: slot.time,
          partySize,
          guestName: name.trim(),
          guestPhone: phone.trim(),
          locale: i18n.language,
        });
        onJoined(result);
      } catch (err) {
        setSubmitError(describeWaitlistJoinRefusal(err, t));
      } finally {
        submittingRef.current = false;
        setIsLoading(false);
      }
    },
    [name, phone, venueSlug, requestedDate, slot.time, partySize, api, onJoined, t, i18n.language]
  );

  const formattedDate = format.formatLongDate(
    arrivalDate(requestedDate, slot.start, venueTimezone)
  );
  const formattedTime = format.formatTime(slot.start);

  if (!smsEnabled) {
    return (
      <div className={styles.container}>
        <div className={styles.topBar}>
          <Button variant="ghost" size="sm" onClick={onBack} type="button">
            {t("bookingWidget.back")}
          </Button>
        </div>

        <div className={styles.noAvailability}>
          <Heading level={3} size={5} className={styles.noAvailabilityHeading}>
            {t("bookingWidget.timeWaitlist.heading")}
          </Heading>
          <Text className={styles.noAvailabilityDetail}>
            {t("bookingWidget.timeWaitlist.detail", {
              date: formattedDate,
              time: formattedTime,
              count: partySize,
            })}
          </Text>
          <Text variant="caption" color="secondary">
            {t("bookingWidget.timeWaitlist.notificationsUnavailable")}
          </Text>
        </div>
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
          {t("bookingWidget.timeWaitlist.heading")}
        </Heading>
        <Text className={styles.noAvailabilityDetail}>
          {t("bookingWidget.timeWaitlist.detail", {
            date: formattedDate,
            time: formattedTime,
            count: partySize,
          })}
        </Text>
        <Text variant="caption" color="secondary">
          {t("bookingWidget.timeWaitlist.smsNotice")}
        </Text>
      </div>

      {submitError && (
        <Alert variant="error" title={t("alertTitle.waitlistJoinFailed")}>
          {submitError}
        </Alert>
      )}

      <form noValidate onSubmit={handleSubmit} className={styles.form}>
        <Input
          ref={nameRef}
          label={t("bookingWidget.waitlist.name")}
          required
          error={Boolean(nameError)}
          hint={nameError ?? undefined}
          maxLength={TIME_WAITLIST_GUEST_NAME_MAX_LENGTH}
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
          maxLength={TIME_WAITLIST_GUEST_PHONE_MAX_LENGTH}
          value={phone}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPhone(e.target.value)}
          placeholder={t("bookingWidget.waitlist.phonePlaceholder")}
          error={Boolean(phoneError)}
          hint={phoneError ?? t("bookingWidget.waitlist.phoneHint")}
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
