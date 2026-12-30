import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TimeSlot } from "@mbe/types";
import type { ManagedReservation, ManagedReservationVenue } from "@mbe/api-client";
import { Alert, Button, Dialog, Stack } from "@mattbutlerengineering/rialto";
import { DatePartySelector, TimeSlotPicker } from "../booking-widget/index.js";
import { closureMessages } from "../booking-widget/closure-messages.js";
import { useBookingFlow } from "../booking-widget/useBookingFlow.js";
import { useChangeBooking } from "../../hooks/useChangeBooking.js";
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
  "DEPOSIT_WOULD_EXPIRE",
  "MODIFICATION_CUTOFF",
  "PARTY_SIZE_CHANGE_TOO_LARGE",
] as const;
type KnownError = (typeof KNOWN_ERRORS)[number];

/** Refusals whose copy tells the guest to contact the venue: offer a tel: link (ADR-044). */
const CONTACT_VENUE_ERRORS: readonly string[] = [
  "PARTY_SIZE_DEPOSIT_HELD",
  "DEPOSIT_WOULD_EXPIRE",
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
  const api = usePublicApiClient({ manageToken: token });
  // The booking widget's draft, listing, closures and booking window; its hold goes unused here.
  const { state, data, actions, bookableThrough } = useBookingFlow({
    api,
    venueSlug: venue.slug,
    venueTimezone: venue.ianaTimezone,
    initialDraft: { date: reservation.date, partySize: reservation.partySize },
  });
  const { status, error, selectSlot, confirm, abandon } = useChangeBooking({
    token,
    venueSlug: venue.slug,
  });
  const [selected, setSelected] = useState<TimeSlot | null>(null);
  // The draft starts from the reservation and a calendar pick never clears it.
  const date = data.selectedDate ?? reservation.date;
  const { partySize } = data;
  const closures = closureMessages(data.closures, t);

  const durationMs =
    new Date(reservation.endTime).getTime() - new Date(reservation.startTime).getTime();
  // Unset means the venue imposes no limit on the change (slot-rules.ts
  // checkGuestModificationPolicy); null tells DatePartySelector that explicitly, instead of
  // undefined, which it would otherwise read as "unknown" and cap at its fresh-booking default.
  const maxPartySize =
    venue.maxPartySizeChange != null ? reservation.partySize + venue.maxPartySizeChange : null;
  // checkGuestModificationPolicy bounds the delta on both sides (Math.abs(...) > maxChange), so
  // shrinking too far is refused exactly like growing too far — the floor mirrors maxPartySize.
  const minPartySize =
    venue.maxPartySizeChange != null
      ? Math.max(1, reservation.partySize - venue.maxPartySizeChange)
      : null;

  // Leaving, or picking again, gives up the held table, which the change being confirmed needs.
  const confirmingNow = status === "confirming" || undefined;

  const close = () => {
    if (confirmingNow) return;
    void abandon();
    onClose();
  };

  const findTimes = () => {
    setSelected(null);
    actions.goToTimeSlot();
  };

  const backToDates = () => {
    if (confirmingNow) return;
    void abandon();
    setSelected(null);
    actions.goToDateParty();
  };

  const pick = (slot: TimeSlot) => {
    if (confirmingNow) return;
    setSelected(slot);
    void selectSlot({
      date,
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
          <Button variant="secondary" onClick={close} aria-disabled={confirmingNow}>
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
        {state === "date-party" ? (
          <DatePartySelector
            selectedDate={date}
            partySize={partySize}
            onDateChange={actions.setSelectedDate}
            onPartySizeChange={actions.setPartySize}
            onNext={findTimes}
            maxPartySize={maxPartySize}
            minPartySize={minPartySize}
            venueTimezone={venue.ianaTimezone}
            phone={venue.phone}
            maxDate={bookableThrough}
            closedDates={closures}
            fallbackOperatingHours={data.venueConfig?.operatingHours}
            closedDatesCoverageEnd={data.closedDatesCoverageEnd}
            keepSelectableDate={reservation.date}
          />
        ) : (
          <TimeSlotPicker
            // This dialog doesn't list experiences, so the picker must not count them (#15169).
            slots={data.slots.filter((s) => !s.experience)}
            selectedSlot={selected}
            // Also loading while a hold request for a just-tapped slot is in
            // flight, so a second tap can't race it into holding (and then
            // confirming) a different slot than the one shown selected.
            isLoading={data.slotsLoading || status === "holding"}
            error={data.slotsError ? t("manageReservation.change.slotsFailed") : null}
            onSelectSlot={pick}
            onBack={backToDates}
            date={date}
            partySize={partySize}
            venueTimezone={venue.ianaTimezone}
            closure={closures[date]}
            bookingPaused={data.bookingPaused}
          />
        )}

        {status === "error" && (
          <Alert variant="error" title={t("manageReservation.change.errorTitle")}>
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
