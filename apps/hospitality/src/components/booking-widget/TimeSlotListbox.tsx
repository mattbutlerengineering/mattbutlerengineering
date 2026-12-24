import { useCallback, useEffect, useRef, useState } from "react";
import type { TimeSlot } from "@mbe/types";
import { Button } from "@mattbutlerengineering/rialto";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import styles from "./TimeSlotPicker.module.css";

export interface TimeSlotListboxProps {
  slots: TimeSlot[];
  selectedSlot: TimeSlot | null;
  onSelectSlot: (slot: TimeSlot) => void;
  /** Accessible name for this listbox, e.g. "Available Dinner times". */
  label: string;
  /** IANA timezone to display slot times in; falls back to device-local (#4976). */
  venueTimezone?: string;
}

/** Clamp `index` to a valid slot index (never below 0 or past the last slot). */
function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return Math.min(Math.max(index, 0), length - 1);
}

/**
 * One service's time slots as an ARIA APG roving-tabindex listbox — same
 * pattern as rialto's TimeList (packages/rialto/src/components/TimePicker/TimeList.tsx):
 * only the active option is a Tab stop, Up/Down/Home/End move it, Enter/Space
 * selects. Each list (a service's same-day or after-midnight times) gets its own
 * instance so roving is scoped within that list, not across the whole picker.
 */
export function TimeSlotListbox({
  slots,
  selectedSlot,
  onSelectSlot,
  label,
  venueTimezone,
}: TimeSlotListboxProps) {
  const { formatTime } = useVenueFormat({ ianaTimezone: venueTimezone ?? "", currencyCode: "USD" });
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const pendingFocusRef = useRef(false);

  const [activeIndex, setActiveIndex] = useState(() => {
    const selected = slots.findIndex((slot) => slot.time === selectedSlot?.time);
    return selected >= 0 ? selected : 0;
  });

  // Slots can shrink while this list stays mounted (past times drop off as the
  // clock ticks). Keep the roving index inside the current list so a Tab stop
  // remains and Enter/Space cannot read past the end.
  const boundedActiveIndex = clampIndex(activeIndex, slots.length);
  if (boundedActiveIndex !== activeIndex) {
    setActiveIndex(boundedActiveIndex);
  }

  // Move DOM focus onto the active option only after a keyboard navigation.
  useEffect(() => {
    if (!pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    itemRefs.current.get(boundedActiveIndex)?.focus();
  }, [boundedActiveIndex]);

  const moveActive = useCallback(
    (next: number) => {
      if (next === boundedActiveIndex) return;
      pendingFocusRef.current = true;
      setActiveIndex(next);
    },
    [boundedActiveIndex]
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number;
    switch (event.key) {
      case "ArrowDown":
        next = clampIndex(index + 1, slots.length);
        break;
      case "ArrowUp":
        next = clampIndex(index - 1, slots.length);
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = slots.length - 1;
        break;
      case "Enter":
      case " ": {
        event.preventDefault();
        const slot = slots[index];
        if (slot) {
          setActiveIndex(index);
          onSelectSlot(slot);
        }
        return;
      }
      default:
        return;
    }
    event.preventDefault();
    moveActive(next);
  };

  return (
    <div className={styles.slotGrid} role="listbox" aria-label={label}>
      {slots.map((slot, index) => (
        <Button
          key={slot.time}
          ref={(el) => {
            if (el) itemRefs.current.set(index, el);
            else itemRefs.current.delete(index);
          }}
          role="option"
          aria-selected={selectedSlot?.time === slot.time}
          tabIndex={boundedActiveIndex === index ? 0 : -1}
          onFocus={() => setActiveIndex(index)}
          onClick={() => {
            setActiveIndex(index);
            onSelectSlot(slot);
          }}
          onKeyDown={(event) => handleKeyDown(event, index)}
          className={[
            styles.slot,
            selectedSlot?.time === slot.time ? styles.slotSelected : "",
          ].join(" ")}
        >
          {formatTime(slot.time)}
        </Button>
      ))}
    </div>
  );
}
