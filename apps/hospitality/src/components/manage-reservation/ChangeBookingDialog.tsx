import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TimeSlot } from "@mbe/types";
import type { ManagedReservation, ManagedReservationVenue } from "@mbe/api-client";
import { Alert, Button, Dialog, Stack } from "@mattbutlerengineering/rialto";
import { DatePartySelector, TimeSlotPicker } from "../booking-widget/index.js";
import { useBookingFlow } from "../booking-widget/useBookingFlow.js";
import { useChangeBooking } from "../../hooks/useChangeBooking.js";
import { venueDate } from "../../utils/service-day.js";
import { usePublicApiClient } from "../../hooks/usePublicApiClient.js";
import styles from "./ChangeBookingDialog.module.css";

interface ChangeBookingDialogProps {
  token: string;
  venue: ManagedReservationVenue;
  reservation: ManagedReservation;
  onChanged: (reservation: ManagedReservation) => void;
  onClose: () => void;
}

const KNOWN_ERRORS = [
  "SLOT_UNAVAILABLE",
  "HOLD_EXPIRED",
  "PARTY_SIZE_DEPOSIT_HELD",
  "MODIFICATION_CUTOFF",
  "PARTY_SIZE_CHANGE_TOO_LARGE",
] as const;
type KnownError = (typeof KNOWN_ERRORS)[number];

/** Refusals whose copy tells the guest to contact the venue: offer a tel: link (ADR-044). */
const CONTACT_VENUE_ERRORS: readonly string[] = [
  "PARTY_SIZE_DEPOSIT_HELD",
  "MODIFICATION_CUTOFF",
  "PARTY_SIZE_CHANGE_TOO_LARGE",
];

function isKnownError(code: string): code is KnownError {
  return (KNOWN_ERRORS as readonly string[]).includes(code);
}

/**
 * Guest change-booking flow: pick a new date/party/time (the same pickers as a fresh booking),
 * hold the slot, then confirm. The hold lifecycle lives in `useChangeBooking`.
 */
export function ChangeBookingDialog({
  token,
  venue,
  reservation,
  onChanged,
  onClose,
}: ChangeBookingDialogProps) {
  const { t } = useTranslation();
  const api = usePublicApiClient();
  // The booking widget's closed dates and booking window; its draft and hold go unused here.
  const { data: calendar, bookableThrough } = useBookingFlow({
    api,
    venueSlug: venue.slug,
    venueTimezone: venue.ianaTimezone,
  });
  const { status, error, selectSlot, confirm, abandon } = useChangeBooking({
    token,
    venueSlug: venue.slug,
  });
  const [date, setDate] = useState(reservation.date);
  const [partySize, setPartySize] = useState(reservation.partySize);
  const [step, setStep] = useState<"pick" | "slots">("pick");
  const [slots, setSlots] = useState<TimeSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [selected, setSelected] = useState<TimeSlot | null>(null);

  const durationMs =
    new Date(reservation.endTime).getTime() - new Date(reservation.startTime).getTime();
  // Unset means the venue imposes no limit on the change (slot-rules.ts
  // checkGuestModificationPolicy); null tells DatePartySelector that explicitly, instead of
  // undefined, which it would otherwise read as "unknown" and cap at its fresh-booking default.
  const maxPartySize =
    venue.maxPartySizeChange != null ? reservation.partySize + venue.maxPartySizeChange : null;

  const close = () => {
    void abandon();
    onClose();
  };

  const findTimes = async () => {
    setSlotsLoading(true);
    setSlotsError(null);
    setSelected(null);
    setStep("slots");
    try {
      const response = await api.availability.getTimeSlotsForVenue(venue.slug, {
        date,
        partySize,
      });
      setSlots(response.filter((s) => s.available));
    } catch {
      setSlotsError(t("manageReservation.change.slotsFailed"));
    } finally {
      setSlotsLoading(false);
    }
  };

  const pick = (slot: TimeSlot) => {
    setSelected(slot);
    void selectSlot({
      date: venueDate(new Date(slot.time), venue.ianaTimezone),
      startTime: slot.time,
      endTime: new Date(new Date(slot.time).getTime() + durationMs).toISOString(),
      partySize,
    });
  };

  const handleConfirm = async () => {
    const ok = await confirm();
    if (ok) onChanged(ok);
  };

  const errorKey = error && isKnownError(error) ? error : "UNKNOWN";
  const busy = status === "holding" || status === "confirming";

  return (
    <Dialog
      open
      onClose={close}
      title={t("manageReservation.change.title")}
      footer={
        <div className={styles.actions}>
          <Button variant="secondary" onClick={close} disabled={status === "confirming"}>
            {t("manageReservation.change.cancel")}
          </Button>
          <Button
            variant="primary"
            onClick={handleConfirm}
            disabled={status !== "held" && status !== "confirming"}
            isLoading={busy && status === "confirming"}
            loadingText={t("manageReservation.change.confirming")}
          >
            {t("manageReservation.change.confirm")}
          </Button>
        </div>
      }
    >
      <Stack gap="lg">
        {step === "pick" ? (
          <DatePartySelector
            selectedDate={date}
            partySize={partySize}
            onDateChange={setDate}
            onPartySizeChange={setPartySize}
            onNext={findTimes}
            maxPartySize={maxPartySize}
            venueTimezone={venue.ianaTimezone}
            phone={venue.phone}
            maxDate={bookableThrough}
            closedDates={calendar.closures}
            fallbackOperatingHours={calendar.venueConfig?.operatingHours}
            closedDatesCoverageEnd={calendar.closedDatesCoverageEnd}
            keepSelectableDate={reservation.date}
          />
        ) : (
          <TimeSlotPicker
            slots={slots}
            selectedSlot={selected}
            // Also loading while a hold request for a just-tapped slot is in
            // flight, so a second tap can't race it into holding (and then
            // confirming) a different slot than the one shown selected (#11672).
            isLoading={slotsLoading || status === "holding"}
            error={slotsError}
            onSelectSlot={pick}
            onBack={() => {
              void abandon();
              setSelected(null);
              setStep("pick");
            }}
            date={date}
            partySize={partySize}
            venueTimezone={venue.ianaTimezone}
          />
        )}

        {status === "error" && (
          <Alert variant="error">
            {t(`manageReservation.change.errors.${errorKey}`)}
            {venue.phone && CONTACT_VENUE_ERRORS.includes(errorKey) ? (
              <>
                {" "}
                <a href={`tel:${venue.phone}`}>
                  {t("manageReservation.change.callVenue", { phone: venue.phone })}
                </a>
              </>
            ) : null}
          </Alert>
        )}
      </Stack>
    </Dialog>
  );
}
