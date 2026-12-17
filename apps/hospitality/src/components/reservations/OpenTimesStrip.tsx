import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button, Text } from "@mattbutlerengineering/rialto";
import type { TimeSlot } from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { wallTimeInputValue } from "../../utils/venue-wall-time.js";
import styles from "./NewReservationDialog.module.css";

/** How many open times the strip offers once the host has typed a time. */
const NEAREST_LIMIT = 6;
const MINUTES_PER_DAY = 24 * 60;

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** The open slots closest to the requested wall time (venue zone), kept in clock order. */
export function nearestOpenSlots(
  slots: readonly TimeSlot[],
  requested: string,
  timeZone: string | undefined,
  limit: number = NEAREST_LIMIT
): TimeSlot[] {
  const byClock = [...slots].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  if (!/^\d{2}:\d{2}$/.test(requested)) return byClock;
  const target = minutesOf(requested);
  // Wall-clock distance wraps at midnight: a service day can run 22:00 to 02:00.
  const distance = (s: TimeSlot) => {
    const gap = Math.abs(minutesOf(wallTimeInputValue(s.time, timeZone)) - target);
    return Math.min(gap, MINUTES_PER_DAY - gap);
  };
  return byClock
    .map((slot, index) => ({ slot, index, d: distance(slot) }))
    .sort((a, b) => a.d - b.d || a.index - b.index)
    .slice(0, limit)
    .sort((a, b) => a.index - b.index)
    .map((x) => x.slot);
}

/** Memoized wrapper so a re-render with the same slots/time/zone skips the re-sort. */
export function useNearestOpenSlots(
  slots: readonly TimeSlot[],
  requested: string,
  timeZone: string | undefined,
  limit: number = NEAREST_LIMIT
): TimeSlot[] {
  return useMemo(
    () => nearestOpenSlots(slots, requested, timeZone, limit),
    [slots, requested, timeZone, limit]
  );
}

interface OpenTimesStripProps {
  slots: readonly TimeSlot[];
  partySize: number;
  selectedTime: string;
  onPick: (hhmm: string) => void;
  disabled?: boolean;
}

/** One-tap shortcuts for the time field; typing a time stays allowed. */
export function OpenTimesStrip({
  slots,
  partySize,
  selectedTime,
  onPick,
  disabled,
}: OpenTimesStripProps) {
  const { t } = useTranslation();
  const fmt = useVenueFormat();
  const shown = useNearestOpenSlots(slots, selectedTime, fmt.timeZone);

  if (slots.length === 0) {
    return (
      <Text color="secondary">{t("newReservation.check.openTimesNone", { count: partySize })}</Text>
    );
  }
  const requestedIsOpen = shown.some(
    (slot) => wallTimeInputValue(slot.time, fmt.timeZone) === selectedTime
  );
  const label =
    selectedTime && !requestedIsOpen
      ? t("newReservation.check.closestOpenTimes")
      : t("newReservation.check.openTimes");
  return (
    <div role="group" aria-label={label} className={styles.openTimes}>
      {shown.map((slot) => {
        const value = wallTimeInputValue(slot.time, fmt.timeZone);
        return (
          <Button
            key={slot.time}
            type="button"
            size="sm"
            variant={value === selectedTime ? "primary" : "secondary"}
            aria-pressed={value === selectedTime}
            disabled={disabled}
            onClick={() => onPick(value)}
          >
            {fmt.formatTime(slot.time)}
          </Button>
        );
      })}
    </div>
  );
}
