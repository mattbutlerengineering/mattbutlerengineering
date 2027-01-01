import { useMemo, useState, type Ref } from "react";
import { Trans, useTranslation } from "react-i18next";
import {
  Calendar,
  Input,
  Button,
  Select,
  Text,
  type SelectOption,
} from "@mattbutlerengineering/rialto";
import type { OperatingHours } from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { formatLocalTime } from "../../utils/format.js";
import { addDays, venueDate } from "../../utils/service-day.js";
import { parseStrictNumber } from "../../utils/strict-number.js";
import { isWeeklyClosedDay } from "./hasOperatingHours.js";
import { EventRequestForm } from "./EventRequestForm.js";
import type { BookingWidgetApiClient } from "./PaymentStep.js";
import styles from "./DatePartySelector.module.css";

const PREFERRED_TIME_STEP_MINUTES = 30;
const ACCEPTABLE_WINDOW_OPTIONS = [0, 15, 30, 45, 60, 90, 120] as const;

export interface DatePartySelectorProps {
  selectedDate: string | null;
  selectedEndDate?: string | null;
  partySize: number;
  /** Optional venue-local preferred time (HH:mm), or null for "Any time" (#13119). */
  preferredTime?: string | null;
  /** Symmetric acceptable window around `preferredTime`, in minutes (#13119). */
  acceptableWindowMinutes?: number;
  onDateChange: (date: string) => void;
  onEndDateChange?: (date: string) => void;
  onPartySizeChange: (size: number) => void;
  /** Providing this shows the optional preferred-time selector (#13119). */
  onPreferredTimeChange?: (time: string | null) => void;
  onAcceptableWindowMinutesChange?: (minutes: number) => void;
  onNext: () => void;
  /** Attached to "Find Available Times", so Back from the time step can return focus to it (#9995). */
  findTimesRef?: Ref<HTMLButtonElement>;
  minDate?: string;
  maxDate?: string;
  /**
   * Omit for the fresh-booking default of 8. Pass `null` when the caller knows there is
   * genuinely no cap (e.g. change-booking, when the venue never configured a limit) — unlike
   * omitting the prop, `null` never falls back to the default of 8.
   */
  maxPartySize?: number | null;
  /**
   * Lower bound on selectable party size, e.g. change-booking's floor on how far a guest may
   * shrink a party (the server's `checkGuestModificationPolicy` bounds the delta both ways, not
   * just up). Omit for no floor — buttons below 1 don't exist anyway.
   */
  minPartySize?: number | null;
  enableDateRange?: boolean;
  /** Venue contact phone, shown as a tel: link for parties above maxPartySize (#4979). */
  phone?: string;
  /**
   * IANA timezone the venue operates in — used to compute "today" on the
   * venue's clock rather than a UTC midnight boundary (#4981). Omit only
   * when unknown; falls back to the device clock.
   */
  venueTimezone?: string;
  /**
   * Dates the venue is closed, date to the guest message. Shown disabled in
   * the calendar with the reason as their accessible name (ux.md F9.1).
   */
  closedDates?: Readonly<Record<string, string>>;
  /**
   * The venue's weekly hours, passed only while the closed-dates feed is
   * loading or has failed: weekdays they mark closed are disabled too
   * (#9949). Omit once the feed succeeds, so it alone decides.
   */
  fallbackOperatingHours?: OperatingHours | null;
  /**
   * The last date (YYYY-MM-DD) the closed-dates feed has confirmed, inclusive.
   * A date at or before it trusts `closedDates` alone — the feed sees one-off
   * exceptions a weekly rule can't, so a day it didn't flag is open even if
   * `fallbackOperatingHours` marks its weekday closed. Past it, or while null
   * (nothing has loaded yet), `fallbackOperatingHours` still applies: the
   * feed's own lookahead is capped (#9950), so a venue whose maxAdvanceBooking
   * reaches further must not show those later weekly closed days as open
   * just because the feed loaded (#11476).
   */
  closedDatesCoverageEnd?: string | null;
  /**
   * A date (YYYY-MM-DD) that stays selectable although closed or past `maxDate`,
   * e.g. the one a reservation being changed already holds (#11643).
   */
  keepSelectableDate?: string;
  /**
   * With `venueSlug`, a party above `maxPartySize` gets the event request form
   * (The Big Table, #11562) in place of the call-the-venue note. Omit for
   * staff and change-booking flows, which keep the note.
   */
  api?: BookingWidgetApiClient;
  venueSlug?: string;
}

/** Upper bound on how many numbered buttons the grid ever renders (#4979) — a
 * venue's real maxPartySize can be arbitrarily large; beyond this the
 * overflow option is the only way to indicate a bigger party. */
const MAX_RENDERED_PARTY_SIZE_BUTTONS = 20;
/** The largest party the availability and booking requests accept (@mbe/types). */
const MAX_BOOKABLE_PARTY_SIZE = 100;
/** The largest party the event request form accepts (`EventRequestBodySchema`). */
const MAX_EVENT_PARTY_SIZE = 10_000;

export function DatePartySelector({
  selectedDate,
  selectedEndDate,
  partySize,
  preferredTime = null,
  acceptableWindowMinutes = 30,
  onDateChange,
  onEndDateChange,
  onPartySizeChange,
  onPreferredTimeChange,
  onAcceptableWindowMinutesChange,
  onNext,
  findTimesRef,
  minDate,
  maxDate,
  maxPartySize = 8,
  minPartySize = null,
  enableDateRange = false,
  phone,
  venueTimezone,
  closedDates = {},
  fallbackOperatingHours,
  closedDatesCoverageEnd = null,
  keepSelectableDate,
  api,
  venueSlug,
}: DatePartySelectorProps) {
  const { t, i18n } = useTranslation();
  const format = useVenueFormat({ ianaTimezone: venueTimezone ?? "", currencyCode: "USD" });
  const [focusedDate, setFocusedDate] = useState<string | null>(null);
  const preferredTimeOptions = useMemo<SelectOption[]>(() => {
    const options: SelectOption[] = [{ value: "", label: t("bookingWidget.dateParty.anyTime") }];
    for (let minutes = 0; minutes < 24 * 60; minutes += PREFERRED_TIME_STEP_MINUTES) {
      const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
      const mm = String(minutes % 60).padStart(2, "0");
      const value = `${hh}:${mm}`;
      options.push({ value, label: formatLocalTime(value, i18n.language) });
    }
    return options;
  }, [t, i18n.language]);
  const acceptableWindowOptions = useMemo<SelectOption[]>(
    () =>
      ACCEPTABLE_WINDOW_OPTIONS.map((minutes) => ({
        value: String(minutes),
        label:
          minutes === 0
            ? t("bookingWidget.dateParty.windowExact")
            : t("bookingWidget.dateParty.windowMinutes", { count: minutes }),
      })),
    [t]
  );
  const focusedClosure = focusedDate ? closedDates[focusedDate] : undefined;
  const today = venueDate(new Date(), venueTimezone);
  const effectiveMinDate = minDate ?? today;

  const effectiveMaxDate = maxDate ?? addDays(today, 30);
  // The calendar's `max` bounds month paging, so it must reach a kept date past the window.
  const calendarMaxDate =
    keepSelectableDate && keepSelectableDate > effectiveMaxDate
      ? keepSelectableDate
      : effectiveMaxDate;

  const renderedMaxPartySize = Math.min(
    maxPartySize ?? MAX_RENDERED_PARTY_SIZE_BUTTONS,
    MAX_RENDERED_PARTY_SIZE_BUTTONS
  );
  const partySizes = Array.from({ length: renderedMaxPartySize }, (_, i) => i + 1);
  // Genuinely over the venue's real cap (shows the "call the venue" note) — distinct from
  // merely being beyond the rendered button grid, which the overflow button can still reach.
  // null means "no cap" (see the prop doc), so it can never be the genuine-overflow case.
  const isOverflowSelected = maxPartySize !== null && partySize > maxPartySize;
  const isOverflowButtonActive = partySize > renderedMaxPartySize;
  // Genuinely under the venue's real floor — mirrors isOverflowSelected on the other side.
  const isUnderflowSelected = minPartySize !== null && partySize < minPartySize;
  // Null has no real number to show on the overflow button or in the "call the venue" copy —
  // fall back to the render cap, which is the first value the button can't already reach.
  const overflowLabel = maxPartySize ?? renderedMaxPartySize;
  // Past the last button, a venue that takes larger parties needs the size typed (#14835).
  const needsExactSize =
    partySize > renderedMaxPartySize &&
    (maxPartySize === null || maxPartySize > renderedMaxPartySize);
  // Held until the field is left or Enter: "25" on the way to "250" is not the guest's size.
  const [sizeDraft, setSizeDraft] = useState<string | null>(null);
  // Past the venue's maximum is the request form's business; an uncapped venue has no form.
  const typedSizeLimit = maxPartySize === null ? MAX_BOOKABLE_PARTY_SIZE : MAX_EVENT_PARTY_SIZE;
  const typedSize = sizeDraft === null ? null : parseStrictNumber(sizeDraft);
  const isTypedSizeUsable =
    typedSize === null ||
    (Number.isInteger(typedSize) &&
      typedSize >= (minPartySize ?? 1) &&
      typedSize <= typedSizeLimit);
  const commitExactSize = () => {
    if (typedSize === null || !isTypedSizeUsable) return;
    onPartySizeChange(typedSize);
    setSizeDraft(null);
  };
  const chooseSize = (size: number) => {
    setSizeDraft(null);
    onPartySizeChange(size);
  };

  // #4981: the date input's `min` attribute only guides the native picker —
  // a typed (or pasted) past date is still accepted, so canProceed must
  // reject it explicitly rather than trusting the browser.
  const isDateBeforeMin = selectedDate !== null && selectedDate < effectiveMinDate;
  const showingEventRequestForm = Boolean(isOverflowSelected && api && venueSlug);
  const canProceed =
    selectedDate !== null &&
    !isDateBeforeMin &&
    partySize > 0 &&
    !isOverflowSelected &&
    !isUnderflowSelected &&
    !(needsExactSize && !isTypedSizeUsable);

  return (
    <div className={styles.container}>
      {enableDateRange ? (
        <>
          <Input
            label={t("bookingWidget.dateParty.startDate")}
            type="date"
            value={selectedDate ?? ""}
            onChange={(e) => onDateChange(e.target.value)}
            min={effectiveMinDate}
            max={effectiveMaxDate}
          />
          {onEndDateChange && (
            <Input
              label={t("bookingWidget.dateParty.endDate")}
              type="date"
              value={selectedEndDate ?? ""}
              onChange={(e) => onEndDateChange(e.target.value)}
              min={selectedDate ?? effectiveMinDate}
              max={effectiveMaxDate}
            />
          )}
        </>
      ) : (
        <div className={styles.field}>
          <Text className={`${styles.label} ${styles.dateLabel}`}>
            {t("bookingWidget.dateParty.date")}
          </Text>
          <div className={styles.calendarWrap}>
            <Calendar
              value={selectedDate}
              onChange={(value) => value && onDateChange(value)}
              min={effectiveMinDate}
              max={calendarMaxDate}
              isDateDisabled={(iso) =>
                iso !== keepSelectableDate &&
                (iso < effectiveMinDate ||
                  iso > effectiveMaxDate ||
                  iso in closedDates ||
                  ((closedDatesCoverageEnd == null || iso > closedDatesCoverageEnd) &&
                    isWeeklyClosedDay(fallbackOperatingHours, iso)))
              }
              getDateLabel={(iso) =>
                iso in closedDates
                  ? t("bookingWidget.dateParty.dateClosedLabel", {
                      date: format.formatLongDate(iso),
                      message: closedDates[iso],
                    })
                  : format.formatLongDate(iso)
              }
              onFocus={(e) => setFocusedDate(e.target.getAttribute("data-date"))}
              // A tap or click names the day too: Safari and touch give a pressed day no focus, so a
              // closed day's note would otherwise only ever reach keyboard users.
              onClick={(e) => {
                const day = (e.target as HTMLElement).closest("[data-date]");
                if (day) setFocusedDate(day.getAttribute("data-date"));
              }}
              onBlur={(e) => {
                // Focus moving to another day keeps the note; the next onFocus replaces it.
                if (!e.currentTarget.contains(e.relatedTarget)) setFocusedDate(null);
              }}
            />
          </div>
          <Text role="status" className={styles.closureNote}>
            {focusedClosure}
          </Text>
        </div>
      )}

      <div className={styles.field}>
        <Text className={styles.label} id="party-size-label">
          {t("bookingWidget.dateParty.partySize")}
        </Text>
        <div className={styles.partyGrid} role="group" aria-labelledby="party-size-label">
          {partySizes.map((size) => (
            <Button
              key={size}
              type="button"
              aria-pressed={partySize === size}
              disabled={minPartySize !== null && size < minPartySize}
              onClick={() => chooseSize(size)}
              className={[
                styles.partyButton,
                partySize === size ? styles.partyButtonActive : "",
              ].join(" ")}
            >
              {size}
            </Button>
          ))}
          <Button
            type="button"
            aria-pressed={isOverflowButtonActive}
            onClick={() => chooseSize(renderedMaxPartySize + 1)}
            className={[
              styles.partyButton,
              isOverflowButtonActive ? styles.partyButtonActive : "",
            ].join(" ")}
          >
            {renderedMaxPartySize}+
          </Button>
        </div>
        {needsExactSize && (
          <Input
            label={t("bookingWidget.dateParty.partySize")}
            inputMode="numeric"
            value={sizeDraft ?? String(partySize)}
            onChange={(e) => setSizeDraft(e.target.value)}
            onBlur={commitExactSize}
            onKeyDown={(e) => e.key === "Enter" && commitExactSize()}
            error={!isTypedSizeUsable}
            hint={
              isTypedSizeUsable
                ? undefined
                : t("bookingWidget.eventRequest.partySizeInvalid", {
                    min: minPartySize ?? 1,
                    max: typedSizeLimit,
                  })
            }
          />
        )}
        {isOverflowSelected && api && venueSlug && (
          <EventRequestForm
            api={api}
            venueSlug={venueSlug}
            partySize={partySize}
            maxPartySize={overflowLabel}
            date={selectedDate}
            today={today}
          />
        )}
        {isOverflowSelected && !(api && venueSlug) && (
          <Text className={styles.partySizeNote}>
            {phone ? (
              <Trans
                i18nKey="bookingWidget.dateParty.largePartyCall"
                values={{ max: overflowLabel, phone }}
                components={{
                  // Trans fills the link with the catalog's <phoneLink> content.
                  phoneLink: (
                    <a className={styles.partySizeNoteLink} href={`tel:${phone}`}>
                      {phone}
                    </a>
                  ),
                }}
              />
            ) : (
              t("bookingWidget.dateParty.largePartyContact", { max: overflowLabel })
            )}
          </Text>
        )}
      </div>

      {onPreferredTimeChange && !showingEventRequestForm && (
        <div className={styles.preferenceRow}>
          <Select
            label={t("bookingWidget.dateParty.preferredTime")}
            showOptional
            hint={t("bookingWidget.dateParty.preferredTimeHint")}
            options={preferredTimeOptions}
            value={preferredTime ?? ""}
            onChange={(value) => onPreferredTimeChange(value || null)}
          />
          {preferredTime && onAcceptableWindowMinutesChange && (
            <Select
              label={t("bookingWidget.dateParty.acceptableWindow")}
              options={acceptableWindowOptions}
              value={String(acceptableWindowMinutes)}
              onChange={(value) => onAcceptableWindowMinutesChange(Number(value))}
            />
          )}
        </div>
      )}

      {!showingEventRequestForm && (
        <Button
          ref={findTimesRef}
          variant="primary"
          onClick={onNext}
          disabled={!canProceed}
          className={styles.ctaButton}
        >
          {t("bookingWidget.dateParty.findTimes")}
        </Button>
      )}
      {!canProceed && !isOverflowSelected && (
        <Text className={styles.ctaHint}>{t("bookingWidget.dateParty.dateHint")}</Text>
      )}
    </div>
  );
}
